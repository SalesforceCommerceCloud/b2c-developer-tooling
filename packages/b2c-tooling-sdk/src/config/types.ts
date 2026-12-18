/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Configuration types for the B2C SDK.
 *
 * This module defines the canonical configuration format and interfaces
 * for the configuration resolution system.
 *
 * @module config/types
 */
import type {ClientAuthMethod} from '../auth/client-credentials.js';
import type {AuthMethod, AuthStrategy, BrowserLogin} from '../auth/types.js';
import type {B2CInstance} from '../instance/index.js';
import type {SafetyLevel} from '../safety/safety-middleware.js';
import type {SafetyRule} from '../safety/types.js';

/**
 * A value that may be synchronous or a Promise.
 *
 * Used in the {@link ConfigSource} interface so that sources can return
 * results either synchronously or asynchronously. The resolver normalizes
 * both forms with `await`.
 */
export type MaybePromise<T> = T | Promise<T>;

/**
 * Configured content library entry. When present in a {@link NormalizedConfig.libraries}
 * array, it identifies a library by ID and optionally marks it as site-private.
 *
 * The simpler `string` form (an ID alone) is equivalent to `{id, siteLibrary: false}`.
 */
export interface LibraryEntry {
  /** Library ID (or site ID for site-private libraries) */
  id: string;
  /** True if this library is site-private (lookup uses the site-library API) */
  siteLibrary?: boolean;
}

/**
 * Normalized B2C configuration with camelCase fields.
 *
 * This is the canonical intermediate format that all configuration sources
 * map to. It provides a consistent interface regardless of the source format
 * (dw.json uses kebab-case, env vars use SCREAMING_SNAKE_CASE, etc.).
 */
export interface NormalizedConfig {
  // Instance fields
  /** B2C instance hostname */
  hostname?: string;
  /** Separate hostname for WebDAV operations (if different from main hostname) */
  webdavHostname?: string;
  /** Code version for deployments */
  codeVersion?: string;

  // Auth fields (Basic)
  /** Username for Basic auth (WebDAV) */
  username?: string;
  /** Password/access-key for Basic auth (WebDAV) */
  password?: string;

  // Auth fields (OAuth)
  /** OAuth client ID */
  clientId?: string;
  /** OAuth client secret */
  clientSecret?: string;
  /** OAuth scopes */
  scopes?: string[];
  /** Allowed authentication methods in priority order */
  authMethods?: AuthMethod[];
  /** Account Manager hostname for OAuth (default: account.demandware.com) */
  accountManagerHost?: string;
  /** How client credentials are sent to Account Manager (default: basic) */
  clientAuthMethod?: ClientAuthMethod;

  // Auth fields (JWT Bearer)
  /** Path to JWT certificate file (cert.pem) for JWT authentication */
  jwtCertPath?: string;
  /** Path to JWT private key file (key.pem) for JWT authentication */
  jwtKeyPath?: string;
  /** Optional passphrase for encrypted JWT private key */
  jwtPassphrase?: string;

  // SLAS Shopper
  /** SLAS client ID for shopper authentication */
  slasClientId?: string;
  /** SLAS client secret for private shopper clients */
  slasClientSecret?: string;
  /** B2C Commerce site/channel ID */
  siteId?: string;

  // SCAPI
  /** SCAPI short code */
  shortCode?: string;
  /** Tenant/Organization ID for SCAPI */
  tenantId?: string;
  /**
   * SCAPI origin override (replaces `https://{shortCode}.api.commercecloud.salesforce.com`).
   * @internal For local SCAPI development; dw.json key `scapi-base-url`.
   */
  scapiBaseUrl?: string;

  // ODS (On-Demand Sandbox)
  /** ODS API hostname */
  sandboxApiHost?: string;
  /** Default ODS realm for sandbox operations */
  realm?: string;

  // MRT fields
  /** MRT project slug */
  mrtProject?: string;
  /** MRT environment name (e.g., staging, production) */
  mrtEnvironment?: string;
  /** MRT API key */
  mrtApiKey?: string;
  /** MRT API origin URL override */
  mrtOrigin?: string;

