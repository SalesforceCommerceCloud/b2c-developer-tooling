/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {
  filterByLevel,
  filterBySearch,
  filterBySince,
  getRecentApiLogs,
  getRecentLogs,
  listLogFiles,
  LogsApiRequestError,
  parseSinceTime,
  InvalidTimeError,
  unreadCustomPrefixes,
  type GetRecentApiLogsOptions,
  type GetRecentApiLogsResult,
  type GetRecentLogsOptions,
  type LogsApiContext,
  type LogsSource,
  type ListLogsOptions,
  type LogEntry,
  type LogFile,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {McpTool} from '../../utils/index.js';
import type {Services} from '../../services.js';
import type {ServerContext} from '../../server-context.js';
import {createToolAdapter, jsonResult} from '../adapter.js';
import {
  buildApiQuery,
  hasApiOnlyFilters,
  logsApiEnabled,
  logsApiFilterSchema,
  logsSourceSchema,
  resolveToolLogsSource,
  type LogsApiFilterInput,
} from './logs-api-shared.js';

export interface LogsGetRecentInjections {
  getRecentApiLogs?: (ctx: LogsApiContext, options?: GetRecentApiLogsOptions) => Promise<GetRecentApiLogsResult>;
  getRecentLogs?: (instance: B2CInstance, options?: GetRecentLogsOptions) => Promise<LogEntry[]>;
  listLogFiles?: (instance: B2CInstance, options?: ListLogsOptions) => Promise<LogFile[]>;
}

const DEFAULT_PREFIXES = ['error', 'customerror'];
const DEFAULT_COUNT = 50;
const DEFAULT_MAX_MESSAGE_LENGTH = 2000;

interface GetRecentInput extends LogsApiFilterInput {
  count?: number;
  level?: string[];
  maxMessageLength?: number;
  prefixes?: string[];
  search?: string;
  since?: string;
  source?: LogsSource;
}

/** Entries omit `raw`; it repeats `message` with the timestamp and level already parsed out. */
type RecentLogEntry = Omit<LogEntry, 'raw'> & {truncatedChars?: number};

interface GetRecentOutput {
  count: number;
  entries: RecentLogEntry[];
  /** On an empty result: custom logger categories that the prefixes did not read. */
  unreadCustomLogs?: string[];
  hint?: string;
  /** Present when the Logs API is enabled: where the entries came from. */
  source?: 'api' | 'webdav';
  /** Logs API: prefixes with no API equivalent, skipped. */
  unmappedPrefixes?: string[];
  /** Logs API: more entries matched than were returned. */
  truncated?: boolean;
  /** Why `auto` read log files instead of the Logs API. */
  fallbackReason?: string;
}

function toRecentEntry({raw: _raw, ...entry}: LogEntry, maxMessageLength: number): RecentLogEntry {
  if (maxMessageLength === 0 || entry.message.length <= maxMessageLength) return entry;
  return {
    ...entry,
    message: entry.message.slice(0, maxMessageLength),
    truncatedChars: entry.message.length - maxMessageLength,
  };
}

export function createLogsGetRecentTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsGetRecentInjections,
): McpTool {
  const getRecentLogsFn = injections?.getRecentLogs ?? getRecentLogs;
  const listLogFilesFn = injections?.listLogFiles ?? listLogFiles;
  const getRecentApiLogsFn = injections?.getRecentApiLogs ?? getRecentApiLogs;
  const apiEnabled = logsApiEnabled();
  return createToolAdapter<GetRecentInput, GetRecentOutput>(
    {
      name: 'logs_get_recent',
      searchHint: 'errors exceptions failing broken why server logs recent',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description: apiEnabled
        ? 'Fetch recent B2C instance logs (errors, exceptions, warnings, custom logs). Reads the Logs API (closed beta; server-side filters, last hour by default, since up to 15 days) when configured, else log files. Use for quick lookups; start a log watch before actions whose entries must not be missed.'
        : 'Fetch recent B2C instance logs (errors, exceptions, warnings, custom logs). Use for quick lookups; start a log watch before actions whose entries must not be missed.',
      toolsets: ['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI'],
      requiresInstance: true,
      inputSchema: {
        prefixes: z
          .array(z.string())
          .optional()
          .describe(
            'Log prefixes. Default: ["error", "customerror"]; use ["custom-"] for custom logger files; paths may be subdirs.',
          ),
        count: z.number().int().positive().optional().describe('Maximum entries. Default: 50.'),
        since: z
          .string()
          .optional()
          .describe('Only entries after this time. Accepts relative ("5m", "1h", "2d") or ISO 8601.'),
        level: z
          .array(z.string())
          .optional()
          .describe('Filter by log level (ERROR, WARN, INFO, DEBUG, FATAL, TRACE). Case-insensitive.'),
        search: z
          .string()
          .optional()
          .describe(
            apiEnabled
              ? 'Text filter. Log files: case-insensitive substring. Logs API: whole words, all must match.'
              : 'Case-insensitive substring filter applied to entry message and raw text.',
          ),
        maxMessageLength: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            `Truncate each message to this many characters; truncatedChars reports the remainder. Default: ${DEFAULT_MAX_MESSAGE_LENGTH}; 0 disables.`,
          ),
        ...(apiEnabled ? {...logsSourceSchema, ...logsApiFilterSchema} : {}),
      },
      async execute(args, context) {
        const count = args.count ?? DEFAULT_COUNT;
        const maxMessageLength = args.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH;
        const apiOnly = apiEnabled && hasApiOnlyFilters(args);
        // With API-only filters and no explicit prefixes, search every category.
        const prefixes = args.prefixes ?? (apiOnly ? [] : DEFAULT_PREFIXES);

        let fallbackReason: string | undefined;
        if (apiEnabled) {
          const resolved = resolveToolLogsSource(context.b2cInstance!, args.source, apiOnly);
          if (resolved.source === 'api') {
            try {
              const result = await getRecentApiLogsFn(resolved.context, {
                prefixes,
                query: buildApiQuery(args, {keywords: args.search, levels: args.level}),
                from: args.since,
                maxEntries: count,
              });
              const output: GetRecentOutput = {
                count: result.entries.length,
                entries: result.entries.map((entry) => toRecentEntry(entry, maxMessageLength)),
                source: 'api',
              };
              if (result.unmappedPrefixes.length > 0) {
                output.unmappedPrefixes = result.unmappedPrefixes;
                output.hint =
                  'The Logs API has no files: unmapped prefixes were skipped. Filter by logger category instead (category: ["custom.<name>"]), or use source "webdav".';
              }
              if (result.truncated) output.truncated = true;
              return output;
            } catch (error) {
              if (!(resolved.requested === 'auto' && error instanceof LogsApiRequestError && error.isUnavailable)) {
                throw error;
              }
              fallbackReason = error.message;
            }
          } else {
            fallbackReason = resolved.reason;
          }
        }
        const sourceFields = apiEnabled ? {source: 'webdav' as const, ...(fallbackReason ? {fallbackReason} : {})} : {};

        let sinceDate: Date | undefined;
        if (args.since) {
          try {
            sinceDate = parseSinceTime(args.since);
          } catch (error) {
            if (error instanceof InvalidTimeError) throw new TypeError(InvalidTimeError.describe(error.value, 'since'));
            throw error;
          }
        }

        const needsClientFilter = Boolean(sinceDate || args.level?.length || args.search);
        const fetchCount = needsClientFilter ? Math.max(count * 5, 500) : count;

        let entries = await getRecentLogsFn(context.b2cInstance!, {
          prefixes,
          maxEntries: fetchCount,
        });

        if (sinceDate) {
          entries = filterBySince(entries, sinceDate);
        }
        if (args.level && args.level.length > 0) {
          entries = filterByLevel(entries, args.level);
        }
        if (args.search) {
          entries = filterBySearch(entries, args.search);
        }

        const recent = entries.slice(0, count).map((entry) => toRecentEntry(entry, maxMessageLength));

        if (recent.length > 0) return {count: recent.length, entries: recent, ...sourceFields};

        // Like `b2c logs get`: point to custom logger files the prefixes skipped.
        let unreadCustomLogs: string[] = [];
        try {
          unreadCustomLogs = unreadCustomPrefixes(await listLogFilesFn(context.b2cInstance!), prefixes);
        } catch {
          // Optional; the read itself already succeeded.
        }
        if (unreadCustomLogs.length === 0) return {count: 0, entries: [], ...sourceFields};
        return {
          count: 0,
          entries: [],
          ...sourceFields,
          unreadCustomLogs,
          hint: 'These custom logger files were not read; pass prefixes ["custom-"] (all) or a specific one.',
        };
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}
