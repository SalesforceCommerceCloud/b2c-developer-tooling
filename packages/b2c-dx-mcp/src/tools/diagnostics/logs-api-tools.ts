/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {
  apiEntryToLogEntry,
  getLogEntry,
  getStackTraceLogEntriesRange,
  resolveLogsWindow,
  searchLogEntriesRange,
  type LogEntry,
  type LogsApiContext,
  type LogsApiQuery,
  type ResolvedLogsWindow,
  type SearchLogEntriesRangeOptions,
  type SearchLogEntriesRangeResult,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {LogsApiEntry} from '@salesforce/b2c-tooling-sdk/clients';
import type {McpTool} from '../../utils/index.js';
import type {Services} from '../../services.js';
import type {ServerContext} from '../../server-context.js';
import {createToolAdapter, jsonResult} from '../adapter.js';
import {MCP_SKILL_REFERENCES} from '../../skill-references.js';
import {buildApiQuery, logsApiFilterSchema, type LogsApiFilterInput} from './logs-api-shared.js';

export interface LogsApiToolInjections {
  getLogEntry?: (ctx: LogsApiContext, logEntryId: string) => Promise<LogsApiEntry>;
  getStackTraceLogEntriesRange?: (
    ctx: LogsApiContext,
    stackTraceId: string,
    options: SearchLogEntriesRangeOptions,
  ) => Promise<SearchLogEntriesRangeResult>;
  searchLogEntriesRange?: (
    ctx: LogsApiContext,
    query: LogsApiQuery,
    options: SearchLogEntriesRangeOptions,
  ) => Promise<SearchLogEntriesRangeResult>;
}

const DEFAULT_COUNT = 50;
const MAX_COUNT = 1000;
const DEFAULT_MAX_MESSAGE_LENGTH = 2000;
const TOOLSETS = ['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI'] as const;
/** Missing configuration or access: point to the logs skill's access section. */
const ACCESS_ERROR =
  /short code required|tenant id required|\b(401|403)\b|sfcc\.logs|invalid_(scope|client)|unauthorized|forbidden|not supported|did not recognize this organization/i;
const accessReferences = (message: string) =>
  ACCESS_ERROR.test(message) ? [MCP_SKILL_REFERENCES.logsAccess] : undefined;

const REQUIREMENTS =
  'Logs API (B2C Commerce 27.1). Needs a short code, tenant ID, and an API client with OAuth scope sfcc.logs (browser sign-in is not supported).';

/** Entries omit `raw`, which repeats `message`. */
type ApiLogEntry = Omit<LogEntry, 'raw'> & {truncatedChars?: number};

function toApiEntry(apiEntry: LogsApiEntry, maxMessageLength: number): ApiLogEntry {
  const {raw: _raw, source: _source, ...entry} = apiEntryToLogEntry(apiEntry);
  if (maxMessageLength === 0 || entry.message.length <= maxMessageLength) return entry;
  return {
    ...entry,
    message: entry.message.slice(0, maxMessageLength),
    truncatedChars: entry.message.length - maxMessageLength,
  };
}

const windowSchema = {
  from: z
    .string()
    .optional()
    .describe('Start: relative ("2h", "3d" ago) or ISO 8601. Retention is 15 days. Default: 1 hour before to.'),
  to: z.string().optional().describe('End: relative or ISO 8601. Default: now.'),
  window: z
    .string()
    .optional()
    .describe('Duration ("30m", "2d"); with from or to derives the other bound, alone means the last <window>.'),
};

const countSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_COUNT)
  .optional()
  .describe(`Maximum entries, newest first. Default: ${DEFAULT_COUNT}; max ${MAX_COUNT}.`);

const maxMessageLengthSchema = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe(
    `Truncate each message to this many characters; truncatedChars reports the remainder. Default: ${DEFAULT_MAX_MESSAGE_LENGTH}; 0 disables.`,
  );

const cursorSchema = z
  .string()
  .optional()
  .describe('nextCursor from the previous result, to get the next older page. Repeat the same query; omit from/to.');

interface WindowInput {
  cursor?: string;
  from?: string;
  to?: string;
  window?: string;
}

/** Resolves the window, or none when a cursor carries it. */
function rangeWindow(args: WindowInput): ResolvedLogsWindow | undefined {
  if (!args.cursor) return resolveLogsWindow({from: args.from, to: args.to, window: args.window});
  if (args.from || args.to || args.window) {
    throw new Error('Pass either cursor or from/to/window: the cursor already carries the range.');
  }
  return undefined;
}

interface RangeOutput {
  cappedWindows?: Array<{from: string; to: string}>;
  count: number;
  entries: ApiLogEntry[];
  from: string;
  hint?: string;
  nextCursor?: string;
  to: string;
  total: number;
  totalIsApproximate: boolean;
  truncated: boolean;
}

function toRangeOutput(
  result: SearchLogEntriesRangeResult,
  window: ResolvedLogsWindow | undefined,
  maxMessageLength: number,
): RangeOutput {
  const output: RangeOutput = {
    count: result.entries.length,
    entries: result.entries.map((entry) => toApiEntry(entry, maxMessageLength)),
    from: (window?.from ?? result.from).toISOString(),
    to: (window?.to ?? result.to).toISOString(),
    total: result.total,
    totalIsApproximate: result.totalIsApproximate,
    truncated: result.truncated,
  };
  const hints: string[] = [];
  if (window?.clampedFrom) hints.push('from was moved forward to the 15-day retention limit.');
  if (result.cappedWindows.length > 0) {
    output.cappedWindows = result.cappedWindows.map((w) => ({from: w.from.toISOString(), to: w.to.toISOString()}));
    hints.push('Some periods matched more than 10,000 entries in one second and were skipped; narrow the query.');
  }
  if (result.nextCursor) {
    output.nextCursor = result.nextCursor;
    hints.push('More entries match: repeat the call with cursor: nextCursor for the next older page.');
  }
  if (hints.length > 0) output.hint = hints.join(' ');
  return output;
}

