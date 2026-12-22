/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * MCP Server Command - Salesforce B2C Commerce Developer Experience
 *
 * This is the main entry point for the B2C DX MCP server, built with oclif.
 * It exposes B2C Commerce developer tools to AI assistants via the
 * Model Context Protocol (MCP).
 *
 * ## Flags
 *
 * ### MCP-Specific Flags
 * | Flag | Env Variable | Description |
 * |------|--------------|-------------|
 * | `--toolsets` | `SFCC_TOOLSETS` | Comma-separated toolsets to enable (case-insensitive) |
 * | `--tools` | `SFCC_TOOLS` | Comma-separated individual tools to enable (case-insensitive) |
 *
 * ### Environment Variables for Telemetry
 * | Env Variable | Description |
 * |--------------|-------------|
 * | `SF_DISABLE_TELEMETRY` | Set to `true` to disable telemetry (sf CLI standard) |
 * | `SFCC_DISABLE_TELEMETRY` | Set to `true` to disable telemetry |
 * | `SFCC_APP_INSIGHTS_KEY` | Override connection string from package.json |
 *
 * ### Update Check
 * Once a day the server checks the npm registry for a newer release, without
 * delaying startup. The cached result adds a one-line notice to the server
 * instructions and appears as `version` in `config_inspect`. The check is off
 * when `SFCC_DISABLE_UPDATE_CHECK`, `SFCC_DISABLE_TELEMETRY`, or
 * `SF_DISABLE_TELEMETRY` is `true`, and in CI.
 *
 * ### MRT Flags (from MrtCommand.baseFlags)
 * | Flag | Env Variable | Description |
 * |------|--------------|-------------|
 * | `--api-key` | `MRT_API_KEY` | MRT API key for Managed Runtime operations |
 * | `--project` | `MRT_PROJECT` | MRT project slug (required for MRT tools) |
 * | `--environment` | `MRT_ENVIRONMENT` | MRT environment (e.g., staging, production) |
 * | `--cloud-origin` | `MRT_CLOUD_ORIGIN` | MRT cloud origin URL for environment-specific ~/.mobify config |
 *
 * ### B2C Instance Flags (from InstanceCommand.baseFlags)
 * | Flag | Env Variable | Description |
 * |------|--------------|-------------|
 * | `--server` | `SFCC_SERVER` | B2C instance hostname |
 * | `--code-version` | `SFCC_CODE_VERSION` | Code version for deployments |
 * | `--username` | `SFCC_USERNAME` | Username for Basic auth (WebDAV) |
 * | `--password` | `SFCC_PASSWORD` | WebDAV access key for Basic auth |
 * | `--client-id` | `SFCC_CLIENT_ID` | OAuth client ID |
 * | `--client-secret` | `SFCC_CLIENT_SECRET` | OAuth client secret |
 *
 * ### Global Flags (inherited from BaseCommand)
 * | Flag | Env Variable | Description |
 * |------|--------------|-------------|
 * | `--project-directory` | `SFCC_PROJECT_DIRECTORY` | Project directory (see note below) |
 * | `--config` | `SFCC_CONFIG` | Path to dw.json config file (auto-discovered if not provided) |
 * | `--instance` | `SFCC_INSTANCE` | Instance name from configuration file |
 * | `--log-level` | `SFCC_LOG_LEVEL` | Set logging verbosity (trace, debug, info, warn, error, silent) |
 * | `--debug` | `SFCC_DEBUG` | Enable debug logging |
 * | `--json` | - | Output logs as JSON lines |
 * | `--lang` | - | Language for messages |
 *
 * **Note on `--project-directory`**: Many MCP clients (Cursor, Claude Code) spawn servers from the
 * user's home directory (`~`) rather than the project directory. This flag is used for:
 * - Scaffolding tools (creating files in the correct project location)
 * - Any tool that needs to operate on the project directory
 *
 * Use `--project-directory` or `SFCC_PROJECT_DIRECTORY` env var to specify the actual project path.
 *
 * ## Configuration
 *
 * Different tools require different configuration:
 * - **MRT tools** (e.g., `mrt_logs_watch`) → MRT flags (--project, --api-key)
 * - **B2C instance tools** (e.g., `cartridge_deploy`, SCAPI) → Instance flags or dw.json
 * - **Local tools** (e.g., scaffolding) → None
 *
 * ### B2C Instance Configuration
 * Priority (highest to lowest):
 * 1. Flags (`--server`, `--username`, `--password`, `--client-id`, `--client-secret`, `--code-version`)
 * 2. Environment variables (via oclif flag env support)
 * 3. dw.json file (via `--config` flag or auto-discovered)
 *
 * ### MRT API Key
 * Priority (highest to lowest):
 * 1. `--api-key` flag
 * 2. `MRT_API_KEY` environment variable (SFCC_MRT_API_KEY also supported)
 * 3. `~/.mobify` config file (or `~/.mobify--[hostname]` if `--cloud-origin` is set)
 *
 * ## Toolset Validation
 *
 * - Invalid toolsets are ignored with a warning (server still starts)
 * - With no valid selection, all toolsets are enabled
 *
 * @example mcp.json - All toolsets
 * ```json
 * { "args": ["--toolsets", "all"] }
 * ```
 *
 * @example mcp.json - Specific toolsets
 * ```json
 * { "args": ["--toolsets", "CARTRIDGES,MRT"] }
 * ```
 *
 * @example mcp.json - MRT tools with project, environment, and API key
 * ```json
 * {
 *   "args": ["--toolsets", "MRT", "--project", "my-project", "--environment", "staging"],
 *   "env": { "MRT_API_KEY": "your-api-key" }
 * }
 * ```
 *
 * @example mcp.json - MRT tools with staging cloud origin (uses ~/.mobify--cloud-staging.mobify.com)
 * ```json
 * { "args": ["--toolsets", "MRT", "--project", "my-project", "--cloud-origin", "https://cloud-staging.mobify.com"] }
 * ```
 *
 * @example mcp.json - Cartridge tools with dw.json config
 * ```json
 * { "args": ["--toolsets", "CARTRIDGES", "--config", "/path/to/dw.json"] }
 * ```
 *
 * @example mcp.json - Cartridge tools with env vars
 * ```json
 * {
 *   "args": ["--toolsets", "CARTRIDGES"],
 *   "env": {
 *     "SFCC_HOSTNAME": "your-sandbox.demandware.net",
 *     "SFCC_CLIENT_ID": "your-client-id",
 *     "SFCC_CLIENT_SECRET": "your-client-secret"
 *   }
 * }
 * ```
 *
 * @example mcp.json - Enable debug logging
 * ```json
 * { "args": ["--toolsets", "all", "--debug"] }
 * ```
 */