  // Code upload
  /** Whether to auto-start code upload/sync in IDE extensions */
  autoUpload?: boolean;

  // Cartridges
  /** Cartridge names to include in deploy/watch operations */
  cartridges?: string[];
  /** Cartridge names to leave out of deploy/watch operations, after the include filter */
  excludeCartridges?: string[];
  /** Project-relative directory paths to exclude recursively from import-set source discovery */
  importSetExclude?: string[];
  /**
   * `b2c security scan` settings from dw.json (`security` key): ignored paths
   * and per-rule settings, the same shape as `.b2c-security.json`. Validated
   * when a scan runs.
   */
  security?: {ignore?: string[]; rules?: Record<string, unknown>};
  /** Directory names skipped at any depth when archiving cartridges for deploy (replaces the default list) */
  cartridgeIgnoreDirs?: string[];

  /** Per-archive size limit for code deploy, e.g. `200mb` (bare number is MiB); kept as a string and parsed at use */
  maxArchiveSize?: string;

  // Content
  /** Default content library ID for content export/list commands */
  contentLibrary?: string;

  /** Catalog IDs for WebDAV browsing */
  catalogs?: string[];

  /**
   * Library IDs for WebDAV browsing and the Content Libraries tree.
   *
   * Accepts either a string array (all treated as shared libraries) or an
   * array of {@link LibraryEntry} objects that can mark individual libraries
   * as site-private. Both forms can be mixed in the same array.
   *
   * @example
   *   ["RefArch", { id: "homepage", siteLibrary: true }]
   */
  libraries?: (string | LibraryEntry)[];

  /**
   * JSON dot-paths for asset extraction from component data during
   * content library parsing. Used by `content export` and the VS Code
   * content library browser. Defaults to `['image.path']` when unset.
   */
  assetQuery?: string[];

  // CIP
  /** Optional CIP analytics host override */
  cipHost?: string;

  // Docs
  /**
   * Allowlist of documentation categories to expose from the `docs` search/read
   * surface (CLI `b2c docs`, MCP docs tools). When set, bounds the entire
   * available corpus to these categories; unset means no restriction (full
   * corpus). Category names are validated by `resolveEnabledCategories` in the
   * docs module (unknown names are dropped with a warning).
   *
   * Sourced from `docs-categories` (dw.json), `SFCC_DOCS_CATEGORIES` (env), or
   * `docsCategories` (package.json). A CLI `--topics` / MCP `--docs-topics` flag,
   * when provided, overrides this config value.
   *
   * @example ["script-api", "job-step", "help-admin", "tooling"]
   */
  docsCategories?: string[];

  // SCAPI
  /**
   * Local SCAPI OpenAPI 3 JSON contracts (files, directories or http(s) URLs) for MCP code mode.
   * Each replaces the bundled or live contract for the same API, or adds one.
   * Relative paths resolve from the project directory.
   *
   * Sourced from `scapi-schemas` (dw.json) or `SFCC_SCAPI_SCHEMAS` (env, comma-separated).
   * The MCP `--scapi-schemas` flag, when provided, overrides this config value.
   */
  scapiSchemas?: string[];

  // Metadata
  /** Instance name (from multi-config supporting sources) */
  instanceName?: string;
  /** Starting directory for config file search and project-relative operations */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;

  // TLS/mTLS
  /** Path to PKCS12 certificate file for client mTLS (two-factor auth) */
  certificate?: string;
  /** Passphrase for the certificate */
  certificatePassphrase?: string;
  /**
   * Use the built-in public client for browser sign-in wherever it's accepted
   * (WebDAV, Account Manager, sandbox, SLAS Admin). OCAPI and SCAPI keep using
   * the configured API client's client credentials or JWT.
   */
  defaultClient?: boolean;
  /** Whether to skip SSL/TLS certificate verification (self-signed certs) */
  selfSigned?: boolean;
  /**
   * Skip TLS certificate verification for OCAPI, SCAPI, Account Manager and MRT requests.
   * Internal development aid; dw.json key `selfsigned-api`.
   * @internal
   */
  selfSignedApi?: boolean;

