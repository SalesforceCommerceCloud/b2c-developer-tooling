/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {LogsApiEntry} from '../../../clients/logs.js';
import {getLogger} from '../../../logging/logger.js';
import type {LogEntry} from '../types.js';
import {apiEntryToLogEntry, logEntryKey} from './adapter.js';
import {LogsApiRequestError} from './errors.js';
import {LOGS_API_MAX_LIMIT, LOGS_API_MAX_RESULT_WINDOW, searchLogEntries} from './search.js';
import type {LogsApiContext, LogsApiQuery} from './search.js';

/** Default poll interval for API tails. */
export const DEFAULT_LOGS_API_POLL_INTERVAL_MS = 5000;
/** Smallest poll interval allowed, to keep load on the shared API reasonable. */
export const MIN_LOGS_API_POLL_INTERVAL_MS = 2000;
/**
 * How far each poll reaches back before the newest entry seen. Entries arrive
 * in the API seconds after they are written, so each poll re-reads this
 * overlap and drops entries it already delivered.
 */
export const DEFAULT_LOGS_API_TAIL_OVERLAP_MS = 60_000;

const SEEN_CAP = 20_000;

/**
 * Options for {@link tailLogEntries}.
 */
export interface TailLogEntriesOptions {
  /** Called for each new entry, oldest first within a poll. */
  onEntry?: (entry: LogEntry) => void;
  /** Called for poll errors. The tail keeps polling unless the error is fatal. */
  onError?: (error: Error) => void;
  /** Poll interval in ms. Default 5000, minimum 2000. */
  pollInterval?: number;
  /** Re-read window before the newest entry seen, in ms. Default 60000. */
  overlapMs?: number;
  /** Entries before the start to deliver first (newest N). Default 0. */
  lastEntries?: number;
  /** How far back `lastEntries` looks, in ms. Default 1 hour. */
  lookbackMs?: number;
  /** Stop after this many entries. */
  maxEntries?: number;
  /** Applied to messages and stack traces. */
  pathNormalizer?: (message: string) => string;
}

/**
 * A running API tail.
 */
export interface TailLogEntriesResult {
  /** Stop polling. */
  stop: () => Promise<void>;
  /** Entries collected (when `maxEntries` is set). */
  entries: LogEntry[];
  /** Resolves when the tail stops. */
  done: Promise<void>;
}

/**
 * Tails log entries by polling the Logs API search.
 *
 * Each poll searches from shortly before the newest entry already seen (see
 * {@link DEFAULT_LOGS_API_TAIL_OVERLAP_MS}) until now, and skips entries
 * already delivered. Authentication and permission errors stop the tail;
 * other errors are reported through `onError` and polling continues.
 *
 * @example
 * ```typescript
 * const ctx = createLogsApiContext(instance)!;
 * const tail = await tailLogEntries(ctx, {severity: ['error']}, {
 *   onEntry: (entry) => console.log(entry.timestamp, entry.message),
 * });
 * setTimeout(() => tail.stop(), 60_000);
 * await tail.done;
 * ```
 */
