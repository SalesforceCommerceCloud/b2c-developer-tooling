/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * B2C Instance management.
 *
 * This module provides the {@link B2CInstance} class which represents a connection
 * to a specific B2C Commerce instance. It combines instance configuration with
 * authentication to provide typed API clients.
 *
 * ## Usage
 *
 * ### From configuration (recommended)
 *
 * Use `resolveConfig()` from `@salesforce/b2c-tooling-sdk/config` to load configuration from dw.json and create an instance:
 *
 * ```typescript
 * import { resolveConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = await resolveConfig({
 *   clientId: process.env.SFCC_CLIENT_ID,
 *   clientSecret: process.env.SFCC_CLIENT_SECRET,
 * });
 *
 * const instance = config.createB2CInstance();
 *
 * // Use typed clients
 * await instance.webdav.put('Cartridges/v1/app.zip', content);
 * const { data } = await instance.ocapi.GET('/sites', {});
 * ```
 *
 * ### Direct construction
 *
 * ```typescript
 * const instance = new B2CInstance(
 *   { hostname: 'your-sandbox.demandware.net', codeVersion: 'v1' },
 *   { oauth: { clientId: '...', clientSecret: '...' } }
 * );
 * ```
 *
 * @module instance
 */
import type {AuthConfig, AuthStrategy, AuthMethod, AuthCredentials, UserAuthStrategy} from '../auth/types.js';
import {BasicAuthStrategy} from '../auth/basic.js';
import {resolveAuthStrategy, resolveSystemOAuthStrategy} from '../auth/resolve.js';
import {WebDavClient} from '../clients/webdav.js';
import {describeWebDavUserAccessFailure} from '../clients/webdav-access-hint.js';
import {createOcapiClient, type OcapiClient} from '../clients/ocapi.js';
import type {TlsOptions} from '../clients/tls-dispatcher.js';
import {createWebDavDispatcher} from '../clients/http-transport.js';

/**
 * SCAPI connection coordinates plus an auth strategy able to request the
 * `sfcc.*` scopes each Commerce API operation needs.
 *
 * Returned by {@link B2CInstance.scapiClientConfig} when — and only when — the
 * instance carries both a shortCode and tenantId and is configured with a
 * stateless OAuth flow (client-credentials or JWT Bearer) that can go back to
 * Account Manager per request for arbitrary scopes. This is the single handle
 * every SCAPI client factory consumes, so SCAPI operations need nothing beyond
 * a {@link B2CInstance}.
 */
export interface ScapiClientConfig {
  shortCode: string;
  tenantId: string;
  auth: AuthStrategy;
}

/**
 * Optional runtime dependencies for a {@link B2CInstance}.
 *
 * The OAuth strategy factory lets CLI commands reuse their session-aware auth
 * resolution (including PKCE refresh and the temporary implicit fallback)
 * without eagerly starting browser authentication for Basic-only WebDAV work.
 */
export interface B2CInstanceOptions {
  oauthStrategy?: AuthStrategy | (() => AuthStrategy);
  /**
   * WebDAV-only strategy (or lazy factory) used when neither Basic auth nor an
   * OAuth client is configured, typically a browser login with the built-in
   * public client. OCAPI and SCAPI never use it. Ignored when `authMethods`
   * excludes `user`.
   */
  webdavFallbackStrategy?: AuthStrategy | (() => AuthStrategy);
  /**
   * Strategy (or lazy factory) for SCAPI, for hosts that own credentials.
   * When set, {@link B2CInstance.scapiClientConfig} uses it with the configured
   * `shortCode` and `tenantId` instead of deriving one from `auth.oauth`.
   * The strategy must be able to request `sfcc.*` scopes per call
   * (client credentials or JWT, as returned by `OAuthStrategy`).
   */
  scapiStrategy?: AuthStrategy | (() => AuthStrategy);
  /**
   * Strategy (or lazy factory) for WebDAV, used whatever else is configured
   * (Basic auth, OAuth, `webdavFallbackStrategy`).
   * {@link B2CInstance.webdavUsesUserAuth} reflects it.
   */
  webdavStrategy?: AuthStrategy | (() => AuthStrategy);
}

function resolveStrategy(strategy: AuthStrategy | (() => AuthStrategy)): AuthStrategy {
  return typeof strategy === 'function' ? strategy() : strategy;
}

/**
 * Instance configuration (hostname, code version, etc.)
 */
