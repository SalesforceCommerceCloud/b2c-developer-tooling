/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {B2CInstance} from '../../../instance/index.js';
import type {LogEntry} from '../types.js';
import {apiEntryToLogEntry, logEntryKey} from './adapter.js';
import {isLogsApiEnabled} from './flag.js';
import {mergeQueries, prefixesToQueries} from './prefix-map.js';
import {createLogsApiContext, resolveLogsWindow, searchLogEntriesRange} from './search.js';
import type {LogsApiContext, LogsApiQuery, LogsWindowInput} from './search.js';

/** Where log entries are read from. */
export type LogsSource = 'api' | 'auto' | 'webdav';

/** All accepted {@link LogsSource} values. */
export const LOGS_SOURCES: readonly LogsSource[] = ['auto', 'api', 'webdav'];

/**
 * The source to use when the caller does not choose one: `auto` when the
 * Logs API is enabled, otherwise `webdav`.
 */
export function defaultLogsSource(): LogsSource {
  return isLogsApiEnabled() ? 'auto' : 'webdav';
}

/**
 * Result of {@link resolveLogsSource}.
 */
export type ResolvedLogsSource = {context: LogsApiContext; source: 'api'} | {reason?: string; source: 'webdav'};

/**
 * Picks the backend for a request.
 *
 * - `webdav`: always WebDAV.
 * - `api`: the Logs API; throws when the instance has no short code, tenant ID,
 *   or API client credentials.
 * - `auto`: the Logs API when the instance can reach it, otherwise WebDAV
 *   (with a `reason`). Callers should also fall back on errors where
 *   {@link LogsApiRequestError.isUnavailable} is true.
 */
export function resolveLogsSource(instance: B2CInstance, requested: LogsSource): ResolvedLogsSource {
  if (requested === 'webdav') return {source: 'webdav'};
  const context = createLogsApiContext(instance);
  if (context) return {source: 'api', context};
  const reason =
    'The Logs API needs a short code, tenant ID, and API client credentials (client credentials or JWT); ' +
    'browser sign-in is not supported.';
  if (requested === 'api') throw new Error(reason);
  return {source: 'webdav', reason};
}

/**
 * Options for {@link getRecentApiLogs}.
 */
export interface GetRecentApiLogsOptions extends LogsWindowInput {
  /**
   * WebDAV-style file prefixes to translate (see {@link prefixesToQueries}).
   * When omitted or empty, `query` alone selects entries.
   */
  prefixes?: string[];
  /** Additional filters applied to every prefix query. */
  query?: LogsApiQuery;
  /** Maximum entries. Default 100. */
  maxEntries?: number;
  pathNormalizer?: (message: string) => string;
  signal?: AbortSignal;
}

/**
 * Result of {@link getRecentApiLogs}.
 */
export interface GetRecentApiLogsResult {
  /** Entries, newest first. */
  entries: LogEntry[];
  /** Prefixes that have no Logs API equivalent and were skipped. */
  unmappedPrefixes: string[];
  /** More entries matched than were returned. */
  truncated: boolean;
  /** Resolved time range. */
  window: {from: Date; to: Date; clampedFrom: boolean};
}

/**
 * Gets recent log entries from the Logs API, newest first. This is the API
 * counterpart of {@link getRecentLogs}: it accepts the same file prefixes and
 * applies severity, keyword, and correlation filters on the server.
 *
 * Without a time bound it reads the last 24 hours; pass `from` (or `window`)
 * for up to the 15-day retention.
 */
export async function getRecentApiLogs(
  ctx: LogsApiContext,
  options: GetRecentApiLogsOptions = {},
): Promise<GetRecentApiLogsResult> {
  const maxEntries = options.maxEntries ?? 100;
  const window = resolveLogsWindow(options);
  const extra = options.query ?? {};

  let queries: LogsApiQuery[];
  let unmappedPrefixes: string[] = [];
  if (options.prefixes?.length) {
    const mapping = prefixesToQueries(options.prefixes);
    unmappedPrefixes = mapping.unmapped;
    queries = mapping.queries.map((q) => mergeQueries(q, extra)).filter((q): q is LogsApiQuery => q !== undefined);
  } else {
    queries = [extra];
  }

  const seen = new Set<string>();
  const merged: Array<{entry: LogEntry; ts: number}> = [];
  let truncated = false;
  for (const query of queries) {
    const result = await searchLogEntriesRange(ctx, query, {
      from: window.from,
      to: window.to,
      maxEntries,
      signal: options.signal,
    });
    truncated ||= result.truncated || result.cappedWindows.length > 0;
    for (const apiEntry of result.entries) {
      const key = logEntryKey(apiEntry);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({entry: apiEntryToLogEntry(apiEntry, options.pathNormalizer), ts: apiEntry.timestamp});
    }
  }

  merged.sort((a, b) => b.ts - a.ts);
  if (merged.length > maxEntries) truncated = true;
  return {
    entries: merged.slice(0, maxEntries).map((item) => item.entry),
    unmappedPrefixes,
    truncated,
    window: {from: window.from, to: window.to, clampedFrom: window.clampedFrom},
  };
}
