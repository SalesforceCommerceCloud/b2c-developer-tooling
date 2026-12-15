/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Services module providing dependency injection for MCP tools.
 *
 * The {@link Services} class is the central dependency container for tools,
 * providing:
 * - Pre-resolved B2CInstance for WebDAV/OCAPI operations
 * - Pre-resolved MRT authentication for Managed Runtime operations
 * - MRT project/environment configuration
 * - File system utilities for local operations
 *
 * ## Creating Services
 *
 * Use {@link Services.fromResolvedConfig} with an already-resolved configuration:
 *
 * ```typescript
 * // In a command that extends BaseCommand
 * const services = Services.fromResolvedConfig(this.resolvedConfig);
 * ```
 *
 * ## Resolution Pattern
 *
 * B2C instance and MRT auth are resolved for each tool call, so edits to project
 * configuration are picked up without restarting the server.
 *
 * **B2C Instance** (for WebDAV/OCAPI tools):
 * - Flags (highest priority) merged with dw.json (auto-discovered or via --config)
 *
 * **MRT Auth** (for Managed Runtime tools):
 * 1. `--api-key` flag (oclif also checks `MRT_API_KEY` env var; `SFCC_MRT_API_KEY` also supported)
 * 2. `~/.mobify` config file (or `~/.mobify--[hostname]` if `--cloud-origin` is set)
 *
 * **MRT Origin** (for Managed Runtime API URL):
 * 1. `--cloud-origin` flag (oclif also checks `MRT_CLOUD_ORIGIN` env var; `SFCC_MRT_CLOUD_ORIGIN` also supported)
 * 2. `mrtOrigin` field in dw.json
 * 3. Default: `https://cloud.mobify.com`
 *
 * @module services
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import {describeInstanceAuth, type AuthStrategy, type InstanceAuthSummary} from '@salesforce/b2c-tooling-sdk/auth';
import {configSourceHint} from '@salesforce/b2c-tooling-sdk/cli';
import {getB2CConfigDirectory, type ResolvedB2CConfig} from '@salesforce/b2c-tooling-sdk/config';
import {ObjectTypesClient} from '@salesforce/b2c-tooling-sdk/operations/object-types';
import type {LogsApiContext} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {
  SafetyGuard,
  resolveEffectiveSafetyConfig,
  loadGlobalSafetyConfig,
  rememberApprovals,
  type SafetyConfig,
} from '@salesforce/b2c-tooling-sdk/safety';
import {openBrowserForTool} from './utils/browser-login.js';
import {askToApproveRequest} from './utils/safety-approval.js';
import {isPathWithin} from './utils/paths.js';
import type {ConfigurationResolutionSource, ProjectDirectoryInfo, ToolResolution} from './tools/project-context.js';
import {
  createCustomApisClient,
  createLogsClient,
  createMetricsClient,
  createScapiSchemasClient,
  toOrganizationId,
  WebDavClient,
  globalMiddlewareRegistry,
  createSafetyMiddleware,
  type CustomApisClient,
  type MetricsClient,
  type ScapiSchemasClient,
} from '@salesforce/b2c-tooling-sdk/clients';

/**
 * MRT (Managed Runtime) configuration.
 * Groups auth, project, environment, and origin settings.
 */
export interface MrtConfig {
  /** Pre-resolved auth strategy for MRT API operations */
  auth?: AuthStrategy;
  /** MRT project slug from --project flag or MRT_PROJECT env var */
  project?: string;
  /** MRT environment from --environment flag or MRT_ENVIRONMENT env var */
  environment?: string;
  /** MRT API origin URL from --cloud-origin flag, MRT_CLOUD_ORIGIN env var, or mrtOrigin in dw.json */
  origin?: string;
}

/**
 * Options for Services constructor (internal).
 */