  // API backend
  /** API backend preference for operations that support both OCAPI and SCAPI */
  apiBackend?: 'ocapi' | 'scapi' | 'auto';

  // MRT backend
  /**
   * MRT backend preference for MRT operations that support both the legacy MRT
   * Cloud API and the SCAPI MRT backend. Independent of {@link apiBackend} (MRT
   * is a distinct subsystem). `legacy` = the per-user API-key MRT Cloud API;
   * `scapi` = the OAuth SCAPI MRT backend; `auto` prefers SCAPI when
   * prerequisites are present and falls back to legacy.
   */
  mrtBackend?: 'auto' | 'legacy' | 'scapi';

  // Safety
  /** Safety configuration for this instance */
  safety?: {
    /** Safety level */
    level?: SafetyLevel;
    /** When true, level-blocked operations require confirmation instead of hard-blocking */
    confirm?: boolean;
    /** Ordered safety rules. First matching rule wins. */
    rules?: SafetyRule[];
  };
}

/**
 * Warning codes for configuration resolution.
 */
export type ConfigWarningCode =
  | 'HOSTNAME_MISMATCH'
  | 'CLIENT_ID_MISMATCH'
  | 'SLAS_CLIENT_ID_MISMATCH'
  | 'TENANT_MISMATCH'
  | 'STOREFRONT_HOSTNAME'
  | 'DEPRECATED_FIELD'
  | 'INVALID_SAFETY_CONFIG'
  | 'MISSING_REQUIRED'
  | 'SOURCE_ERROR';

/**
 * A warning generated during configuration resolution.
 */
export interface ConfigWarning {
  /** Warning code for programmatic handling */
  code: ConfigWarningCode;
  /** Human-readable warning message */
  message: string;
  /** Additional details about the warning */
  details?: Record<string, unknown>;
}

/** A dw.json file participating in the effective instance catalog. */
export interface ConfigCatalogFile {
  /** File path. */
  location: string;
  /** Whether this is the primary project file or the shared global file. */
  scope: 'global' | 'primary';
  /** Whether this file supplied the selected instance. */
  selected: boolean;
}

/**
 * Information about a configuration source that participated in resolution.
 */
export interface ConfigSourceInfo {
  /** Human-readable name of the source */
  name: string;
  /** Logical scope of the source when it differs from the primary project configuration. */
  scope?: 'global';
  /** Location of the source (file path, keychain entry, URL, etc.) */
  location?: string;
  /** All fields that this source provided values for */
  fields: (keyof NormalizedConfig)[];
  /** Fields that were not used because a higher priority source already provided them */
  fieldsIgnored?: (keyof NormalizedConfig)[];
  /** dw.json files available to this source for named/default instance selection. */
  instanceCatalog?: ConfigCatalogFile[];
  /**
   * For a value worked out from another field (such as a sandbox hostname from
   * its tenant ID): the field it came from and the source that supplied that
   * field (absent when it came from a flag).
   */
  derivedFrom?: {field: keyof NormalizedConfig; source?: string; location?: string};
}

/**
 * Result of configuration resolution.
 */
export interface ConfigResolutionResult {
  /** The resolved configuration */
  config: NormalizedConfig;
  /** Warnings generated during resolution */
  warnings: ConfigWarning[];
  /** Information about sources that contributed values or instance-catalog context */
  sources: ConfigSourceInfo[];
}

/**
 * Options for configuration resolution.
 */
