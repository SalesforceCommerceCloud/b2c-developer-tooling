/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Cartridges toolset for B2C Commerce code operations.
 *
 * This toolset provides MCP tools for cartridge and code version management.
 *
 * @module tools/cartridges
 */

import {z} from 'zod';
import {deploySelectedFiles} from './selected-files.js';
import type {McpTool} from '../../utils/index.js';
import type {Services} from '../../services.js';
import {createToolAdapter, jsonResult} from '../adapter.js';
import {BACKGROUND_UPLOAD_BYTES, silentSignIn} from '../background.js';
import type {ProjectContextInput, ProjectDirectoryInfo} from '../project-context.js';
import {
  ACTIVATION_NEEDS_API_CLIENT,
  createScriptsBackend,
  findAndDeployCartridges,
  formatBytes,
  getActiveCodeVersion,
  maxArchiveBytesFromConfig,
} from '@salesforce/b2c-tooling-sdk/operations/code';
import type {
  DeployResult,
  DeployOptions,
  CodeVersion,
  UploadProgressInfo,
} from '@salesforce/b2c-tooling-sdk/operations/code';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import {getLogger} from '@salesforce/b2c-tooling-sdk/logging';

const PHASE_LABELS: Record<UploadProgressInfo['phase'], string> = {
  archiving: 'Archiving cartridges',
  cleanup: 'Cleaning up',
  unzipping: 'Unzipping',
  uploading: 'Uploading',
};

/** One-line deploy progress, e.g. `Uploading part 2 of 3 (4.2 MiB), 10s`. */
export function formatDeployProgress(info: UploadProgressInfo): string {
  const part = info.parts ? ` part ${info.part} of ${info.parts}` : '';
  const size = info.bytes === undefined ? '' : ` (${formatBytes(info.bytes)})`;
  const elapsed = info.elapsedSeconds > 0 ? `, ${info.elapsedSeconds}s` : '';
  return `${PHASE_LABELS[info.phase]}${part}${size}${elapsed}`;
}

/** Reminder shown after deploy so users add cartridges to the site cartridge path. */
/**
 * Whether a deploy progress update is the point to continue as a task. Only
 * large archives go to the background; small deploys finish in seconds. A task
 * cannot show a sign-in: the upload and unzip use WebDAV, and a reload also uses
 * OCAPI or SCAPI. When WebDAV might prompt, this waits for the unzip, by which
 * time the upload has signed in.
 */
function deployBackgroundRule(services: Services, reload: boolean): (info: UploadProgressInfo) => boolean {
  const reloadSilent = !reload || silentSignIn(services, ['ocapi', 'scapi']);
  const uploadSilent = reloadSilent && silentSignIn(services, ['webdav']);
  let largeArchive = false;
  return (info) => {
    if (info.phase === 'uploading' && info.elapsedSeconds === 0) {
      largeArchive = (info.bytes ?? 0) > BACKGROUND_UPLOAD_BYTES;
      return largeArchive && uploadSilent;
    }
    return info.phase === 'unzipping' && largeArchive && reloadSilent;
  };
}

const CARTRIDGE_PATH_REMINDER =
  "For a new cartridge, add it to your site's cartridge path in Business Manager: " +
  'Sites → Manage Sites → [your site] → Settings tab → Cartridges field.';

/**
 * Input type for cartridge_deploy tool.
 */
interface CartridgeDeployInput extends ProjectContextInput {
  /** Path to directory containing cartridges. */
  cartridgeDirectory?: string;
  codeVersion?: string;
  files?: string[];
  /** @deprecated Use cartridgeDirectory. */
  directory?: string;
  /** Only deploy these cartridge names */
  cartridges?: string[];
  /** Exclude these cartridge names */
  exclude?: string[];
  /** Reload code version after deploy */
  reload?: boolean;
}

