/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * dw.json configuration file loading.
 *
 * This module provides utilities for loading B2C Commerce configuration from
 * dw.json files, the standard configuration format used by B2C development tools.
 *
 * @module config
 */
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type {ClientAuthMethod} from '../auth/client-credentials.js';
import type {AuthMethod} from '../auth/types.js';
import {getLogger} from '../logging/logger.js';
import type {LibraryEntry} from './types.js';
import {CONFIG_KEY_ALIASES, kebabToCamelCase, normalizeConfigKeys} from './mapping.js';

/**
 * Configuration structure for dw.json after key normalization.
 *
 * All keys are normalized to camelCase by `normalizeConfigKeys()` when loading.
 * Both camelCase and kebab-case are accepted in the raw file; the interface
 * documents the canonical (post-normalization) field names.
 *
 * Legacy aliases (e.g., `server`, `secureHostname`, `passphrase`, `selfsigned`,
 * `cloudOrigin`, `scapi-shortcode`) are also accepted and mapped to their
 * canonical names during normalization.
 */
export interface DwJsonConfig {
  /** Instance name (for multi-config files) */
  name?: string;
  /** Whether this config is active (for multi-config files) */
  active?: boolean;
  /** B2C instance hostname */
  hostname?: string;
  /** Code version for deployments */
  codeVersion?: string;
  /** Username for Basic auth (WebDAV) */
  username?: string;
  /** Password/access-key for Basic auth (WebDAV) */
  password?: string;
  /** OAuth client ID */
  clientId?: string;
  /** OAuth client secret */
  clientSecret?: string;
  /** OAuth scopes */
  oauthScopes?: string[];
  /** SLAS client ID for shopper authentication */
  slasClientId?: string;
  /** SLAS client secret for private shopper clients */
  slasClientSecret?: string;
  /** B2C Commerce site/channel ID */
  siteId?: string;
  /** SCAPI short code */
  shortCode?: string;
  /** @internal SCAPI origin override for local SCAPI development */
  scapiBaseUrl?: string;
  /** Alternate hostname for WebDAV (if different from main hostname) */
  webdavHostname?: string;
  /** Allowed authentication methods in priority order */
  authMethods?: AuthMethod[];
  /**
   * Shorthand for `"auth-methods": ["user"]`. When `true`, browser-based
   * Authorization Code + PKCE is the only OAuth method tried.
   *
   * Mutually exclusive with `authMethods` — setting both in the same dw.json
   * is rejected during config mapping.
   */
  userAuth?: boolean;
  /**
   * Use the built-in public client for browser sign-in wherever it's accepted
   * (WebDAV, Account Manager, sandbox, SLAS Admin). OCAPI and SCAPI keep using
   * the configured API client's client credentials or JWT.
   */
  defaultClient?: boolean;
  /** Account Manager hostname for OAuth */
  accountManagerHost?: string;
  /** How client credentials are sent to Account Manager */
  clientAuthMethod?: ClientAuthMethod;
  /** MRT project slug */
  mrtProject?: string;
  /** MRT environment name (e.g., staging, production) */
  mrtEnvironment?: string;
  /** MRT API key */
  mrtApiKey?: string;
  /** MRT cloud origin URL */
  mrtOrigin?: string;
  /** Tenant/Organization ID for SCAPI */
  tenantId?: string;
  /** ODS API hostname */
  sandboxApiHost?: string;
  /** Default ODS realm for sandbox operations */
  realm?: string;
  /** Whether to auto-start code upload/sync in IDE extensions */
  autoUpload?: boolean;
  /** Cartridge names to include in deploy/watch (string with colon/comma separators, or array) */
  cartridges?: string | string[];
  /** Cartridge names to leave out of deploy/watch (string with colon/comma separators, or array) */
  excludeCartridges?: string | string[];
  /** Directory paths to exclude recursively from import-set source discovery */
  importSetExclude?: string[];
  /** `b2c security scan` settings (same shape as `.b2c-security.json`) */
  security?: {ignore?: string[]; rules?: Record<string, unknown>};
  /** Directory names skipped at any depth when archiving cartridges for deploy */
  cartridgeIgnoreDirs?: string[];
  /** Per-archive size limit for code deploy (e.g. `200mb`; a number is MiB) */
  maxArchiveSize?: string | number;
  /** Default content library ID for content export/list commands */
  contentLibrary?: string;
  /** Catalog IDs for WebDAV browsing */
  catalogs?: string[];
  /**
   * Library IDs for WebDAV browsing and the Content Libraries tree.
   *
   * Accepts either a string array or a mixed array of strings and
   * `{id, siteLibrary?}` objects. Object entries can mark individual
   * libraries as site-private.
   */
  libraries?: (string | LibraryEntry)[];
  /** JSON dot-paths for asset extraction during content library parsing (defaults to ['image.path']) */
  assetQuery?: string[];
  /** Optional CIP analytics host override */
  cipHost?: string;
  /** Documentation categories to expose (allowlist); dw.json key `docs-categories` */
  docsCategories?: string[];
  /** Local SCAPI OpenAPI contracts (files, directories or http(s) URLs) for MCP code mode; dw.json key `scapi-schemas` */
  scapiSchemas?: string[];
  /** Path to PKCS12 certificate file for mTLS (two-factor auth) */
  certificate?: string;
  /** Passphrase for the certificate */
  certificatePassphrase?: string;
  /** Whether to skip SSL/TLS certificate verification (self-signed certs) */
  selfSigned?: boolean;
  /**
   * Skip TLS certificate verification for OCAPI, SCAPI, Account Manager and MRT requests.
   * Internal development aid; dw.json key `selfsigned-api`.
   * @internal
   */
  selfSignedApi?: boolean;
  /** API backend preference for operations that support both OCAPI and SCAPI */
  apiBackend?: 'ocapi' | 'scapi' | 'auto';
  /** MRT backend preference: legacy MRT Cloud API vs SCAPI MRT deployments API */
  mrtBackend?: 'auto' | 'legacy' | 'scapi';
  /** Path to JWT certificate file (cert.pem) for JWT authentication */
  jwtCertPath?: string;
  /** Path to JWT private key file (key.pem) for JWT authentication */
  jwtKeyPath?: string;
  /** Optional passphrase for encrypted JWT private key */
  jwtPassphrase?: string;
  /**
   * Safety configuration for this instance.
   *
   * @example
   * ```json
   * {
   *   "safety": {
   *     "level": "NO_UPDATE",
   *     "confirm": true,
   *     "rules": [
   *       { "job": "sfcc-site-archive-export", "action": "allow" },
   *       { "command": "sandbox:*", "action": "confirm" }
   *     ]
   *   }
   * }
   * ```
   */
  safety?: {
    level?: string;
    confirm?: boolean;
    rules?: Array<{
      method?: string;
      path?: string;
      job?: string;
      command?: string;
      operationId?: string;
      api?: string;
      readOnlySearch?: boolean;
      action: string;
    }>;
  };
}

