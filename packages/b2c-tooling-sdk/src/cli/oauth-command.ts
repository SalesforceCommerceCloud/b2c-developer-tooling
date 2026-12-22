/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Command, Flags} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from './base-command.js';
import {loadConfig, extractOAuthFlags, listFromEnv, ALL_AUTH_METHODS} from './config.js';
import type {AuthMethod} from './config.js';
import type {ResolvedB2CConfig} from '../config/index.js';
import type {UserAuthStrategy} from '../auth/types.js';
import {OAuthStrategy} from '../auth/oauth.js';
import {CLIENT_AUTH_METHODS} from '../auth/client-credentials.js';
import {ImplicitOAuthStrategy} from '../auth/oauth-implicit.js';
import {createUserAuthStrategy} from '../auth/oauth-pkce-fallback.js';
import {StatefulOAuthStrategy} from '../auth/stateful-oauth-strategy.js';
import {JwtOAuthStrategy} from '../auth/oauth-jwt.js';
import {
  authSessionMatchesHost,
  findAuthSession,
  isAuthSessionTokenValid,
  listAuthSessions,
} from '../auth/session-store.js';
import {t} from '../i18n/index.js';
import {DEFAULT_ACCOUNT_MANAGER_HOST, getDefaultPublicClientId} from '../defaults.js';
import {normalizeTenantId, toOrganizationId} from '../clients/custom-apis.js';

/**
 * Default OAuth authentication methods array used by getOAuthStrategy.
 * Extracted from getOAuthStrategy() to ensure getDefaultAuthMethods() returns the same array.
 *
 * Priority order:
 * 1. client-credentials (requires clientId + clientSecret)
 * 2. jwt (requires clientId + jwtCertPath + jwtKeyPath)
 * 3. user (requires clientId, browser-based — Authorization Code + PKCE)
 *
 * The legacy 'implicit' flow is no longer in the default chain. Users can
 * still opt into it via `--auth-methods implicit`.
 */
const DEFAULT_OAUTH_AUTH_METHODS: AuthMethod[] = ['client-credentials', 'jwt', 'user'];

/** Client flags that contradict `--default-client` when given on the command line. */
const DEFAULT_CLIENT_CONFLICTS = ['--client-id', '--client-secret', '--jwt-cert', '--jwt-key', '--auth-methods'];

/**
 * Base command for operations requiring OAuth authentication.
 * Use this for platform-level operations like ODS, APIs.
 *
 * Environment variables:
 * - SFCC_CLIENT_ID: OAuth client ID
 * - SFCC_CLIENT_SECRET: OAuth client secret
 *
 * For B2C instance specific operations, use InstanceCommand instead.
 */
export abstract class OAuthCommand<T extends typeof Command> extends BaseCommand<T> {
  // Snapshot of the raw argv taken before oclif parse can mutate `this.argv`.
  // `protected` so subclasses (e.g. MrtCommand) can detect explicitly-typed flags.
  protected readonly _rawArgv: string[];

  constructor(argv: string[], config: ConstructorParameters<typeof Command>[1]) {
    super(argv, config);
    this._rawArgv = [...argv];
  }

