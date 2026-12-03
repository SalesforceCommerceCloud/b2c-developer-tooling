/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import {
  isLogsApiEnabled,
  LOGS_SOURCES,
  LogsApiRequestError,
  resolveLogsSource,
  searchLogEntries,
  type LogsApiContext,
  type LogsApiQuery,
  type LogsSource,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {LogsApiTypedFilter} from '@salesforce/b2c-tooling-sdk/clients';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';

/**
 * Logs API inputs and tools are only registered when SFCC_LOGS_API is set.
 * Remove this gate (grep isLogsApiEnabled) when the Logs API is GA.
 */
export const logsApiEnabled = (): boolean => isLogsApiEnabled();

/** Server-side Logs API filters, shared by the logs tools. */
export interface LogsApiFilterInput {
  activityId?: string[];
  advanced?: string;
  category?: string[];
  excludeCategory?: string[];
  externalId?: string[];
  requestId?: string[];
  sessionId?: string[];
  thread?: string[];
}

export const logsApiFilterSchema = {
  category: z
    .array(z.string())
    .optional()
    .describe('Logger categories to include; hierarchical ("custom" matches "custom.payments"). Logs API only.'),
  excludeCategory: z.array(z.string()).optional().describe('Logger categories to exclude. Logs API only.'),
  thread: z.array(z.string()).optional().describe('Thread names to include. Logs API only.'),
  requestId: z.array(z.string()).optional().describe('Request IDs to include. Logs API only.'),
  sessionId: z.array(z.string()).optional().describe('Session IDs to include. Logs API only.'),
  activityId: z.array(z.string()).optional().describe('Activity IDs to include. Logs API only.'),
  externalId: z.array(z.string()).optional().describe('External IDs to include. Logs API only.'),
  advanced: z
    .string()
    .optional()
    .describe(
      'LogCenter query (LCQL), e.g. \'text:"timeout" AND NOT category:custom*\'. Fields: text, stackTrace, stackTraceUUID, category, thread, activityID, requestID, sessionID, externalID. Logs API only.',
    ),
};

export const logsSourceSchema = {
  source: z
    .enum(LOGS_SOURCES as [LogsSource, ...LogsSource[]])
    .optional()
    .describe(
      'Where to read logs: "api" (Logs API, server-side search, 15 days), "webdav" (log files), or "auto" (Logs API when the instance has a short code, tenant ID, and API client; otherwise log files). Default: auto.',
    ),
};

const FILTER_KEYS: Array<keyof LogsApiFilterInput & keyof LogsApiTypedFilter> = [
  'category',
  'thread',
  'requestId',
  'sessionId',
  'activityId',
  'externalId',
];

/** True when any Logs API-only filter is set. */
export function hasApiOnlyFilters(input: LogsApiFilterInput): boolean {
  return Boolean(input.advanced || input.excludeCategory?.length || FILTER_KEYS.some((key) => input[key]?.length));
}

/** Builds a Logs API query from tool filters plus keyword and level filters. */
export function buildApiQuery(
  input: LogsApiFilterInput,
  options: {keywords?: string; levels?: string[]} = {},
): LogsApiQuery {
  const filter: LogsApiTypedFilter = {};
  for (const key of FILTER_KEYS) {
    const values = input[key];
    if (values?.length) filter[key] = values;
  }
  const query: LogsApiQuery = {};
  if (Object.keys(filter).length > 0) query.filter = filter;
  if (input.excludeCategory?.length) query.notFilter = {category: input.excludeCategory};
  if (options.levels?.length) query.severity = options.levels;
  if (options.keywords) query.keywords = options.keywords;
  if (input.advanced) query.advanced = input.advanced;
  return query;
}

/** A resolved backend for logs_get_recent and logs_watch. */
export type ToolLogsSource =
  | {context: LogsApiContext; requested: LogsSource; source: 'api'}
  | {reason?: string; requested: LogsSource; source: 'webdav'};

/**
 * Picks the backend for a logs tool call. Without the feature flag, always
 * WebDAV. API-only filters force the Logs API.
 */
export function resolveToolLogsSource(
  instance: B2CInstance,
  requested: LogsSource | undefined,
  apiOnly: boolean,
): ToolLogsSource {
  if (!logsApiEnabled()) return {source: 'webdav', requested: 'webdav'};
  let source = requested ?? 'auto';
  if (apiOnly) {
    if (source === 'webdav') {
      throw new Error(
        'category, excludeCategory, thread, requestId, sessionId, activityId, externalId, and advanced need the Logs API; remove source "webdav".',
      );
    }
    source = 'api';
  }
  const resolved = resolveLogsSource(instance, source);
  return resolved.source === 'api'
    ? {source: 'api', context: resolved.context, requested: source}
    : {source: 'webdav', reason: resolved.reason, requested: source};
}

/**
 * For `auto` watches: checks that the Logs API answers before starting a
 * tail, since tail errors arrive only after it has started. Returns the
 * reason to fall back to log files, or undefined when the API is usable.
 */
export async function probeLogsApi(context: LogsApiContext): Promise<string | undefined> {
  const now = Date.now();
  try {
    await searchLogEntries(context, {}, {from: now - 60_000, to: now, limit: 1});
    return undefined;
  } catch (error) {
    if (error instanceof LogsApiRequestError && error.isUnavailable) return error.message;
    throw error;
  }
}