/**
 * dw.json with multi-config support (configs array).
 */
export interface DwJsonMultiConfig extends DwJsonConfig {
  /** Array of named instance configurations */
  configs?: DwJsonConfig[];
}

/**
 * Options for loading dw.json.
 */
export interface LoadDwJsonOptions {
  /** Named instance to select from configs array */
  instance?: string;
  /** Explicit path to dw.json (skips searching if provided) */
  path?: string;
  /** Starting directory for search (defaults to cwd) */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;
}

/**
 * Result of loading dw.json configuration.
 */
export interface LoadDwJsonResult {
  /** The parsed configuration */
  config: DwJsonConfig;
  /** The path to the dw.json file that was loaded */
  path: string;
}

/**
 * Finds dw.json by searching upward from the starting directory.
 *
 * @param projectDirectory - Directory to start searching from (defaults to cwd)
 * @returns A Promise that resolves to the path to dw.json if found, or undefined if not found
 *
 * @example
 * const dwPath = findDwJson();
 * if (dwPath) {
 *   console.log(`Found dw.json at ${dwPath}`);
 * }
 */
export async function findDwJson(projectDirectory: string = process.cwd()): Promise<string | undefined> {
  let dir = projectDirectory;
  const root = path.parse(dir).root;

  while (dir !== root) {
    const dwJsonPath = path.join(dir, 'dw.json');
    try {
      await fsp.access(dwJsonPath);
      return dwJsonPath;
    } catch {
      // File doesn't exist, continue searching
    }
    dir = path.dirname(dir);
  }

  return undefined;
}

/**
 * Selects the appropriate config from a multi-config dw.json.
 *
 * Selection priority:
 * 1. Named instance (if `instance` option provided)
 * 2. Config marked as `active: true`
 * 3. Root-level config
 */
