/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Configuration mapping utilities.
 *
 * This module provides the single source of truth for mapping between
 * different configuration formats (dw.json, normalized config, etc.).
 *
 * @module config/mapping
 */
import type {AuthConfig, AuthMethod, AuthStrategy} from '../auth/types.js';
import {defaultClientApiMethods} from '../auth/instance-auth.js';
import {createUserAuthStrategy} from '../auth/oauth-pkce-fallback.js';
import {getDefaultPublicClientId} from '../defaults.js';
import {B2CInstance, type InstanceConfig} from '../instance/index.js';
import {parseSafetyLevelString} from '../safety/safety-middleware.js';
import {normalizeSafetyRule} from '../safety/types.js';
import type {SafetyRule} from '../safety/types.js';
import type {DwJsonConfig} from './dw-json.js';
import type {CreateB2CInstanceOptions, LibraryEntry, NormalizedConfig, ConfigWarning} from './types.js';

/**
 * Normalizes a URL origin string by ensuring it has an `https://` protocol prefix.
 * Accepts both bare hostnames (`cloud.mobify.com`) and full URLs (`https://cloud.mobify.com`).
 * Strips trailing slashes for consistency.
 *
 * @param origin - A hostname or URL origin string
 * @returns The origin with `https://` protocol, or undefined if input is undefined
 */
export function normalizeOriginUrl(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  let normalized = origin;
  if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
    normalized = `https://${normalized}`;
  }
  // Strip trailing slash for consistency
  return normalized.replace(/\/+$/, '');
}

/**
 * Normalizes a {@link NormalizedConfig.libraries} value to an array of
 * {@link LibraryEntry} objects. Bare strings are treated as
 * `{id, siteLibrary: false}`. Returns an empty array when input is undefined.
 */
export function resolveLibraryEntries(libraries: (string | LibraryEntry)[] | undefined): LibraryEntry[] {
  if (!libraries) return [];
  return libraries.map((entry) =>
    typeof entry === 'string' ? {id: entry, siteLibrary: false} : {siteLibrary: false, ...entry},
  );
}

/**
 * Converts a kebab-case string to camelCase.
 *
 * @param str - The kebab-case string to convert
 * @returns The camelCase equivalent
 *
 * @example
 * ```typescript
 * kebabToCamelCase('code-version'); // 'codeVersion'
 * kebabToCamelCase('client-id');    // 'clientId'
 * kebabToCamelCase('hostname');     // 'hostname' (no change)
 * ```
 */
export function kebabToCamelCase(str: string): string {
  return str.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase());
}

/**
 * Legacy/non-standard aliases that cannot be derived by kebab→camel conversion.
 * Maps alias → canonical camelCase field name.
 */
export const CONFIG_KEY_ALIASES: Record<string, string> = {
  server: 'hostname',
  'scapi-shortcode': 'shortCode',
  'webdav-server': 'webdavHostname',
  'secure-server': 'webdavHostname',
  secureHostname: 'webdavHostname',
  passphrase: 'certificatePassphrase',
  cartridgesPath: 'cartridges',
  cloudOrigin: 'mrtOrigin',
  selfsigned: 'selfSigned',
  'selfsigned-api': 'selfSignedApi',
  'oauth-scopes': 'oauthScopes',
  'auth-methods': 'authMethods',
  'client-auth-method': 'clientAuthMethod',
  'cip-host': 'cipHost',
  'api-backend': 'apiBackend',
  'mrt-backend': 'mrtBackend',
};

/**
 * Normalizes config keys to canonical camelCase form.
 *
 * Resolution order for each key:
 * 1. Check CONFIG_KEY_ALIASES for legacy/non-standard names
 * 2. Fall back to kebab→camelCase conversion
 * 3. First value wins when multiple keys resolve to the same canonical name
 *
 * @param raw - The raw config object with potentially mixed key formats
 * @returns A new object with all keys in canonical camelCase
 *
 * @example
 * ```typescript
 * normalizeConfigKeys({ 'client-id': 'abc', 'code-version': 'v1' });
 * // { clientId: 'abc', codeVersion: 'v1' }
 *
 * normalizeConfigKeys({ server: 'example.com', hostname: 'other.com' });
 * // { hostname: 'example.com' } (first value wins)
 * ```
 */
