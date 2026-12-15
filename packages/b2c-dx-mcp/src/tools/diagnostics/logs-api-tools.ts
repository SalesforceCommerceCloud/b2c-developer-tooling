/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {
  apiEntryToLogEntry,
  LogsApiRequestError,
  getLogEntry,
  getStackTraceLogEntriesRange,
  resolveLogsWindow,
  searchLogEntriesRange,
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
import {
  DEFAULT_MAX_MESSAGE_LENGTH,
  messageLimitHint,
  toToolLogEntries,
  toToolLogEntry,
  type ToolLogEntries,
  type ToolLogEntry,
} from './log-entry-output.js';
import {LogEntryRefs} from './log-entry-refs.js';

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

const DEFAULT_COUNT = 20;
const MAX_COUNT = 1000;
const TOOLSETS = ['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI'] as const;
/** Missing configuration or access: point to the logs skill's access section. */
const ACCESS_ERROR =
  /logs api unavailable|short code required|tenant id required|\b(401|403)\b|sfcc\.logs|invalid_(scope|client)|unauthorized|forbidden|not supported|did not recognize this organization/i;
const accessReferences = (message: string) =>
  ACCESS_ERROR.test(message) ? [MCP_SKILL_REFERENCES.logsAccess] : undefined;
const FILE_FALLBACK = 'logs_get_recent or logs_list_files';

/**
 * Runs a Logs API call; when the error means the Logs API is not configured or not available,
 * says how to read the log files instead.
 */
async function withFileFallback<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const unavailable = (error instanceof LogsApiRequestError && error.isUnavailable) || ACCESS_ERROR.test(message);
    if (!unavailable || message.includes(FILE_FALLBACK)) throw error;
    throw new Error(`${message}\nWithout the Logs API, read log files with ${FILE_FALLBACK}.`, {cause: error});
  }
}

const REQUIREMENTS =
  'Logs API (B2C Commerce 27.1). Needs a short code, tenant ID, and an API client with OAuth scope sfcc.logs (browser sign-in is not supported).';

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
    `Message length cap; truncatedChars has the rest. Default: ${DEFAULT_MAX_MESSAGE_LENGTH}; big results cut more (messageLimit). 0: no cap.`,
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
  entries: ToolLogEntry[];
  from: string;
  hint?: string;
  messageLimit?: number;
  nextCursor?: string;
  to: string;
  total: number;
  totalIsApproximate: boolean;
  truncated: boolean;
}

interface RangeRead {
  /** Entries asked for, when fewer were returned to fit the output budget. */
  requested?: number;
  result: SearchLogEntriesRangeResult;
  shaped: ToolLogEntries;
}

/**
 * Reads a range and shapes it for output. When the entries do not fit the output budget, reads again
 * for only as many as fit, so `nextCursor` continues right after the last returned entry.
 */
async function readRange(
  read: (maxEntries: number) => Promise<SearchLogEntriesRangeResult>,
  maxEntries: number,
  maxMessageLength: number,
  refs: LogEntryRefs,
): Promise<RangeRead> {
  const shape = (result: SearchLogEntriesRangeResult) =>
    toToolLogEntries(
      result.entries.map((entry) => apiEntryToLogEntry(entry)),
      maxMessageLength,
      {refs},
    );
  const first = await read(maxEntries);
  const shaped = shape(first);
  if (!shaped.omitted) return {result: first, shaped};
  const result = await read(first.entries.length - shaped.omitted);
  return {requested: maxEntries, result, shaped: shape(result)};
}

function toRangeOutput({requested, result, shaped}: RangeRead, window: ResolvedLogsWindow | undefined): RangeOutput {
  const {entries, messageLimit} = shaped;
  const output: RangeOutput = {
    count: entries.length,
    entries,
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
  if (requested !== undefined) {
    hints.push(`Returned ${entries.length} of the ${requested} entries asked for, to keep the result readable.`);
  }
  if (messageLimit !== undefined) {
    output.messageLimit = messageLimit;
    hints.push(messageLimitHint(messageLimit));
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
  refs: LogEntryRefs,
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
        'Follow up by requestId, logs_stack_trace, or logs_get_entry for truncated entries.',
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
        return withFileFallback(async () => {
          const ctx = services.getLogsApiContext();
          const window = rangeWindow(args);
          const query = buildApiQuery(args, {keywords: args.keywords, levels: args.level});
          const read = await readRange(
            (maxEntries) => searchFn(ctx, query, {from: window?.from, to: window?.to, cursor: args.cursor, maxEntries}),
            args.count ?? DEFAULT_COUNT,
            args.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH,
            refs,
          );
          return toRangeOutput(read, window);
        });
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}

interface GetEntryInput {
  ref: string;
}

function createLogsGetEntryTool(
  loadServices: () => Promise<Services> | Services,
  refs: LogEntryRefs,
  serverContext?: ServerContext,
  injections?: LogsApiToolInjections,
): McpTool {
  const getFn = injections?.getLogEntry ?? getLogEntry;
  return createToolAdapter<GetEntryInput, ToolLogEntry>(
    {
      name: 'logs_get_entry',
      searchHint: 'log entry details fields stack trace correlation',
      effect: 'read',
      idempotent: true,
      openWorld: true,
      description:
        `Get the full text of a truncated log entry by its ref, from a logs_search, logs_stack_trace, logs_get_recent, or logs_watch_poll result. ${REQUIREMENTS} ` +
        'LogCenter links cannot be resolved; search by their activity or request ID with logs_search instead.',
      toolsets: [...TOOLSETS],
      requiresInstance: false,
      usesConfigurationContext: true,
      errorSkillReferences: accessReferences,
      inputSchema: {
        ref: z.string().min(1).describe('ref of a truncated entry in a logs tool result, or a logEntryId.'),
      },
      async execute(args, {services}) {
        return withFileFallback(async () => {
          if (/^https?:\/\//i.test(args.ref)) {
            throw new Error(
              'Links cannot be looked up through the Logs API. Copy the activity or request ID from the entry and use logs_search with activityId or requestId.',
            );
          }
          const ctx = services.getLogsApiContext();
          return toToolLogEntry(apiEntryToLogEntry(await getFn(ctx, refs.resolve(args.ref))), 0);
        });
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
  refs: LogEntryRefs,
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
        return withFileFallback(async () => {
          const ctx = services.getLogsApiContext();
          const window = rangeWindow(args);
          const read = await readRange(
            (maxEntries) =>
              stackFn(ctx, args.stackTraceId, {from: window?.from, to: window?.to, cursor: args.cursor, maxEntries}),
            args.count ?? DEFAULT_COUNT,
            args.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH,
            refs,
          );
          return toRangeOutput(read, window);
        });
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
  const refs = serverContext?.logEntryRefs ?? new LogEntryRefs();
  return [
    createLogsSearchTool(loadServices, refs, serverContext, injections),
    createLogsGetEntryTool(loadServices, refs, serverContext, injections),
    createLogsStackTraceTool(loadServices, refs, serverContext, injections),
  ];
}