  static baseFlags = {
    ...BaseCommand.baseFlags,
    'client-id': Flags.string({
      description: 'Client ID for OAuth',
      env: 'SFCC_CLIENT_ID',
      default: async () => process.env.SFCC_OAUTH_CLIENT_ID || undefined,
      helpGroup: 'AUTH',
    }),
    'client-secret': Flags.string({
      description: 'Client Secret for OAuth',
      env: 'SFCC_CLIENT_SECRET',
      default: async () => process.env.SFCC_OAUTH_CLIENT_SECRET || undefined,
      helpGroup: 'AUTH',
    }),
    'auth-scope': Flags.string({
      description: 'OAuth scopes to request (comma-separated; env: SFCC_OAUTH_SCOPES)',
      default: listFromEnv('SFCC_OAUTH_SCOPES'),
      multiple: true,
      multipleNonGreedy: true,
      delimiter: ',',
      helpGroup: 'AUTH',
    }),
    'short-code': Flags.string({
      description: 'SCAPI short code',
      env: 'SFCC_SHORTCODE',
      default: async () => process.env.SFCC_SHORT_CODE || undefined,
      helpGroup: 'AUTH',
    }),
    'tenant-id': Flags.string({
      description: 'Organization/tenant ID',
      env: 'SFCC_TENANT_ID',
      helpGroup: 'AUTH',
      aliases: ['tenant'],
    }),
    'auth-methods': Flags.string({
      description: 'Allowed auth methods in priority order (comma-separated; env: SFCC_AUTH_METHODS)',
      default: listFromEnv('SFCC_AUTH_METHODS', ALL_AUTH_METHODS),
      multiple: true,
      multipleNonGreedy: true,
      delimiter: ',',
      options: ALL_AUTH_METHODS,
      helpGroup: 'AUTH',
      exclusive: ['user-auth'],
    }),
    'user-auth': Flags.boolean({
      description: 'Use browser-based user authentication (Authorization Code + PKCE flow)',
      default: false,
      exclusive: ['auth-methods'],
      helpGroup: 'AUTH',
    }),
    'default-client': Flags.boolean({
      description:
        'Use browser sign-in with the built-in client where accepted; OCAPI and SCAPI keep the configured client secret or JWT (env: SFCC_DEFAULT_CLIENT)',
      env: 'SFCC_DEFAULT_CLIENT',
      default: false,
      helpGroup: 'AUTH',
    }),
    'account-manager-host': Flags.string({
      description: `Account Manager hostname for OAuth (default: ${DEFAULT_ACCOUNT_MANAGER_HOST})`,
      env: 'SFCC_ACCOUNT_MANAGER_HOST',
      default: async () => process.env.SFCC_LOGIN_URL || undefined,
      helpGroup: 'AUTH',
    }),
    'client-auth-method': Flags.option({
      description: 'How the client ID and secret are sent to Account Manager (default: basic)',
      options: CLIENT_AUTH_METHODS,
      env: 'SFCC_CLIENT_AUTH_METHOD',
      helpGroup: 'AUTH',
    })(),
    'jwt-cert': Flags.string({
      description: 'Path to JWT certificate file (cert.pem) for JWT Bearer authentication',
      env: 'SFCC_JWT_CERT',
      helpGroup: 'AUTH',
    }),
    'jwt-key': Flags.string({
      description: 'Path to JWT private key file (key.pem) for JWT Bearer authentication',
      env: 'SFCC_JWT_KEY',
      helpGroup: 'AUTH',
    }),
    'jwt-passphrase': Flags.string({
      description: 'Passphrase for encrypted JWT private key',
      env: 'SFCC_JWT_PASSPHRASE',
      helpGroup: 'AUTH',
    }),
    // Internal: skip TLS verification for OCAPI, SCAPI, Account Manager and MRT requests
    'selfsigned-api': Flags.boolean({
      description: 'Allow self-signed or mismatched certificates for OCAPI, SCAPI, Account Manager and MRT requests',
      env: 'SFCC_SELFSIGNED_API',
      hidden: true,
    }),
  };

  /** Whether `--default-client` (or SFCC_DEFAULT_CLIENT) is set. */
  protected get defaultClientFlag(): boolean {
    return (this.flags as Record<string, unknown> | undefined)?.['default-client'] === true;
  }

  /**
   * Whether browser sign-in uses the built-in client: `--default-client`, SFCC_DEFAULT_CLIENT,
   * or dw.json `default-client` (unless a client given on the command line overrides it).
   */
  protected get useDefaultClient(): boolean {
    return this.defaultClientFlag || this.resolvedConfig?.values.defaultClient === true;
  }