export interface InstanceConfig {
  /** B2C instance hostname */
  hostname: string;
  /** Code version for deployments */
  codeVersion?: string;
  /** Separate hostname for WebDAV (if different from main hostname) */
  webdavHostname?: string;
  /** TLS options for mTLS/self-signed certificate support */
  tlsOptions?: TlsOptions;
  /**
   * SCAPI short code (e.g. `kv7kzm78`). Required, together with {@link tenantId},
   * to reach the Salesforce Commerce API. Populated from resolved configuration.
   */
  shortCode?: string;
  /**
   * SCAPI tenant/organization ID (e.g. `zzxy_prd`). Required, together with
   * {@link shortCode}, to reach the Salesforce Commerce API.
   */
  tenantId?: string;
  /**
   * Backend preference for operations that support both OCAPI (legacy) and
   * SCAPI. Defaults to `'auto'` when unset. Lets the instance answer "should
   * this operation prefer SCAPI?" without the caller re-reading config.
   */
  apiBackend?: 'ocapi' | 'scapi' | 'auto';
}

/**
 * Represents a connection to a B2C Commerce instance.
 *
 * Provides lazy-loaded, typed API clients for WebDAV and OCAPI operations.
 * Authentication is handled automatically based on the configured credentials.
 *
 * @example
 * // From configuration (recommended)
 * import { resolveConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = await resolveConfig({
 *   clientId: process.env.SFCC_CLIENT_ID,
 *   clientSecret: process.env.SFCC_CLIENT_SECRET,
 * });
 * const instance = config.createB2CInstance();
 *
 * // WebDAV uses Basic auth if available, falls back to OAuth
 * await instance.webdav.mkcol('Cartridges/v1');
 *
 * // OCAPI always uses OAuth
 * const { data } = await instance.ocapi.GET('/sites', {});
 */
export class B2CInstance {
  private _webdav?: WebDavClient;
  private _webdavAuth?: AuthStrategy;
  private _ocapi?: OcapiClient;
  private _oauthStrategy?: AuthStrategy;
  private _scapiStrategy?: AuthStrategy;

  /**
   * Creates a new B2CInstance.
   *
   * @param config - Instance configuration (hostname, code version)
   * @param auth - Authentication configuration
   * @param options - Optional runtime dependencies, including a pre-resolved OAuth strategy
   */
  constructor(
    public readonly config: InstanceConfig,
    public readonly auth: AuthConfig,
    private readonly options: B2CInstanceOptions = {},
  ) {}

  /**
   * The hostname to use for WebDAV operations.
   * Falls back to main hostname if not specified.
   */
  get webdavHostname(): string {
    return this.config.webdavHostname || this.config.hostname;
  }

  /**
   * Backend preference for operations that support both OCAPI and SCAPI.
   * Defaults to `'auto'` when not configured.
   */
  get apiBackend(): 'ocapi' | 'scapi' | 'auto' {
    return this.config.apiBackend ?? 'auto';
  }

  /**
   * SCAPI connection coordinates + a scope-flexible auth strategy, or
   * `undefined` when this instance cannot reach SCAPI under `auto` mode.
   *
   * This is the forward-looking seam for the OCAPI → SCAPI transition: a SCAPI
   * client factory (jobs, sites, scripts, …) needs only a {@link B2CInstance},
   * not a separately-threaded shortCode/tenantId/auth bundle. When OCAPI is
   * eventually removed, the OCAPI accessors disappear and this stays.
   *
   * Returns `undefined` unless **all** of the following hold:
   *   1. `shortCode` and `tenantId` are configured, and
   *   2. a `scapiStrategy` option was given, or the configured OAuth flow is stateless and scope-flexible —
   *      client-credentials (clientId + clientSecret) or JWT Bearer
   *      (clientId + cert/key).
   *
   * Browser user-auth flows (Authorization Code + PKCE and deprecated
   * implicit) are excluded on purpose because SCAPI Admin APIs currently only
   * support system authentication. Fixed-token stored sessions are also
   * excluded because they cannot request the `sfcc.*` scopes SCAPI needs.
   * This is not an `auto`-only restriction —
   * because both consumers (the dual-backend factory and the system-job runner)
   * gate on this getter, even explicit `--api-backend scapi` cannot use SCAPI
   * with implicit/stateful auth; it fails with a clear error naming the flow
   * requirement. SCAPI requires client-credentials or JWT Bearer.
   */
  get scapiClientConfig(): ScapiClientConfig | undefined {
    const {shortCode, tenantId} = this.config;
    if (!shortCode || !tenantId) {
      return undefined;
    }

    const auth = this.buildScapiAuthStrategy();
    if (!auth) {
      return undefined;
    }

    return {shortCode, tenantId, auth};
  }

  /**
   * Whether an API client is available for OCAPI and SCAPI calls (configured
   * OAuth credentials or a caller-provided OAuth strategy). Without one, only
   * WebDAV can be used, with Basic auth or a browser login. A `scapiStrategy`
   * alone counts but covers SCAPI only; set `apiBackend: 'scapi'` so
   * operations don't fall back to OCAPI.
   */
  get hasOAuthCredentials(): boolean {
    return Boolean(this.options.oauthStrategy || this.options.scapiStrategy || this.auth.oauth);
  }