/** Output type: deploy result plus reminder to update site cartridge path. */
interface CartridgeDeployOutput extends DeployResult {
  /** Effective project directory for configuration and relative path resolution. */
  projectDirectory: ProjectDirectoryInfo;
  /**
   * The absolute directory that was searched for cartridges. Reflected back so
   * the agent can confirm which location was used when `directory` was omitted
   * and the server fell back to the project directory or process cwd.
   */
  resolvedDirectory: string;
  /** Reminder to add deployed cartridges to the site cartridge path in Business Manager. */
  postInstructions?: string;
}

/**
 * Optional dependency injections for testing.
 */
interface CartridgeToolInjections {
  /** Mock findAndDeployCartridges function for testing */
  findAndDeployCartridges?: (instance: B2CInstance, directory: string, options: DeployOptions) => Promise<DeployResult>;
  /** Mock getActiveCodeVersion function for testing */
  getActiveCodeVersion?: (instance: B2CInstance) => Promise<CodeVersion | undefined>;
}

/**
 * Creates the cartridge_deploy tool.
 *
 * Deploys cartridges to a B2C Commerce instance via WebDAV:
 * 1. Finds cartridges by `.project` files in the specified directory
 * 2. Creates a zip archive of all cartridge directories
 * 3. Uploads the zip to WebDAV and triggers server-side unzip
 * 4. Optionally reloads the code version after deploy
 *
 * @param loadServices - Function that loads configuration and returns Services instance
 * @param injections - Optional dependency injections for testing
 * @returns The cartridge_deploy tool
 */