export interface ServicesOptions {
  /** Pre-resolved B2C instance (if configured) */
  b2cInstance?: B2CInstance;
  /** Pre-resolved MRT configuration (auth, project, environment) */
  mrtConfig?: MrtConfig;
  /** Resolved configuration for access to SCAPI settings */
  resolvedConfig: ResolvedB2CConfig;
  /** Project-scoped environment parsed from the effective project's .env file. */
  projectEnvironment?: Readonly<Record<string, string | undefined>>;
  /** Inputs needed to attribute project and primary-configuration selection. */
  resolution?: ServicesResolutionInputs;
}

/** Resolution inputs captured centrally by the MCP command for one tool call. */
export interface ServicesResolutionInputs {
  /** Effective project directory and its selection source. */
  projectDirectory: ProjectDirectoryInfo;
  /** Primary configuration candidate selected before the SDK resolver runs. */
  primaryConfiguration?: {
    path: string;
    source: Exclude<ConfigurationResolutionSource, 'globalDefault' | 'none'>;
  };
}

function createToolResolution(config: ResolvedB2CConfig, inputs?: ServicesResolutionInputs): ToolResolution {
  const configuredProjectDirectory = config.values.projectDirectory;
  const projectDirectory =
    inputs?.projectDirectory ??
    (configuredProjectDirectory
      ? {path: configuredProjectDirectory, source: 'config' as const}
      : {path: process.cwd(), source: 'cwd' as const});
  const dwJsonSource = config.sources.find((source) => source.name === 'DwJsonSource' && source.location);
  const configurationSource: ConfigurationResolutionSource = dwJsonSource
    ? dwJsonSource.scope === 'global'
      ? 'globalDefault'
      : (inputs?.primaryConfiguration?.source ?? 'projectDirectory')
    : 'none';

  return {
    projectDirectory,
    configuration: {
      ...(dwJsonSource?.location ? {path: dwJsonSource.location} : {}),
      source: configurationSource,
      ...(config.values.instanceName ? {instanceName: config.values.instanceName} : {}),
      ...(config.values.hostname ? {hostname: config.values.hostname} : {}),
    },
  };
}

/**
 * Services class that provides utilities for MCP tools.
 *
 * Use the static `Services.fromResolvedConfig()` factory method to create
 * an instance from an already-resolved configuration.
 *
 * @example
 * ```typescript
 * // In a command that extends BaseCommand
 * const services = Services.fromResolvedConfig(this.resolvedConfig);
 *
 * // Access resolved config
 * services.b2cInstance;        // B2CInstance | undefined
 * services.mrtConfig.auth;     // AuthStrategy | undefined
 * services.mrtConfig.project;  // string | undefined
 * ```
 */
export class Services {
  /**
   * Pre-resolved B2C instance for WebDAV/OCAPI operations.
   * Resolved for this tool call from server flags and project configuration.
   * Undefined if no B2C instance configuration was available.
   */
  public readonly b2cInstance?: B2CInstance;

  /**
   * Pre-resolved MRT configuration (auth, project, environment, origin).
   * Resolved for this tool call from server flags and MRT configuration.
   */
  public readonly mrtConfig: MrtConfig;

  /**
   * Resolved configuration for accessing SCAPI settings.
   * Provides access to shortCode, tenantId, and OAuth credentials.
   * @private
   */
  private readonly projectEnvironment: Readonly<Record<string, string | undefined>>;
  private readonly resolution: ToolResolution;
  private readonly resolvedConfig: ResolvedB2CConfig;

  public constructor(opts: ServicesOptions) {
    this.b2cInstance = opts.b2cInstance;
    this.mrtConfig = opts.mrtConfig ?? {};
    this.resolvedConfig = opts.resolvedConfig;
    this.projectEnvironment = opts.projectEnvironment ?? {};
    this.resolution = createToolResolution(opts.resolvedConfig, opts.resolution);
  }

