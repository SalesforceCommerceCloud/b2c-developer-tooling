/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {listLogFiles, type ListLogsOptions, type LogFile} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {McpTool} from '../../utils/index.js';
import type {Services} from '../../services.js';
import type {ServerContext} from '../../server-context.js';
import {createToolAdapter, jsonResult} from '../adapter.js';

interface ListFilesInput {
  limit?: number;
  prefixes?: string[];
  sort_by?: 'date' | 'name' | 'size';
  sort_order?: 'asc' | 'desc';
}

/** Files of one prefix: how many, and when the newest changed. */
interface PrefixSummary {
  files: number;
  lastModified: Date;
  prefix: string;
}

interface ListFilesOutput {
  count: number;
  files: LogFile[];
  hint?: string;
  /** Every prefix found, so a limited list still shows what can be read. */
  prefixes: PrefixSummary[];
  /** Files found, including those past `limit`. */
  total: number;
}

const DEFAULT_LIMIT = 50;

function summarizePrefixes(files: LogFile[]): PrefixSummary[] {
  const byPrefix = new Map<string, PrefixSummary>();
  for (const file of files) {
    const summary = byPrefix.get(file.prefix);
    if (summary) {
      summary.files++;
      if (file.lastModified > summary.lastModified) summary.lastModified = file.lastModified;
    } else {
      byPrefix.set(file.prefix, {prefix: file.prefix, files: 1, lastModified: file.lastModified});
    }
  }
  return [...byPrefix.values()].sort((a, b) => a.prefix.localeCompare(b.prefix));
}

export interface LogsListFilesInjections {
  listLogFiles?: (instance: B2CInstance, options?: ListLogsOptions) => Promise<LogFile[]>;
}

export function createLogsListFilesTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsListFilesInjections,
): McpTool {
  const listLogFilesFn = injections?.listLogFiles ?? listLogFiles;
  return createToolAdapter<ListFilesInput, ListFilesOutput>(
    {
      name: 'logs_list_files',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description:
        'List B2C log files on the instance file system and their prefixes. To find errors or entries, use logs_search or logs_get_recent instead; use this only without the Logs API or to locate a named log file.',
      toolsets: ['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI'],
      requiresInstance: true,
      inputSchema: {
        prefixes: z
          .array(z.string())
          .optional()
          .describe('Log-prefix filter; omit for all. Paths may include subdirectories.'),
        sort_by: z.enum(['date', 'name', 'size']).optional().describe('Sort field. Defaults to "date".'),
        sort_order: z.enum(['asc', 'desc']).optional().describe('Sort order. Defaults to "desc".'),
        limit: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(`Maximum files, after sorting. Default: ${DEFAULT_LIMIT}; prefixes always lists every prefix.`),
      },
      async execute(args, context) {
        const files = await listLogFilesFn(context.b2cInstance!, {
          prefixes: args.prefixes,
          sortBy: args.sort_by ?? 'date',
          sortOrder: args.sort_order ?? 'desc',
        });
        const limit = args.limit ?? DEFAULT_LIMIT;
        const listed = files.slice(0, limit);
        const output: ListFilesOutput = {
          count: listed.length,
          files: listed,
          prefixes: summarizePrefixes(files),
          total: files.length,
        };
        if (listed.length < files.length) {
          output.hint = `${files.length - listed.length} more files; pass prefixes to list one kind, or raise limit.`;
        }
        return output;
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}
