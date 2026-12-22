/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Configuration resolution.
 *
 * This module provides the ConfigResolver class, the preferred high-level API
 * for loading B2C Commerce configuration from multiple sources.
 *
 * @module config/resolver
 */
import type {AuthCredentials} from '../auth/types.js';
import {
  isDefaultDomainHostname,
  normalizeTenantId,
  sandboxHostnameFromDefaultDomain,
  sandboxHostnameFromTenantId,
  tenantIdFromSandboxHostname,
} from '../clients/custom-apis.js';
import {DEFAULT_MRT_ORIGIN} from '../clients/mrt.js';
import {isValidShortCode} from '../clients/scapi-origin.js';
import type {B2CInstance} from '../instance/index.js';
import {getLogger} from '../logging/logger.js';
import {
  mergeConfigsWithProtection,
  getPopulatedFields,
  createInstanceFromConfig,
  normalizeOriginUrl,
  isSameHostname,
} from './mapping.js';
import {DwJsonSource, MobifySource, PackageJsonSource} from './sources/index.js';
import type {
  ConfigLoadResult,
  ConfigSource,
  ConfigSourceInfo,
  ConfigResolutionResult,
  ConfigWarning,
  NormalizedConfig,
  ResolveConfigOptions,
  ResolvedB2CConfig,
} from './types.js';
import {ResolvedConfigImpl} from './resolved-config.js';
import {globalConfigSourceRegistry} from './config-source-registry.js';
import {getConfigOrigins, recordConfigOrigins, type ConfigOrigin} from './config-origins.js';

/**
 * Credential groups that must come from the same source.
 *
 * When merging configuration, if any field in a group is already set by a
 * higher-priority source, all fields in that group from lower-priority
 * sources are skipped. This prevents mixing credentials that don't belong together.
 */
export const CREDENTIAL_GROUPS: (keyof NormalizedConfig)[][] = [
  ['clientId', 'clientSecret'],
  ['username', 'password'],
  ['slasClientId', 'slasClientSecret'],
];

/**
 * Get the set of credential groups that are already claimed in the config.
 *
 * A group is "claimed" if any of its fields are set.
 *
 * @param config - The current configuration
 * @returns Set of group indices that are claimed
 */
function getClaimedCredentialGroups(config: NormalizedConfig): Set<number> {
  const claimed = new Set<number>();
  for (let i = 0; i < CREDENTIAL_GROUPS.length; i++) {
    const group = CREDENTIAL_GROUPS[i];
    if (group.some((f) => config[f] !== undefined)) {
      claimed.add(i);
    }
  }
  return claimed;
}

/**
 * Check if a field belongs to a credential group in the claimed set.
 *
 * @param field - The field name to check
 * @param claimedGroups - Set of group indices that are already claimed
 * @returns true if the field's credential group is claimed
 */
function isFieldInClaimedGroup(field: string, claimedGroups: Set<number>): boolean {
  const groupIndex = CREDENTIAL_GROUPS.findIndex((g) => g.includes(field as keyof NormalizedConfig));
  if (groupIndex === -1) return false;
  return claimedGroups.has(groupIndex);
}

/** Lowercased host of an MRT origin; `undefined` means the default origin. */
function mrtOriginHost(origin: string | undefined): string {
  const normalized = normalizeOriginUrl(origin) ?? DEFAULT_MRT_ORIGIN;
  try {
    return new URL(normalized).host.toLowerCase();
  } catch {
    return normalized.toLowerCase();
  }
}

/**
 * Drops an MRT API key read from `~/.mobify` (or `~/.mobify--<host>`) when the
 * resolved MRT origin is not the origin the key file was chosen for, for
 * example when a source loaded after {@link MobifySource} supplied `mrtOrigin`.
 * The key is then never sent to a host it was not issued for.
 *
 * Keys from overrides, from an explicit credentials file, or from other
 * sources (such as environment variables) are left alone: the user paired
 * them with the origin deliberately.
 */
