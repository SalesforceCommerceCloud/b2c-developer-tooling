/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Command, Flags} from '@oclif/core';
import {OAuthCommand} from './oauth-command.js';
import {byPluginName} from './hooks.js';
import {ERROR_CODE} from './base-command.js';
import {loadConfig, extractInstanceFlags} from './config.js';
import type {ResolvedB2CConfig} from '../config/index.js';
import type {B2CInstance} from '../instance/index.js';
import {defaultClientApiMethods} from '../auth/instance-auth.js';
import {findAuthSession, listAuthSessions} from '../auth/session-store.js';
import {getDefaultPublicClientId} from '../defaults.js';
import {createScriptsBackend, WebDavScriptsBackend, type ScriptsBackend} from '../operations/code/index.js';
import {t} from '../i18n/index.js';
import {
  B2CLifecycleRunner,
  createB2COperationContext,
  type B2COperationType,
  type B2COperationContext,
  type B2COperationResult,
  type BeforeB2COperationResult,
  type B2COperationLifecycleHookOptions,
  type B2COperationLifecycleHookResult,
} from './lifecycle.js';
import {BackendDispatcher, type ApiBackendPreference} from '../compat/dispatcher.js';

/**
 * Base command for B2C instance operations.
 * Use this for commands that interact with a specific B2C instance
 * (sites, code upload, jobs, etc.)
 *
 * Environment variables:
 * - SFCC_SERVER: B2C instance hostname
 * - SFCC_WEBDAV_SERVER: Separate WebDAV hostname (optional)
 * - SFCC_CODE_VERSION: Code version
 * - SFCC_USERNAME: Business Manager username for WebDAV Basic auth
 * - SFCC_PASSWORD: WebDAV access key of that Business Manager user
 * - Plus all from OAuthCommand (SFCC_CLIENT_ID, SFCC_CLIENT_SECRET)
 *
 * Provides:
 * - Server/hostname connection flags
 * - Both Basic auth and OAuth support
 * - Unified B2CInstance with typed API clients
 *
 * @example
 * export default class MySiteCommand extends InstanceCommand<typeof MySiteCommand> {
 *   async run(): Promise<void> {
 *     // Single instance for all operations
 *     const { data } = await this.instance.ocapi.GET('/sites', {});
 *     await this.instance.webdav.mkcol('Cartridges/v1');
 *   }
 * }
 */
export abstract class InstanceCommand<T extends typeof Command> extends OAuthCommand<T> {
  static baseFlags = {
    ...OAuthCommand.baseFlags,
    server: Flags.string({
      char: 's',
      description: 'B2C instance hostname',
      env: 'SFCC_SERVER',
      helpGroup: 'INSTANCE',
    }),
    'webdav-server': Flags.string({
      description: 'Separate hostname for WebDAV (cert. hostname, etc)',
      env: 'SFCC_WEBDAV_SERVER',
      helpGroup: 'INSTANCE',
    }),
    'code-version': Flags.string({
      char: 'v',
      description: 'Code version',
      env: 'SFCC_CODE_VERSION',
      helpGroup: 'INSTANCE',
    }),
    username: Flags.string({
      char: 'u',
      description: 'Business Manager username for WebDAV Basic auth',
      env: 'SFCC_USERNAME',
      helpGroup: 'AUTH',
    }),
    password: Flags.string({
      char: 'p',
      description: 'WebDAV access key of the Business Manager user (not the Account Manager password)',
      env: 'SFCC_PASSWORD',
      helpGroup: 'AUTH',
    }),
    certificate: Flags.string({
      description: 'Path to PKCS12 certificate for two-factor auth',
      env: 'SFCC_CERTIFICATE',
      helpGroup: 'AUTH',
    }),
    passphrase: Flags.string({
      description: 'Passphrase for the certificate',
      env: 'SFCC_CERTIFICATE_PASSPHRASE',
      helpGroup: 'AUTH',
    }),
    selfsigned: Flags.boolean({
      description: 'Allow self-signed server certificates',
      env: 'SFCC_SELFSIGNED',
      helpGroup: 'AUTH',
      default: false,
    }),
    verify: Flags.boolean({
      description: 'Verify SSL certificates',
      default: true,
      allowNo: true,
      helpGroup: 'AUTH',
    }),
    'api-backend': Flags.option({
      description: 'API backend for operations (auto detects SCAPI availability)',
      options: ['ocapi', 'scapi', 'auto'] as const,
      env: 'SFCC_API_BACKEND',
      helpGroup: 'INSTANCE',
    })(),
  };