export async function tailLogEntries(
  ctx: LogsApiContext,
  query: LogsApiQuery | LogsApiQuery[],
  options: TailLogEntriesOptions = {},
): Promise<TailLogEntriesResult> {
  const logger = getLogger();
  const queries = Array.isArray(query) ? query : [query];
  const pollInterval = Math.max(
    MIN_LOGS_API_POLL_INTERVAL_MS,
    options.pollInterval ?? DEFAULT_LOGS_API_POLL_INTERVAL_MS,
  );
  const overlapMs = options.overlapMs ?? DEFAULT_LOGS_API_TAIL_OVERLAP_MS;
  const collected: LogEntry[] = [];
  const seen = new Set<string>();
  const controller = new AbortController();
  let running = true;
  let delivered = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  const startedAt = Date.now();
  // Newest entry timestamp delivered so far; polls start `overlapMs` before it.
  let cursor = startedAt;

  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const remember = (key: string) => {
    seen.add(key);
    if (seen.size > SEEN_CAP) {
      // Sets iterate in insertion order, so this drops the oldest keys.
      const excess = seen.size - SEEN_CAP;
      let i = 0;
      for (const old of seen) {
        if (i++ >= excess) break;
        seen.delete(old);
      }
    }
  };

  const deliver = (raw: LogsApiEntry[], minTimestamp = 0) => {
    // API order is newest first; deliver oldest first like a file tail.
    for (let i = raw.length - 1; i >= 0 && running; i--) {
      const apiEntry = raw[i];
      if (apiEntry.timestamp < minTimestamp) continue;
      const key = logEntryKey(apiEntry);
      if (seen.has(key)) continue;
      remember(key);
      cursor = Math.max(cursor, apiEntry.timestamp);
      const entry = apiEntryToLogEntry(apiEntry, options.pathNormalizer);
      delivered++;
      if (options.maxEntries) collected.push(entry);
      options.onEntry?.(entry);
      if (options.maxEntries && delivered >= options.maxEntries) {
        running = false;
      }
    }
  };

  const fetchOne = async (q: LogsApiQuery, fromMs: number, toMs: number, max: number): Promise<LogsApiEntry[]> => {
    const results: LogsApiEntry[] = [];
    for (let offset = 0; results.length < max && offset < LOGS_API_MAX_RESULT_WINDOW; ) {
      const limit = Math.min(LOGS_API_MAX_LIMIT, max - results.length, LOGS_API_MAX_RESULT_WINDOW - offset);
      const page = await searchLogEntries(ctx, q, {
        from: fromMs,
        to: toMs,
        offset,
        limit,
        signal: controller.signal,
      });
      results.push(...page.data);
      offset += page.data.length;
      if (page.data.length < limit || offset >= page.total) break;
    }
    return results;
  };

  // Newest first across all queries, newest `max` kept.
  const fetchSince = async (fromMs: number, toMs: number, max: number): Promise<LogsApiEntry[]> => {
    const results: LogsApiEntry[] = [];
    for (const q of queries) results.push(...(await fetchOne(q, fromMs, toMs, max)));
    if (queries.length === 1) return results;
    return results.sort((a, b) => b.timestamp - a.timestamp).slice(0, max);
  };

  const isFatal = (error: unknown) =>
    error instanceof LogsApiRequestError &&
    (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 404);

  const handleError = (error: unknown): boolean => {
    if (!running || controller.signal.aborted) return true;
    const err = error instanceof Error ? error : new Error(String(error));
    logger.debug({err}, 'Logs API tail poll failed');
    options.onError?.(err);
    if (isFatal(error)) {
      running = false;
      return true;
    }
    return false;
  };

  const finish = () => {
    running = false;
    if (timer) clearTimeout(timer);
    resolveDone();
  };

  // Initial entries: the newest `lastEntries` before the start.
  const lastEntries = options.lastEntries ?? 0;
  if (lastEntries > 0) {
    try {
      const initial = await fetchSince(startedAt - (options.lookbackMs ?? 3_600_000), startedAt, lastEntries);
      deliver(initial);
    } catch (error) {
      if (handleError(error)) {
        finish();
        return {stop: async () => {}, entries: collected, done};
      }
    }
  }

  const poll = async () => {
    while (running) {
      await new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, pollInterval);
      });
      wake = undefined;
      if (!running) break;
      const now = Date.now();
      try {
        // A window is at most 24 hours; a tail never falls that far behind
        // unless the process was suspended, in which case older entries are skipped.
        const fromMs = Math.max(cursor - overlapMs, now - 24 * 60 * 60 * 1000 + 1000);
        const entries = await fetchSince(fromMs, now, LOGS_API_MAX_RESULT_WINDOW);
        // The overlap reaches back before the start; entries from then were
        // either delivered as `lastEntries` or not asked for.
        deliver(entries, startedAt);
      } catch (error) {
        if (handleError(error)) break;
      }
    }
    finish();
  };

  void poll();

  return {
    async stop() {
      running = false;
      controller.abort();
      if (timer) clearTimeout(timer);
      wake?.();
      await done;
    },
    entries: collected,
    done,
  };
}