  public override async init(): Promise<void> {
    await super.init();
    if (this.useDefaultClient) this.applyDefaultClient();
  }

  protected override async loadConfiguration(): Promise<ResolvedB2CConfig> {
    return loadConfig(extractOAuthFlags(this.flags as Record<string, unknown>), this.getBaseConfigOptions());
  }

  /**
   * Gets the configured Account Manager host.
   */
  protected get accountManagerHost(): string {
    return this.resolvedConfig.values.accountManagerHost ?? DEFAULT_ACCOUNT_MANAGER_HOST;
  }

  /**
   * Gets the default authentication methods in priority order.
   * This method is used by getOAuthStrategy() when no auth methods are specified in config.
   * Subclasses can override this to change the default priority — for example,
   * commands that talk to endpoints requiring a real user identity should
   * return `['user']` so that user-auth is preferred when the user has
   * not explicitly chosen an auth method.
   *
   * Explicit user input via `--auth-methods`, `--client-secret`, `--jwt-cert`,
   * etc. always wins over the default; this method only changes what happens
   * when the user has not specified anything.
   *
   * @returns Array of auth methods in priority order (first is highest priority)
   */
  protected getDefaultAuthMethods(): AuthMethod[] {
    return DEFAULT_OAUTH_AUTH_METHODS;
  }

  /**
   * Returns a default client ID for browser OAuth flows when no client ID is configured.
   * Returns undefined by default. Subclasses (AmCommand, OdsCommand, etc.) override this
   * to return the appropriate PKCE or legacy implicit public client for platform-level commands.
   */
  protected getDefaultClientId(_method: 'user' | 'implicit' = 'user'): string | undefined {
    return undefined;
  }

