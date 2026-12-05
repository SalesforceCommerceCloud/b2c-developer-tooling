/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type {B2CInstance} from '../../instance/index.js';
import {mergeQueries, prefixesToQueries} from './api/prefix-map.js';
import type {LogsApiContext, LogsApiQuery} from './api/search.js';
import {tailLogEntries} from './api/tail.js';
import {tailLogs} from './tail.js';
import type {LogEntry, LogFile, TailLogsOptions, TailLogsResult} from './types.js';
import {
  DEFAULT_LOG_WATCH_POLL_MAX_ENTRIES,
  LogWatchBuffer,
  type LogWatchBatch,
  type LogWatchBufferOptions,
  type LogWatchPollOptions,
  type LogWatchStats,
} from './watch-buffer.js';

const ROTATION_CAP = 100;

export interface WatchLogsOptions extends LogWatchBufferOptions {
  /** Log prefixes. Default: `["error", "customerror"]`. */
  prefixes?: string[];
  /** WebDAV polling interval in milliseconds. Default: 3000. */
  pollInterval?: number;
  /** Existing entries per file to buffer at startup. Default: 0. */
  lastEntries?: number;
  /** Converts remote paths in messages to local paths. */
  pathNormalizer?: (message: string) => string;
  /** Replaces {@link tailLogs}, for tests. */
  tail?: (instance: B2CInstance, options: TailLogsOptions) => Promise<TailLogsResult>;
  /**
   * Tail through the Logs API instead of WebDAV log files. Prefixes are
   * translated with {@link prefixesToQueries} and `level` is applied on the
   * server too; `query` adds server-side filters. Prefixes with no API
   * equivalent are reported in {@link LogWatch.unmappedPrefixes}.
   */
  api?: {context: LogsApiContext; query?: LogsApiQuery};
}

export interface LogWatchPoll extends LogWatchBatch<LogEntry> {
  /** Files discovered since the previous poll. */
  filesDiscovered: LogFile[];
  /** Files that rotated since the previous poll. */
  filesRotated: LogFile[];
}

export interface LogWatchInfo extends LogWatchStats {
  prefixes: string[];
  /** Where entries come from. */
  source: 'api' | 'webdav';
  /** Every file discovered since the watch started. */
  filesDiscovered: LogFile[];
}

/**
 * A running tail of instance logs that buffers entries until they are polled,
 * for hosts that read logs in turns (agent tools, request/response UIs) rather
 * than through callbacks.
 */
export interface LogWatch {
  readonly prefixes: string[];
  /** Where entries come from. */
  readonly source: 'api' | 'webdav';
  /** Prefixes skipped because the Logs API has no equivalent (Logs API watches only). */
  readonly unmappedPrefixes: string[];
  /** Wait up to `timeoutMs` for activity, then drain buffered entries and events. */
  poll(options?: LogWatchPollOptions): Promise<LogWatchPoll>;
  info(): LogWatchInfo;
  /** Stop tailing. Unread entries stay readable through `poll()`. Safe to repeat. */
  stop(): Promise<void>;
}

const DEFAULT_PREFIXES = ['error', 'customerror'];

/**
 * Start a buffered log watch. Entries matching `level`/`search` are buffered up
 * to the caps, oldest dropped first; `poll()` reports how many were dropped.
 *
 * @example
 * ```typescript
 * const watch = await watchLogs(instance, {prefixes: ['error'], level: ['ERROR']});
 * const {entries, truncated} = await watch.poll({timeoutMs: 5000});
 * await watch.stop();
 * ```
 */
export async function watchLogs(instance: B2CInstance, options: WatchLogsOptions = {}): Promise<LogWatch> {
  const prefixes = options.prefixes ?? DEFAULT_PREFIXES;
  const discovered: LogFile[] = [];
  let pendingDiscovered: LogFile[] = [];
  let rotations: LogFile[] = [];
  const buffer = new LogWatchBuffer<LogEntry>(options, () => rotations.length > 0);
  let unmappedPrefixes: string[] = [];
  let tail: TailLogsResult | {done: Promise<void>; stop: () => Promise<void>};
  if (options.api) {
    const extra: LogsApiQuery = {...options.api.query};
    if (options.level?.length) extra.severity = options.level;
    let queries: LogsApiQuery[];
    if (options.prefixes?.length || !options.api.query) {
      const mapping = prefixesToQueries(prefixes);
      unmappedPrefixes = mapping.unmapped;
      queries = mapping.queries.map((q) => mergeQueries(q, extra)).filter((q): q is LogsApiQuery => q !== undefined);
      if (queries.length === 0) {
        throw new Error(
          `None of the prefixes (${prefixes.join(', ')}) select Logs API entries at the requested levels. ` +
            'Use API filters such as category instead.',
        );
      }
    } else {
      // Only API filters given: watch every category.
      queries = [extra];
    }
    tail = await tailLogEntries(options.api.context, queries, {
      pollInterval: options.pollInterval,
      lastEntries: options.lastEntries ?? 0,
      pathNormalizer: options.pathNormalizer,
      onEntry: (entry) => buffer.push(entry),
      onError: (error) => buffer.pushError(error),
    });
  } else {
    tail = await startWebDavTail();
  }

  async function startWebDavTail(): Promise<TailLogsResult> {
    return (options.tail ?? tailLogs)(instance, {
      prefixes,
      pollInterval: options.pollInterval ?? 3000,
      lastEntries: options.lastEntries ?? 0,
      pathNormalizer: options.pathNormalizer,
      onEntry: (entry) => buffer.push(entry),
      onError: (error) => buffer.pushError(error),
      onFileDiscovered(file) {
        if (buffer.stopped || discovered.some((known) => known.name === file.name)) return;
        discovered.push(file);
        pendingDiscovered.push(file);
        buffer.lastActivityAt = Date.now();
      },
      onFileRotated(file) {
        if (buffer.stopped) return;
        rotations.push(file);
        if (rotations.length > ROTATION_CAP) rotations = rotations.slice(-ROTATION_CAP);
        buffer.notify();
      },
    });
  }
  // A tail that ends on its own (fatal poll error) stops the watch.
  tail.done.then(
    () => buffer.stop(),
    () => buffer.stop(),
  );
  let stopping: Promise<void> | undefined;
  const source = options.api ? 'api' : 'webdav';
  return {
    prefixes,
    source,
    unmappedPrefixes,
    async poll(pollOptions = {}) {
      await buffer.wait(pollOptions.timeoutMs ?? 0);
      const batch = buffer.drain(pollOptions.maxEntries ?? DEFAULT_LOG_WATCH_POLL_MAX_ENTRIES);
      const filesDiscovered = pendingDiscovered;
      const filesRotated = rotations;
      pendingDiscovered = [];
      rotations = [];
      return {...batch, filesDiscovered, filesRotated};
    },
    info: () => ({...buffer.stats(), prefixes, source, filesDiscovered: [...discovered]}),
    stop() {
      stopping ??= (async () => {
        buffer.stop();
        await tail.stop().catch(() => {});
        await tail.done.catch(() => {});
      })();
      return stopping;
    },
  };
}