  private _instance?: B2CInstance;

  /** Lifecycle runner for B2C operation hooks */
  protected lifecycleRunner?: B2CLifecycleRunner;

  /**
   * Override init to collect lifecycle providers from plugins.
   */
  public async init(): Promise<void> {
    await super.init();
    await this.collectLifecycleProviders();
  }

  /**
   * Collects lifecycle providers from plugins via the `b2c:operation-lifecycle` hook.
   */
  protected async collectLifecycleProviders(): Promise<void> {
    this.lifecycleRunner = new B2CLifecycleRunner(this.logger);

    const hookOptions: B2COperationLifecycleHookOptions = {
      flags: this.flags as Record<string, unknown>,
    };

    const hookResult = await this.config.runHook('b2c:operation-lifecycle', hookOptions);

    for (const success of byPluginName(hookResult.successes)) {
      const result = success.result as B2COperationLifecycleHookResult | undefined;
      if (!result?.providers?.length) continue;
      this.lifecycleRunner.addProviders(result.providers);
    }

    for (const failure of hookResult.failures) {
      this.logger?.warn(`Plugin ${failure.plugin.name} b2c:operation-lifecycle hook failed: ${failure.error.message}`);
    }

    if (this.lifecycleRunner.size > 0) {
      this.logger?.debug(`Registered ${this.lifecycleRunner.size} lifecycle provider(s)`);
    }
  }

  /**
   * Creates a B2C operation context for lifecycle hooks.
   *
   * @param operationType - Type of B2C operation
   * @param metadata - Operation-specific metadata
   * @returns B2C operation context
   */
  protected createContext(operationType: B2COperationType, metadata: Record<string, unknown>): B2COperationContext {
    return createB2COperationContext(operationType, metadata, this.instance);
  }

  /**
   * Runs beforeOperation hooks for all providers.
   *
   * @param context - B2C operation context
   * @returns Result indicating if operation should be skipped
   */
  protected async runBeforeHooks(context: B2COperationContext): Promise<BeforeB2COperationResult> {
    if (!this.lifecycleRunner) {
      return {};
    }
    return this.lifecycleRunner.runBefore(context);
  }

  /**
   * Runs afterOperation hooks for all providers.
   *
   * @param context - B2C operation context
   * @param result - Operation result
   */
  protected async runAfterHooks(context: B2COperationContext, result: B2COperationResult): Promise<void> {
    if (!this.lifecycleRunner) {
      return;
    }
    await this.lifecycleRunner.runAfter(context, result);
  }

  protected override async loadConfiguration(): Promise<ResolvedB2CConfig> {
    return loadConfig(extractInstanceFlags(this.flags as Record<string, unknown>), this.getBaseConfigOptions());
  }

  /**
   * Creates a per-command {@link BackendDispatcher} for routing operations
   * to SCAPI or OCAPI based on the user's `--api-backend` preference.
   *
   * Domain command bases (e.g., `JobCommand`) typically expose a thinner
   * helper on top of this. SDK consumers don't use the dispatcher — they
   * call SCAPI ops or OCAPI free functions directly.
   *
   * @param domainName - Used in fallback log lines, e.g. `'jobs'`.
   * @param createScapi - Builds the SCAPI ops bundle. Should return
   *   `undefined` when SCAPI is not configured.
   */
  protected createDispatcher<S>(domainName: string, createScapi: () => S | undefined): BackendDispatcher<S> {
    return new BackendDispatcher<S>(this.apiBackendPreference, createScapi, domainName);
  }