  /**
   * Creates a Services instance from an already-resolved configuration.
   *
   * @param config - Already-resolved configuration from BaseCommand.resolvedConfig
   * @returns Services instance with resolved config
   *
   * @example
   * ```typescript
   * // In a command that extends BaseCommand
   * const services = Services.fromResolvedConfig(this.resolvedConfig);
   * ```
   */
  public static fromResolvedConfig(
    config: ResolvedB2CConfig,
    projectEnvironment?: Readonly<Record<string, string | undefined>>,
    resolution?: ServicesResolutionInputs,
  ): Services {
    // Build MRT config using factory methods
    const mrtConfig: MrtConfig = {
      auth: config.hasMrtConfig() ? config.createMrtAuth() : undefined,
      project: config.values.mrtProject,
      environment: config.values.mrtEnvironment,
      origin: config.values.mrtOrigin,
    };

    // Build B2C instance using factory method. Without Basic auth or an API client,
    // WebDAV tools fall back to a browser login with the built-in public client.
    // Browser logins go through the calling tool so clients can open the URL themselves.
    const b2cInstance = config.hasB2CInstanceConfig()
      ? config.createB2CInstance({defaultWebDavClient: true, openBrowser: openBrowserForTool})
      : undefined;

    return new Services({
      b2cInstance,
      mrtConfig,
      resolvedConfig: config,
      projectEnvironment,
      resolution,
    });
  }

  // ============================================
  // Internal OS Resource Access Methods
  // These are for internal use by tools, not exposed to AI assistants
  // ============================================

  /**
   * Suffix for "X required" configuration errors: points at the configuration guide when nothing
   * loaded, otherwise names the source kinds that did; both suggest config_inspect.
   */
  public configHint(): string {
    return configSourceHint(this.resolvedConfig.sources, 'config_inspect');
  }

  /**
   * Safety middleware for one tool call. Requests that need confirmation ask the
   * user through the calling client; an approval covers similar requests for
   * the rest of the call.
   *
   * @param guard - Guard to evaluate requests with; defaults to {@link resolveSafetyConfig}
   */
  public createSafetyMiddleware(
    guard = new SafetyGuard(this.resolveSafetyConfig()),
  ): ReturnType<typeof createSafetyMiddleware> {
    return createSafetyMiddleware(guard, undefined, {confirm: rememberApprovals(askToApproveRequest)});
  }

  /**
   * Check if a file or directory exists.
   *
   * @param targetPath - Path to check
   * @returns True if exists, false otherwise
   */
  public exists(targetPath: string): boolean {
    return fs.existsSync(targetPath);
  }

  /**
   * Get Basic auth credentials for SDAPI operations (script debugger).
   * Returns undefined if credentials are not configured.
   */
  public getBasicAuthCredentials(): undefined | {hostname: string; username: string; password: string} {
    const {hostname, username, password} = this.resolvedConfig.values;
    if (!hostname || !username || !password) return undefined;
    return {hostname, username, password};
  }

  /**
   * Get Custom APIs client for managing custom SCAPI endpoints.
   * Requires shortCode, tenantId, and OAuth credentials to be configured.
   *
   * @throws Error if shortCode, tenantId, or OAuth credentials are missing
   * @returns Typed Custom APIs client
   */
  public getCustomApisClient(): CustomApisClient {
    const {shortCode, tenantId} = this.resolvedConfig.values;

    if (!shortCode) {
      throw new Error(
        'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.' +
          this.configHint(),
      );
    }

    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }

    // This will throw if OAuth credentials are missing
    const oauthStrategy = this.getOAuthStrategy();