  /**
   * Gets an OAuth auth strategy based on allowed auth methods and available credentials.
   *
   * Iterates through allowed methods (in priority order) and returns the first
   * strategy for which the required credentials are available.
   *
   * Browser flows fall back to their method-specific getDefaultClientId()
   * value when no client ID is explicitly configured.
   *
   * @returns An OAuth strategy instance ({@link OAuthStrategy}, {@link JwtOAuthStrategy}, {@link ImplicitOAuthStrategy}, or {@link StatefulOAuthStrategy}) based on configured credentials and allowed authentication methods.
   * @throws Error if no allowed method has the required credentials configured
   */
  protected getOAuthStrategy():
    | OAuthStrategy
    | JwtOAuthStrategy
    | ImplicitOAuthStrategy
    | StatefulOAuthStrategy
    | UserAuthStrategy {
    if (this.useDefaultClient && !this.acceptsDefaultClient() && !this.hasDefaultClientApiCredentials()) {
      this.error(this.defaultClientNoApiAccessMessage(), {code: ERROR_CODE.VALIDATION});
    }
    const config = this.resolvedConfig.values;
    const accountManagerHost = this.accountManagerHost;
    const requiredScopes = config.scopes ?? [];

    const explicitAuthFlags = this.detectExplicitAuthFlags();
    // Only a client ID resolved from user configuration constrains stateful auth.
    // getDefaultClientId() is a stateless fallback and must not prevent an
    // otherwise valid stored session from being reused.
    const configuredClientId = config.clientId;
    // --default-client never reuses another client's stored session.
    // Sessions issued by another Account Manager host are never reused: their
    // tokens must not be sent to a host that did not issue them.
    const unconfiguredSessions =
      configuredClientId || this.useDefaultClient
        ? []
        : listAuthSessions().filter((session) => authSessionMatchesHost(session, accountManagerHost));
    // The new multi-session store is safe to reuse without a configured client
    // only when the choice is unambiguous. The pre-PKCE auth-session.json file
    // is never loaded, so an upgrade still requires the requested re-login.
    const unambiguousStoredSession =
      explicitAuthFlags.length === 0 && unconfiguredSessions.length === 1 ? unconfiguredSessions[0] : null;

    // Stored `client-credentials` sessions (from `auth client`) are reusable
    // until expiry. PKCE / implicit sessions are handled inside their flow
    // strategies (which hydrate from the store and refresh themselves), so we
    // only need a special gate for client-credentials here.
    const storedSession = configuredClientId
      ? findAuthSession(configuredClientId, accountManagerHost)
      : unambiguousStoredSession;
    if (storedSession?.flow === 'client-credentials') {
      const isValid = isAuthSessionTokenValid(storedSession, requiredScopes, undefined, configuredClientId);
      if (isValid && explicitAuthFlags.length === 0) {
        this.logger.debug('[Auth] Using stored client-credentials session');
        return new StatefulOAuthStrategy(storedSession, {
          accountManagerHost,
          scopes: requiredScopes,
          selfSignedApi: config.selfSignedApi,
        });
      }
      if (isValid && explicitAuthFlags.length > 0) {
        this.warn(
          t(
            'warning.statefulTokenOverridden',
            '[StatefulAuth] Valid token found in stored session. ' +
              `However, switching to stateless auth due to presence of ${explicitAuthFlags.join(', ')}. ` +
              'Remove these flags to use the stored session.',
          ),
        );
      } else if (!isValid) {
        this.warn(
          t(
            'warning.statefulTokenExpiredNoRenew',
            '[StatefulAuth] Stored client-credentials access token is expired. ' +
              'Run `b2c auth client --client-id <id> --client-secret <secret>` to re-authenticate. ' +
              'Falling back to stateless auth.',
          ),
        );
      }
    }

    // Fall back to stateless auth
    const allowedMethods = config.authMethods || this.getDefaultAuthMethods();
    for (const method of allowedMethods) {
      switch (method) {
        case 'client-credentials':
          if (config.clientId && config.clientSecret) {
            return new OAuthStrategy({
              clientId: config.clientId,
              clientSecret: config.clientSecret,
              scopes: config.scopes,
              accountManagerHost,
              clientAuthMethod: config.clientAuthMethod,
              selfSignedApi: config.selfSignedApi,
            });
          }
          break;

        case 'jwt':
          // JWT Bearer authentication - requires client ID and cert/key pair
          if (config.clientId && config.jwtCertPath && config.jwtKeyPath) {
            try {
              this.logger.debug('[Auth] Using JWT Bearer authentication');
              return new JwtOAuthStrategy({
                clientId: config.clientId,
                certPath: config.jwtCertPath,
                keyPath: config.jwtKeyPath,
                passphrase: config.jwtPassphrase,
                accountManagerHost,
                scopes: config.scopes,
                selfSignedApi: config.selfSignedApi,
              });
            } catch (error) {
              // JWT config is present but invalid (corrupted files, wrong passphrase, etc.)
              // Log warning and fall through to next auth method
              const message = error instanceof Error ? error.message : String(error);
              this.logger.warn(
                `[Auth] JWT authentication configured but invalid: ${message}. Trying next auth method.`,
              );
            }
          }
          break;

        case 'user': {
          // --default-client always means the built-in client for the Account Manager host.
          const defaultClientId = this.useDefaultClient
            ? getDefaultPublicClientId(accountManagerHost)
            : this.getDefaultClientId('user');
          const storedPkceClientId = storedSession?.flow === 'pkce' ? storedSession.clientId : undefined;
          const effectiveClientId = config.clientId ?? storedPkceClientId ?? defaultClientId;
          if (effectiveClientId) {
            if (!config.clientId && !storedPkceClientId && defaultClientId) {
              this.logger.debug('Using default B2C CLI public client for user authentication');
            }
            // PKCE with an automatic, WARN-logged fallback to the implicit flow
            // for clients not yet registered for PKCE (see oauth-pkce-fallback).
            return createUserAuthStrategy({
              clientId: effectiveClientId,
              scopes: config.scopes,
              accountManagerHost,
              selfSignedApi: config.selfSignedApi,
            });
          }
          break;
        }

        case 'implicit': {
          const defaultClientId = this.getDefaultClientId('implicit');
          const storedImplicitClientId = storedSession?.flow === 'implicit' ? storedSession.clientId : undefined;
          const effectiveClientId = config.clientId ?? storedImplicitClientId ?? defaultClientId;
          if (effectiveClientId) {
            if (!config.clientId && !storedImplicitClientId && defaultClientId) {
              this.logger.debug('Using default B2C CLI public client for authentication');
            }
            this.warn(
              t(
                'warning.implicitFlowDeprecated',
                'The OAuth implicit flow is deprecated. Create a new public OAuth client in Account Manager ' +
                  'and use Authorization Code + PKCE (`--user-auth`) instead. ' +
                  'See https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/authentication.html#implicit-flow-deprecation',
              ),
            );
            return new ImplicitOAuthStrategy({
              clientId: effectiveClientId,
              scopes: config.scopes,
              accountManagerHost,
              selfSignedApi: config.selfSignedApi,
            });
          }
          break;
        }

        // 'basic' and 'api-key' are not applicable for OAuth strategies
        // They would be handled by different command bases (e.g., InstanceCommand, MRTCommand)
      }
    }

    // Build helpful error message based on what methods were allowed
    const methodsStr = allowedMethods.join(', ');
    throw new Error(
      t(
        'error.noValidAuthMethod',
        `No valid auth method available. Allowed methods: [${methodsStr}]. ` +
          `Ensure required credentials are configured for at least one method.`,
      ),
    );
  }

