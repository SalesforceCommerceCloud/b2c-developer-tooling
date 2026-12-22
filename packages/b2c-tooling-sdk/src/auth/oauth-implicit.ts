/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {createServer, type Server, type IncomingMessage, type ServerResponse} from 'node:http';
import type {Socket} from 'node:net';
import {URL} from 'node:url';
import type {AuthStrategy, AccessTokenResponse, DecodedJWT, FetchInit} from './types.js';
import {dispatchFetch} from './dispatch-fetch.js';
import type {HttpTransportOptions} from '../clients/http-transport.js';
import {getLogger} from '../logging/logger.js';
import {decodeJWT} from './oauth.js';
import {DEFAULT_ACCOUNT_MANAGER_HOST} from '../defaults.js';
import {findAuthSession, saveAuthSession, type AuthSession} from './session-store.js';
import {describeSignIn} from './instance-auth.js';

const DEFAULT_LOCAL_PORT = 8080;

// Module-level token cache to support multiple instances with same clientId
const ACCESS_TOKEN_CACHE: Map<string, AccessTokenResponse> = new Map();

// Module-level pending auth promises to prevent concurrent auth flows for the same clientId
const PENDING_AUTH: Map<string, Promise<AccessTokenResponse>> = new Map();

/**
 * Configuration for the implicit OAuth flow.
 */
export interface ImplicitOAuthConfig extends HttpTransportOptions {
  /** OAuth client ID registered with Account Manager */
  clientId: string;
  /** OAuth scopes to request (e.g., 'sfcc.products', 'sfcc.orders') */
  scopes?: string[];
  /** Account Manager host (defaults to 'account.demandware.com') */
  accountManagerHost?: string;
  /**
   * Local port for the OAuth redirect server.
   * Defaults to 8080 or SFCC_OAUTH_LOCAL_PORT environment variable.
   */
  localPort?: number;
  /**
   * Full redirect URI for OAuth. Use when running behind a proxy where
   * localhost cannot be reached directly by the browser.
   * Defaults to `http://localhost:${localPort}` or SFCC_REDIRECT_URI environment variable.
   * The local server still listens on localPort regardless of this setting.
   */
  redirectUri?: string;
  /**
   * Custom browser opener. Receives the authorization URL and should open it
   * in the user's browser. Useful in environments where the default `open` package
   * doesn't work (e.g., VS Code remote/Codespaces where `vscode.env.openExternal` is needed).
   */
  openBrowser?: (url: string) => Promise<void>;
  /**
   * Persist the access token to the unified auth-session store between CLI
   * invocations. The implicit flow returns no refresh token, so when the
   * stored token expires the user is prompted again.
   * Defaults to `true`.
   */
  persistSession?: boolean;
  /**
   * Mark persisted implicit sessions as originating from the automatic
   * PKCE-to-implicit fallback. Used internally by the transitional fallback
   * strategy so later activations can skip a known-unsupported PKCE attempt.
   */
  pkceUnsupported?: boolean;
}

/**
 * Returns the HTML page served to the browser to extract the access token
 * from the URL fragment and redirect it as query parameters.
 */
