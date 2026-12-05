/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
export {apiEntryToLogEntry, formatLogTimestamp, logEntryKey} from './adapter.js';
export {defaultLogsSource, getRecentApiLogs, LOGS_SOURCES, resolveLogsSource} from './backend.js';
export type {GetRecentApiLogsOptions, GetRecentApiLogsResult, LogsSource, ResolvedLogsSource} from './backend.js';
export {LogsApiRequestError, toLogsApiError} from './errors.js';
export {isLogsApiEnabled, LOGS_API_FLAG_ENV} from './flag.js';
export {mergeQueries, prefixesToQueries} from './prefix-map.js';
export type {PrefixQueryMapping} from './prefix-map.js';
export {
  buildSearchRequest,
  createLogsApiContext,
  getLogEntry,
  getStackTraceLogEntries,
  getStackTraceLogEntriesRange,
  LCQL_FIELDS,
  LOGS_API_DEFAULT_WINDOW_MS,
  LOGS_API_MAX_LIMIT,
  LOGS_API_MAX_RESULT_WINDOW,
  LOGS_API_MAX_WINDOW_MS,
  LOGS_API_RETENTION_MS,
  LOGS_API_RETENTION_SAFETY_MARGIN_MS,
  normalizeAdvancedQuery,
  normalizeSeverities,
  resolveLogsWindow,
  retryDelayMs,
  searchLogEntries,
  searchLogEntriesRange,
} from './search.js';
export type {
  LogsApiContext,
  LogsApiQuery,
  LogsWindowInput,
  ResolvedLogsWindow,
  SearchLogEntriesOptions,
  SearchLogEntriesRangeOptions,
  SearchLogEntriesRangeResult,
} from './search.js';
export {
  DEFAULT_LOGS_API_POLL_INTERVAL_MS,
  DEFAULT_LOGS_API_TAIL_OVERLAP_MS,
  MIN_LOGS_API_POLL_INTERVAL_MS,
  tailLogEntries,
} from './tail.js';
export type {TailLogEntriesOptions, TailLogEntriesResult} from './tail.js';
