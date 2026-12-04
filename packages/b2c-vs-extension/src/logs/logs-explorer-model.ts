/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Host-side model for the Logs Explorer: turns the webview's search form into a
// Logs API query and API entries into display rows. Kept free of `vscode`
// imports so it can be unit tested.
import {
  apiEntryToLogEntry,
  isLogsApiEnabled,
  LCQL_FIELDS,
  logEntryKey,
  type LogsApiQuery,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {LogsApiEntry, LogsApiTypedFilter} from '@salesforce/b2c-tooling-sdk/clients';
import type {
  ExplorerFilterField,
  ExplorerRow,
  ExplorerSearchForm,
  LcqlSuggestion,
} from '../webview-ui/logs-explorer/protocol.js';

/**
 * Whether Logs API features are enabled: the `b2c-dx.logs.useLogsApi` setting
 * or the SFCC_LOGS_API environment variable. Remove with the other
 * isLogsApiEnabled call sites when the Logs API is GA.
 */
export function logsApiFeatureEnabled(setting: boolean | undefined): boolean {
  return Boolean(setting) || isLogsApiEnabled();
}

export type {
  ExplorerFilter,
  ExplorerFilterField,
  ExplorerResults,
  ExplorerRow,
  ExplorerSearchForm,
  LcqlSuggestion,
} from '../webview-ui/logs-explorer/protocol.js';

export const DEFAULT_EXPLORER_COUNT = 200;
export const MAX_EXPLORER_COUNT = 2000;

const FILTER_KEYS: Record<ExplorerFilterField, keyof LogsApiTypedFilter> = {
  category: 'category',
  thread: 'thread',
  requestId: 'requestId',
  sessionId: 'sessionId',
  activityId: 'activityId',
  externalId: 'externalId',
};

/** Builds a Logs API query from the search form. */
export function buildExplorerQuery(form: ExplorerSearchForm): LogsApiQuery {
  const filter: Record<string, string[]> = {};
  const notFilter: Record<string, string[]> = {};
  for (const {field, value, exclude} of form.filters ?? []) {
    const key = FILTER_KEYS[field];
    const trimmed = value?.trim();
    if (!key || !trimmed) continue;
    const values = ((exclude ? notFilter : filter)[key] ??= []);
    if (!values.includes(trimmed)) values.push(trimmed);
  }
  const query: LogsApiQuery = {};
  if (Object.keys(filter).length > 0) query.filter = filter as LogsApiTypedFilter;
  if (Object.keys(notFilter).length > 0) query.notFilter = notFilter as LogsApiTypedFilter;
  if (form.levels?.length) query.severity = form.levels;
  const search = form.search?.trim();
  if (search && form.lcql) query.advanced = search;
  else if (search) query.keywords = search;
  return query;
}

const LCQL_FIELD_DETAILS: Record<(typeof LCQL_FIELDS)[number], string> = {
  text: 'Message and stack trace',
  stackTrace: 'Stack trace',
  stackTraceUUID: 'Stack trace ID',
  category: 'Log category',
  thread: 'Thread name',
  activityID: 'Activity ID',
  requestID: 'Request ID',
  sessionID: 'Session ID',
  externalID: 'External ID',
};

/** Fields and operators offered while typing an LCQL query. */
export function lcqlSuggestions(): LcqlSuggestion[] {
  return [
    ...LCQL_FIELDS.map((field) => ({
      kind: 'field' as const,
      label: field,
      insert: `${field}:`,
      detail: LCQL_FIELD_DETAILS[field],
    })),
    {kind: 'operator', label: 'AND', insert: 'AND ', detail: 'Both terms must match'},
    {kind: 'operator', label: 'OR', insert: 'OR ', detail: 'Either term matches'},
    {kind: 'operator', label: 'NOT', insert: 'NOT ', detail: 'Exclude the next term'},
  ];
}

/** Clamps the requested result count. */
export function explorerCount(form: ExplorerSearchForm): number {
  const count = Math.floor(Number(form.count) || DEFAULT_EXPLORER_COUNT);
  return Math.min(MAX_EXPLORER_COUNT, Math.max(1, count));
}

/** Window inputs for resolveLogsWindow; an explicit from/to wins over the preset. */
export function explorerWindow(form: ExplorerSearchForm): {from?: string; to?: string; window?: string} {
  const from = form.from?.trim() || undefined;
  const to = form.to?.trim() || undefined;
  if (from && to) return {from, to};
  if (from || to) return {from, to};
  return {window: form.window?.trim() || '1h'};
}

/** Converts an API entry to a display row. */
export function toExplorerRow(entry: LogsApiEntry, pathNormalizer?: (message: string) => string): ExplorerRow {
  const logEntry = apiEntryToLogEntry(entry, pathNormalizer);
  const message = logEntry.message;
  return {
    key: logEntryKey(entry),
    timestamp: logEntry.timestamp ?? '',
    timestampMs: entry.timestamp,
    level: logEntry.level ?? '',
    category: entry.category,
    summary: message.split('\n', 1)[0] ?? '',
    message,
    thread: entry.thread,
    requestId: entry.requestId,
    sessionId: entry.sessionId,
    activityId: entry.activityId,
    externalId: entry.externalId,
    stackTraceId: entry.stackTraceId,
    logEntryId: entry.logEntryId,
  };
}

/** A plain-text rendering of one entry, for opening in an editor or copying. */
export function formatExplorerRow(row: ExplorerRow): string {
  const fields: Array<[string, string | undefined]> = [
    ['Timestamp', row.timestamp],
    ['Severity', row.level],
    ['Category', row.category],
    ['Thread', row.thread],
    ['Request ID', row.requestId],
    ['Session ID', row.sessionId],
    ['Activity ID', row.activityId],
    ['External ID', row.externalId],
    ['Stack trace ID', row.stackTraceId],
  ];
  const present = fields.filter(([, value]) => value);
  const width = Math.max(...present.map(([label]) => label.length));
  const header = present.map(([label, value]) => `${label.padEnd(width)}  ${value}`).join('\n');
  return `${header}\n\n${row.message}\n`;
}