export interface ResolveConfigOptions {
  /** Explicit instance name, or the name resolved from an earlier source during loading. */
  instance?: string;
  /**
   * Explicit path to config file (defaults to auto-discover). An explicit path
   * is used on its own, without {@link defaultConfigPath}. An empty string
   * selects no dw.json at all.
   */
  configPath?: string;
  /** Global instance-catalog fallback used after a discovered project-local dw.json */
  defaultConfigPath?: string;
  /** Starting directory for config file search */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;
  /** Whether to apply hostname mismatch protection (default: true) */
  hostnameProtection?: boolean;
  /**
   * Whether to apply OAuth clientId mismatch protection (default: true).
   * When the override clientId differs from the base config's clientId, the
   * stored clientSecret is dropped — a secret bound to a different client
   * would silently steer auth into client-credentials with credentials that
   * never validate. Same protection applies to slasClientId / slasClientSecret.
   */
  clientIdProtection?: boolean;
  /**
   * Human-readable origin of each override field (e.g. `.env (SFCC_OAUTH_CLIENT_ID)`, `--client-id`).
   * Used only in mismatch warning messages.
   */
  overrideOrigins?: Partial<Record<keyof NormalizedConfig, string>>;
  /** Cloud origin for ~/.mobify lookup (MRT) */
  cloudOrigin?: string;
  /** Path to custom MRT credentials file (overrides default ~/.mobify) */
  credentialsFile?: string;
  /** Account Manager hostname for OAuth (passed to plugins for host-specific config) */
  accountManagerHost?: string;

  /**
   * Custom sources to add BEFORE default sources (higher priority).
   * These sources can override values from dw.json and ~/.mobify.
   */
  sourcesBefore?: ConfigSource[];

  /**
   * Custom sources to add AFTER default sources (lower priority).
   * These sources fill in gaps left by dw.json and ~/.mobify.
   */
  sourcesAfter?: ConfigSource[];

  /** Replace default sources entirely (instead of appending) */
  replaceDefaultSources?: boolean;
}

/**
 * Result of loading configuration from a source.
 */
export interface ConfigLoadResult {
  /** The loaded configuration */
  config: NormalizedConfig;
  /** Logical scope of the source when it differs from the primary project configuration. */
  scope?: 'global';
  /** dw.json files available for named/default instance selection. */
  instanceCatalog?: ConfigCatalogFile[];
  /** Problems found while loading, such as values that were ignored. */
  warnings?: ConfigWarning[];
  /**
   * Location of the source (for diagnostics).
   * May be a file path, keychain entry, URL, or other identifier.
   */
  location?: string;
}

/**
 * A configuration source that can contribute config values.
 *
 * Implement this interface to create custom configuration sources.
 * Sources are called in order, and later sources can override earlier ones.
 *
 * @example
 * ```typescript
 * import type { ConfigSource, ConfigLoadResult, ResolveConfigOptions } from '@salesforce/b2c-tooling-sdk/config';
 *
 * class MyCustomSource implements ConfigSource {
 *   name = 'my-custom-source';
 *
 *   async load(options: ResolveConfigOptions): Promise<ConfigLoadResult | undefined> {
 *     // Load config from your custom source (sync return values also work)
 *     return { config: { hostname: 'example.com' }, location: '/path/to/config' };
 *   }
 * }
 * ```
 */
export interface ConfigSource {
  /** Human-readable name for diagnostics */
  name: string;

  /**
   * Priority for source ordering. Lower numbers = higher priority.
   *
   * Recommended ranges:
   * - < 0: Before built-in sources (override defaults)
   * - 0: Built-in sources (DwJsonSource, MobifySource)
   * - 1-999: After built-in sources (fill gaps)
   * - 1000: Lowest priority (PackageJsonSource)
   *
   * @default 0
   */
  priority?: number;

  /**
   * Load configuration from this source.
   *
   * @param options - Resolution options
   * @returns Config and location from this source, or undefined if source not available.
   *   May return synchronously or as a Promise.
   */
  load(options: ResolveConfigOptions): MaybePromise<ConfigLoadResult | undefined>;

  // === Instance Management (for dw.json-style sources) ===

  /**
   * List all instances from this source.
   * @param options - Resolution options
   * @returns Array of instance info objects. May return synchronously or as a Promise.
   */
  listInstances?(options?: ResolveConfigOptions): MaybePromise<InstanceInfo[]>;