function dropMisboundMrtApiKey(
  config: NormalizedConfig,
  overrides: Partial<NormalizedConfig>,
  origins: ConfigOrigin[],
): ConfigWarning | undefined {
  if (!config.mrtApiKey || overrides.mrtApiKey !== undefined) return undefined;
  const supplier = origins.find(
    ({info}) => info.fields.includes('mrtApiKey') && !info.fieldsIgnored?.includes('mrtApiKey'),
  );
  if (!supplier || !(supplier.source instanceof MobifySource) || supplier.options.credentialsFile) return undefined;

  const keyHost = mrtOriginHost(supplier.options.cloudOrigin);
  const resolvedHost = mrtOriginHost(config.mrtOrigin);
  if (keyHost === resolvedHost) return undefined;

  delete config.mrtApiKey;
  supplier.info.fieldsIgnored = [...(supplier.info.fieldsIgnored ?? []), 'mrtApiKey'];
  const location = supplier.info.location ?? supplier.source.name;
  return {
    code: 'CREDENTIAL_HOST_MISMATCH',
    message: `MRT API key from ${location} is for ${keyHost}, but the resolved MRT origin is ${resolvedHost}. Ignoring the key.`,
    details: {field: 'mrtApiKey', source: supplier.source.name, location, keyHost, resolvedHost},
  };
}

/**
 * Resolves configuration from multiple sources with consistent behavior.
 *
 * ConfigResolver is the preferred high-level API for loading B2C configuration.
 * It provides:
 * - Consistent hostname mismatch protection across SDK and CLI
 * - Extensibility via the ConfigSource interface
 * - Convenience methods for creating B2CInstance and auth credentials
 *
 * ## Resolution Priority
 *
 * Configuration is resolved with the following precedence (highest to lowest):
 * 1. Explicit overrides (passed to resolve methods)
 * 2. Sources in order (dw.json, ~/.mobify by default)
 *
 * ## Usage
 *
 * ```typescript
 * import { createConfigResolver } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const resolver = createConfigResolver();
 *
 * // Simple resolution
 * const { config, warnings } = resolver.resolve({
 *   hostname: process.env.SFCC_SERVER,
 *   clientId: process.env.SFCC_CLIENT_ID,
 * });
 *
 * // Create B2CInstance directly
 * const instance = resolver.createInstance({ hostname: '...' });
 *
 * // Get auth credentials for use with resolveAuthStrategy
 * const credentials = resolver.createAuthCredentials({ clientId: '...' });
 * ```
 *
 * ## Custom Sources
 *
 * You can provide custom configuration sources:
 *
 * ```typescript
 * import { ConfigResolver } from '@salesforce/b2c-tooling-sdk/config';
 *
 * class MySource implements ConfigSource {
 *   name = 'my-source';
 *   load(options) { return { hostname: 'custom.example.com' }; }
 * }
 *
 * const resolver = new ConfigResolver([new MySource()]);
 * ```
 */
export class ConfigResolver {
  private sources: ConfigSource[];

  /**
   * Creates a new ConfigResolver.
   *
   * @param sources - Custom configuration sources. If not provided, uses default sources (dw.json, ~/.mobify, package.json).
   *                  Sources are automatically sorted by priority (lower number = higher priority).
   */
  constructor(sources?: ConfigSource[]) {
    const configSources = sources ?? [new DwJsonSource(), new MobifySource(), new PackageJsonSource()];
    // Sort sources by priority (lower number = higher priority, undefined = 0)
    this.sources = [...configSources].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
  }

