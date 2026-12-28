/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Reads the Metrics API and job runs for the Logs Explorer. Remembers, per
// tenant and API client, when the Metrics API can't be used (a refused scope,
// an organization that isn't enrolled), and per category when a category isn't
// enabled, so the Explorer stops asking until the configuration changes or the
// user retries.
import {createJobsCompatibilityBackend} from '@salesforce/b2c-tooling-sdk';
import {createMetricsClient, type MetricsClient, type MetricsDataResponse} from '@salesforce/b2c-tooling-sdk/clients';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import {getMetricsRange} from '@salesforce/b2c-tooling-sdk/operations/metrics';
import type {
  ExplorerEvents,
  ExplorerMetricCategory,
  MetricsAvailability,
} from '../webview-ui/logs-explorer/protocol.js';
import {jobEvents, metricsAvailabilityFor, type JobRunLike} from './explorer-metrics-model.js';

/** Responses are reused this long, so moving between entries or toggling lanes doesn't refetch. */
const CACHE_MS = 60_000;
const MAX_CACHED = 40;
const DAY_MS = 24 * 60 * 60_000;
/** Job runs read per page, and the most read for one range. */
const JOB_PAGE = 200;
const MAX_JOB_RUNS = 1000;

export const METRICS_NOT_CONFIGURED: MetricsAvailability = {
  state: 'unavailable',
  reason: 'not-configured',
  message: 'Metrics need a short code, tenant ID, and an API client (client ID and secret).',
  hint: 'The API client needs the sfcc.metrics scope. Browser sign-in is not supported.',
};

type NotAvailable = Exclude<MetricsAvailability, {state: 'available'}>;
type Unavailable = Extract<MetricsAvailability, {state: 'unavailable'}>;

/** What the source reads with; replaced in tests. */
export interface ExplorerMetricsDeps {
  metricsRange: typeof getMetricsRange;
  searchJobExecutions: (
    instance: B2CInstance,
    params: {count: number; sortBy: string; sortOrder: 'asc' | 'desc'; start: number},
  ) => Promise<{hits?: unknown[]; total?: number}>;
}

const DEFAULT_DEPS: ExplorerMetricsDeps = {
  metricsRange: getMetricsRange,
  searchJobExecutions: (instance, params) => createJobsCompatibilityBackend(instance).searchJobExecutions(params),
};

interface Target {
  client: MetricsClient;
  /** Short code, tenant, and client: availability is remembered per key. */
  key: string;
  tenantId: string;
}

export type MetricsResult =
  | {response: MetricsDataResponse; status: MetricsAvailability & {state: 'available'}; tenantId: string}
  | {status: NotAvailable};

export class ExplorerMetricsSource {
  private readonly cache = new Map<string, {at: number; value: Promise<unknown>}>();
  private readonly deps: ExplorerMetricsDeps;
  private readonly targets = new WeakMap<B2CInstance, Target | undefined>();
  /** Keyed by target, or by target and category for a category that isn't enabled. */
  private readonly unavailable = new Map<string, Unavailable>();

  constructor(deps: Partial<ExplorerMetricsDeps> = {}) {
    this.deps = {...DEFAULT_DEPS, ...deps};
  }

  /** Forgets cached responses and availability, after a configuration change or for Retry. */
  reset(): void {
    this.cache.clear();
    this.unavailable.clear();
  }

  /** Whether metrics were found unavailable for the instance (and category), without asking. */
  knownStatus(instance: B2CInstance | undefined, category: ExplorerMetricCategory): Unavailable | undefined {
    const target = instance && this.target(instance);
    if (!target) return METRICS_NOT_CONFIGURED as Unavailable;
    return this.unavailable.get(target.key) ?? this.unavailable.get(`${target.key}|${category}`);
  }