  /**
   * Create a new instance in this source.
   * @param options - Creation options including name and config
   */
  createInstance?(options: CreateInstanceOptions & ResolveConfigOptions): MaybePromise<void>;

  /**
   * Remove an instance from this source.
   * @param name - Instance name to remove
   * @param options - Resolution options
   */
  removeInstance?(name: string, options?: ResolveConfigOptions): MaybePromise<void>;

  /**
   * Set an instance as active.
   * @param name - Instance name to set as active
   * @param options - Resolution options
   */
  setActiveInstance?(name: string, options?: ResolveConfigOptions): MaybePromise<void>;

  // === Credential Storage (for keychain-style sources) ===

  /**
   * Fields this source can securely store (e.g., ['password', 'clientSecret']).
   */
  credentialFields?: (keyof NormalizedConfig)[];

  /**
   * Store a credential value for an instance.
   * @param instanceName - Instance name
   * @param field - Config field to store
   * @param value - Value to store
   * @param options - Resolution options
   */
  storeCredential?(
    instanceName: string,
    field: keyof NormalizedConfig,
    value: string,
    options?: ResolveConfigOptions,
  ): MaybePromise<void>;

  /**
   * Remove a credential for an instance.
   * @param instanceName - Instance name
   * @param field - Config field to remove
   * @param options - Resolution options
   */
  removeCredential?(
    instanceName: string,
    field: keyof NormalizedConfig,
    options?: ResolveConfigOptions,
  ): MaybePromise<void>;

  // === Field Writes (for `b2c setup set`) ===

  /**
   * Persist field values to the exact entry {@link load} returns for the same
   * options (for example the selected dw.json instance). An `undefined` value
   * removes the field. Implement only for sources the user owns and can edit;
   * throw when the target is ambiguous or a value can't be represented.
   *
   * `b2c setup set` calls this on the source that supplies the field, or for a
   * field nothing sets, on the source that supplied the instance (its
   * `instanceName`, else `hostname`). Sources without this method are treated
   * as read-only, except credential stores, which receive
   * {@link storeCredential} / {@link removeCredential} for their
   * {@link credentialFields}.
   *
   * @param patch - Fields to set, or `undefined` to remove
   * @param options - The options this source was loaded with
   * @returns Where the values were written
   */
  updateConfig?(patch: Partial<NormalizedConfig>, options: ResolveConfigOptions): MaybePromise<ConfigUpdateResult>;
}

/**
 * Where a {@link ConfigSource.updateConfig} call wrote its values.
 */
export interface ConfigUpdateResult {
  /** File or other location that was updated */
  location: string;
  /** Instance entry that was updated, when the source has named entries */
  instance?: string;
}

/**
 * Options for creating OAuth auth strategy.
 */
export interface CreateOAuthOptions {
  /** Allowed OAuth methods (default: client credentials, then PKCE user auth, then deprecated implicit auth) */
  allowedMethods?: AuthMethod[];
  /** Additional OAuth scopes to request beyond those in config */
  scopes?: string[];
  /** Override redirect URI for browser OAuth flows (e.g., for port forwarding in remote environments) */
  redirectUri?: string;
  /** Custom browser opener for browser OAuth flows. Receives the authorization URL and, for PKCE logins, a handle to the pending login. */
  openBrowser?: (url: string, login?: BrowserLogin) => Promise<void>;
}