  /**
   * Whether the WebDAV client authenticates as an Account Manager user (browser
   * login) rather than with Basic auth or an API client token. User tokens are
   * authorized by the user's Business Manager permissions. `false` until the
   * {@link webdav} client has been created.
   */
  get webdavUsesUserAuth(): boolean {
    return this._webdavAuth ? isUserAuthStrategy(this._webdavAuth) : false;
  }

  /**
   * WebDAV client for file operations.
   *
   * Uses Basic auth if username/password are configured,
   * otherwise falls back to OAuth.
   *
   * @returns The lazy-initialized WebDAV client for file operations.
   *
   * @example
   * await instance.webdav.mkcol('Cartridges/v1');
   * await instance.webdav.put('Cartridges/v1/app.zip', content);
   * const entries = await instance.webdav.propfind('Cartridges');
   */
  get webdav(): WebDavClient {
    if (!this._webdav) {
      const auth = this.getWebDavAuthStrategy();
      this._webdavAuth = auth;
      this._webdav = new WebDavClient(this.webdavHostname, auth, {
        dispatcher: createWebDavDispatcher(this.config.tlsOptions),
        // The server answers 403 when the user lacks the permission or doesn't exist on the instance.
        authFailureHint: isUserAuthStrategy(auth)
          ? async (path, status) => (status === 403 ? describeUserAccessFailure(auth, path) : undefined)
          : undefined,
      });
    }
    return this._webdav;
  }

  /**
   * OCAPI Data API client.
   *
   * Returns the openapi-fetch client directly with full type safety.
   * Always uses OAuth authentication.
   *
   * @returns The OCAPI Data API client (openapi-fetch Client with full type safety).
   *
   * @example
   * const { data, error } = await instance.ocapi.GET('/sites', {});
   * const { data, error } = await instance.ocapi.PATCH('/code_versions/{code_version_id}', {
   *   params: { path: { code_version_id: 'v1' } },
   *   body: { active: true }
   * });
   */
  get ocapi(): OcapiClient {
    if (!this._ocapi) {
      this._ocapi = createOcapiClient(this.config.hostname, this.getOAuthStrategy());
    }
    return this._ocapi;
  }

  /**
   * Gets credentials for the given request types now rather than on their first
   * request: reuses a cached token, refreshes it, or starts a browser sign-in.
   * Use it to sign in before work that should not stop to ask. `api` is the
   * OCAPI client; SCAPI uses client credentials or JWT and never prompts.
   * Request types without configured authentication are skipped; their first
   * request reports that.
   *
   * @param targets - Request types to authenticate: `webdav`, `api`, or both.
   *
   * @example
   * await instance.authenticate(['webdav', 'api']);
   */
  async authenticate(targets: readonly ('api' | 'webdav')[]): Promise<void> {
    for (const target of new Set(targets)) {
      let strategy: AuthStrategy;
      try {
        strategy = target === 'webdav' ? this.getWebDavClientAuth() : this.getOAuthStrategy();
      } catch {
        continue;
      }
      await strategy.getAuthorizationHeader?.();
    }
  }

  /** The strategy the {@link webdav} client uses, creating the client if needed. */
  private getWebDavClientAuth(): AuthStrategy {
    void this.webdav;
    return this._webdavAuth!;
  }

  /**
   * Gets the auth strategy for WebDAV operations.
   * Uses authMethods to determine priority, defaulting to basic then OAuth methods.
   */
  private getWebDavAuthStrategy(): AuthStrategy {
    if (this.options.webdavStrategy) return resolveStrategy(this.options.webdavStrategy);

    // For WebDAV, default priority is basic first, then OAuth methods
    const webdavMethods = this.auth.authMethods || (['basic', 'client-credentials', 'user'] as AuthMethod[]);

    // If basic auth is allowed and configured, use it directly
    if (webdavMethods.includes('basic') && this.auth.basic) {
      return new BasicAuthStrategy(this.auth.basic.username, this.auth.basic.password);
    }

    // Without a configured API client, a caller-provided WebDAV-only fallback
    // (browser login with the built-in public client) may be used. User tokens
    // are authorized by the user's Business Manager permissions, so no WebDAV
    // Client Permissions entry is needed for the client.
    const fallback = this.options.webdavFallbackStrategy;
    if (!this.auth.oauth && fallback && webdavMethods.includes('user')) {
      return resolveStrategy(fallback);
    }

    // Otherwise try OAuth methods
    return this.getOAuthStrategy();
  }