import path from 'node:path';
import {Flags} from '@oclif/core';
import {
  BaseCommand,
  MrtCommand,
  InstanceCommand,
  loadConfig,
  extractInstanceFlags,
  extractMrtFlags,
} from '@salesforce/b2c-tooling-sdk/cli';
import type {LoadConfigOptions} from '@salesforce/b2c-tooling-sdk/cli';
import type {ResolvedB2CConfig} from '@salesforce/b2c-tooling-sdk/config';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {EnvSource, readProjectEnvironment} from '@salesforce/b2c-tooling-sdk/config';
import {setScapiBaseUrl} from '@salesforce/b2c-tooling-sdk/clients';
import {
  isRemoteScapiSchema,
  loadScapiSchemaOverrides,
  type ScapiSchemaDocument,
} from '@salesforce/b2c-tooling-sdk/scapi';
import {B2CDxMcpServer} from '../server.js';
import {Services, type ServicesResolutionInputs} from '../services.js';
import {ServerContext} from '../server-context.js';
import {UpdateCheck} from '../update-check.js';
import {registerToolsets} from '../registry.js';
import {TOOLSETS, type StartupFlags} from '../utils/index.js';
import type {ProjectContextInput} from '../tools/project-context.js';
import type {ServicesLoader} from '../tools/adapter.js';