function createCartridgeDeployTool(
  loadServices: () => Promise<Services> | Services,
  injections?: CartridgeToolInjections,
): McpTool {
  const findAndDeployCartridgesFn = injections?.findAndDeployCartridges || findAndDeployCartridges;
  const getActiveCodeVersionFn = injections?.getActiveCodeVersion || getActiveCodeVersion;
  return createToolAdapter<CartridgeDeployInput, CartridgeDeployOutput>(
    {
      name: 'cartridge_deploy',
      searchHint: 'upload push sync code cartridges to instance sandbox code version',
      effect: 'destructive',
      idempotent: false,
      openWorld: true,
      description:
        'Find and deploy cartridges or selected files to B2C Commerce via WebDAV; overwrites matching remote files. ' +
        'Prerequisites (instance, credentials, code version): skill://mcp/b2c-mcp-config/SKILL.md. ' +
        "After deployment, add new cartridges to the site's cartridge path in Business Manager: Sites → Manage Sites → Settings tab → Cartridges.",
      toolsets: ['CARTRIDGES'],
      requiresInstance: true,
      usesProjectContext: true,
      inputSchema: {
        codeVersion: z
          .string()
          .regex(/^(?!\.{1,2}$)[A-Za-z0-9_.-]+$/)
          .max(256)
          .optional()
          .describe('Target version; defaults to configured, then active version.'),
        files: z
          .array(z.string().min(1))
          .min(1)
          .max(100)
          .optional()
          .describe(
            'Files within selected cartridges, relative to projectDirectory. Max 64 MiB; preserves other remote files.',
          ),
        cartridgeDirectory: z
          .string()
          .optional()
          .describe(
            'Optional cartridge discovery root. Relative paths resolve from projectDirectory. Defaults to projectDirectory.',
          ),
        directory: z
          .string()
          .optional()
          .describe(
            'Deprecated alias for cartridgeDirectory. cartridgeDirectory takes precedence when both are supplied.',
          ),
        cartridges: z
          .array(z.string())
          .optional()
          .describe('Cartridge names to deploy. Default: config cartridges, else all; [] deploys all.'),
        exclude: z
          .array(z.string())
          .optional()
          .describe('Cartridge names to skip after the include filter. Default: config exclude-cartridges.'),
        reload: z
          .boolean()
          .optional()
          .describe(
            'Activate/reload the target after upload, briefly toggling versions if already active. Default: false.',
          ),
      },
      async execute(args, context) {
        // Get instance from context (guaranteed by adapter when requiresInstance is true)
        const instance = context.b2cInstance!;
        const logger = getLogger();

        try {
          const scriptsBackend = createScriptsBackend({instance});
          // Fail before uploading: reloading switches the active version, which needs an API client.
          if (args.reload && scriptsBackend.name === 'webdav') {
            throw new Error(
              `Nothing was uploaded. Reloading the code version ${ACTIVATION_NEEDS_API_CLIENT} ` +
                'Deploy without reload to upload with your sign-in.',
            );
          }
          // If no code version specified, get the active one
          let codeVersion = args.codeVersion ?? instance.config.codeVersion;
          if (!codeVersion) {
            logger.debug('No code version specified, getting active version...');
            const active = injections?.getActiveCodeVersion
              ? await getActiveCodeVersionFn(instance)
              : await scriptsBackend.getActiveCodeVersion();
            if (!active?.id) {
              throw new Error(
                'No code version specified and the instance has no active code version. ' +
                  'Pass codeVersion, or set code-version in dw.json or SFCC_CODE_VERSION.',
              );
            }
            codeVersion = active.id;
          }

          if (!/^(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(codeVersion))
            throw new Error('Invalid code version: use a version ID, not a path.');
          instance.config.codeVersion = codeVersion;

          // Resolve directory path: relative paths are resolved relative to project directory, absolute paths are used as-is
          const projectDirectory = context.services.resolveProjectDirectory(args.projectDirectory);
          const directoryArgument = args.cartridgeDirectory ?? args.directory;
          const directory = context.services.resolveWithProjectDirectory(directoryArgument, args.projectDirectory);
          context.setResolvedDirectory('cartridgeDirectory', {
            path: directory,
            source: directoryArgument ? 'argument' : 'projectDirectory',
          });

          // Parse options
          const {continueAsTask, reportProgress, signal} = context;
          const toBackground = deployBackgroundRule(context.services, args.reload === true);
          const config = context.services.getResolvedConfig().values;
          const options: DeployOptions = {
            scriptsBackend,
            // Same fallback as `b2c code deploy`: the call's filters, else the project's config.
            include: args.cartridges ?? config.cartridges,
            exclude: args.exclude ?? config.excludeCartridges,
            reload: args.reload,
            ignoreDirs: config.cartridgeIgnoreDirs,
            maxArchiveBytes: maxArchiveBytesFromConfig(config.maxArchiveSize),
            onProgress:
              reportProgress || continueAsTask
                ? (info) => {
                    const message = formatDeployProgress(info);
                    if (continueAsTask && toBackground(info)) continueAsTask(message);
                    reportProgress?.(message);
                  }
                : undefined,
            signal,
          };

          // Log all computed variables before deploying
          logger.debug(
            {
              directory,
              codeVersion,
              include: options.include,
              exclude: options.exclude,
              reload: options.reload,
            },
            '[Cartridges] Deploying cartridges with computed options',
          );

          // Deploy cartridges
          const result = args.files
            ? await deploySelectedFiles(instance, directory, projectDirectory.path, args.files, options)
            : await findAndDeployCartridgesFn(instance, directory, options);

          return {
            ...result,
            projectDirectory,
            resolvedDirectory: directory,
            ...(args.files ? {} : {postInstructions: CARTRIDGE_PATH_REMINDER}),
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Cartridge deployment failed: ${message}`);
        }
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
  );
}

/**
 * Creates all tools for the CARTRIDGES toolset.
 *
 * @param loadServices - Function that loads configuration and returns Services instance
 * @param injections - Optional dependency injections for testing
 * @returns Array of MCP tools
 */
export function createCartridgesTools(
  loadServices: () => Promise<Services> | Services,
  injections?: CartridgeToolInjections,
): McpTool[] {
  return [createCartridgeDeployTool(loadServices, injections)];
}