  /**
   * Gets the OAuth auth strategy based on allowed methods and available credentials.
   * Uses resolveAuthStrategy to automatically select the best OAuth method.
   *
   * @throws Error if no valid OAuth method is available
   */
  private getOAuthStrategy(): AuthStrategy {
    if (this._oauthStrategy) {
      return this._oauthStrategy;
    }

    if (this.options.oauthStrategy) {
      this._oauthStrategy =
        typeof this.options.oauthStrategy === 'function' ? this.options.oauthStrategy() : this.options.oauthStrategy;
      return this._oauthStrategy;
    }

    if (!this.auth.oauth) {
      throw new Error('OAuth credentials required. Provide at least clientId.');
    }

    // Build credentials for resolution
    const credentials: AuthCredentials = {
      clientId: this.auth.oauth.clientId,
      clientSecret: this.auth.oauth.clientSecret,
      scopes: this.auth.oauth.scopes,
      accountManagerHost: this.auth.oauth.accountManagerHost,
      clientAuthMethod: this.auth.oauth.clientAuthMethod,
      redirectUri: this.auth.oauth.redirectUri,
      openBrowser: this.auth.oauth.openBrowser,
      selfSignedApi: this.auth.oauth.selfSignedApi,
    };

    // Filter to OAuth methods while preserving the configured priority. JWT
    // is equivalent to client credentials once it has obtained an AM token,
    // so it must remain eligible for OCAPI and WebDAV OAuth calls as well as
    // SCAPI.
    const oauthMethods = (this.auth.authMethods || (['client-credentials', 'jwt', 'user'] as AuthMethod[])).filter(
      (m): m is 'client-credentials' | 'jwt' | 'user' | 'implicit' =>
        m === 'client-credentials' || m === 'jwt' || m === 'user' || m === 'implicit',
    );

    if (oauthMethods.length === 0) {
      throw new Error('No OAuth methods allowed. Check authMethods configuration.');
    }

    for (const method of oauthMethods) {
      if (method === 'client-credentials' || method === 'jwt') {
        const systemStrategy = this.buildSystemOAuthStrategy(method);
        if (systemStrategy) {
          this._oauthStrategy = systemStrategy;
          return this._oauthStrategy;
        }
        continue;
      }

      if (credentials.clientId) {
        this._oauthStrategy = resolveAuthStrategy(credentials, {allowedMethods: [method]});
        return this._oauthStrategy;
      }
    }

    throw new Error(`No valid OAuth method available. Allowed methods: [${oauthMethods.join(', ')}].`);
  }

  /**
   * Builds the scope-flexible OAuth strategy used for SCAPI, or `undefined`
   * when the configured credentials are not eligible for `auto`-mode SCAPI.
   *
   * Only the stateless flows qualify, because only they can request arbitrary
   * `sfcc.*` scopes from Account Manager per call (via the cascade / additional
   * scopes hooks the SCAPI client factories rely on):
   *   - **client-credentials**: clientId + clientSecret.
   *   - **JWT Bearer**: clientId + cert/key paths.
   *
   * Honors `authMethods` ordering, defaulting to client-credentials before JWT
   * to match the CLI's auth priority. Returns `undefined` for implicit- or
   * basic-only configs.
   */
  private buildScapiAuthStrategy(): AuthStrategy | undefined {
    if (this.options.scapiStrategy) return (this._scapiStrategy ??= resolveStrategy(this.options.scapiStrategy));
    return this.auth.oauth ? resolveSystemOAuthStrategy(this.auth.oauth, this.auth.authMethods) : undefined;
  }

  /** Builds a configured non-interactive OAuth strategy for SCAPI or OCAPI. */
  private buildSystemOAuthStrategy(method: 'client-credentials' | 'jwt'): AuthStrategy | undefined {
    return this.auth.oauth ? resolveSystemOAuthStrategy(this.auth.oauth, [method]) : undefined;
  }
}

function isUserAuthStrategy(auth: AuthStrategy): auth is UserAuthStrategy {
  const method = (auth as Partial<UserAuthStrategy>).authMethod;
  return (method === 'user' || method === 'implicit') && typeof (auth as UserAuthStrategy).getJWT === 'function';
}

/** Names the signed-in user and the Business Manager permission a refused WebDAV path requires. */
async function describeUserAccessFailure(auth: UserAuthStrategy, path: string): Promise<string> {
  let username: string | undefined;
  try {
    const sub = (await auth.getJWT()).payload.sub;
    username = typeof sub === 'string' && sub ? sub : undefined;
  } catch {
    // Name the requirement without the user when the token can't be decoded.
  }
  return describeWebDavUserAccessFailure(path, username);
}

// Re-export types for convenience
export type {AuthConfig};
export type {TlsOptions};
export type {AuthStrategy};