function selectConfig(json: DwJsonMultiConfig, instanceName?: string): DwJsonConfig | undefined {
  const logger = getLogger();

  // Single config or no configs array
  if (!Array.isArray(json.configs) || json.configs.length === 0) {
    logger.trace(
      {selection: 'root', instanceName: json.name},
      `[DwJsonSource] Selected config "${json.name ?? 'root'}" (single config)`,
    );
    return json;
  }

  // Find by instance name
  if (instanceName) {
    // Check root first
    if (json.name === instanceName) {
      logger.trace(
        {selection: 'named', instanceName},
        `[DwJsonSource] Selected config "${instanceName}" by name (root)`,
      );
      return json;
    }
    // Then check configs array
    const found = json.configs.find((c) => c.name === instanceName);
    if (found) {
      logger.trace({selection: 'named', instanceName}, `[DwJsonSource] Selected config "${instanceName}" by name`);
      return found;
    }
    // Instance explicitly requested but not found - return undefined
    logger.trace({requestedInstance: instanceName}, `[DwJsonSource] Named instance "${instanceName}" not found`);
    return undefined;
  }

  // Find active config
  const activeConfig = json.configs.find((c) => c.active === true);
  if (activeConfig) {
    logger.trace(
      {selection: 'active', instanceName: activeConfig.name},
      `[DwJsonSource] Selected config "${activeConfig.name}" by active flag`,
    );
    return activeConfig;
  }

  // Default to root config
  logger.trace(
    {selection: 'root', instanceName: json.name},
    `[DwJsonSource] Selected config "${json.name ?? 'root'}" (default to root)`,
  );
  return json;
}

/**
 * Load the raw dw.json file without selecting a specific instance.
 *
 * This is useful for instance management operations that need to work
 * with the full configs array.
 *
 * @param options - Loading options
 * @returns A Promise that resolves to the raw multi-config structure and path, or undefined if not found
 */
export async function loadFullDwJson(
  options: LoadDwJsonOptions = {},
): Promise<{config: DwJsonMultiConfig; path: string} | undefined> {
  const logger = getLogger();
  const dwJsonPath =
    options.path ?? path.join(options.projectDirectory ?? options.workingDirectory ?? process.cwd(), 'dw.json');

  logger.trace({path: dwJsonPath}, '[DwJsonSource] Checking for config file');

  try {
    await fsp.access(dwJsonPath);
  } catch {
    logger.trace({path: dwJsonPath}, '[DwJsonSource] No config file found');
    return undefined;
  }

  try {
    const content = await fsp.readFile(dwJsonPath, 'utf8');
    const json = JSON.parse(content) as DwJsonMultiConfig;
    return {config: json, path: dwJsonPath};
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.trace({path: dwJsonPath, error: message}, '[DwJsonSource] Failed to parse config file');
    throw error;
  }
}

/**
 * Save a dw.json configuration to disk.
 *
 * @param config - The configuration to save
 * @param filePath - Path to save to
 */
export async function saveDwJson(config: DwJsonMultiConfig, filePath: string): Promise<void> {
  const content = JSON.stringify(config, null, 2) + '\n';
  await fsp.writeFile(filePath, content, 'utf8');
}

/**
 * Options for adding an instance.
 */
export interface AddInstanceOptions {
  /** Path to dw.json (defaults to ./dw.json) */
  path?: string;
  /** Starting directory for search */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;
  /** Whether to set as active instance */
  setActive?: boolean;
}

/**
 * Add a new instance to dw.json.
 *
 * If dw.json doesn't exist, creates a new one. If an instance with the same
 * name already exists, throws an error.
 *
 * @param instance - The instance configuration to add
 * @param options - Options for adding
 * @throws Error if instance with same name already exists
 */