  /**
   * Resolves configuration from all sources.
   *
   * @param overrides - Explicit values that take highest priority
   * @param options - Resolution options
   * @returns Resolution result with config, warnings, and source info
   *
   * @example
   * ```typescript
   * const { config, warnings, sources } = resolver.resolve(
   *   { hostname: process.env.SFCC_SERVER },
   *   { instance: 'staging' }
   * );
   *
   * if (warnings.length > 0) {
   *   console.warn('Config warnings:', warnings);
   * }
   * ```
   */
  async resolve(
    overrides: Partial<NormalizedConfig> = {},
    options: ResolveConfigOptions = {},
  ): Promise<ConfigResolutionResult> {
    const sourceInfos: ConfigSourceInfo[] = [];
    const origins: ConfigOrigin[] = [];
    const sourceWarnings: ConfigWarning[] = [];
    const baseConfig: NormalizedConfig = {};
    // Which source supplied each baseConfig field, for mismatch warnings.
    const baseOrigins: Partial<Record<keyof NormalizedConfig, string>> = {};
    const hostnameProtection = options.hostnameProtection !== false;
    // Name of the source that set baseConfig.hostname (for mismatch messages)
    let hostnameSourceName: string | undefined;

    // Create enriched options that will be updated with accumulated config values.
    // This allows later sources (like plugins) to use values discovered by earlier sources (like dw.json).
    // CLI-provided options always take precedence over accumulated values.
    const enrichedOptions: ResolveConfigOptions = {...options};

    // Seed enriched options from overrides (CLI flags) so that all sources—including
    // the first one—can see CLI-provided values like accountManagerHost.
    if (!enrichedOptions.instance && overrides.instanceName) {
      enrichedOptions.instance = overrides.instanceName;
    }
    if (!enrichedOptions.accountManagerHost && overrides.accountManagerHost) {
      enrichedOptions.accountManagerHost = overrides.accountManagerHost;
    }
    if (!enrichedOptions.cloudOrigin && overrides.mrtOrigin) {
      enrichedOptions.cloudOrigin = normalizeOriginUrl(overrides.mrtOrigin);
    }

    // Load from each source in order, merging results
    // Earlier sources have higher priority - later sources only fill in missing values
    for (const source of this.sources) {
      let result: ConfigLoadResult | undefined;
      const loadOptions = {...enrichedOptions};
      try {
        result = await source.load(loadOptions);
      } catch (error) {
        // Source threw an error (e.g., malformed config file) - create warning and continue
        const message = error instanceof Error ? error.message : String(error);
        sourceWarnings.push({
          code: 'SOURCE_ERROR',
          message: `Failed to load configuration from ${source.name}: ${message}`,
          details: {source: source.name, error: message},
        });
        continue;
      }
      if (result && result.config) {
        const {config: sourceConfig, instanceCatalog, location, scope} = result;
        const fields = getPopulatedFields(sourceConfig);
        if (fields.length === 0 && instanceCatalog?.length) {
          sourceInfos.push({
            name: source.name,
            scope,
            location,
            fields: [],
            instanceCatalog,
          });
        }
        if (fields.length > 0) {
          // Early hostname mismatch detection: if this source provides a hostname
          // that conflicts with the override or with a higher-priority source,
          // skip this source entirely. Its values belong to a different instance.
          // This also prevents instance-bound sources from blocking fields in later
          // non-instance-bound sources (e.g., password-store providing shortCode).
          const establishedHostname = overrides.hostname ?? baseConfig.hostname;
          if (
            hostnameProtection &&
            establishedHostname &&
            sourceConfig.hostname &&
            !isSameHostname(sourceConfig.hostname, establishedHostname)
          ) {
            const sourceLabel = location ? `${source.name} (${location})` : source.name;
            sourceWarnings.push({
              code: 'HOSTNAME_MISMATCH',
              message: overrides.hostname
                ? `Server "${overrides.hostname}" from ${options.overrideOrigins?.hostname ?? 'override'} differs from ` +
                  `"${sourceConfig.hostname}" in ${sourceLabel}. Ignoring values from ${sourceLabel}.`
                : `Hostname "${establishedHostname}" from ${hostnameSourceName} differs from ${source.name} hostname "${sourceConfig.hostname}". ${source.name} values ignored.`,
              details: {
                providedHostname: establishedHostname,
                configHostname: sourceConfig.hostname,
                source: source.name,
              },
            });

            sourceInfos.push({
              name: source.name,
              scope,
              location,
              fields: [],
              fieldsIgnored: fields,
              instanceCatalog,
            });

            const logger = getLogger();
            logger.trace(
              {
                source: source.name,
                location,
                fieldsIgnored: fields,
              },
              `[${source.name}] Skipped due to hostname mismatch`,
            );
            continue;
          }

          // Capture which credential groups are already claimed BEFORE processing this source
          // This allows a single source to provide complete credential pairs
          const claimedGroups = getClaimedCredentialGroups(baseConfig);

          // Track which fields are ignored during merge
          const fieldsIgnored: (keyof NormalizedConfig)[] = [];

          // Merge: source values fill in gaps (don't override existing values)
          for (const [key, value] of Object.entries(sourceConfig)) {
            if (value === undefined) continue;

            const fieldKey = key as keyof NormalizedConfig;

            // Skip if already set by higher-priority source
            if (baseConfig[fieldKey] !== undefined) {
              fieldsIgnored.push(fieldKey);
              continue;
            }

            // Skip if this field's credential group was already claimed by a higher-priority source
            // This prevents mixing credentials from different sources
            if (isFieldInClaimedGroup(key, claimedGroups)) {
              fieldsIgnored.push(fieldKey);
              continue;
            }

            (baseConfig as Record<string, unknown>)[key] = value;
            baseOrigins[fieldKey] = location ? `${source.name} (${location})` : source.name;
            if (fieldKey === 'hostname') hostnameSourceName = source.name;
          }

          const info: ConfigSourceInfo = {
            name: source.name,
            scope,
            location,
            fields,
            fieldsIgnored: fieldsIgnored.length > 0 ? fieldsIgnored : undefined,
            instanceCatalog,
          };
          sourceInfos.push(info);
          origins.push({source, info, options: loadOptions});

          const logger = getLogger();
          logger.trace(
            {
              source: source.name,
              scope,
              location,
              fields,
              fieldsIgnored: fieldsIgnored.length > 0 ? fieldsIgnored : undefined,
            },
            `[${source.name}] Contributed fields`,
          );

          // Enrich options with accumulated config values for subsequent sources.
          // Only set if not already provided via CLI options or overrides.
          if (!enrichedOptions.instance && baseConfig.instanceName) {
            enrichedOptions.instance = baseConfig.instanceName;
          }
          if (!enrichedOptions.accountManagerHost && baseConfig.accountManagerHost) {
            enrichedOptions.accountManagerHost = baseConfig.accountManagerHost;
          }
          if (!enrichedOptions.cloudOrigin && baseConfig.mrtOrigin) {
            enrichedOptions.cloudOrigin = baseConfig.mrtOrigin;
          }
        }
      }
    }

    // Apply overrides with hostname mismatch protection.
    // Instance-bound sources with conflicting hostnames were already skipped above,
    // so baseConfig only contains non-instance-bound fields. The merge handles
    // the case where no source provided a hostname (no mismatch to detect).
    const {config, warnings: mergeWarnings} = mergeConfigsWithProtection(overrides, baseConfig, {
      hostnameProtection: options.hostnameProtection,
      clientIdProtection: options.clientIdProtection,
      baseOrigins,
      overrideOrigins: options.overrideOrigins,
    });

    // Normalize mrtOrigin to ensure it always has an https:// prefix.
    // Users may provide a bare hostname (e.g., "cloud.mobify.com") or a full URL.
    config.mrtOrigin = normalizeOriginUrl(config.mrtOrigin);

    const mrtKeyWarning = dropMisboundMrtApiKey(config, overrides, origins);
    if (mrtKeyWarning) sourceWarnings.push(mrtKeyWarning);

    // The short code becomes part of the SCAPI hostname; a malformed value
    // could redirect SCAPI requests (and their bearer tokens) to another host.
    if (config.shortCode !== undefined && !isValidShortCode(config.shortCode)) {
      sourceWarnings.push({
        code: 'INVALID_VALUE',
        message: `Ignoring invalid shortCode "${String(config.shortCode)}"; short codes contain only letters, digits, and hyphens.`,
        details: {field: 'shortCode', value: config.shortCode},
      });
      delete config.shortCode;
    }

    // Keep the resolved representation consistent even when a source provides a
    // full SCAPI organization ID (for example, Storefront Next configuration).
    if (config.tenantId) {
      config.tenantId = normalizeTenantId(config.tenantId);
    }

    // Derived values record the source of the field they came from, so writes
    // (`setup set`) and diagnostics can follow them back to it.
    const derivedFrom = (field: keyof NormalizedConfig): ConfigSourceInfo['derivedFrom'] => {
      const supplier = sourceInfos.find((info) => info.fields.includes(field) && !info.fieldsIgnored?.includes(field));
      return supplier ? {field, source: supplier.name, location: supplier.location} : {field};
    };

    // Sandbox tenant IDs determine the hostname, so a configuration with only a
    // tenant (for example a Storefront Next organization ID) still reaches the
    // instance. Other tenants are ambiguous and never derive a hostname.
    if (!config.hostname && config.tenantId) {
      const sandboxHostname = sandboxHostnameFromTenantId(config.tenantId);
      if (sandboxHostname) {
        config.hostname = sandboxHostname;
        sourceInfos.push({
          name: 'SandboxTenantId',
          location: `derived from tenant ID ${config.tenantId}`,
          fields: ['hostname'],
          derivedFrom: derivedFrom('tenantId'),
        });
      }
    }

    // Sandbox hostnames encode the tenant ID. Fill it in when nothing configured
    // it, and flag a configured tenant that contradicts the sandbox hostname.
    // Other hostnames are ambiguous, so they never derive or warn.
    const sandboxTenantId = config.hostname ? tenantIdFromSandboxHostname(config.hostname) : undefined;
    if (sandboxTenantId) {
      if (!config.tenantId) {
        config.tenantId = sandboxTenantId;
        sourceInfos.push({
          name: 'SandboxHostname',
          location: `derived from hostname ${config.hostname}`,
          fields: ['tenantId'],
          derivedFrom: derivedFrom('hostname'),
        });
      } else if (config.tenantId.toLowerCase() !== sandboxTenantId) {
        sourceWarnings.push({
          code: 'TENANT_MISMATCH',
          message: `Tenant ID "${config.tenantId}" does not match sandbox hostname "${config.hostname}" (tenant "${sandboxTenantId}").`,
          details: {tenantId: config.tenantId, hostname: config.hostname, hostnameTenantId: sandboxTenantId},
        });
      }
    }

    // The storefront Default Domain sits behind eCDN rate limits and firewall rules meant for
    // shoppers, and on sandboxes serves only the storefront. Tooling should use the BM host.
    for (const field of ['hostname', 'webdavHostname'] as const) {
      const value = config[field];
      if (!value || !isDefaultDomainHostname(value)) continue;
      const suggestion = sandboxHostnameFromDefaultDomain(value);
      sourceWarnings.push({
        code: 'STOREFRONT_HOSTNAME',
        message: `${field} "${value}" is a storefront Default Domain host. Use the Business Manager hostname${suggestion ? ` ("${suggestion}")` : ''} instead; storefront hosts are subject to eCDN rate limits and firewall rules.`,
        details: {field, hostname: value, ...(suggestion ? {suggestion} : {})},
      });
    }

    // Combine source warnings with merge warnings
    const warnings = [...sourceWarnings, ...mergeWarnings];

    const resolution = {config, warnings, sources: sourceInfos};
    recordConfigOrigins(resolution, origins);
    return resolution;
  }