export function normalizeConfigKeys(raw: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const canonical = CONFIG_KEY_ALIASES[key] ?? kebabToCamelCase(key);
    if (!(canonical in result)) {
      result[canonical] = value;
    }
  }
  return result;
}

/**
 * Parses a cartridges value that may be a colon-separated string,
 * comma-separated string, or already an array.
 */
function parseCartridges(value: string | string[] | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.length > 0 ? value : undefined;
  const items = value
    .split(/[,:]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

/**
 * Maps dw.json fields to normalized config format.
 *
 * This is the SINGLE place where dw.json field mapping happens.
 * Keys are already normalized to camelCase by normalizeConfigKeys() in loadDwJson(),
 * so this function only handles genuine renames (e.g., `name` → `instanceName`,
 * `oauthScopes` → `scopes`).
 *
 * @param json - The normalized dw.json config (camelCase keys)
 * @returns Normalized configuration
 *
 * @example
 * ```typescript
 * import { mapDwJsonToNormalizedConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const dwJson = { hostname: 'example.com', codeVersion: 'v1' };
 * const config = mapDwJsonToNormalizedConfig(dwJson);
 * // { hostname: 'example.com', codeVersion: 'v1' }
 * ```
 */
export function mapDwJsonToNormalizedConfig(json: DwJsonConfig): NormalizedConfig {
  // `user-auth: true` is shorthand for `"auth-methods": ["user"]`. Setting
  // both in the same dw.json is ambiguous; reject it the same way the CLI
  // rejects passing `--user-auth` together with `--auth-methods`.
  if (json.userAuth !== undefined && json.authMethods !== undefined) {
    throw new Error(
      'dw.json: `user-auth` and `auth-methods` are mutually exclusive. ' +
        '`user-auth: true` is shorthand for `"auth-methods": ["user"]` — set one or the other.',
    );
  }
  const authMethods: AuthMethod[] | undefined = json.userAuth === true ? ['user'] : json.authMethods;

  return {
    hostname: json.hostname,
    webdavHostname: json.webdavHostname,
    codeVersion: json.codeVersion,
    username: json.username,
    password: json.password,
    clientId: json.clientId,
    clientSecret: json.clientSecret,
    scopes: json.oauthScopes,
    slasClientId: json.slasClientId,
    slasClientSecret: json.slasClientSecret,
    siteId: json.siteId,
    shortCode: json.shortCode,
    tenantId: json.tenantId,
    scapiBaseUrl: json.scapiBaseUrl,
    sandboxApiHost: json.sandboxApiHost,
    realm: json.realm,
    autoUpload: json.autoUpload,
    cartridges: parseCartridges(json.cartridges),
    excludeCartridges: parseCartridges(json.excludeCartridges),
    importSetExclude: json.importSetExclude,
    security: json.security,
    cartridgeIgnoreDirs: json.cartridgeIgnoreDirs,
    maxArchiveSize: json.maxArchiveSize === undefined ? undefined : String(json.maxArchiveSize),
    contentLibrary: json.contentLibrary,
    catalogs: json.catalogs,
    libraries: json.libraries,
    assetQuery: json.assetQuery,
    cipHost: json.cipHost,
    docsCategories: json.docsCategories,
    scapiSchemas: json.scapiSchemas,
    instanceName: json.name,
    authMethods,
    defaultClient: json.defaultClient,
    accountManagerHost: json.accountManagerHost,
    clientAuthMethod: json.clientAuthMethod,
    mrtProject: json.mrtProject,
    mrtEnvironment: json.mrtEnvironment,
    mrtApiKey: json.mrtApiKey,
    mrtOrigin: json.mrtOrigin,
    // TLS/mTLS options
    certificate: json.certificate,
    certificatePassphrase: json.certificatePassphrase,
    selfSigned: json.selfSigned,
    selfSignedApi: json.selfSignedApi,
    // API backend
    apiBackend: json.apiBackend,
    // MRT backend
    mrtBackend: json.mrtBackend,
    // JWT Bearer auth options
    jwtCertPath: json.jwtCertPath,
    jwtKeyPath: json.jwtKeyPath,
    jwtPassphrase: json.jwtPassphrase,
    // Safety
    safety: mapDwJsonSafety(json.safety),
  };
}

/**
 * Reports `safety` values in a dw.json entry that {@link mapDwJsonToNormalizedConfig}
 * ignores: an unrecognized level, or rules that fail validation. Ignored values
 * leave the instance without the policy the user meant to set.
 *
 * @param safety - The raw `safety` object from a dw.json entry
 * @param location - The file it came from, for the message
 * @returns One warning per ignored value
 */
export function getDwJsonSafetyWarnings(safety: DwJsonConfig['safety'], location?: string): ConfigWarning[] {
  if (!safety) return [];
  const where = location ? ` in ${location}` : '';
  const warnings: ConfigWarning[] = [];
  if (safety.level !== undefined && parseSafetyLevelString(safety.level) === undefined) {
    warnings.push({
      code: 'INVALID_SAFETY_CONFIG',
      message: `Safety level "${safety.level}"${where} is not valid and was ignored. Use NONE, NO_DELETE, NO_UPDATE, or READ_ONLY.`,
      details: {field: 'safety.level', value: safety.level, ...(location ? {location} : {})},
    });
  }
  if (safety.confirm !== undefined && typeof safety.confirm !== 'boolean') {
    warnings.push({
      code: 'INVALID_SAFETY_CONFIG',
      message: `Safety confirm value ${JSON.stringify(safety.confirm)}${where} is not valid and was ignored. Use true or false.`,
      details: {field: 'safety.confirm', value: safety.confirm, ...(location ? {location} : {})},
    });
  }
  for (const [index, rule] of (safety.rules ?? []).entries()) {
    if (normalizeSafetyRule(rule) !== undefined) continue;
    warnings.push({
      code: 'INVALID_SAFETY_CONFIG',
      message: `Safety rule ${index + 1}${where} is not valid and was ignored. Each rule needs a valid action (allow, block, or confirm) and matchers of the right type.`,
      details: {field: `safety.rules[${index}]`, rule, ...(location ? {location} : {})},
    });
  }
  return warnings;
}

/**
 * Maps and validates safety config from dw.json to normalized format.
 */
function mapDwJsonSafety(safety: DwJsonConfig['safety']): NormalizedConfig['safety'] {
  if (!safety) return undefined;

  const level = parseSafetyLevelString(safety.level);
  const rules: SafetyRule[] | undefined = safety.rules
    ?.map((r) => normalizeSafetyRule(r))
    .filter((r): r is SafetyRule => r !== undefined);

  const confirm = typeof safety.confirm === 'boolean' ? safety.confirm : undefined;

  // Only return if there's at least one meaningful field
  if (level === undefined && confirm === undefined && (!rules || rules.length === 0)) {
    return undefined;
  }

  return {
    level,
    confirm,
    rules: rules && rules.length > 0 ? rules : undefined,
  };
}

/**
 * Maps normalized config to dw.json format.
 *
 * This is the reverse of mapDwJsonToNormalizedConfig. It converts normalized
 * config (camelCase) back to dw.json format (kebab-case).
 *
 * @param config - The normalized configuration
 * @param name - Optional instance name to include
 * @returns DwJsonConfig structure
 *
 * @example
 * ```typescript
 * const config = { hostname: 'example.com', codeVersion: 'v1', clientId: 'abc' };
 * const dwJson = mapNormalizedConfigToDwJson(config, 'staging');
 * // { name: 'staging', hostname: 'example.com', 'code-version': 'v1', 'client-id': 'abc' }
 * ```
 */
export function mapNormalizedConfigToDwJson(config: Partial<NormalizedConfig>, name?: string): DwJsonConfig {
  const result: DwJsonConfig = {};

  if (name !== undefined) {
    result.name = name;
  }
  if (config.hostname !== undefined) {
    result.hostname = config.hostname;
  }
  if (config.webdavHostname !== undefined) {
    result.webdavHostname = config.webdavHostname;
  }
  if (config.codeVersion !== undefined) {
    result.codeVersion = config.codeVersion;
  }
  if (config.username !== undefined) {
    result.username = config.username;
  }
  if (config.password !== undefined) {
    result.password = config.password;
  }
  if (config.clientId !== undefined) {
    result.clientId = config.clientId;
  }
  if (config.clientSecret !== undefined) {
    result.clientSecret = config.clientSecret;
  }
  if (config.scopes !== undefined) {
    result.oauthScopes = config.scopes;
  }
  if (config.slasClientId !== undefined) {
    result.slasClientId = config.slasClientId;
  }
  if (config.slasClientSecret !== undefined) {
    result.slasClientSecret = config.slasClientSecret;
  }
  if (config.siteId !== undefined) {
    result.siteId = config.siteId;
  }
  if (config.shortCode !== undefined) {
    result.shortCode = config.shortCode;
  }
  if (config.tenantId !== undefined) {
    result.tenantId = config.tenantId;
  }
  if (config.scapiBaseUrl !== undefined) {
    result.scapiBaseUrl = config.scapiBaseUrl;
  }
  if (config.authMethods !== undefined) {
    result.authMethods = config.authMethods;
  }
  if (config.accountManagerHost !== undefined) {
    result.accountManagerHost = config.accountManagerHost;
  }
  if (config.clientAuthMethod !== undefined) {
    result.clientAuthMethod = config.clientAuthMethod;
  }
  if (config.autoUpload !== undefined) {
    result.autoUpload = config.autoUpload;
  }
  if (config.cartridges !== undefined) {
    result.cartridges = config.cartridges;
  }
  if (config.excludeCartridges !== undefined) {
    result.excludeCartridges = config.excludeCartridges;
  }
  if (config.importSetExclude !== undefined) {
    result.importSetExclude = config.importSetExclude;
  }
  if (config.security !== undefined) {
    result.security = config.security;
  }
  if (config.cartridgeIgnoreDirs !== undefined) {
    result.cartridgeIgnoreDirs = config.cartridgeIgnoreDirs;
  }
  if (config.maxArchiveSize !== undefined) {
    result.maxArchiveSize = config.maxArchiveSize;
  }
  if (config.catalogs !== undefined) {
    result.catalogs = config.catalogs;
  }
  if (config.libraries !== undefined) {
    result.libraries = config.libraries;
  }
  if (config.assetQuery !== undefined) {
    result.assetQuery = config.assetQuery;
  }
  if (config.cipHost !== undefined) {
    result.cipHost = config.cipHost;
  }
  if (config.docsCategories !== undefined) {
    result.docsCategories = config.docsCategories;
  }
  if (config.scapiSchemas !== undefined) {
    result.scapiSchemas = config.scapiSchemas;
  }
  if (config.mrtProject !== undefined) {
    result.mrtProject = config.mrtProject;
  }
  if (config.mrtEnvironment !== undefined) {
    result.mrtEnvironment = config.mrtEnvironment;
  }
  if (config.mrtOrigin !== undefined) {
    result.mrtOrigin = config.mrtOrigin;
  }
  if (config.certificate !== undefined) {
    result.certificate = config.certificate;
  }
  if (config.certificatePassphrase !== undefined) {
    result.certificatePassphrase = config.certificatePassphrase;
  }
  if (config.defaultClient !== undefined) {
    result.defaultClient = config.defaultClient;
  }
  if (config.selfSigned !== undefined) {
    result.selfSigned = config.selfSigned;
  }
  if (config.selfSignedApi !== undefined) {
    result.selfSignedApi = config.selfSignedApi;
  }
  if (config.apiBackend !== undefined) {
    result.apiBackend = config.apiBackend;
  }
  if (config.mrtBackend !== undefined) {
    result.mrtBackend = config.mrtBackend;
  }
  if (config.jwtCertPath !== undefined) {
    result.jwtCertPath = config.jwtCertPath;
  }
  if (config.jwtKeyPath !== undefined) {
    result.jwtKeyPath = config.jwtKeyPath;
  }
  if (config.jwtPassphrase !== undefined) {
    result.jwtPassphrase = config.jwtPassphrase;
  }
  if (config.safety !== undefined) {
    result.safety = {
      level: config.safety.level,
      confirm: config.safety.confirm,
      // Keep every matcher: dropping one (say `api`) would widen what the rule matches.
      rules: config.safety.rules?.map((r) => normalizeSafetyRule(r)).filter((r) => r !== undefined),
    };
  }

  return result;
}

/**
 * Options for merging configurations.
 */
export interface MergeConfigOptions {
  /**
   * Whether to apply hostname mismatch protection.
   * When true, if overrides.hostname differs from base.hostname,
   * the entire base config is ignored.
   * @default true
   */
  hostnameProtection?: boolean;
  /**
   * Whether to apply OAuth client mismatch protection.
   * When true, if overrides.clientId differs from base.clientId, the base
   * `clientSecret` is dropped (a secret bound to a different client would
   * never be valid). Same for slasClientId/slasClientSecret. The rest of
   * the base config still merges through.
   * @default true
   */
  clientIdProtection?: boolean;
  /**
   * Which source supplied each base field (e.g. `password-store (pass:b2c-cli/_default)`).
   * Used only in warning messages; defaults to "config file".
   */
  baseOrigins?: Partial<Record<keyof NormalizedConfig, string>>;
  /**
   * Where each override field came from (e.g. `.env (SFCC_OAUTH_CLIENT_ID)`, `--client-id`).
   * Used only in warning messages; defaults to "override".
   */
  overrideOrigins?: Partial<Record<keyof NormalizedConfig, string>>;
}

/**
 * Result of merging configurations.
 */
export interface MergeConfigResult {
  /** The merged configuration */
  config: NormalizedConfig;
  /** Warnings generated during merge (e.g., hostname mismatch) */
  warnings: ConfigWarning[];
  /** Whether a hostname mismatch was detected and base was ignored */
  hostnameMismatch: boolean;
  /** Whether an OAuth clientId mismatch was detected and base.clientSecret was dropped */
  clientIdMismatch: boolean;
  /** Whether a slasClientId mismatch was detected and base.slasClientSecret was dropped */
  slasClientIdMismatch: boolean;
}

/**
 * Merges configurations with hostname mismatch protection.
 *
 * Applies the precedence rule: overrides > base.
 * If hostname protection is enabled and the override hostname differs from
 * the base hostname, the entire base config is ignored to prevent
 * credential leakage between different instances.
 *
 * @param overrides - Higher-priority config values (e.g., from CLI flags/env)
 * @param base - Lower-priority config values (e.g., from dw.json)
 * @param options - Merge options
 * @returns Merged config with warnings
 *
 * @example
 * ```typescript
 * import { mergeConfigsWithProtection } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const { config, warnings } = mergeConfigsWithProtection(
 *   { hostname: 'staging.example.com' },
 *   { hostname: 'prod.example.com', clientId: 'abc' },
 *   { hostnameProtection: true }
 * );
 * // config = { hostname: 'staging.example.com' }
 * // warnings = [{ code: 'HOSTNAME_MISMATCH', ... }]
 * ```
 */
/**
 * Whether two hostnames name the same server, ignoring case, an `https://`
 * scheme, the default port and a trailing slash.
 */
export function isSameHostname(a: string, b: string): boolean {
  const normalize = (hostname: string) =>
    hostname
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
      .replace(/:443$/, '');
  return normalize(a) === normalize(b);
}

export function mergeConfigsWithProtection(
  overrides: Partial<NormalizedConfig>,
  base: NormalizedConfig,
  options: MergeConfigOptions = {},
): MergeConfigResult {
  const warnings: ConfigWarning[] = [];
  const hostnameProtection = options.hostnameProtection !== false;
  const clientIdProtection = options.clientIdProtection !== false;
  const describeOverride = (field: keyof NormalizedConfig) => options.overrideOrigins?.[field] ?? 'override';
  const describeBase = (field: keyof NormalizedConfig) => options.baseOrigins?.[field] ?? 'config file';

  // Check for hostname mismatch
  const hostnameExplicitlyProvided = Boolean(overrides.hostname);
  const hostnameMismatch =
    hostnameExplicitlyProvided && Boolean(base.hostname) && !isSameHostname(overrides.hostname!, base.hostname!);

  if (hostnameMismatch && hostnameProtection) {
    warnings.push({
      code: 'HOSTNAME_MISMATCH',
      message:
        `Server "${overrides.hostname}" from ${describeOverride('hostname')} differs from ` +
        `"${base.hostname}" in ${describeBase('hostname')}. Ignoring values from ${describeBase('hostname')}.`,
      details: {
        providedHostname: overrides.hostname,
        providedFrom: describeOverride('hostname'),
        configHostname: base.hostname,
        configFrom: describeBase('hostname'),
      },
    });

    // Return only overrides, ignore base entirely
    return {
      config: {...overrides} as NormalizedConfig,
      warnings,
      hostnameMismatch: true,
      clientIdMismatch: false,
      slasClientIdMismatch: false,
    };
  }

  // Check for OAuth clientId mismatch — if the user supplied a different
  // clientId than the one stored in dw.json, the stored clientSecret is for
  // the WRONG client and would silently steer auth into client-credentials
  // with credentials that can never validate. Drop the base secret.
  let baseClientSecret = base.clientSecret;
  let clientIdMismatch = false;
  if (
    clientIdProtection &&
    overrides.clientId !== undefined &&
    base.clientId !== undefined &&
    overrides.clientId !== base.clientId
  ) {
    clientIdMismatch = true;
    if (base.clientSecret !== undefined) {
      warnings.push({
        code: 'CLIENT_ID_MISMATCH',
        message:
          `Client ID "${overrides.clientId}" from ${describeOverride('clientId')} differs from ` +
          `"${base.clientId}" in ${describeBase('clientId')}. ` +
          `Ignoring the clientSecret from ${describeBase('clientSecret')}.`,
        details: {
          providedClientId: overrides.clientId,
          providedFrom: describeOverride('clientId'),
          configClientId: base.clientId,
          configFrom: describeBase('clientId'),
        },
      });
    }
    baseClientSecret = undefined;
  }

  // Same protection for the SLAS client/secret pair.
  let baseSlasClientSecret = base.slasClientSecret;
  let slasClientIdMismatch = false;
  if (
    clientIdProtection &&
    overrides.slasClientId !== undefined &&
    base.slasClientId !== undefined &&
    overrides.slasClientId !== base.slasClientId
  ) {
    slasClientIdMismatch = true;
    if (base.slasClientSecret !== undefined) {
      warnings.push({
        code: 'SLAS_CLIENT_ID_MISMATCH',
        message:
          `SLAS client ID "${overrides.slasClientId}" from ${describeOverride('slasClientId')} differs from ` +
          `"${base.slasClientId}" in ${describeBase('slasClientId')}. ` +
          `Ignoring the slasClientSecret from ${describeBase('slasClientSecret')}.`,
        details: {
          providedSlasClientId: overrides.slasClientId,
          providedFrom: describeOverride('slasClientId'),
          configSlasClientId: base.slasClientId,
          configFrom: describeBase('slasClientId'),
        },
      });
    }
    baseSlasClientSecret = undefined;
  }

  // Normal merge - overrides win, use ?? for proper undefined handling
  return {
    config: {
      hostname: overrides.hostname ?? base.hostname,
      webdavHostname: overrides.webdavHostname ?? base.webdavHostname,
      codeVersion: overrides.codeVersion ?? base.codeVersion,
      username: overrides.username ?? base.username,
      password: overrides.password ?? base.password,
      clientId: overrides.clientId ?? base.clientId,
      clientSecret: overrides.clientSecret ?? baseClientSecret,
      scopes: overrides.scopes ?? base.scopes,
      slasClientId: overrides.slasClientId ?? base.slasClientId,
      slasClientSecret: overrides.slasClientSecret ?? baseSlasClientSecret,
      siteId: overrides.siteId ?? base.siteId,
      authMethods: overrides.authMethods ?? base.authMethods,
      accountManagerHost: overrides.accountManagerHost ?? base.accountManagerHost,
      clientAuthMethod: overrides.clientAuthMethod ?? base.clientAuthMethod,
      shortCode: overrides.shortCode ?? base.shortCode,
      tenantId: overrides.tenantId ?? base.tenantId,
      scapiBaseUrl: overrides.scapiBaseUrl ?? base.scapiBaseUrl,
      autoUpload: overrides.autoUpload ?? base.autoUpload,
      cartridges: overrides.cartridges ?? base.cartridges,
      excludeCartridges: overrides.excludeCartridges ?? base.excludeCartridges,
      importSetExclude: overrides.importSetExclude ?? base.importSetExclude,
      security: overrides.security ?? base.security,
      cartridgeIgnoreDirs: overrides.cartridgeIgnoreDirs ?? base.cartridgeIgnoreDirs,
      maxArchiveSize: overrides.maxArchiveSize ?? base.maxArchiveSize,
      contentLibrary: overrides.contentLibrary ?? base.contentLibrary,
      catalogs: overrides.catalogs ?? base.catalogs,
      libraries: overrides.libraries ?? base.libraries,
      assetQuery: overrides.assetQuery ?? base.assetQuery,
      docsCategories: overrides.docsCategories ?? base.docsCategories,
      scapiSchemas: overrides.scapiSchemas ?? base.scapiSchemas,
      cipHost: overrides.cipHost ?? base.cipHost,
      sandboxApiHost: overrides.sandboxApiHost ?? base.sandboxApiHost,
      realm: overrides.realm ?? base.realm,
      instanceName: overrides.instanceName ?? base.instanceName,
      projectDirectory: overrides.projectDirectory ?? base.projectDirectory,
      workingDirectory: overrides.workingDirectory ?? base.workingDirectory,
      mrtProject: overrides.mrtProject ?? base.mrtProject,
      mrtEnvironment: overrides.mrtEnvironment ?? base.mrtEnvironment,
      mrtApiKey: overrides.mrtApiKey ?? base.mrtApiKey,
      mrtOrigin: overrides.mrtOrigin ?? base.mrtOrigin,
      // TLS/mTLS options
      certificate: overrides.certificate ?? base.certificate,
      certificatePassphrase: overrides.certificatePassphrase ?? base.certificatePassphrase,
      defaultClient: overrides.defaultClient ?? base.defaultClient,
      selfSigned: overrides.selfSigned ?? base.selfSigned,
      selfSignedApi: overrides.selfSignedApi ?? base.selfSignedApi,
      // API backend
      apiBackend: overrides.apiBackend ?? base.apiBackend,
      // MRT backend
      mrtBackend: overrides.mrtBackend ?? base.mrtBackend,
      // JWT Bearer auth options
      jwtCertPath: overrides.jwtCertPath ?? base.jwtCertPath,
      jwtKeyPath: overrides.jwtKeyPath ?? base.jwtKeyPath,
      jwtPassphrase: overrides.jwtPassphrase ?? base.jwtPassphrase,
      // Safety
      safety: overrides.safety ?? base.safety,
    },
    warnings,
    hostnameMismatch: false,
    clientIdMismatch,
    slasClientIdMismatch,
  };
}

/**
 * Gets the list of fields that have values in a config.
 *
 * Used for tracking which sources contributed which fields during
 * configuration resolution.
 *
 * @param config - The configuration to inspect
 * @returns Array of field names that have non-empty values
 *
 * @example
 * ```typescript
 * const config = { hostname: 'example.com', clientId: 'abc' };
 * const fields = getPopulatedFields(config);
 * // ['hostname', 'clientId']
 * ```
 */
export function getPopulatedFields(config: NormalizedConfig): (keyof NormalizedConfig)[] {
  const fields: (keyof NormalizedConfig)[] = [];
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined && value !== null && value !== '') {
      fields.push(key as keyof NormalizedConfig);
    }
  }
  return fields;
}