  /** Resolved `--api-backend` preference (default `'auto'`). */
  protected get apiBackendPreference(): ApiBackendPreference {
    return this.resolvedConfig.values.apiBackend ?? 'auto';
  }

  /**
   * True iff this instance can reach SCAPI under `auto` mode: shortCode +
   * tenantId are configured AND the auth flow can request the `sfcc.*` scopes
   * each domain needs.
   *
   * Delegates to {@link B2CInstance.scapiClientConfig} so the eligibility rule
   * lives in exactly one place. Only the stateless OAuth flows (client-
   * credentials, JWT Bearer) qualify — they go back to Account Manager per
   * request and can ask for whatever scopes the operation requires. Browser
   * user auth (PKCE or deprecated implicit) remains OCAPI/WebDAV-only because
   * SCAPI Admin APIs do not currently support it. `auto` therefore selects
   * OCAPI for user auth, while explicit `scapi` fails with a clear message.
   */
  protected hasScapiConfig(): boolean {
    if (!this.resolvedConfig.hasB2CInstanceConfig()) {
      return false;
    }
    return this.instance.scapiClientConfig !== undefined;
  }

  /**
   * Legacy dual-backend factory bridge for domains (scripts, users, roles)
   * that have not yet migrated to the dispatcher pattern. Will be removed
   * once those domains move to SCAPI ops + dispatcher branches in CLI.
   *
   * SCAPI coordinates and auth are sourced from the instance
   * ({@link B2CInstance.scapiClientConfig}); the factory honors the instance's
   * `apiBackend` preference. The CLI flag flows into the instance via resolved
   * config, so passing it again here is unnecessary.
   *
   * @deprecated Use {@link createDispatcher} and call SCAPI ops / OCAPI
   * functions directly from CLI commands.
   */
  protected createBackend<T>(
    factory: (config: import('../clients/dual-backend-factory.js').DualBackendConfig) => T,
  ): T {
    return factory({instance: this.instance});
  }

  /**
   * Gets the B2CInstance for this command.
   *
   * The instance is lazily created from the resolved configuration.
   * It provides typed API clients for WebDAV and OCAPI operations.
   *
   * @example
   * // WebDAV operations (uses Basic auth if available)
   * await this.instance.webdav.mkcol('Cartridges/v1');
   *
   * // OCAPI operations (uses OAuth)
   * const { data } = await this.instance.ocapi.GET('/sites', {});
   */
  protected get instance(): B2CInstance {
    if (!this._instance) {
      this.requireServer();
      // Reuse OAuthCommand's resolver instead of reconstructing auth inside
      // B2CInstance. This preserves stored PKCE sessions, refresh tokens,
      // default public clients, and the transitional PKCE→implicit fallback.
      // Keep it lazy so Basic-only WebDAV commands never resolve OAuth.
      this._instance = this.resolvedConfig.createB2CInstance({
        oauthStrategy: () => {
          // OCAPI and SCAPI calls reach this; WebDAV with the built-in client uses its own strategy.
          if (this.useDefaultClient && !this.hasDefaultClientApiCredentials()) {
            throw new Error(this.defaultClientNoApiAccessMessage());
          }
          return this.getOAuthStrategy();
        },
        defaultWebDavClient: this.canUseDefaultWebDavClient(),
      });
    }
    return this._instance;
  }

  /**
   * Whether this command can use WebDAV with a browser login through the
   * built-in public client when neither Basic auth nor an API client is
   * configured. The user's Business Manager permissions then authorize the
   * requests. Override to return `true` in commands whose instance access is
   * WebDAV-only; OCAPI and SCAPI calls never use the built-in client.
   */
  protected supportsDefaultWebDavClient(): boolean {
    return false;
  }

