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
  logEntryKey,
  type LogsApiQuery,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {LogsApiEntry, LogsApiTypedFilter} from '@salesforce/b2c-tooling-sdk/clients';

/**
 * Whether Logs API features are enabled: the `b2c-dx.logs.useLogsApi` setting
 * or the SFCC_LOGS_API environment variable. Remove with the other
 * isLogsApiEnabled call sites when the Logs API is GA.
 */
export function logsApiFeatureEnabled(setting: boolean | undefined): boolean {
  return Boolean(setting) || isLogsApiEnabled();
}

/** The Logs Explorer search form, as posted by the webview. */
export interface ExplorerSearchForm {
  activityId?: string;
  advanced?: string;
  category?: string;
  count?: number;
  excludeCategory?: string;
  externalId?: string;
  from?: string;
  keywords?: string;
  levels?: string[];
  requestId?: string;
  sessionId?: string;
  thread?: string;
  to?: string;
  /** Duration like "1h"; used when from and to are empty. */
  window?: string;
}

/** One entry, pre-formatted for the table and details pane. */
export interface ExplorerRow {
  activityId?: string;
  category?: string;
  externalId?: string;
  /** Stable key for React lists; logEntryId changes on every response. */
  key: string;
  level: string;
  logEntryId?: string;
  /** Full message including the stack trace. */
  message: string;
  requestId?: string;
  sessionId?: string;
  stackTraceId?: string;
  /** First line of the message, for the table. */
  summary: string;
  thread?: string;
  timestamp: string;
  timestampMs: number;
}

/** Results posted back to the webview. */
export interface ExplorerResults {
  cappedWindows: number;
  from: string;
  rows: ExplorerRow[];
  /** Describes what the results are, e.g. a stack trace lookup. */
  title?: string;
  to: string;
  total: number;
  totalIsApproximate: boolean;
  truncated: boolean;
}

export const DEFAULT_EXPLORER_COUNT = 200;
export const MAX_EXPLORER_COUNT = 2000;

/** Splits a comma- or newline-separated field into trimmed values. */
export function splitValues(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

type StringFilterKey = 'activityId' | 'category' | 'externalId' | 'requestId' | 'sessionId' | 'thread';

const FILTER_FIELDS: Array<[StringFilterKey, StringFilterKey & keyof LogsApiTypedFilter]> = [
  ['category', 'category'],
  ['thread', 'thread'],
  ['requestId', 'requestId'],
  ['sessionId', 'sessionId'],
  ['activityId', 'activityId'],
  ['externalId', 'externalId'],
];

/** Builds a Logs API query from the search form. */
export function buildExplorerQuery(form: ExplorerSearchForm): LogsApiQuery {
  const filter: LogsApiTypedFilter = {};
  for (const [field, key] of FILTER_FIELDS) {
    const values = splitValues(form[field]);
    if (values.length > 0) filter[key] = values;
  }
  const query: LogsApiQuery = {};
  if (Object.keys(filter).length > 0) query.filter = filter;
  const exclude = splitValues(form.excludeCategory);
  if (exclude.length > 0) query.notFilter = {category: exclude};
  if (form.levels?.length) query.severity = form.levels;
  if (form.keywords?.trim()) query.keywords = form.keywords.trim();
  if (form.advanced?.trim()) query.advanced = form.advanced.trim();
  return query;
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