/**
 * Builds an AuthConfig from a NormalizedConfig.
 *
 * This is the single source of truth for converting normalized config
 * to the AuthConfig format expected by B2CInstance.
 *
 * @param config - The normalized configuration
 * @returns AuthConfig for B2CInstance
 *
 * @example
 * ```typescript
 * const config = {
 *   clientId: 'my-client-id',
 *   clientSecret: 'my-secret',
 *   username: 'admin',
 *   password: 'pass',
 * };
 * const authConfig = buildAuthConfigFromNormalized(config);
 * // { oauth: { clientId: '...', clientSecret: '...' }, basic: { username: '...', password: '...' } }
 * ```
 */
export function buildAuthConfigFromNormalized(config: NormalizedConfig): AuthConfig {
  const authConfig: AuthConfig = {
    authMethods: config.authMethods,
  };

  if (config.username && config.password) {
    authConfig.basic = {
      username: config.username,
      password: config.password,
    };
  }

  if (config.clientId) {
    authConfig.oauth = {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      scopes: config.scopes,
      accountManagerHost: config.accountManagerHost,
      clientAuthMethod: config.clientAuthMethod,
      jwtCertPath: config.jwtCertPath,
      jwtKeyPath: config.jwtKeyPath,
      jwtPassphrase: config.jwtPassphrase,
      selfSignedApi: config.selfSignedApi,
    };
  }

  return authConfig;
}