  /**
   * Whether this command's API accepts tokens from the built-in client, so `default-client`
   * signs it in with that client (Account Manager, sandbox, and SLAS Admin commands).
   * OCAPI and SCAPI don't accept them yet.
   */
  protected acceptsDefaultClient(): boolean {
    return this.getDefaultClientId('user') !== undefined;
  }

  /**
   * Applies `default-client`. For APIs that accept the built-in client, drops the configured
   * OAuth client (from any source, including env vars and dw.json) and selects browser sign-in
   * with the built-in client; client flags on the command line contradict `--default-client`
   * and override dw.json `default-client`. For other APIs, keeps the configured client's
   * client credentials and JWT; instance commands sign WebDAV in with the built-in client
   * (see `createInstanceFromConfig`).
   */
  protected applyDefaultClient(): void {
    const values = this.resolvedConfig.values;
    if (!this.acceptsDefaultClient()) {
      values.defaultClient = true;
      values.authMethods = (values.authMethods ?? this.getDefaultAuthMethods()).filter(
        (method) => method !== 'user' && method !== 'implicit',
      );
      return;
    }
    const conflict = DEFAULT_CLIENT_CONFLICTS.find((flag) =>
      this._rawArgv.some((arg) => arg === flag || arg.startsWith(`${flag}=`)),
    );
    if (conflict && !this.defaultClientFlag) {
      values.defaultClient = false;
      return;
    }
    if (conflict) {
      this.error(
        t('error.defaultClientConflict', '{{flag}} cannot also be provided when using --default-client', {
          flag: conflict,
        }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    values.defaultClient = true;
    delete values.clientId;
    delete values.clientSecret;
    delete values.clientAuthMethod;
    delete values.jwtCertPath;
    delete values.jwtKeyPath;
    delete values.jwtPassphrase;
    values.authMethods = ['user'];
  }

  /**
   * Detects explicit CLI flags that indicate intent to use stateless auth.
   * Only flags that mandate a specific auth flow are considered:
   * - --client-secret: indicates client-credentials flow
   * - --jwt-cert / --jwt-key: indicates JWT Bearer flow
   * - --user-auth: indicates browser-based PKCE flow
   * - --auth-methods: explicit auth method selection
   *
   * Contextual flags (--client-id, --auth-scope, --short-code, --tenant-id,
   * --account-manager-host) are NOT included because they are handled by
   * isAuthSessionTokenValid (clientId/scope matching) or don't affect auth flow.
   */
  private detectExplicitAuthFlags(): string[] {
    const rawArgs = this._rawArgv;
    const statelessFlags = ['--client-secret', '--jwt-cert', '--jwt-key', '--user-auth', '--auth-methods'];
    return statelessFlags.filter((flag) => rawArgs.some((arg) => arg === flag || arg.startsWith(`${flag}=`)));
  }

  /**
   * Check if OAuth credentials are available.
   * Returns true if clientId is configured (with or without clientSecret),
   * or if a default client ID is available for browser flows.
   */
  protected hasOAuthCredentials(): boolean {
    if (this.useDefaultClient) return this.acceptsDefaultClient() || this.hasDefaultClientApiCredentials();
    if (this.resolvedConfig.hasOAuthConfig() || this.getDefaultClientId() !== undefined) return true;
    const clientId = this.resolvedConfig.values.clientId;
    const host = this.accountManagerHost;
    return clientId
      ? findAuthSession(clientId, host) !== null
      : listAuthSessions().some((session) => authSessionMatchesHost(session, host));
  }

  /**
   * Check if full OAuth credentials (client credentials flow) are available.
   * Returns true only if both clientId and clientSecret are configured.
   */
  protected hasFullOAuthCredentials(): boolean {
    const config = this.resolvedConfig.values;
    return Boolean(config.clientId && config.clientSecret);
  }

  /**
   * Under `default-client`, whether OCAPI and SCAPI calls have the configured client's
   * client credentials, JWT, or a stored client-credentials session.
   */
  protected hasDefaultClientApiCredentials(): boolean {
    const {authMethods = [], clientId, clientSecret, jwtCertPath, jwtKeyPath} = this.resolvedConfig.values;
    if (!clientId) return false;
    return authMethods.some(
      (method) =>
        (method === 'client-credentials' &&
          (Boolean(clientSecret) ||
            findAuthSession(clientId, this.accountManagerHost)?.flow === 'client-credentials')) ||
        (method === 'jwt' && Boolean(jwtCertPath && jwtKeyPath)),
    );
  }

  /** Error message for OCAPI or SCAPI calls under `default-client` without client credentials or JWT. */
  protected defaultClientNoApiAccessMessage(): string {
    return t(
      'error.defaultClientNoApiAccess',
      "This command calls APIs (OCAPI, SCAPI, or CIP) that the built-in client used by default-client can't access. Configure an API client with a client secret or JWT for these calls, or run without default-client.",
    );
  }

  /**
   * Validates that OAuth credentials are configured, errors if not.
   * Only clientId is required (browser flows can be used without clientSecret).
   */
  protected requireOAuthCredentials(): void {
    if (!this.hasOAuthCredentials()) {
      if (this.useDefaultClient) {
        this.error(this.defaultClientNoApiAccessMessage(), {code: ERROR_CODE.VALIDATION});
      }
      this.error(
        t('error.oauthClientIdRequired', 'OAuth client ID required. Provide --client-id or set SFCC_CLIENT_ID.') +
          this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }

  /**
   * Get the tenant ID from resolved config, throwing if not available.
   * @throws Error if tenant ID is not provided through any source
   */
  protected requireTenantId(): string {
    const tenantId = this.resolvedConfig.values.tenantId;

    if (!tenantId) {
      this.error(
        t(
          'error.tenantIdRequired',
          'tenant-id is required. Provide via --tenant-id flag, SFCC_TENANT_ID env var, or tenant-id in dw.json.',
        ) + this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    return normalizeTenantId(tenantId);
  }

  /**
   * Organization ID (`f_ecom_*`) for API path parameters from the resolved tenant.
   */
  protected getOrganizationId(): string {
    return toOrganizationId(this.requireTenantId());
  }
}