    return createCustomApisClient({shortCode, tenantId}, oauthStrategy);
  }

  /**
   * Get the current working directory.
   */
  public getCwd(): string {
    return process.cwd();
  }

  /**
   * Read an environment variable with the ambient process environment taking
   * precedence over the project-scoped .env value.
   */
  public getEnvironmentVariable(name: string): string | undefined {
    return process.env[name] ?? this.projectEnvironment[name];
  }

  /**
   * Get the user's home directory.
   */
  public getHomeDir(): string {
    return os.homedir();
  }

  /**
   * Describe how the configured instance authenticates and which stored
   * Account Manager sessions it uses. Reflects the session store at call
   * time, so a sign-in during a tool call shows up afterwards.
   */
  public getInstanceAuth(): InstanceAuthSummary {
    return describeInstanceAuth(this.resolvedConfig.values, {defaultWebDavClient: true});
  }

  /**
   * Get a Logs API context (client bound to the tenant) for searching
   * application logs. Requires shortCode, tenantId, and an API client (client credentials or JWT);
   * never starts a browser sign-in.
   *
   * @throws Error if shortCode, tenantId, or API client credentials are missing
   */
  public getLogsApiContext(): LogsApiContext {
    const {shortCode, tenantId} = this.resolvedConfig.values;
    if (!shortCode) {
      throw new Error(
        'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.' +
          this.configHint(),
      );
    }
    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }
    // API clients only (client credentials or JWT): a browser sign-in cannot get the sfcc.logs
    // scope, so it would only open a browser for a request that then fails.
    const scapi = this.b2cInstance?.scapiClientConfig;
    if (scapi) return {client: createLogsClient({shortCode, tenantId}, scapi.auth), tenantId, shortCode};
    if (!this.resolvedConfig.values.clientSecret) {
      throw new Error(
        'The Logs API needs an API client with a client secret (browser sign-in is not supported). ' +
          'Without one, read log files with logs_get_recent or logs_list_files.' +
          this.configHint(),
      );
    }
    const auth = this.resolvedConfig.createOAuth({allowedMethods: ['client-credentials']});
    return {client: createLogsClient({shortCode, tenantId}, auth), tenantId, shortCode};
  }

  /**
   * Get Metrics client for accessing SCAPI observability metrics.
   * Requires shortCode, tenantId, and OAuth credentials to be configured.
   *
   * @throws Error if shortCode, tenantId, or OAuth credentials are missing
   * @returns Typed Metrics client
   */
  public getMetricsClient(): MetricsClient {
    const {shortCode, tenantId} = this.resolvedConfig.values;

    if (!shortCode) {
      throw new Error(
        'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.' +
          this.configHint(),
      );
    }

    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }

    // This will throw if OAuth credentials are missing
    const oauthStrategy = this.getOAuthStrategy();

    return createMetricsClient({shortCode, tenantId}, oauthStrategy);
  }

  /**
   * Get an Object Definitions API client for system object type metadata.
   * Requires shortCode, tenantId, and OAuth credentials to be configured.
   *
   * @throws Error if shortCode, tenantId, or OAuth credentials are missing
   */
  public getObjectTypesClient(): ObjectTypesClient {
    const {shortCode, tenantId} = this.resolvedConfig.values;
    if (!shortCode) {
      throw new Error(
        'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.' +
          this.configHint(),
      );
    }
    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }
    return new ObjectTypesClient({shortCode, tenantId, auth: this.getOAuthStrategy()});
  }

  /**
   * Get organization ID for SCAPI API calls.
   * Ensures the tenant ID has the required f_ecom_ prefix.
   *
   * @throws Error if tenantId is not configured
   * @returns Organization ID with f_ecom_ prefix
   */
  public getOrganizationId(): string {
    const {tenantId} = this.resolvedConfig.values;

    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }

    return toOrganizationId(tenantId);
  }

  /**
   * Get OS platform information.
   */
  public getPlatform(): NodeJS.Platform {
    return os.platform();
  }

  /**
   * Get compact project and selected-configuration provenance for MCP results.
   * Detailed source graphs remain available through {@link getResolvedConfig}
   * for the config_inspect tool.
   */
  public getResolution(): ToolResolution {
    return {
      projectDirectory: {...this.resolution.projectDirectory},
      ...(this.resolution.configuration ? {configuration: {...this.resolution.configuration}} : {}),
      ...(this.resolution.directories ? {directories: {...this.resolution.directories}} : {}),
    };
  }

  /**
   * Get the resolved configuration (values, sources, warnings).
   *
   * Exposed for the `config_inspect` tool so agents can see the effective,
   * source-attributed configuration the server resolved. Callers displaying
   * these values must redact secrets (see `redactConfigValues`).
   *
   * @returns The resolved B2C configuration
   */
  public getResolvedConfig(): ResolvedB2CConfig {
    return this.resolvedConfig;
  }

  /**
   * Get SCAPI Schemas client for discovering available SCAPI APIs.
   * Requires shortCode, tenantId, and OAuth credentials to be configured.
   *
   * @throws Error if shortCode, tenantId, or OAuth credentials are missing
   * @returns Typed SCAPI Schemas client
   */
  public getScapiSchemasClient(): ScapiSchemasClient {
    const {shortCode, tenantId} = this.resolvedConfig.values;

    if (!shortCode) {
      throw new Error(
        'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.' +
          this.configHint(),
      );
    }

    if (!tenantId) {
      throw new Error(
        'Tenant ID required. Provide --tenant-id, set SFCC_TENANT_ID, or configure tenant-id in dw.json.' +
          this.configHint(),
      );
    }

    // This will throw if OAuth credentials are missing
    const oauthStrategy = this.getOAuthStrategy();

    return createScapiSchemasClient({shortCode, tenantId}, oauthStrategy);
  }

  /**
   * Get SCAPI shortCode from configuration.
   * Returns undefined if not configured.
   *
   * @returns shortCode or undefined
   */
  public getShortCode(): string | undefined {
    return this.resolvedConfig.values.shortCode;
  }

  /**
   * Get tenant ID from configuration.
   * Returns undefined if not configured.
   *
   * @returns tenantId or undefined
   */
  public getTenantId(): string | undefined {
    return this.resolvedConfig.values.tenantId;
  }

  /**
   * Get system temporary directory.
   */
  public getTmpDir(): string {
    return os.tmpdir();
  }

  /**
   * Get WebDAV client for file operations on B2C instances.
   * Requires hostname and WebDAV credentials to be configured.
   *
   * @throws Error if hostname or B2C instance is missing
   * @returns WebDAV client instance
   */
  public getWebDavClient(): WebDavClient {
    if (!this.b2cInstance) {
      throw new Error(
        'B2C instance required for WebDAV operations. Configure hostname and authentication in dw.json.' +
          this.configHint(),
      );
    }

    return this.b2cInstance.webdav;
  }

  /**
   * Join path segments.
   *
   * @param segments - Path segments to join
   * @returns Joined path
   */
  public joinPath(...segments: string[]): string {
    return path.join(...segments);
  }

  /**
   * List directory contents.
   *
   * @param dirPath - Directory path to list
   * @returns Array of directory entries
   */
  public listDirectory(dirPath: string): fs.Dirent[] {
    return fs.readdirSync(dirPath, {withFileTypes: true});
  }

  /**
   * Read a file from the filesystem.
   *
   * @param filePath - Path to the file
   * @param encoding - File encoding (default: utf8)
   * @returns File contents as a string
   */
  public readFile(filePath: string, encoding: 'ascii' | 'base64' | 'hex' | 'latin1' | 'utf8' = 'utf8'): string {
    return fs.readFileSync(filePath, {encoding});
  }

  // ============================================
  // SCAPI Helper Methods
  // ============================================

  /**
   * Resolve a path relative to the current working directory.
   *
   * @param segments - Path segments to join and resolve
   * @returns Absolute path
   */
  public resolvePath(...segments: string[]): string {
    return path.resolve(...segments);
  }

  /**
   * Resolve the effective project directory for a tool call, reporting which
   * source it came from.
   *
   * MCP clients disagree on the working directory a stdio server is spawned
   * with (Claude Code / Cursor often use the user's home directory rather than
   * the open project — see https://agent-plugins.org/plugin-authors/mcp-servers),
   * so the resolved value is deliberately explicit. Precedence:
   *
   *   1. `override` — a per-call `projectDirectory` tool argument (highest)
   *   2. `projectDirectory` from `--project-directory` / `SFCC_PROJECT_DIRECTORY`
   *   3. `process.cwd()` (fallback; unreliable across clients)
   *
   * Tools should surface the returned `{path, source}` in their output so the
   * agent can see which directory was used when it did not pass one explicitly.
   *
   * The `override` and configured values are returned as-supplied (not
   * re-resolved against cwd); callers pass absolute paths, and `path.resolve`
   * would otherwise drive-prefix a POSIX-style path on Windows.
   *
   * @param override - Optional explicit project directory from a tool argument
   * @returns The project directory and the source it was resolved from
   */
  public resolveProjectDirectory(override?: string): {path: string; source: 'argument' | 'config' | 'cwd'} {
    if (override) {
      return {path: override, source: 'argument'};
    }
    return {...this.resolution.projectDirectory};
  }

  /**
   * Safety policy for this server's instance: the user's safety settings, plus
   * the production or staging default when no safety settings are configured.
   */
  public resolveSafetyConfig(): SafetyConfig {
    const environment = Object.fromEntries(
      ['SFCC_SAFETY_LEVEL', 'SFCC_SAFETY_CONFIRM', 'SFCC_SAFETY_CONFIG'].map((name) => [
        name,
        this.getEnvironmentVariable(name),
      ]),
    );
    return resolveEffectiveSafetyConfig(
      this.resolvedConfig.values.safety,
      loadGlobalSafetyConfig(getB2CConfigDirectory(), environment, this.resolution.projectDirectory.path),
      environment,
      {target: this.resolvedConfig.values},
    );
  }

  /**
   * Resolve a path relative to the project directory.
   * If path is not supplied, returns the project directory.
   * Relative and absolute paths must resolve inside the project directory;
   * `..` segments or absolute paths that escape it are rejected. This check is
   * lexical; callers that read or create files should also confirm the real
   * path (see `resolveLocalPath` in the WebDAV tools) so symlinks cannot escape.
   *
   * An optional explicit project-directory override (typically a per-call
   * `projectDirectory` tool argument) takes precedence over the configured
   * project directory and cwd — see {@link Services.resolveProjectDirectory}.
   *
   * @param pathArg - Optional path to resolve
   * @param projectDirectoryOverride - Optional explicit project directory to resolve against
   * @returns Resolved absolute path
   * @throws Error if the path resolves outside the project directory
   */
  public resolveWithProjectDirectory(pathArg?: string, projectDirectoryOverride?: string): string {
    const projectDir = this.resolveProjectDirectory(projectDirectoryOverride).path;
    if (!pathArg) {
      return projectDir;
    }
    const resolved = path.resolve(projectDir, pathArg);
    if (!isPathWithin(path.resolve(projectDir), resolved)) {
      throw new Error(`Path must be within the project directory (${projectDir}): ${pathArg}`);
    }
    return resolved;
  }

  /** Run a tool with its resolved safety policy, without changing other calls. */
  public runWithSafety<T>(callback: () => T): T {
    const middleware = this.createSafetyMiddleware();
    return globalMiddlewareRegistry.runWithOverrides(
      [{name: 'cli-safety-guard', getMiddleware: () => middleware}],
      callback,
    );
  }

  /**
   * Get file or directory stats.
   *
   * @param targetPath - Path to get stats for
   * @returns File stats object
   */
  public stat(targetPath: string): fs.Stats {
    return fs.statSync(targetPath);
  }

  /**
   * Get OAuth strategy from resolved configuration.
   * Mirrors the pattern from OAuthCommand.getOAuthStrategy().
   *
   * @throws Error if OAuth credentials are not configured
   * @returns OAuth auth strategy
   * @private
   */
  private getOAuthStrategy(): AuthStrategy {
    if (!this.resolvedConfig.hasOAuthConfig()) {
      throw new Error(
        'OAuth client ID required. Provide --client-id, set SFCC_CLIENT_ID, or configure in dw.json.' +
          this.configHint(),
      );
    }

    // Use resolvedConfig factory to create OAuth strategy
    // This handles client-credentials vs implicit flow automatically
    return this.resolvedConfig.createOAuth();
  }
}