/**
 * oclif Command that starts the B2C DX MCP server.
 *
 * Uses oclif's single-command strategy - this IS the CLI, not a subcommand.
 * Extends BaseCommand from @salesforce/b2c-tooling-sdk which provides:
 * - Global flags for config, logging, and debugging
 * - Structured pino logging via `this.logger`
 * - Automatic dw.json loading via `this.resolvedConfig`
 * - Automatic telemetry initialization via `this.telemetry`
 * - `this.config` - package.json metadata and standard config paths
 */
/** Server instructions sent at initialize; clients show them to the model and Codex also indexes them for tool search. */
export const SERVER_INSTRUCTIONS =
  'Salesforce B2C Commerce (SFCC/Demandware) tools. Search for b2c tools whenever a task involves cartridges, code deploys, instance or Managed Runtime logs, script debugging, WebDAV files, reading or changing instance data through SCAPI (catalogs, categories, products, orders, customers, jobs, sites), B2C docs or XSD schemas, or CIP analytics. ' +
  'Discover tool schemas before calling. Prefer dedicated tools; otherwise scapi_search/scapi_execute for Commerce APIs. ' +
  'Storefront code questions (which cartridge serves an endpoint, what middleware runs, overrides, hook order, Custom API wiring): project_inspect before reading files; security review: security_scan. ' +
  'Skills: load them through your client when it lists them; otherwise read skill:// URIs as MCP resources or with skills_read({uri: "<URI>"}). ' +
  'SCAPI: first read skill://mcp/b2c-mcp-scapi/SKILL.md. ' +
  'Analytics: cip_discover/cip_query; skill://mcp/b2c-mcp-cip/SKILL.md. ' +
  'Data SCAPI cannot write (e.g. promotion discount rules) or a local site archive directory: site_archive_import; first read skill://mcp/b2c-mcp-site-import/SKILL.md. ' +
  'New sandbox or realm setup (sample data, storefronts, replication): first read skill://b2c-cli/b2c-setup/SKILL.md. ' +
  'Production incidents (slow or failing storefront/APIs, external service failures, jobs, orders): first read skill://b2c-ops/b2c-production-triage/SKILL.md. ' +
  'Target instance, config and auth: config_inspect, not reading dw.json; it masks secrets and resolves multi-instance configurations. ' +
  'Missing credentials in config do not mean unauthenticated: instance tools may sign in through Account Manager in the browser; config_inspect shows how. ' +
  'Config, auth and deploy prerequisites skill://mcp/b2c-mcp-config/SKILL.md; debugging skill://mcp/b2c-mcp-debugger/SKILL.md; log search and queries skill://mcp/b2c-mcp-logs/SKILL.md; artifacts or dashboards skill://mcp/b2c-mcp-claude-artifacts/SKILL.md; ' +
  'skill index, setup and tool choice skill://mcp/b2c-mcp-server/SKILL.md; full catalog skill://index (b2c-ops runbooks for operations and incidents).';

export default class McpServerCommand extends BaseCommand<typeof McpServerCommand> {
  static description =
    'Salesforce B2C Commerce Developer Experience MCP Server - Expose B2C Commerce Developer Experience tools to AI assistants';

  static examples = [
    {
      description: 'All toolsets',
      command: '<%= config.bin %> --toolsets all',
    },
    {
      description: 'MRT tools with project and API key',
      command: '<%= config.bin %> --toolsets MRT --project my-project --api-key your-api-key',
    },
    {
      description: 'MRT tools with project, environment, and API key',
      command: '<%= config.bin %> --toolsets MRT --project my-project --environment staging --api-key your-api-key',
    },
    {
      description: 'Cartridge tools with explicit config',
      command: '<%= config.bin %> --toolsets CARTRIDGES --config /path/to/dw.json',
    },
    {
      description: 'Debug logging',
      command: '<%= config.bin %> --toolsets all --debug',
    },
  ];