interface SearchInput extends LogsApiFilterInput, WindowInput {
  count?: number;
  keywords?: string;
  level?: string[];
  maxMessageLength?: number;
}

function createLogsSearchTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsApiToolInjections,
): McpTool {
  const searchFn = injections?.searchLogEntriesRange ?? searchLogEntriesRange;
  return createToolAdapter<SearchInput, RangeOutput>(
    {
      name: 'logs_search',
      searchHint: 'search find errors exceptions request session activity category logs api history',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description:
        `Search B2C application log entries on the server with the Logs API: keywords, severity, logger category, request, session, or activity ID, up to 15 days back. ${REQUIREMENTS} ` +
        'Entries carry correlation IDs; follow up with logs_get_entry or logs_stack_trace.',
      toolsets: [...TOOLSETS],
      requiresInstance: false,
      usesConfigurationContext: true,
      errorSkillReferences: accessReferences,
      inputSchema: {
        keywords: z
          .string()
          .optional()
          .describe('Words matched in the message and stack trace; all must match (whole words).'),
        level: z
          .array(z.string())
          .optional()
          .describe('Severities to include: TRACE, DEBUG, INFO, WARN, ERROR, FATAL. Case-insensitive.'),
        ...logsApiFilterSchema,
        ...windowSchema,
        cursor: cursorSchema,
        count: countSchema,
        maxMessageLength: maxMessageLengthSchema,
      },
      async execute(args, {services}) {
        const ctx = services.getLogsApiContext();
        const window = rangeWindow(args);
        const result = await searchFn(ctx, buildApiQuery(args, {keywords: args.keywords, levels: args.level}), {
          from: window?.from,
          to: window?.to,
          cursor: args.cursor,
          maxEntries: args.count ?? DEFAULT_COUNT,
        });
        return toRangeOutput(result, window, args.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH);
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}

interface GetEntryInput {
  logEntryId: string;
}

function createLogsGetEntryTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsApiToolInjections,
): McpTool {
  const getFn = injections?.getLogEntry ?? getLogEntry;
  return createToolAdapter<GetEntryInput, ApiLogEntry>(
    {
      name: 'logs_get_entry',
      searchHint: 'log entry details fields stack trace correlation',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description:
        `Get one log entry with all fields and the full message by the logEntryId from a recent logs_search, logs_get_recent, or logs_watch_poll result. ${REQUIREMENTS} ` +
        'LogCenter links cannot be resolved; search by their activity or request ID with logs_search instead.',
      toolsets: [...TOOLSETS],
      requiresInstance: false,
      usesConfigurationContext: true,
      errorSkillReferences: accessReferences,
      inputSchema: {
        logEntryId: z.string().min(1).describe('logEntryId from a Logs API result.'),
      },
      async execute(args, {services}) {
        if (/^https?:\/\//i.test(args.logEntryId)) {
          throw new Error(
            'Links cannot be looked up through the Logs API. Copy the activity or request ID from the entry and use logs_search with activityId or requestId.',
          );
        }
        const ctx = services.getLogsApiContext();
        return toApiEntry(await getFn(ctx, args.logEntryId), 0);
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}

interface StackTraceInput extends WindowInput {
  count?: number;
  maxMessageLength?: number;
  stackTraceId: string;
}

function createLogsStackTraceTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsApiToolInjections,
): McpTool {
  const stackFn = injections?.getStackTraceLogEntriesRange ?? getStackTraceLogEntriesRange;
  return createToolAdapter<StackTraceInput, RangeOutput>(
    {
      name: 'logs_stack_trace',
      searchHint: 'stack trace occurrences how often exception frequency',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description: `List the log entries that reported the same stack trace (by an entry's stackTraceId), to see how often and where an error occurs. ${REQUIREMENTS}`,
      toolsets: [...TOOLSETS],
      requiresInstance: false,
      usesConfigurationContext: true,
      errorSkillReferences: accessReferences,
      inputSchema: {
        stackTraceId: z.string().min(1).describe('stackTraceId from a Logs API entry.'),
        ...windowSchema,
        cursor: cursorSchema,
        count: countSchema,
        maxMessageLength: maxMessageLengthSchema,
      },
      async execute(args, {services}) {
        const ctx = services.getLogsApiContext();
        const window = rangeWindow(args);
        const result = await stackFn(ctx, args.stackTraceId, {
          from: window?.from,
          to: window?.to,
          cursor: args.cursor,
          maxEntries: args.count ?? DEFAULT_COUNT,
        });
        return toRangeOutput(result, window, args.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH);
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}

/** Logs API-only tools. */
export function createLogsApiTools(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
  injections?: LogsApiToolInjections,
): McpTool[] {
  return [
    createLogsSearchTool(loadServices, serverContext, injections),
    createLogsGetEntryTool(loadServices, serverContext, injections),
    createLogsStackTraceTool(loadServices, serverContext, injections),
  ];
}