  /**
   * Creates a B2CInstance from resolved configuration.
   *
   * This is a convenience method that combines configuration resolution
   * with B2CInstance creation.
   *
   * @param overrides - Explicit values that take highest priority
   * @param options - Resolution options
   * @returns Configured B2CInstance
   * @throws Error if hostname is not available in resolved config
   *
   * @example
   * ```typescript
   * const instance = resolver.createInstance({
   *   clientId: process.env.SFCC_CLIENT_ID,
   *   clientSecret: process.env.SFCC_CLIENT_SECRET,
   * });
   *
   * await instance.webdav.put('path/file.txt', content);
   * ```
   */
  async createInstance(
    overrides: Partial<NormalizedConfig> = {},
    options: ResolveConfigOptions = {},
  ): Promise<B2CInstance> {
    const {config, warnings} = await this.resolve(overrides, options);

    // Log warnings (in production, this would use the SDK logger)
    for (const warning of warnings) {
      // Could integrate with getLogger() here if desired
      console.warn(`[ConfigResolver] ${warning.message}`);
    }

    return createInstanceFromConfig(config);
  }

  /**
   * Creates auth credentials from resolved configuration.
   *
   * The returned credentials can be used with `resolveAuthStrategy()`
   * to automatically select the best authentication method.
   *
   * @param overrides - Explicit values that take highest priority
   * @param options - Resolution options
   * @returns Auth credentials suitable for resolveAuthStrategy()
   *
   * @example
   * ```typescript
   * import { resolveAuthStrategy } from '@salesforce/b2c-tooling-sdk';
   *
   * const credentials = resolver.createAuthCredentials({
   *   clientId: process.env.SFCC_CLIENT_ID,
   * });
   *
   * const strategy = resolveAuthStrategy(credentials);
   * ```
   */
  async createAuthCredentials(
    overrides: Partial<NormalizedConfig> = {},
    options: ResolveConfigOptions = {},
  ): Promise<AuthCredentials> {
    const {config} = await this.resolve(overrides, options);

    return {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      scopes: config.scopes,
      username: config.username,
      password: config.password,
      apiKey: config.mrtApiKey,
    };
  }
}