  static flags = {
    // Inherit MRT flags (api-key, cloud-origin, project, environment)
    // Also includes BaseCommand flags (config, debug, log-level, etc.) - safe to re-spread
    ...MrtCommand.baseFlags,

    // Inherit Instance flags (server, code-version, username, password, client-id, client-secret)
    // These provide B2C instance configuration for tools like cartridge_deploy
    ...InstanceCommand.baseFlags,

    'allow-non-ga-tools': Flags.boolean({
      description: 'Deprecated compatibility flag; has no effect',
      hidden: true,
    }),

    // MCP-specific toolset selection flags
    toolsets: Flags.string({
      description: `Toolsets to enable (comma-separated; default: all). Options: all, ${TOOLSETS.join(', ')}`,
      env: 'SFCC_TOOLSETS',
      parse: async (input) => input.toUpperCase(),
    }),
    tools: Flags.string({
      description: 'Individual tools to enable (comma-separated)',
      env: 'SFCC_TOOLS',
      parse: async (input) => input.toLowerCase(),
    }),
    prompts: Flags.string({
      description:
        'Experimental: MCP prompts to serve (comma-separated names, or all). Default: none, and no prompts capability.',
      env: 'SFCC_PROMPTS',
      hidden: true,
      parse: async (input) => input.toLowerCase(),
    }),
    'disable-tasks': Flags.boolean({
      description:
        'Do not let long imports and deploys finish as background MCP tasks (the tasks extension), even for clients that support it.',
      env: 'SFCC_DISABLE_TASKS',
    }),
    'docs-topics': Flags.string({
      description:
        'Limit the documentation exposed by the docs tools to these categories (comma-separated allowlist). ' +
        'Options: script-api, job-step, commerce-api, pwa-kit-managed-runtime, sfnext, sfra, b2c-commerce, commerce-solutions, ocapi, tooling, ' +
        'help-admin, help-merchant, help-kb. ' +
        'Bounds the whole docs corpus; per-call category/storefront narrow within it. Unknown names are ignored.',
      env: 'SFCC_DOCS_TOPICS',
    }),
    'scapi-schemas': Flags.string({
      description:
        'Local SCAPI OpenAPI contracts for scapi_search and scapi_execute (comma-separated JSON files, directories or http(s) URLs). ' +
        'Each replaces the bundled or live contract with the same family/name/version from servers[0].url, or adds an API. ' +
        'Developer option for beta and pre-release APIs. Overrides the project config scapi-schemas (dw.json or project .env).',
      env: 'SFCC_SCAPI_SCHEMAS',
    }),
  };

  /** Signal that triggered shutdown (if any) - used to exit process after finally() */
  private shutdownSignal?: string;

  /** Promise that resolves when stdin closes (MCP client disconnects) */
  private stdinClosePromise?: Promise<void>;

  /**
   * Override finally() to wait for stdin close before stopping telemetry.
   * This ensures SERVER_STOPPED is sent before telemetry.stop() is called.
   */
  protected async finally(err: Error | undefined): Promise<void> {
    // Wait for stdin to close and SERVER_STOPPED to be sent
    // This keeps the command "running" until the MCP client disconnects
    await this.stdinClosePromise;

    // Now call super.finally() which sends COMMAND_SUCCESS and stops telemetry
    await super.finally(err);

    // Exit process if shutdown was triggered by a signal (SIGINT/SIGTERM)
    // Catching these signals prevents Node's default exit behavior
    if (this.shutdownSignal === 'SIGINT' || this.shutdownSignal === 'SIGTERM') {
      // eslint-disable-next-line n/no-process-exit, unicorn/no-process-exit
      process.exit(0);
    }
  }