/** Options for constructing a B2C instance from resolved configuration. */
export interface CreateB2CInstanceOptions extends Pick<CreateOAuthOptions, 'redirectUri' | 'openBrowser'> {
  /**
   * Pre-resolved OAuth strategy, or a lazy factory for one. CLI command bases
   * use the factory form to preserve stored PKCE sessions and avoid prompting
   * unless an OAuth-backed client is actually used.
   */
  oauthStrategy?: AuthStrategy | (() => AuthStrategy);
  /**
   * Let WebDAV fall back to a browser login with the built-in public client
   * when neither Basic auth nor an API client is configured. The resulting user
   * token is authorized by the user's Business Manager permissions, so no
   * access key or WebDAV Client Permissions entry is needed. OCAPI and SCAPI
   * are unaffected. Enable it only for WebDAV-only operations (file transfer,
   * logs, code upload), since the login starts on the first WebDAV request.
   */
  defaultWebDavClient?: boolean;
  /**
   * WebDAV-only fallback strategy (or lazy factory). Takes precedence over
   * {@link defaultWebDavClient}; used by callers that build their own browser
   * login strategy.
   */
  webdavFallbackStrategy?: AuthStrategy | (() => AuthStrategy);
}

/**
 * Information about a configured instance.
 */
export interface InstanceInfo {
  /** Instance name */
  name: string;
  /** B2C instance hostname */
  hostname?: string;
  /** Whether this instance is currently active */
  active?: boolean;
  /** Source name for display */
  source: string;
  /** Location (file path, etc.) */
  location?: string;
}

/**
 * Options for creating an instance.
 */
export interface CreateInstanceOptions {
  /** Instance name */
  name: string;
  /** Configuration values for the instance */
  config: Partial<NormalizedConfig>;
  /** Whether to set as active instance */
  setActive?: boolean;
}

/**
 * Result of configuration resolution with factory methods.
 *
 * Provides both raw configuration values and factory methods for creating
 * B2C SDK objects (B2CInstance, AuthStrategy, MrtClient) based on the
 * resolved configuration. Use the `has*` methods to check availability before
 * calling factory methods, which throw errors if required configuration is missing.
 *
 * @example
 * ```typescript
 * import { resolveConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = resolveConfig({
 *   hostname: process.env.SFCC_SERVER,
 *   clientId: process.env.SFCC_CLIENT_ID,
 * });
 *
 * if (config.hasB2CInstanceConfig()) {
 *   const instance = config.createB2CInstance();
 *   await instance.webdav.propfind('Cartridges');
 * }
 *
 * if (config.hasMrtConfig()) {
 *   const mrtAuth = config.createMrtAuth();
 * }
 * ```
 */
export interface ResolvedB2CConfig {
  /** Raw configuration values */
  readonly values: NormalizedConfig;

  /** Warnings generated during resolution */
  readonly warnings: ConfigWarning[];

  /** Information about sources that contributed values or instance-catalog context */
  readonly sources: ConfigSourceInfo[];

  // Validation methods

  /**
   * Check if B2C instance configuration is available.
   * Requires: hostname
   */
  hasB2CInstanceConfig(): boolean;

  /**
   * Check if MRT configuration is available.
   * Requires: mrtApiKey
   */
  hasMrtConfig(): boolean;

  /**
   * Check if OAuth configuration is available.
   * Requires: clientId
   */
  hasOAuthConfig(): boolean;

  /**
   * Check if Basic auth configuration is available.
   * Requires: username and password
   */
  hasBasicAuthConfig(): boolean;

  // Factory methods

  /**
   * Creates a B2CInstance from the resolved configuration.
   * @param options - OAuth runtime options and optional pre-resolved strategy
   * @throws Error if hostname is not configured
   */
  createB2CInstance(options?: CreateB2CInstanceOptions): B2CInstance;

  /**
   * Creates a Basic auth strategy.
   * @throws Error if username or password is not configured
   */
  createBasicAuth(): AuthStrategy;

  /**
   * Creates an OAuth auth strategy.
   * @param options - OAuth options (allowed methods)
   * @throws Error if clientId is not configured
   */
  createOAuth(options?: CreateOAuthOptions): AuthStrategy;

  /**
   * Creates an MRT auth strategy (API key).
   * @throws Error if mrtApiKey is not configured
   */
  createMrtAuth(): AuthStrategy;

  /**
   * Creates a WebDAV auth strategy.
   * Prefers Basic auth if available, falls back to OAuth.
   * @throws Error if neither Basic auth nor OAuth is configured
   */
  createWebDavAuth(): AuthStrategy;
}