/**
 * Creates a ConfigResolver with default sources (dw.json, ~/.mobify).
 *
 * This is the recommended way to create a ConfigResolver for most use cases.
 *
 * @returns ConfigResolver with default configuration sources
 *
 * @example
 * ```typescript
 * import { createConfigResolver } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const resolver = createConfigResolver();
 * const { config } = resolver.resolve({ hostname: 'example.com' });
 * ```
 */
export function createConfigResolver(): ConfigResolver {
  return new ConfigResolver();
}

/**
 * Build the sources {@link resolveConfig} reads, in priority order.
 *
 * Includes the defaults (dw.json, ~/.mobify, package.json) unless
 * `replaceDefaultSources` is set, `sourcesBefore`/`sourcesAfter`, and every
 * source in {@link globalConfigSourceRegistry} (for example, sources that
 * plugins register through the `b2c:config-sources` hook). Use it to work with
 * the same sources outside resolution, as `b2c setup instance` does through
 * `InstanceManager`.
 *
 * @param options - Source options
 * @returns Sources sorted by priority (lower number first)
 */
export function createConfigSources(
  options: Pick<ResolveConfigOptions, 'replaceDefaultSources' | 'sourcesAfter' | 'sourcesBefore'> = {},
): ConfigSource[] {
  // Globally registered sources (from plugins via B2CPluginManager or direct SDK registration).
  // Always included regardless of replaceDefaultSources — global sources are explicitly registered
  // by plugins and should always participate, matching the middleware registry behavior.
  const globalSources = globalConfigSourceRegistry.getSources();
  const defaultSources: ConfigSource[] = options.replaceDefaultSources
    ? []
    : [new DwJsonSource(), new MobifySource(), new PackageJsonSource()];
  const sources = [
    ...(options.sourcesBefore ?? []),
    ...defaultSources,
    ...(options.sourcesAfter ?? []),
    ...globalSources,
  ];
  return sources.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
}