/**
 * Creates a B2CInstance from a NormalizedConfig.
 *
 * This utility provides a single source of truth for instance creation
 * from resolved configuration. It is used by both ConfigResolver.createInstance()
 * and CLI commands (e.g., InstanceCommand).
 *
 * @param config - The normalized configuration (must include hostname)
 * @returns Configured B2CInstance
 * @throws Error if hostname is not available in config
 *
 * @example
 * ```typescript
 * import { createInstanceFromConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = { hostname: 'example.demandware.net', clientId: 'abc' };
 * const instance = createInstanceFromConfig(config);
 * await instance.webdav.mkcol('Cartridges/v1');
 * ```
 */
export function createInstanceFromConfig(config: NormalizedConfig, options?: CreateB2CInstanceOptions): B2CInstance {
  if (!config.hostname) {
    throw new Error('Hostname is required. Set in dw.json or provide via overrides.');
  }

  const instanceConfig: InstanceConfig = {
    hostname: config.hostname,
    codeVersion: config.codeVersion,
    webdavHostname: config.webdavHostname,
    // SCAPI coordinates + backend preference so SCAPI operations can be driven
    // from the instance alone (see B2CInstance.scapiClientConfig).
    shortCode: config.shortCode,
    tenantId: config.tenantId,
    apiBackend: config.apiBackend,
    // Include TLS options if certificate or self-signed mode is configured
    tlsOptions:
      config.certificate || config.selfSigned
        ? {
            certificate: config.certificate,
            passphrase: config.certificatePassphrase,
            rejectUnauthorized: config.selfSigned !== true,
          }
        : undefined,
  };

  const authConfig = buildAuthConfigFromNormalized(config);

  // Inject implicit auth options into OAuth config when present
  if (authConfig.oauth && (options?.redirectUri || options?.openBrowser)) {
    authConfig.oauth = {
      ...authConfig.oauth,
      redirectUri: options.redirectUri,
      openBrowser: options.openBrowser,
    };
  }

  const builtInSignIn = (): AuthStrategy =>
    createUserAuthStrategy({
      clientId: getDefaultPublicClientId(config.accountManagerHost),
      accountManagerHost: config.accountManagerHost,
      redirectUri: options?.redirectUri,
      openBrowser: options?.openBrowser,
      selfSignedApi: config.selfSignedApi,
    });

  if (config.defaultClient) {
    // `default-client`: WebDAV signs in through the built-in client whatever else is
    // configured; API calls use the configured client's client credentials or JWT.
    authConfig.authMethods = defaultClientApiMethods(config.authMethods);
    return new B2CInstance(instanceConfig, authConfig, {
      oauthStrategy: options?.oauthStrategy,
      webdavStrategy: options?.webdavFallbackStrategy ?? builtInSignIn,
    });
  }

  let webdavFallbackStrategy: AuthStrategy | (() => AuthStrategy) | undefined = options?.webdavFallbackStrategy;
  if (!webdavFallbackStrategy && options?.defaultWebDavClient) webdavFallbackStrategy = builtInSignIn;

  return new B2CInstance(instanceConfig, authConfig, {oauthStrategy: options?.oauthStrategy, webdavFallbackStrategy});
}
