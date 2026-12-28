/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// What a log entry's thread says about where it came from: a controller, an
// API family, or a job run. Shared by the host (metrics around an entry) and
// the webview (the job run behind an entry).
import type {ExplorerEvent} from './protocol.js';

/** The part of the platform a log thread belongs to. */
export type ThreadDimension =
  | {controller: string; kind: 'controller'}
  | {family: string; kind: 'scapi'}
  | {jobId: string; kind: 'job'}
  | {kind: 'ocapi'; ocapiCategory: string}
  | {kind: 'overall'};

/** Reads the request or job a thread name describes. */
export function threadDimension(thread: string | undefined): ThreadDimension {
  if (!thread) return {kind: 'overall'};
  const controller = /^PipelineCallServlet\|[^|]*\|[^|]*\|([A-Za-z0-9_]+-[A-Za-z0-9_]+)\|/.exec(thread);
  if (controller) return {kind: 'controller', controller: controller[1]};
  const scapi = /\/_scapi\/([a-z0-9-]+)\//i.exec(thread);
  if (scapi) return {kind: 'scapi', family: scapi[1]};
  const ocapi = /\/dw\/(shop|data|meta)\//i.exec(thread);
  if (ocapi) return {kind: 'ocapi', ocapiCategory: ocapi[1].toLowerCase()};
  const job = /^(?:Custom|System)JobThread\|[^|]*\|([^|]+)/.exec(thread);
  if (job) return {kind: 'job', jobId: job[1]};
  return {kind: 'overall'};
}

/** The job run an entry was written by: the latest run of the job that started by `at`. */
export function jobRunAt(events: ExplorerEvent[], jobId: string, at: number): ExplorerEvent | undefined {
  let found: ExplorerEvent | undefined;
  for (const event of events) {
    if (event.label !== jobId || event.at > at) continue;
    if ((event.end ?? at) + 60_000 < at) continue;
    if (!found || event.at > found.at) found = event;
  }
  return found;
}

/** The job run behind an entry, when its thread is a job thread. */
export function entryJobRun(
  events: ExplorerEvent[],
  thread: string | undefined,
  at: number,
): ExplorerEvent | undefined {
  const dimension = threadDimension(thread);
  return dimension.kind === 'job' ? jobRunAt(events, dimension.jobId, at) : undefined;
}