  /**
   * Loads configuration from flags, environment variables, and config files.
   *
   * Combines configuration from both InstanceCommand (B2C instance) and MrtCommand (MRT)
   * since this command supports both B2C instance tools and MRT tools.
   *
   * Uses SDK helper functions for flag extraction:
   * - extractInstanceFlags() - B2C instance flags (--server, --username, etc.)
   * - extractMrtFlags() - MRT flags (--api-key, --project, etc.) and loading options
   *
   * Configuration file selection (highest to lowest):
   * 1. Per-call configPath
   * 2. Startup --config / SFCC_CONFIG
   * 3. SFCC_CONFIG from the selected project's .env
   * 4. dw.json in the selected project directory, plus the shared default
   *    dw.json from the tooling settings
   *
   * An explicit path (1-3) is used on its own; an empty one selects no dw.json.
   *
   * Values are then merged through the normal CLI resolver, including
   * environment, plugin, dw.json, ~/.mobify, and package.json sources.
   */
  protected override async loadConfiguration(projectContext?: ProjectContextInput): Promise<ResolvedB2CConfig> {
    const mrt = extractMrtFlags(this.flags as Record<string, unknown>);
    const baseOptions = this.flags ? this.getBaseConfigOptions() : {};
    const effectiveProjectDirectory = path.resolve(
      projectContext?.projectDirectory ?? baseOptions.projectDirectory ?? process.cwd(),
    );
    const projectEnvironment = this.loadProjectEnvironment(effectiveProjectDirectory);

    const projectConfigPath = projectEnvironment?.SFCC_CONFIG;
    const configPath =
      (projectContext?.configPath
        ? path.resolve(effectiveProjectDirectory ?? process.cwd(), projectContext.configPath)
        : undefined) ??
      baseOptions.configPath ??
      // An empty SFCC_CONFIG selects no dw.json, as in the CLI.
      (projectConfigPath
        ? path.isAbsolute(projectConfigPath)
          ? projectConfigPath
          : path.resolve(effectiveProjectDirectory, projectConfigPath)
        : projectConfigPath);
    const options: LoadConfigOptions = {
      ...baseOptions,
      ...mrt.options,
      configPath,
      // The selected project's .env supplies Storefront Next fallbacks below dw.json.
      envFile: projectEnvironment ? path.join(effectiveProjectDirectory, '.env') : baseOptions.envFile,
      instance: projectContext?.instanceName ?? baseOptions.instance,
      projectDirectory: effectiveProjectDirectory,
      workingDirectory: effectiveProjectDirectory,
    };

    // Combine B2C instance flags and MRT config flags
    const flagConfig = {
      ...extractInstanceFlags(this.flags as Record<string, unknown>),
      ...mrt.config,
    };

    const config = await loadConfig(flagConfig, options, {
      before: projectEnvironment ? [new EnvSource(projectEnvironment)] : undefined,
    });
    // Internal SCAPI origin override follows the project resolved for this call.
    setScapiBaseUrl(config.values.scapiBaseUrl);
    return config;
  }

  /**
   * Loads configuration and creates a new Services instance.
   *
   * This method loads configuration files (dw.json, ~/.mobify) on each call,
   * allowing tools to pick up changes to configuration between invocations.
   * Flags remain the same (parsed once at startup).
   *
   * @returns A new Services instance with loaded configuration
   */
  protected async loadServices(projectContext?: ProjectContextInput): Promise<Services> {
    const config = await this.loadConfiguration(projectContext);
    const baseOptions = this.flags ? this.getBaseConfigOptions() : {};
    const configuredProjectDirectory = baseOptions.projectDirectory;
    const effectiveProjectDirectory = path.resolve(
      projectContext?.projectDirectory ?? configuredProjectDirectory ?? process.cwd(),
    );
    const projectEnvironment = this.loadProjectEnvironment(effectiveProjectDirectory);
    const projectConfigPath = projectEnvironment?.SFCC_CONFIG;
    let primaryConfiguration: ServicesResolutionInputs['primaryConfiguration'];
    if (projectContext?.configPath) {
      primaryConfiguration = {
        path: path.resolve(effectiveProjectDirectory, projectContext.configPath),
        source: 'argument',
      };
    } else if (baseOptions.configPath !== undefined) {
      primaryConfiguration = {path: baseOptions.configPath && path.resolve(baseOptions.configPath), source: 'server'};
    } else if (projectConfigPath === undefined) {
      primaryConfiguration = {path: path.join(effectiveProjectDirectory, 'dw.json'), source: 'projectDirectory'};
    } else {
      primaryConfiguration = {
        path:
          projectConfigPath && !path.isAbsolute(projectConfigPath)
            ? path.resolve(effectiveProjectDirectory, projectConfigPath)
            : projectConfigPath,
        source: 'projectEnvironment',
      };
    }

    return Services.fromResolvedConfig(config, projectEnvironment, {
      projectDirectory: {
        path: effectiveProjectDirectory,
        source: projectContext?.projectDirectory ? 'argument' : configuredProjectDirectory ? 'config' : 'cwd',
      },
      primaryConfiguration,
    });
  }