export async function addInstance(instance: DwJsonConfig, options: AddInstanceOptions = {}): Promise<void> {
  const dwJsonPath =
    options.path ?? path.join(options.projectDirectory || options.workingDirectory || process.cwd(), 'dw.json');

  let existing: DwJsonMultiConfig = {};
  try {
    const content = await fsp.readFile(dwJsonPath, 'utf8');
    existing = JSON.parse(content) as DwJsonMultiConfig;
  } catch (error) {
    // File doesn't exist - start with empty config
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  // Check if instance name already exists
  const instanceName = instance.name;
  if (!instanceName) {
    throw new Error('Instance must have a name');
  }

  // Check root config
  if (existing.name === instanceName) {
    throw new Error(`Instance "${instanceName}" already exists`);
  }

  // Check configs array
  if (existing.configs?.some((c) => c.name === instanceName)) {
    throw new Error(`Instance "${instanceName}" already exists`);
  }

  // Handle setActive - clear other active flags
  if (options.setActive) {
    instance.active = true;
    // Clear active on root if it has it
    if (existing.active !== undefined) {
      existing.active = false;
    }
    // Clear active on all other configs
    if (existing.configs) {
      for (const c of existing.configs) {
        if (c.active !== undefined) {
          c.active = false;
        }
      }
    }
  }

  // Initialize configs array if needed
  if (!existing.configs) {
    existing.configs = [];
  }

  // Add the new instance
  existing.configs.push(instance);

  await saveDwJson(existing, dwJsonPath);
}

/**
 * Options for removing an instance.
 */
export interface RemoveInstanceOptions {
  /** Path to dw.json */
  path?: string;
  /** Starting directory for search */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;
}

/**
 * Remove an instance from dw.json.
 *
 * @param name - Name of the instance to remove
 * @param options - Options for removal
 * @throws Error if instance not found or dw.json doesn't exist
 */
export async function removeInstance(name: string, options: RemoveInstanceOptions = {}): Promise<void> {
  const dwJsonPath =
    options.path ?? path.join(options.projectDirectory || options.workingDirectory || process.cwd(), 'dw.json');

  let content: string;
  try {
    content = await fsp.readFile(dwJsonPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('No dw.json file found');
    }
    throw error;
  }

  const existing = JSON.parse(content) as DwJsonMultiConfig;

  // Check if trying to remove root config
  if (existing.name === name) {
    throw new Error(`Cannot remove root instance "${name}". Edit dw.json manually to remove root config.`);
  }

  // Find and remove from configs array
  if (!existing.configs || !existing.configs.some((c) => c.name === name)) {
    throw new Error(`Instance "${name}" not found`);
  }

  existing.configs = existing.configs.filter((c) => c.name !== name);

  await saveDwJson(existing, dwJsonPath);
}

/**
 * Options for setting active instance.
 */
export interface SetActiveInstanceOptions {
  /** Path to dw.json */
  path?: string;
  /** Starting directory for search */
  projectDirectory?: string;
  /** @deprecated Use projectDirectory instead */
  workingDirectory?: string;
}

/**
 * Set an instance as the active default.
 *
 * @param name - Name of the instance to set as active
 * @param options - Options
 * @throws Error if instance not found or dw.json doesn't exist
 */
export async function setActiveInstance(name: string, options: SetActiveInstanceOptions = {}): Promise<void> {
  const dwJsonPath =
    options.path ?? path.join(options.projectDirectory || options.workingDirectory || process.cwd(), 'dw.json');

  let content: string;
  try {
    content = await fsp.readFile(dwJsonPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('No dw.json file found');
    }
    throw error;
  }

  const existing = JSON.parse(content) as DwJsonMultiConfig;

  // Find the target instance
  let found = false;

  // Check root config
  if (existing.name === name) {
    found = true;
    existing.active = true;
  } else if (existing.active !== undefined) {
    existing.active = false;
  }

  // Check and update configs array
  if (existing.configs) {
    for (const c of existing.configs) {
      if (c.name === name) {
        found = true;
        c.active = true;
      } else if (c.active !== undefined) {
        c.active = false;
      }
    }
  }

  if (!found) {
    throw new Error(`Instance "${name}" not found`);
  }

  await saveDwJson(existing, dwJsonPath);
}

/**
 * Options for updating an instance's config in dw.json.
 */
export interface UpdateInstanceConfigOptions {
  /** Path to dw.json (defaults to ./dw.json in projectDirectory or cwd) */
  path?: string;
  /** Starting directory for search */
  projectDirectory?: string;
  /** Instance name to update; defaults to the active config, then the root config */
  instance?: string;
}

function camelToKebabCase(str: string): string {
  return str.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

/**
 * Updates fields of an existing instance config in dw.json.
 *
 * Fields are written in kebab-case (e.g. `webdav-hostname`). Any existing key
 * that resolves to the same field — a camelCase or legacy alias such as
 * `webdav-server` or `passphrase` — is replaced so the new value takes effect.
 * Fields set to `undefined` are removed.
 *
 * @param patch - Fields to set, using canonical camelCase names
 * @param options - dw.json location and target instance
 * @returns The path of the updated dw.json and the name of the updated instance
 * @throws Error if dw.json doesn't exist or the instance is not found
 */
export async function updateInstanceConfig(
  patch: Partial<DwJsonConfig>,
  options: UpdateInstanceConfigOptions = {},
): Promise<{name?: string; path: string}> {
  const dwJsonPath = options.path ?? path.join(options.projectDirectory || process.cwd(), 'dw.json');

  let content: string;
  try {
    content = await fsp.readFile(dwJsonPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('No dw.json file found');
    }
    throw error;
  }

  const existing = JSON.parse(content) as DwJsonMultiConfig;
  const target = selectConfig(existing, options.instance) as Record<string, unknown> | undefined;
  if (!target) {
    throw new Error(`Instance "${options.instance}" not found`);
  }

  // Rebuild the entry so a replaced key keeps its position in the file.
  const entries = Object.entries(target);
  for (const [field, value] of Object.entries(patch)) {
    const matches = (key: string) => (CONFIG_KEY_ALIASES[key] ?? kebabToCamelCase(key)) === field;
    const position = entries.findIndex(([key]) => matches(key));
    const remaining = entries.filter(([key]) => !matches(key));
    if (value !== undefined) {
      remaining.splice(position === -1 ? remaining.length : position, 0, [camelToKebabCase(field), value]);
    }
    entries.splice(0, entries.length, ...remaining);
  }
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, Object.fromEntries(entries));

  await saveDwJson(existing, dwJsonPath);
  return {name: target.name as string | undefined, path: dwJsonPath};
}

/**
 * Loads configuration from a dw.json file.
 *
 * If an explicit path is provided, uses that file. Otherwise, looks for dw.json
 * in the projectDirectory (or cwd). Does NOT search parent directories.
 *
 * Use `findDwJson()` if you need to search upward through parent directories.
 *
 * @param options - Loading options
 * @returns The parsed config with its path, or undefined if no dw.json found
 *
 * @example
 * // Load from ./dw.json (current directory)
 * const result = loadDwJson();
 * if (result) {
 *   console.log(`Loaded from ${result.path}`);
 *   console.log(result.config.hostname);
 * }
 *
 * // Load from specific directory
 * const result = loadDwJson({ projectDirectory: '/path/to/project' });
 *
 * // Use named instance
 * const result = loadDwJson({ instance: 'staging' });
 *
 * // Explicit path
 * const result = loadDwJson({ path: './config/dw.json' });
 */
export async function loadDwJson(options: LoadDwJsonOptions = {}): Promise<LoadDwJsonResult | undefined> {
  const logger = getLogger();

  // If explicit path provided, use it. Otherwise default to ./dw.json (no upward search)
  const dwJsonPath =
    options.path ?? path.join(options.projectDirectory || options.workingDirectory || process.cwd(), 'dw.json');

  logger.trace({path: dwJsonPath}, '[DwJsonSource] Checking for config file');

  try {
    await fsp.access(dwJsonPath);
  } catch {
    logger.trace({path: dwJsonPath}, '[DwJsonSource] No config file found');
    return undefined;
  }

  try {
    const content = await fsp.readFile(dwJsonPath, 'utf8');
    const raw = JSON.parse(content) as Record<string, unknown>;

    // Normalize root-level keys to camelCase
    const normalized = normalizeConfigKeys(raw) as DwJsonMultiConfig;

    // Normalize keys in each configs[] item
    if (Array.isArray(normalized.configs)) {
      normalized.configs = normalized.configs.map(
        (item) => normalizeConfigKeys(item as Record<string, unknown>) as DwJsonConfig,
      );
    }

    const config = selectConfig(normalized, options.instance);
    if (!config) {
      return undefined;
    }
    return {
      config,
      path: dwJsonPath,
    };
  } catch (error) {
    // Invalid JSON or read error - log at trace level and re-throw
    // The resolver will catch this and create a SOURCE_ERROR warning
    const message = error instanceof Error ? error.message : String(error);
    logger.trace({path: dwJsonPath, error: message}, '[DwJsonSource] Failed to parse config file');
    throw error;
  }
}
