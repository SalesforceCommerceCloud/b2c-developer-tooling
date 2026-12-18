/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Waits until Agentic Commerce Search reaches a state on a site.
 *
 * @module operations/search/wait
 */
import {pollSleep} from '../jobs/run.js';
import type {AgenticCommerceSearchState, SearchModeStatus} from './status.js';

/** Default time between two status checks: 30 seconds. */
export const DEFAULT_SEARCH_WAIT_POLL_SECONDS = 30;

/** Default time to wait for the state: 30 minutes. */
export const DEFAULT_SEARCH_WAIT_TIMEOUT_SECONDS = 1800;

/** One status check while waiting. */
export interface WaitForSearchModePoll {
  /** Seconds since the wait started. */
  elapsedSeconds: number;
  /** The state the check reported; absent when the check failed. */
  state?: AgenticCommerceSearchState;
  /** Why the check failed: an error, or every search request failed. */
  error?: string;
}

/** Options for {@link waitForSearchMode}. */
export interface WaitForSearchModeOptions {
  /** Seconds between checks (default {@link DEFAULT_SEARCH_WAIT_POLL_SECONDS}). */
  pollIntervalSeconds?: number;
  /** Seconds to wait before giving up (default {@link DEFAULT_SEARCH_WAIT_TIMEOUT_SECONDS}). */
  timeoutSeconds?: number;
  /** Called after every check. */
  onPoll?: (poll: WaitForSearchModePoll) => void;
  /** Ends the wait early. */
  signal?: AbortSignal;
  /** Replaces the sleep between checks (tests). */
  sleep?: (ms: number) => Promise<void>;
}

/** The outcome of {@link waitForSearchMode}. */
export interface WaitForSearchModeResult {
  /** Whether the state was reached before the wait ran out. */
  reached: boolean;
  /** Seconds the wait took. */
  elapsedSeconds: number;
  /** The last successful check. */
  status?: SearchModeStatus;
}

/**
 * Runs `check` until it reports `want`, or the wait runs out.
 *
 * The first check runs at once. A check that throws, or in which every search request
 * failed, is reported through `onPoll` and the wait goes on. The wait ends without the
 * state when the next check would start after the timeout. It never changes the site:
 * the state changes when a user switches Agentic Commerce Search in Business Manager.
 *
 * @param check - Runs one status check, for example {@link checkSearchModes} with fixed options
 * @param want - The state to wait for
 * @param options - Interval, timeout and progress callback
 * @returns Whether the state was reached, and the last status
 *
 * @example
 * ```typescript
 * const result = await waitForSearchMode(() => checkSearchModes(client, options), 'not-serving', {
 *   onPoll: (poll) => console.log(poll.elapsedSeconds, poll.state ?? poll.error),
 * });
 * if (!result.reached) console.log('Still serving after 30 minutes');
 * ```
 */
export async function waitForSearchMode(
  check: () => Promise<SearchModeStatus>,
  want: AgenticCommerceSearchState,
  options: WaitForSearchModeOptions = {},
): Promise<WaitForSearchModeResult> {
  const {
    pollIntervalSeconds = DEFAULT_SEARCH_WAIT_POLL_SECONDS,
    timeoutSeconds = DEFAULT_SEARCH_WAIT_TIMEOUT_SECONDS,
    onPoll,
    signal,
  } = options;
  const sleep = pollSleep(options.sleep, signal);
  const pollMs = pollIntervalSeconds * 1000;
  const started = Date.now();
  const deadline = started + timeoutSeconds * 1000;
  let status: SearchModeStatus | undefined;

  for (;;) {
    signal?.throwIfAborted();
    let poll: WaitForSearchModePoll;
    try {
      const current = await check();
      const failed = current.probes.filter((probe) => probe.error !== undefined);
      if (current.probes.length > 0 && failed.length === current.probes.length) {
        poll = {elapsedSeconds: 0, error: `all ${failed.length} search request(s) failed: ${failed[0].error}`};
      } else {
        status = current;
        poll = {elapsedSeconds: 0, state: current.agenticCommerceSearch};
      }
    } catch (error) {
      signal?.throwIfAborted();
      poll = {elapsedSeconds: 0, error: error instanceof Error ? error.message : String(error)};
    }
    const elapsedSeconds = Math.round((Date.now() - started) / 1000);
    poll.elapsedSeconds = elapsedSeconds;
    onPoll?.(poll);

    if (poll.state === want) return {reached: true, elapsedSeconds, status};
    if (Date.now() + pollMs > deadline) return {reached: false, elapsedSeconds, status};
    await sleep(pollMs);
  }
}
