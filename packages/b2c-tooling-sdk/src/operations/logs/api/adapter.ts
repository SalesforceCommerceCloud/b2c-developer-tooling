/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {LogsApiEntry} from '../../../clients/logs.js';
import type {LogEntry} from '../types.js';

/**
 * Formats epoch milliseconds the way WebDAV log lines do
 * (`2026-01-25 10:30:45.123 GMT`), so API entries sort, filter, and display
 * like file entries.
 */
export function formatLogTimestamp(epochMs: number): string {
  return new Date(epochMs).toISOString().replace('T', ' ').replace('Z', ' GMT');
}

/**
 * Converts a Logs API entry into a {@link LogEntry}.
 *
 * The result keeps the WebDAV-compatible fields (`file`, `level`, `timestamp`,
 * `message`, `raw`) so existing consumers work unchanged, and adds the
 * structured API fields. `file` is the logger category, since API entries
 * have no file. `raw` is the entry rendered as a WebDAV-style log line.
 *
 * @param entry - The API entry
 * @param pathNormalizer - Optional function applied to the message and stack trace
 */
export function apiEntryToLogEntry(entry: LogsApiEntry, pathNormalizer?: (message: string) => string): LogEntry {
  const level = entry.severity.toUpperCase();
  const timestamp = formatLogTimestamp(entry.timestamp);
  // Without a message, the stack trace (whose first line is the exception) is the message.
  const text = entry.message ?? '';
  const body = entry.stackTrace ? (text ? `${text}\n${entry.stackTrace}` : entry.stackTrace) : text;
  const raw = `[${timestamp}] ${level} ${entry.thread ?? ''} ${entry.category ?? ''} []  ${body}`;
  const message = pathNormalizer ? pathNormalizer(body) : body;

  return {
    file: entry.category ?? 'application',
    level,
    timestamp,
    message,
    raw,
    source: 'api',
    timestampMs: entry.timestamp,
    severity: entry.severity,
    category: entry.category,
    thread: entry.thread,
    stackTrace: entry.stackTrace,
    stackTraceId: entry.stackTraceId,
    activityId: entry.activityId,
    requestId: entry.requestId,
    sessionId: entry.sessionId,
    externalId: entry.externalId,
    logEntryId: entry.logEntryId,
    fields: entry.fields && Object.keys(entry.fields).length > 0 ? entry.fields : undefined,
  };
}

/**
 * A key identifying the same log event across responses. `logEntryId` changes
 * on every response, so the key is built from the entry content instead.
 */
export function logEntryKey(
  entry: Pick<LogsApiEntry, 'category' | 'externalId' | 'message' | 'stackTraceId' | 'thread' | 'timestamp'>,
): string {
  return [entry.timestamp, entry.category, entry.thread, entry.externalId, entry.stackTraceId, entry.message].join(
    '\u0000',
  );
}