  /**
   * For commands that support the built-in WebDAV client, whether an API
   * client is available for OCAPI and SCAPI. Without a configured client ID,
   * the OAuth resolver only reuses a stored session when it is the only one,
   * and the built-in public client's session has no OCAPI or SCAPI access.
   */
  protected override hasOAuthCredentials(): boolean {
    if (!this.supportsDefaultWebDavClient()) return super.hasOAuthCredentials();
    // The built-in client has no OCAPI or SCAPI access.
    if (this.useDefaultClient) return this.hasDefaultClientApiCredentials();
    if (this.resolvedConfig.hasOAuthConfig()) return true;
    const sessions = listAuthSessions();
    return sessions.length === 1 && sessions[0].clientId !== getDefaultPublicClientId(this.accountManagerHost);
  }

  /**
   * Code-version backend: SCAPI or OCAPI with an API client, otherwise WebDAV,
   * which lists versions and finds the active one but cannot activate.
   */
  protected createScriptsBackend(): ScriptsBackend {
    return this.hasOAuthCredentials()
      ? this.createBackend(createScriptsBackend)
      : new WebDavScriptsBackend(this.instance);
  }

  /**
   * Check if WebDAV credentials are available (Basic, OAuth including implicit,
   * or a browser login with the built-in client for commands that support it).
   */
  protected hasWebDavCredentials(): boolean {
    // Basic auth, or OAuth (client-credentials needs secret, implicit only needs clientId)
    return (
      this.resolvedConfig.hasBasicAuthConfig() ||
      this.resolvedConfig.hasOAuthConfig() ||
      this.useDefaultClient ||
      this.canUseDefaultWebDavClient()
    );
  }

  /** Also honors the instance's dw.json `default-client` setting. */
  protected override get useDefaultClient(): boolean {
    return super.useDefaultClient || this.resolvedConfig?.values.defaultClient === true;
  }

  /**
   * Keeps the configured API client for OCAPI and SCAPI, limited to client
   * credentials and JWT, while WebDAV signs in through the built-in client
   * (see `createInstanceFromConfig`). Client flags on the command line select
   * that API client, so they don't conflict with `--default-client`.
   */
  protected override applyDefaultClient(): void {
    const values = this.resolvedConfig.values;
    values.defaultClient = true;
    values.authMethods = defaultClientApiMethods(values.authMethods);
  }

  /** Whether OCAPI and SCAPI calls have client credentials, JWT, or a stored client-credentials session under `default-client`. */
  private hasDefaultClientApiCredentials(): boolean {
    const {authMethods = [], clientId, clientSecret, jwtCertPath, jwtKeyPath} = this.resolvedConfig.values;
    if (!clientId) return false;
    return authMethods.some(
      (method) =>
        (method === 'client-credentials' &&
          (Boolean(clientSecret) || findAuthSession(clientId)?.flow === 'client-credentials')) ||
        (method === 'jwt' && Boolean(jwtCertPath && jwtKeyPath)),
    );
  }

  private canUseDefaultWebDavClient(): boolean {
    if (!this.supportsDefaultWebDavClient()) return false;
    const authMethods = this.resolvedConfig.values.authMethods;
    return !authMethods || authMethods.includes('user');
  }

  /**
   * Validates that server is configured, errors if not.
   */
  protected requireServer(): void {
    if (!this.resolvedConfig.hasB2CInstanceConfig()) {
      this.error(
        t('error.serverRequired', 'Server is required. Set via --server, SFCC_SERVER env var, or dw.json.') +
          this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }

  /**
   * Validates that code version is configured, errors if not.
   */
  protected requireCodeVersion(): void {
    if (!this.resolvedConfig.values.codeVersion) {
      this.error(
        t(
          'error.codeVersionRequired',
          'Code version is required. Set via --code-version, SFCC_CODE_VERSION env var, or dw.json.',
        ) + this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }

  /**
   * Validates that WebDAV credentials are configured, errors if not.
   */
  protected requireWebDavCredentials(): void {
    if (!this.hasWebDavCredentials()) {
      this.error(
        t(
          'error.webdavCredentialsRequiredShort',
          'WebDAV credentials required. Provide --username/--password or --client-id/--client-secret, or set corresponding SFCC_* env vars.',
        ) + this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }
}
