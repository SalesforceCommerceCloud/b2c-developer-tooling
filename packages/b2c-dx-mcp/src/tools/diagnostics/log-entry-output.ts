/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type {LogEntry} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {LogEntryRefs} from './log-entry-refs.js';

/** Per-message ceiling when a tool's caller does not set `maxMessageLength`. */
export const DEFAULT_MAX_MESSAGE_LENGTH = 2000;

/**
 * Target size, in characters, of one result's entries; above it, long messages are shortened evenly
 * to fit, and then entries are left out. Claude Code saves an MCP result to a file instead of showing
 * it when it is over its output limit, which is often 5,000 tokens; log entry JSON runs about 3
 * characters per token, so this leaves room for the rest of the result.
 */
export const ENTRIES_BUDGET = 12_000;

/** Messages are not shortened below this length to fit the budget. */
export const MIN_MESSAGE_LENGTH = 160;

/**
 * A log entry as the logs tools return it.
 *
 * - `raw` is omitted: it repeats `message`.
 * - `stackTrace` is omitted: `message` already ends with it, and `stackTraceId` identifies it.
 * - Logs API entries also omit `file` (the category), `severity` (the level), `timestampMs`
 *   (the timestamp) and `source` (the result reports it once).
 * - `logEntryId` is replaced by a short `ref` (see {@link LogEntryRefs}), and only when `message` was
 *   truncated: `logs_get_entry` takes it for the full text, and other entries are already complete.
 */
export type ToolLogEntry = Omit<LogEntry, 'file' | 'logEntryId' | 'raw' | 'stackTrace'> & {
  file?: string;
  ref?: string;
  truncatedChars?: number;
};

export interface ToolLogEntriesOptions {
  /** Keep every entry, shortening messages to the minimum if needed (for entries that cannot be read again). */
  keepAll?: boolean;
  /** Issues refs for truncated Logs API entries; without it truncated entries carry no ref. */
  refs?: LogEntryRefs;
}

export interface ToolLogEntries {
  entries: ToolLogEntry[];
  /** Set when messages were shortened below the requested ceiling to fit the output budget. */
  messageLimit?: number;
  /** Entries left out (the oldest) because even the shortest messages did not fit the budget. */
  omitted?: number;
}

type CompactEntry = Omit<ToolLogEntry, 'ref' | 'truncatedChars'> & {logEntryId?: string};

function compact(entry: LogEntry): CompactEntry {
  const {raw: _raw, stackTrace: _stackTrace, ...rest} = entry;
  if (entry.source !== 'api') return rest;
  const {file: _file, severity: _severity, timestampMs: _timestampMs, source: _source, ...api} = rest;
  return api;
}

function shape(entry: CompactEntry, limit: number, refs?: LogEntryRefs): ToolLogEntry {
  const {logEntryId, ...rest} = entry;
  if (entry.message.length <= limit) return rest;
  return {
    ...rest,
    message: entry.message.slice(0, limit),
    truncatedChars: entry.message.length - limit,
    ...(logEntryId && refs ? {ref: refs.add(logEntryId)} : {}),
  };
}

/**
 * Shapes entries for tool output: drops repeated fields, truncates messages to `maxMessageLength`
 * (0: no cap), and keeps the result within {@link ENTRIES_BUDGET}: first by
 * shortening long messages evenly (short ones stay whole), then by leaving out the oldest entries
 * (unless `keepAll`, for entries that cannot be read again).
 */
export function toToolLogEntries(
  logEntries: LogEntry[],
  maxMessageLength: number = DEFAULT_MAX_MESSAGE_LENGTH,
  options: ToolLogEntriesOptions = {},
): ToolLogEntries {
  const {keepAll, refs} = options;
  const shapeAll = (entries: CompactEntry[], limit: number) => entries.map((entry) => shape(entry, limit, refs));
  const sizeOf = (entries: CompactEntry[], limit: number) => JSON.stringify(shapeAll(entries, limit)).length;
  const all = logEntries.map((entry) => compact(entry));
  let ceiling = maxMessageLength;
  if (ceiling === 0) {
    // No cap: the longest message is the ceiling, so nothing is cut unless the budget needs it.
    ceiling = MIN_MESSAGE_LENGTH;
    for (const entry of all) ceiling = Math.max(ceiling, entry.message.length);
  }
  if (keepAll) return shapeWithinBudget(all, ceiling, shapeAll, sizeOf);
  // Keep the newest entries that fit at the shortest message length; leave out the rest.
  const shortest = Math.min(MIN_MESSAGE_LENGTH, ceiling);
  let kept = all.length;
  if (kept > 1 && sizeOf(all, shortest) > ENTRIES_BUDGET) {
    let lo = 1;
    let hi = all.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (sizeOf(all.slice(0, mid), shortest) <= ENTRIES_BUDGET) lo = mid;
      else hi = mid - 1;
    }
    kept = lo;
  }
  const result = shapeWithinBudget(all.slice(0, kept), ceiling, shapeAll, sizeOf);
  return kept < all.length ? {...result, omitted: all.length - kept} : result;
}

type ShapeAll = (entries: CompactEntry[], limit: number) => ToolLogEntry[];
type SizeOf = (entries: CompactEntry[], limit: number) => number;

function shapeWithinBudget(
  entries: CompactEntry[],
  maxMessageLength: number,
  shapeAll: ShapeAll,
  sizeOf: SizeOf,
): ToolLogEntries {
  const ceiling = maxMessageLength;
  if (ceiling <= MIN_MESSAGE_LENGTH || sizeOf(entries, ceiling) <= ENTRIES_BUDGET) {
    return {entries: shapeAll(entries, ceiling)};
  }
  // The largest limit that fits; MIN_MESSAGE_LENGTH when none does (too many entries for the budget).
  let lo = MIN_MESSAGE_LENGTH;
  let hi = ceiling - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (sizeOf(entries, mid) <= ENTRIES_BUDGET) lo = mid;
    else hi = mid - 1;
  }
  return {entries: shapeAll(entries, lo), messageLimit: lo};
}

/** One entry, shaped like {@link toToolLogEntries} without the output budget. */
export function toToolLogEntry(logEntry: LogEntry, maxMessageLength: number, refs?: LogEntryRefs): ToolLogEntry {
  return shape(compact(logEntry), maxMessageLength === 0 ? Infinity : maxMessageLength, refs);
}

/** Hint for a result that left out entries to fit; `more` says how to get them. */
export function omittedHint(omitted: number, more: string): string {
  return `${omitted} more entries did not fit in one readable result; ${more}`;
}

/** Hint for a result whose messages were shortened to fit. */
export function messageLimitHint(messageLimit: number, countInput = 'count'): string {
  return (
    `Long messages were shortened to ${messageLimit} characters to keep the result readable; ` +
    `Logs API entries carry a ref for logs_get_entry, which returns the full text. Or lower ${countInput} or narrow the query.`
  );
}