  /** Metrics for a category and range (any length within retention). */
  async metrics(
    instance: B2CInstance | undefined,
    category: ExplorerMetricCategory,
    from: number,
    to: number,
  ): Promise<MetricsResult> {
    const target = instance && this.target(instance);
    if (!target) return {status: METRICS_NOT_CONFIGURED as Unavailable};
    const known = this.knownStatus(instance, category);
    if (known) return {status: known};
    // Round to the minute so nearby requests share a response.
    const end = Math.ceil(to / 60_000) * 60_000;
    const capped = Math.min(end, Date.now());
    let start = Math.floor(from / 60_000) * 60_000;
    // Rounding can push "24 hours" a minute or two over the API's limit: trim it back.
    if (capped - start > DAY_MS && capped - start <= DAY_MS + 5 * 60_000) start = capped - DAY_MS;
    try {
      const response = await this.cached(`${target.key}|${category}|${start}|${end}`, () =>
        this.deps.metricsRange(target.client, target.tenantId, category, {from: start, to: capped}),
      );
      return {response, status: {state: 'available'}, tenantId: target.tenantId};
    } catch (error) {
      const status = metricsAvailabilityFor(error, target.tenantId, category) as NotAvailable;
      if (status.state === 'unavailable') {
        this.unavailable.set(status.reason === 'category' ? `${target.key}|${category}` : target.key, status);
      }
      return {status};
    }
  }

  /**
   * Job runs in a range. A failure to read them (no permission for job
   * executions, say) adds a note instead of failing. The runs read are reused
   * for a minute; the events are built for this exact range each time.
   */
  async events(
    instance: B2CInstance,
    from: number,
    to: number,
    options: {systemJobs?: boolean} = {},
  ): Promise<ExplorerEvents> {
    const key = `${instance.config.hostname}|jobs|${Math.floor(from / 60_000)}`;
    const notes: string[] = [];
    const jobs = await this.cached(key, () => this.jobRuns(instance, from)).catch((error: unknown) => {
      notes.push(`Job runs could not be read: ${message(error)}`);
      return {runs: [], truncated: false};
    });
    const events = jobEvents(jobs.runs, from, to, Date.now(), options);
    return {events, from, to, notes, truncated: jobs.truncated};
  }

  private target(instance: B2CInstance): Target | undefined {
    if (this.targets.has(instance)) return this.targets.get(instance);
    const config = instance.scapiClientConfig;
    const target = config
      ? {
          client: createMetricsClient({shortCode: config.shortCode, tenantId: config.tenantId}, config.auth),
          key: [config.shortCode, config.tenantId, instance.auth.oauth?.clientId ?? ''].join('|'),
          tenantId: config.tenantId,
        }
      : undefined;
    this.targets.set(instance, target);
    return target;
  }

  /** Runs newest first, until one started before `from`. */
  private async jobRuns(instance: B2CInstance, from: number): Promise<{runs: JobRunLike[]; truncated: boolean}> {
    const runs: JobRunLike[] = [];
    for (let start = 0; start < MAX_JOB_RUNS; start += JOB_PAGE) {
      const page = await this.deps.searchJobExecutions(instance, {
        count: JOB_PAGE,
        start,
        sortBy: 'start_time',
        sortOrder: 'desc',
      });
      const hits = (page.hits ?? []) as JobRunLike[];
      runs.push(...hits);
      const oldest = Date.parse(hits.at(-1)?.start_time ?? '');
      if (hits.length < JOB_PAGE || (page.total ?? 0) <= start + hits.length || oldest < from) {
        return {runs, truncated: false};
      }
    }
    return {runs, truncated: true};
  }

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < CACHE_MS) return hit.value as Promise<T>;
    const value = load();
    this.cache.set(key, {at: now, value});
    // A failed request is not reused.
    value.catch(() => {
      if (this.cache.get(key)?.value === value) this.cache.delete(key);
    });
    if (this.cache.size > MAX_CACHED) {
      for (const [k, entry] of this.cache) {
        if (now - entry.at >= CACHE_MS || this.cache.size > MAX_CACHED) this.cache.delete(k);
      }
    }
    return value;
  }
}

/** The first line of an error, which is enough for a one-line note. */
function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n')[0].slice(0, 160);
}