/**
 * Resolves configuration from multiple sources and returns a rich config object.
 *
 * This is the preferred high-level API for configuration resolution. It returns
 * a {@link ResolvedB2CConfig} object with validation methods and factory methods
 * for creating SDK objects.
 *
 * ## Resolution Priority
 *
 * 1. Explicit overrides (passed as first argument)
 * 2. Default sources (dw.json, ~/.mobify)
 * 3. Custom sources (via options.sources)
 *
 * ## Example
 *
 * ```typescript
 * import { resolveConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = resolveConfig({
 *   hostname: process.env.SFCC_SERVER,
 *   clientId: process.env.SFCC_CLIENT_ID,
 *   mrtApiKey: process.env.MRT_API_KEY,
 * });
 *
 * // Check what's available and create objects
 * if (config.hasB2CInstanceConfig()) {
 *   const instance = config.createB2CInstance();
 *   await instance.webdav.propfind('Cartridges');
 * }
 *
 * if (config.hasMrtConfig()) {
 *   const mrtAuth = config.createMrtAuth();
 * }
 * ```
 *
 * @param overrides - Explicit configuration values (highest priority)
 * @param options - Resolution options
 * @returns Resolved configuration with factory methods
 */
export async function resolveConfig(
  overrides: Partial<NormalizedConfig> = {},
  options: ResolveConfigOptions = {},
): Promise<ResolvedB2CConfig> {
  const resolver = new ConfigResolver(createConfigSources(options));
  const resolution = await resolver.resolve(overrides, options);
  const resolved = new ResolvedConfigImpl(resolution.config, resolution.warnings, resolution.sources);
  recordConfigOrigins(resolved, getConfigOrigins(resolution));
  return resolved;
}