function getOauth2RedirectHTML(redirectUri: string): string {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>OAuth Return Flow</title>
</head>
<body onload="doReturnFlow()">
<script>
    function doReturnFlow() {
        document.location = "${redirectUri}/?" + window.location.hash.substring(1);
    }
</script>
</body>
</html>
`;
}

/**
 * Opens the system default browser to the specified URL.
 * Dynamically imports 'open' package to handle the browser opening.
 */
async function openBrowserDefault(url: string): Promise<void> {
  try {
    // Dynamic import of 'open' package
    const open = await import('open');
    await open.default(url);
  } catch {
    // If open fails, the URL will still be printed to console
    getLogger().debug('Could not automatically open browser');
  }
}

/**
 * OAuth 2.0 Implicit Grant Flow authentication strategy.
 *
 * This strategy is used when only a client ID is available (no client secret).
 * It opens a browser for the user to authenticate with Account Manager,
 * then captures the access token from the OAuth redirect.
 *
 * Note: The access token from implicit flow is valid for 30 minutes and cannot be renewed.
 * This flow requires user interaction and a TTY.
 *
 * @example
 * ```typescript
 * import { ImplicitOAuthStrategy } from '@salesforce/b2c-tooling-sdk';
 *
 * const auth = new ImplicitOAuthStrategy({
 *   clientId: 'your-client-id',
 *   scopes: ['sfcc.products', 'sfcc.orders'],
 * });
 *
 * // Will open browser for authentication
 * const response = await auth.fetch('https://example.com/api/resource');
 * ```
 */
export class ImplicitOAuthStrategy implements AuthStrategy {
  readonly authMethod = 'implicit' as const;
  private accountManagerHost: string;
  /** Token-cache key: tokens are cached per Account Manager host as well as per client. */
  private readonly cacheKey: string;
  private localPort: number;
  private redirectUri: string;
  private persistSession: boolean;
  private _hasHadSuccess = false;
  private _sub = '';
  private _hydrated = false;

  /**
   * Creates a new ImplicitOAuthStrategy instance.
   *
   * @param config - OAuth implicit flow configuration containing clientId, optional scopes, accountManagerHost, localPort, redirectUri, and openBrowser callback.
   */
  constructor(private config: ImplicitOAuthConfig) {
    this.accountManagerHost = config.accountManagerHost || DEFAULT_ACCOUNT_MANAGER_HOST;
    this.cacheKey = `${this.accountManagerHost.toLowerCase()}:${config.clientId}`;
    this.localPort = config.localPort || parseInt(process.env.SFCC_OAUTH_LOCAL_PORT || '', 10) || DEFAULT_LOCAL_PORT;
    this.redirectUri = config.redirectUri || process.env.SFCC_REDIRECT_URI || `http://localhost:${this.localPort}`;
    this.persistSession = config.persistSession !== false;

    const logger = getLogger();
    logger.debug(
      {
        clientId: this.config.clientId,
        accountManagerHost: this.accountManagerHost,
        port: this.localPort,
        redirectUri: this.redirectUri,
        persistSession: this.persistSession,
      },
      '[Auth] ImplicitOAuthStrategy initialized',
    );
    logger.trace({scopes: this.config.scopes}, '[Auth] Configured scopes');
  }

  /** See {@link AuthStrategy.selfSignedApi}. @internal */
  get selfSignedApi(): boolean | undefined {
    return this.config.selfSignedApi;
  }

  /**
   * Load any persisted implicit session for this clientId. Idempotent.
   * Skips PKCE-flow records (different shape, different flow tag).
   */
  private hydrate(): void {
    if (!this.persistSession || this._hydrated) return;
    this._hydrated = true;
    try {
      const stored = findAuthSession(this.config.clientId, this.accountManagerHost);
      if (!stored || stored.flow !== 'implicit') return;
      this._sub = stored.sub ?? '';
      if (!ACCESS_TOKEN_CACHE.has(this.cacheKey) && stored.accessToken) {
        const expires = stored.expiresAt ? new Date(stored.expiresAt) : new Date(0);
        ACCESS_TOKEN_CACHE.set(this.cacheKey, {
          accessToken: stored.accessToken,
          expires,
          scopes: stored.scopes ?? [],
        });
      }
      getLogger().debug(
        {clientId: this.config.clientId, sub: this._sub},
        '[Auth] Hydrated implicit session from store',
      );
    } catch (error) {
      getLogger().debug({err: error}, '[Auth] Implicit store hydration failed');
    }
  }

  private logSignIn(tokenResponse: AccessTokenResponse): void {
    let user = this._sub;
    try {
      const {sub} = decodeJWT(tokenResponse.accessToken).payload;
      if (typeof sub === 'string' && sub.length > 0) user = sub;
    } catch {
      // not a JWT
    }
    getLogger().info(
      describeSignIn({
        clientId: this.config.clientId,
        accountManagerHost: this.accountManagerHost,
        user,
        expiresAt: tokenResponse.expires,
      }),
    );
  }

  /**
   * Persist the current access token. Implicit flow has no refresh token.
   */
  private persistTokens(tokenResponse: AccessTokenResponse): void {
    if (!this.persistSession) return;
    let sub = this._sub;
    try {
      const decoded = decodeJWT(tokenResponse.accessToken);
      if (typeof decoded.payload.sub === 'string' && decoded.payload.sub.length > 0) {
        sub = decoded.payload.sub;
      }
    } catch {
      // ignore
    }
    this._sub = sub;
    const record: AuthSession = {
      clientId: this.config.clientId,
      flow: 'implicit',
      pkceUnsupported: this.config.pkceUnsupported || undefined,
      accessToken: tokenResponse.accessToken,
      refreshToken: null,
      sub,
      expiresAt: tokenResponse.expires.toISOString(),
      scopes: tokenResponse.scopes,
      accountManagerHost: this.accountManagerHost,
    };
    try {
      saveAuthSession(record);
    } catch (error) {
      getLogger().debug({err: error}, '[Auth] Failed to persist implicit session');
    }
  }

  async fetch(url: string, init: FetchInit = {}): Promise<Response> {
    const logger = getLogger();
    const method = init.method || 'GET';

    logger.trace({method, url}, '[Auth] Fetching with implicit OAuth');

    const token = await this.getAccessToken();

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('x-dw-client-id', this.config.clientId);

    const startTime = Date.now();
    // Pass through dispatcher for TLS/mTLS support (see dispatchFetch)
    let res = await dispatchFetch(url, {...init, headers});
    const duration = Date.now() - startTime;

    logger.debug({method, url, status: res.status, duration}, '[Auth] Response');

    if (res.status !== 401) {
      this._hasHadSuccess = true;
    }

    // RESILIENCE: If we previously had a successful response and now get a 401,
    // the token likely expired. Retry once after invalidating the cached token.
    // Skip retry on initial 401 to avoid retrying with bad credentials.
    if (res.status === 401 && this._hasHadSuccess) {
      logger.debug('[Auth] Received 401, invalidating token and retrying');
      this.invalidateToken();
      const newToken = await this.getAccessToken();
      headers.set('Authorization', `Bearer ${newToken}`);

      const retryStart = Date.now();
      res = await dispatchFetch(url, {...init, headers});
      const retryDuration = Date.now() - retryStart;

      logger.debug({method, url, status: res.status, duration: retryDuration}, '[Auth] Retry response');
    }

    return res;
  }

  async getAuthorizationHeader(): Promise<string> {
    const token = await this.getAccessToken();
    return `Bearer ${token}`;
  }

  /**
   * Gets the decoded JWT payload
   */
  async getJWT(): Promise<DecodedJWT> {
    const token = await this.getAccessToken();
    return decodeJWT(token);
  }

  /**
   * Gets the full token response including expiration and scopes.
   * Useful for commands that need to display or return token metadata.
   */
  async getTokenResponse(): Promise<AccessTokenResponse> {
    const logger = getLogger();
    this.hydrate();
    const cached = ACCESS_TOKEN_CACHE.get(this.cacheKey);

    if (cached) {
      const now = new Date();
      const requiredScopes = this.config.scopes || [];
      const hasAllScopes = requiredScopes.every((scope) => cached.scopes.includes(scope));

      if (hasAllScopes && now.getTime() <= cached.expires.getTime()) {
        logger.debug('Reusing cached access token');
        return cached;
      }
    }

    // Get new token via implicit flow
    const tokenResponse = await this.implicitFlowLogin();
    ACCESS_TOKEN_CACHE.set(this.cacheKey, tokenResponse);
    this.persistTokens(tokenResponse);
    this.logSignIn(tokenResponse);
    return tokenResponse;
  }

  /**
   * Invalidates the cached token, forcing re-authentication on next request
   */
  invalidateToken(): void {
    ACCESS_TOKEN_CACHE.delete(this.cacheKey);
  }

  /**
   * Gets an access token, using cache if valid.
   * Uses a mutex to prevent concurrent auth flows for the same clientId.
   */
  private async getAccessToken(): Promise<string> {
    const logger = getLogger();
    this.hydrate();
    const clientId = this.config.clientId;
    const key = this.cacheKey;
    const cached = ACCESS_TOKEN_CACHE.get(key);

    logger.trace({clientId, hasCached: !!cached}, '[Auth] Getting access token');

    if (cached) {
      const now = new Date();
      const requiredScopes = this.config.scopes || [];
      const hasAllScopes = requiredScopes.every((scope) => cached.scopes.includes(scope));
      const timeUntilExpiry = cached.expires.getTime() - now.getTime();

      logger.trace(
        {
          cachedScopes: cached.scopes,
          requiredScopes,
          hasAllScopes,
          expiresAt: cached.expires.toISOString(),
          timeUntilExpiryMs: timeUntilExpiry,
        },
        '[Auth] Checking cached token validity',
      );

      if (!hasAllScopes) {
        logger.warn(
          {cachedScopes: cached.scopes, requiredScopes},
          '[Auth] Access token missing scopes; invalidating and re-authenticating',
        );
        ACCESS_TOKEN_CACHE.delete(key);
      } else if (now.getTime() > cached.expires.getTime()) {
        logger.warn(
          {expiresAt: cached.expires.toISOString()},
          '[Auth] Access token expired; invalidating and re-authenticating',
        );
        ACCESS_TOKEN_CACHE.delete(key);
      } else {
        logger.debug({timeUntilExpiryMs: timeUntilExpiry}, '[Auth] Reusing cached access token');
        return cached.accessToken;
      }
    }

    // Check if there's already an auth flow in progress for this clientId
    const pendingAuth = PENDING_AUTH.get(key);
    if (pendingAuth) {
      logger.debug('[Auth] Auth flow already in progress, waiting for it to complete');
      const tokenResponse = await pendingAuth;
      return tokenResponse.accessToken;
    }

    // Start new auth flow and store the promise so concurrent calls can wait
    logger.debug('[Auth] No valid cached token, starting implicit flow login');
    const authPromise = this.implicitFlowLogin();
    PENDING_AUTH.set(key, authPromise);

    try {
      const tokenResponse = await authPromise;
      ACCESS_TOKEN_CACHE.set(key, tokenResponse);
      this.persistTokens(tokenResponse);
      this.logSignIn(tokenResponse);
      logger.debug(
        {expiresAt: tokenResponse.expires.toISOString(), scopes: tokenResponse.scopes},
        '[Auth] New token cached',
      );
      return tokenResponse.accessToken;
    } finally {
      // Clean up pending auth promise
      PENDING_AUTH.delete(key);
    }
  }

  /**
   * Performs an implicit OAuth2 login flow.
   * Opens the user's browser for authentication with Account Manager.
   *
   * NOTE: This method requires a TTY and user intervention; it is interactive.
   * NOTE: Access token is valid for 30 minutes and cannot be renewed.
   */
  private async implicitFlowLogin(): Promise<AccessTokenResponse> {
    const logger = getLogger();

    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'token',
    });

    if (this.config.scopes && this.config.scopes.length > 0) {
      params.append('scope', this.config.scopes.join(' '));
    }

    const authorizeUrl = `https://${this.accountManagerHost}/dwsso/oauth2/authorize?${params.toString()}`;

    logger.debug(
      {
        clientId: this.config.clientId,
        redirectUri: this.redirectUri,
        scopes: this.config.scopes,
        accountManagerHost: this.accountManagerHost,
      },
      '[Auth] Starting implicit OAuth flow',
    );
    logger.trace({authorizeUrl}, '[Auth] Authorization URL');

    // Print URL to console (in case machine has no default browser)
    logger.info({url: authorizeUrl}, `Login URL: ${authorizeUrl}`);
    logger.info('If the URL does not open automatically, copy/paste it into a browser on this machine.');

    return new Promise<AccessTokenResponse>((resolve, reject) => {
      const sockets: Set<Socket> = new Set();
      const startTime = Date.now();
      let settled = false;

      const rejectAndClose = (error: Error) => {
        if (settled) return;
        settled = true;
        server.close(() => reject(error));
        setTimeout(() => {
          for (const socket of sockets) socket.destroy();
        }, 100);
      };

      const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
        const requestUrl = new URL(request.url || '/', `http://localhost:${this.localPort}`);
        const accessToken = requestUrl.searchParams.get('access_token');
        const error = requestUrl.searchParams.get('error');
        const errorDescription = requestUrl.searchParams.get('error_description');

        logger.trace(
          {
            path: requestUrl.pathname,
            hasAccessToken: !!accessToken,
            hasError: !!error,
          },
          '[Auth] Received redirect request',
        );

        if (!accessToken && !error) {
          // Serve HTML page to extract token from URL fragment
          logger.debug('[Auth] Serving token extraction HTML page');
          response.writeHead(200, {'Content-Type': 'text/html'});
          response.write(getOauth2RedirectHTML(this.redirectUri));
          response.end();
        } else if (accessToken) {
          const authDuration = Date.now() - startTime;
          // Successfully received access token
          logger.debug({duration: authDuration}, `[Auth] Got access token response (${authDuration}ms)`);
          logger.info('Successfully authenticated');

          try {
            const jwt = decodeJWT(accessToken);
            logger.trace({jwt: jwt.payload}, '[Auth] Decoded JWT payload');
          } catch {
            logger.debug('[Auth] Error decoding JWT (token may not be a JWT)');
          }

          const expiresIn = parseInt(requestUrl.searchParams.get('expires_in') || '0', 10);
          const now = new Date();
          const expiration = new Date(now.getTime() + expiresIn * 1000);
          const scopes = requestUrl.searchParams.get('scope')?.split(' ') ?? [];

          logger.debug(
            {expiresIn, expiresAt: expiration.toISOString(), scopes},
            `[Auth] Token expires in ${expiresIn}s, scopes: ${scopes.join(' ')}`,
          );

          settled = true;
          resolve({
            accessToken,
            expires: expiration,
            scopes,
          });

          response.writeHead(200, {'Content-Type': 'text/plain'});
          response.write('Authentication successful! You may close this browser window and return to your terminal.');
          response.end();

          // Shutdown server after a short delay
          setTimeout(() => {
            logger.debug('[Auth] Shutting down OAuth redirect server');
            server.close(() => logger.trace('[Auth] OAuth redirect server closed'));
            for (const socket of sockets) {
              socket.destroy();
            }
            logger.trace({socketCount: sockets.size}, '[Auth] Cleaned up sockets');
          }, 100);
        } else if (error) {
          // OAuth error response
          const errorMessage = errorDescription || error;
          logger.error({error, errorDescription}, `[Auth] OAuth error: ${error}`);
          response.writeHead(500, {'Content-Type': 'text/plain'});
          response.write(`Authentication failed: ${errorMessage}`);
          response.end();
          settled = true;
          reject(new Error(`OAuth error: ${errorMessage}`));

          setTimeout(() => {
            server.close();
            for (const socket of sockets) {
              socket.destroy();
            }
          }, 100);
        }
      });

      server.on('connection', (socket) => {
        sockets.add(socket);
        logger.trace({socketCount: sockets.size}, '[Auth] New socket connection');
        socket.on('close', () => {
          sockets.delete(socket);
          logger.trace({socketCount: sockets.size}, '[Auth] Socket closed');
        });
      });

      server.listen(this.localPort, async () => {
        logger.debug({port: this.localPort}, `[Auth] OAuth redirect server listening on port ${this.localPort}`);
        logger.info('Waiting for user to authenticate...');
        // Bind the callback listener before opening the browser so an existing
        // SSO session cannot redirect back to a closed port.
        logger.debug('[Auth] Attempting to open browser');
        try {
          if (this.config.openBrowser) {
            await this.config.openBrowser(authorizeUrl);
          } else {
            await openBrowserDefault(authorizeUrl);
          }
        } catch (error) {
          rejectAndClose(error instanceof Error ? error : new Error(String(error)));
        }
      });

      server.on('error', (err) => {
        logger.error({error: err.message, port: this.localPort}, '[Auth] Failed to start OAuth redirect server');
        const hint =
          'code' in err && (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
            ? ` Port ${this.localPort} is in use; set SFCC_OAUTH_LOCAL_PORT or pass localPort to use a different port.`
            : '';
        if (!settled) {
          settled = true;
          // `cause` keeps the socket error so hosts can branch on `cause.code` (`EADDRINUSE`).
          reject(new Error(`Failed to start OAuth redirect server: ${err.message}.${hint}`, {cause: err}));
        }
      });
    });
  }
}
