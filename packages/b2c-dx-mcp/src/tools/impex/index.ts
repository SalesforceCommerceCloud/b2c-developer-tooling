/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {
  importSiteArchiveFiles,
  importSiteArchivePath,
  SITE_ARCHIVE_FILES_MAX,
  SITE_ARCHIVE_FILES_MAX_BYTES,
  type ImportSiteArchiveFilesResult,
  type SiteArchiveFilesStage,
} from '@salesforce/b2c-tooling-sdk/operations/jobs';
import type {McpTool} from '../../utils/index.js';
import {createToolAdapter, jsonResult, type ServicesLoader} from '../adapter.js';
import {IMPORT_BACKGROUND_AFTER_MS} from '../background.js';
import {resolveLocalPath} from '../webdav/files.js';

export const SITE_IMPORT_SKILL_URI = 'skill://mcp/b2c-mcp-site-import/SKILL.md';
const SITE_IMPORT_SKILL_REQUIRED = `SITE_IMPORT_SKILL_REQUIRED: Read ${SITE_IMPORT_SKILL_URI} through resources or skills_read, then retry with skillRead: true.`;

/** How long the tool waits for the import job before returning; the job itself keeps running. */
export const SITE_IMPORT_WAIT_SECONDS = 15 * 60;
const JOB_KEEPS_RUNNING =
  'The import job keeps running on the instance; check the job execution before importing again.';

/** How often to repeat the upload message, so a long upload still shows progress. */
const UPLOAD_HEARTBEAT_MS = 10_000;
function mebibytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** Progress text for an import step. */
export function describeStage(stage: SiteArchiveFilesStage): string {
  const part = 'part' in stage && stage.part ? `Part ${stage.part.index}/${stage.part.total}: ` : '';
  switch (stage.stage) {
    case 'archiving': {
      return `${part}Building the archive`;
    }
    case 'starting': {
      return `${part}Starting the import job`;
    }
    case 'uploading': {
      return `${part}Uploading ${stage.filename} (${mebibytes(stage.bytes)})`;
    }
    case 'validating': {
      return `Validating ${stage.xmlFiles} XML file${stage.xmlFiles === 1 ? '' : 's'}`;
    }
  }
}

/** `waitForJob` throws a plain Error on timeout. */
function isWaitTimeout(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith('Timeout waiting for job ');
}

interface SiteArchiveImportInput {
  files?: Array<{path: string; content: string}>;
  sourcePath?: string;
  projectDirectory?: string;
  skillRead: true;
  dryRun?: boolean;
  archiveName?: string;
}

export interface SiteArchiveImportInjections {
  importSiteArchiveFiles?: typeof importSiteArchiveFiles;
  importSiteArchivePath?: typeof importSiteArchivePath;
}

export function createSiteArchiveImportTool(
  loadServices: ServicesLoader,
  injections: SiteArchiveImportInjections = {},
): McpTool {
  const runFiles = injections.importSiteArchiveFiles ?? importSiteArchiveFiles;
  const runPath = injections.importSiteArchivePath ?? importSiteArchivePath;
  return createToolAdapter<SiteArchiveImportInput, ImportSiteArchiveFilesResult>(
    {
      name: 'site_archive_import',
      searchHint: 'impex write merge discount rule promotion',
      effect: 'destructive',
      idempotent: false,
      openWorld: true,
      description: `Read ${SITE_IMPORT_SKILL_URI} first. Imports a site archive: XML files given as text (e.g. promotion discount rules, which have no SCAPI write), or a local archive directory or .zip in the project. Validates every XML file against its schema (no separate validate_xml_schema call needed), then runs the archive job. Nothing is uploaded if a file fails. Merges into existing data.`,
      toolsets: ['SCAPI'],
      requiresInstance: true,
      inputSchema: {
        files: z
          .array(
            z
              .object({
                path: z.string().min(1).max(512).describe('Path in the archive, e.g. sites/RefArch/promotions.xml.'),
                content: z.string().min(1).describe('File text.'),
              })
              .strict(),
          )
          .min(1)
          .max(SITE_ARCHIVE_FILES_MAX)
          .optional()
          .describe(
            `Archive files; ${SITE_ARCHIVE_FILES_MAX_BYTES / 1024 / 1024} MiB total. Supply exactly one of files, sourcePath.`,
          ),
        sourcePath: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Local archive directory (sites/, catalogs/, ...) or .zip within projectDirectory (relative to it); large ones split.',
          ),
        skillRead: z
          .literal(true, {error: SITE_IMPORT_SKILL_REQUIRED})
          .describe('Set true only after reading the site import skill (MCP resource or skills_read({uri})).'),
        dryRun: z
          .boolean()
          .optional()
          .describe('Validate only, without uploading or importing. Every call validates. Default false.'),
        archiveName: z
          .string()
          .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
          .optional()
          .describe('Archive name on the instance. Default import-<timestamp>. A .zip sourcePath keeps its own name.'),
      },
      async execute(args, context) {
        if (args.skillRead !== true) throw new Error(SITE_IMPORT_SKILL_REQUIRED);
        const {continueAsTask, reportProgress, signal} = context;
        if ((args.files === undefined) === (args.sourcePath === undefined)) {
          throw new Error('Supply exactly one of files, sourcePath.');
        }
        const instance = context.b2cInstance!;
        let heartbeat: NodeJS.Timeout | undefined;
        let toBackground: NodeJS.Timeout | undefined;
        let latest: string | undefined;
        const stopHeartbeat = () => clearInterval(heartbeat);
        const report = (message: string) => {
          latest = message;
          reportProgress?.(message);
        };
        const options = {
          dryRun: args.dryRun,
          archiveName: args.archiveName,
          signal,
          // Once validation passes, sign in while the user waits on the call; then an import that takes
          // longer than IMPORT_BACKGROUND_AFTER_MS (upload or job) continues in the background.
          beforeUpload: continueAsTask
            ? async () => {
                await instance.authenticate(['webdav', 'api']);
                toBackground = setTimeout(() => continueAsTask(latest), IMPORT_BACKGROUND_AFTER_MS);
                toBackground.unref();
              }
            : undefined,
          onStage(stage: SiteArchiveFilesStage) {
            stopHeartbeat();
            const message = describeStage(stage);
            report(message);
            if (stage.stage === 'uploading') {
              const started = Date.now();
              heartbeat = setInterval(
                () => report(`${message}, ${Math.round((Date.now() - started) / 1000)}s`),
                UPLOAD_HEARTBEAT_MS,
              );
              heartbeat.unref();
            }
          },
          waitOptions: {
            timeoutSeconds: SITE_IMPORT_WAIT_SECONDS,
            signal,
            onPoll({status, elapsedSeconds}: {status: string; elapsedSeconds: number}) {
              stopHeartbeat();
              report(`Import job ${status} (${elapsedSeconds}s)`);
            },
          },
        };
        try {
          if (args.files) return await runFiles(instance, args.files, options);
          const source = await resolveLocalPath(context.services, args.sourcePath!, args.projectDirectory);
          return await runPath(instance, source, options);
        } catch (error) {
          // The instance keeps running the job; say so instead of implying the import failed.
          if (isWaitTimeout(error)) {
            throw new Error(`${error.message}. ${JOB_KEEPS_RUNNING}`, {cause: error});
          }
          throw error;
        } finally {
          stopHeartbeat();
          clearTimeout(toBackground);
        }
      },
      formatOutput: jsonResult,
    },
    loadServices,
  );
}