  /**
   * Main entry point - starts the MCP server.
   *
   * Execution flow:
   * 1. BaseCommand.init() parses flags, loads config, and initializes telemetry
   * 2. Filter and validate toolsets (invalid ones are skipped with warning)
   * 3. Create B2CDxMcpServer instance with telemetry from BaseCommand
   * 4. Create Services via Services.fromResolvedConfig() using already-resolved config
   * 5. Register tools based on --toolsets and --tools flags
   * 6. Connect to stdio transport (JSON-RPC over stdin/stdout)
   * 7. Log startup message via structured logger
   *
   * @throws Never throws - invalid toolsets are filtered, not rejected
   *
   * BaseCommand provides:
   * - `this.flags` - Parsed flags including global flags (config, debug, log-level, etc.)
   * - `this.resolvedConfig` - Loaded dw.json configuration
   * - `this.logger` - Structured pino logger
   * - `this.telemetry` - Telemetry instance (auto-initialized from package.json config)
   *
   * oclif provides standard config paths via `this.config`:
   * - `this.config.configDir` - User config (~/.config/b2c)
   * - `this.config.dataDir` - User data (~/.local/share/b2c) - shared with b2c-cli for plugin discovery
   * - `this.config.cacheDir` - Cache (~/.cache/b2c)
   * These can be exposed to Services if needed for features like telemetry or caching.
   */
  async run(): Promise<void> {
    if (this.flags['allow-non-ga-tools']) {
      this.logger.warn(
        '--allow-non-ga-tools is deprecated and has no effect. You can remove it from your MCP configuration.',
      );
    }

    // Flags are already parsed by BaseCommand.init()
    // Parse toolsets and tools from comma-separated strings
    // Note: toolsets are uppercased, tools are lowercased by their parse functions
    const startupFlags: StartupFlags = {
      toolsets: this.flags.toolsets ? this.flags.toolsets.split(',').map((s) => s.trim()) : undefined,
      tools: this.flags.tools ? this.flags.tools.split(',').map((s) => s.trim()) : undefined,
      configPath: this.getConfigPathFlag(),
      // Default project directory for tool calls. oclif handles the environment fallback.
      projectDirectory: this.flags['project-directory'],
      // Docs topic allowlist (bounds the docs corpus at startup). Flag first
      // (--docs-topics / SFCC_DOCS_TOPICS), else config `docsCategories`
      // (dw.json `docs-categories`, SFCC_DOCS_CATEGORIES, package.json).
      docsTopics: this.flags['docs-topics'] ?? this.resolvedConfig?.values.docsCategories?.join(','),
      scapiSchemas: await this.loadLocalScapiSchemas(),
      prompts: this.flags.prompts
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };

    // Add toolsets to telemetry attributes
    if (this.telemetry && startupFlags.toolsets) {
      this.telemetry.addAttributes({toolsets: startupFlags.toolsets.join(', ')});
    }

    const loadServices = this.loadServices.bind(this) as ServicesLoader;
    let activeServer: B2CDxMcpServer | undefined;
    const updateCheck = new UpdateCheck({
      packageName: this.config.name,
      currentVersion: this.config.version,
      cacheFile: this.config.cacheDir ? path.join(this.config.cacheDir, 'mcp-update.json') : undefined,
    });
    const updateNote = updateCheck.note();
    const handle = serveStdio(
      async () => {
        // A protocol probe may be discarded; each factory instance owns its state.
        const context = new ServerContext({updateCheck});
        const server = new B2CDxMcpServer(
          {
            name: this.config.name,
            version: this.config.version,
          },
          {
            capabilities: {
              resources: {},
              tools: {},
            },
            telemetry: this.telemetry,
            cleanup: () => context.destroyAll(),
            projectDirectory: this.flags['project-directory'],
            tasks: !this.flags['disable-tasks'],
            cacheHints: {
              'tools/list': {ttlMs: 300_000, cacheScope: 'private'},
              'resources/list': {ttlMs: 300_000, cacheScope: 'private'},
              'resources/templates/list': {ttlMs: 300_000, cacheScope: 'private'},
              'resources/read': {ttlMs: 300_000, cacheScope: 'private'},
            },
            instructions: SERVER_INSTRUCTIONS + (updateNote ? ` ${updateNote}` : ''),
          },
        );

        activeServer = server;
        await registerToolsets(startupFlags, server, loadServices, context);
        return server;
      },
      {onerror: (error) => this.logger.error({err: error}, 'MCP transport error')},
    );

    // Create promise that resolves when server stops (stdin close or signal)
    // This allows finally() to wait for SERVER_STOPPED before stopping telemetry
    this.stdinClosePromise = new Promise((resolve) => {
      let stopping = false;
      const sendStopAndResolve = (signal: string): void => {
        if (stopping) return;
        stopping = true;
        this.shutdownSignal = signal;
        // EOF may already have started SDK teardown; await the same cleanup before telemetry stops.
        const cleanup = handle.close().then(() => activeServer?.close());
        cleanup
          .catch(() => {})
          .then(() => {
            this.telemetry?.sendEvent('SERVER_STOPPED', {signal});
            const flushPromise = this.telemetry?.flush() ?? Promise.resolve();
            return flushPromise;
          })
          .then(() => resolve())
          .catch(() => resolve());
      };

      // Handle stdin close (MCP client disconnects normally)
      process.stdin.on('close', () => sendStopAndResolve('stdin_close'));

      // Handle Ctrl+C
      process.on('SIGINT', () => sendStopAndResolve('SIGINT'));

      // Handle kill signal
      process.on('SIGTERM', () => sendStopAndResolve('SIGTERM'));
    });

    this.logger.info({version: this.config.version}, 'MCP Server running on stdio');
    // Refreshes the cache for config_inspect and the next session's instructions; never blocks startup.
    updateCheck.refresh();
  }

  /** Load --scapi-schemas once at startup; relative paths resolve from the project directory. */
  private async loadLocalScapiSchemas(): Promise<readonly ScapiSchemaDocument[] | undefined> {
    const value = this.flags['scapi-schemas'];
    if (!value) return undefined;
    const base = this.flags['project-directory'] ?? process.cwd();
    const paths = value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => (isRemoteScapiSchema(entry) ? entry : path.resolve(base, entry)));
    let documents: ScapiSchemaDocument[];
    try {
      documents = await loadScapiSchemaOverrides(paths);
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error));
    }
    this.logger.info(
      {scapiSchemas: documents.map((document) => document.entry.id)},
      `Using ${documents.length} local SCAPI contract(s)`,
    );
    return documents;
  }

  /** Parse a project's .env without mutating the long-lived MCP process environment. */
  private loadProjectEnvironment(projectDirectory?: string): Record<string, string | undefined> | undefined {
    if (!projectDirectory) return undefined;

    const envPath = path.join(projectDirectory, '.env');
    try {
      return readProjectEnvironment(projectDirectory);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger?.warn({envPath, error: message}, '[Config] Failed to load project .env file');
    }
    return undefined;
  }
}
