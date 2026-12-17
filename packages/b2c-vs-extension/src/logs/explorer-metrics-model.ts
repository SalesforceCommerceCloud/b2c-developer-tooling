/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Metrics and events for the Logs Explorer, without VS Code APIs (unit tested):
// metric lanes from Metrics API responses, a log search for each series, the
// metrics an entry's thread belongs to, and chart events from job runs.
import type {MetricsDataResponse} from '@salesforce/b2c-tooling-sdk/clients';
import {
  MetricsRequestError,
  parseSeriesTags,
  type MetricSeriesTags,
} from '@salesforce/b2c-tooling-sdk/operations/metrics';
import {
  METRIC_CATEGORY_LABELS,
  type EntryMetricFigure,
  type ExplorerEvent,
  type ExplorerMetricCategory,
  type ExplorerMetrics,
  type LogSearchQuery,
  type MetricLane,
  type MetricLaneSeries,
  type MetricsAvailability,
} from '../webview-ui/logs-explorer/protocol.js';
import type {ThreadDimension} from '../webview-ui/logs-explorer/entry-thread.js';

export {threadDimension, type ThreadDimension} from '../webview-ui/logs-explorer/entry-thread.js';

/** Series per lane; the rest fold into "+N more". */
export const MAX_SERIES = 5;
/** Points per series; denser data is combined into peaks. */
export const MAX_POINTS = 240;

/** Metrics in the order they are worth seeing; metrics not listed follow. */
const METRIC_ORDER: Record<ExplorerMetricCategory, string[]> = {
  overall: ['responseTimeP95', 'requests', 'totalCalls', 'systemWorkload', 'sessions', 'responseTime', 'emailsSent'],
  controller: ['totalErrors', 'callsMean', 'totalCalls'],
  scapi: ['errors5xx', 'p95Latency', 'errors4xx', 'responseCount', 'requestLatency', 'cacheHitRate'],
  ocapi: ['errors5xx', 'callsMean', 'errors4xx', 'totalErrors', 'totalCalls'],
  'third-party': ['remoteExceptions', 'callsP95', 'callsCount'],
  'scapi-hooks': ['hookErrors', 'hookExecutionTimes'],
  sales: ['orders', 'basketCreations', 'basketUpdates'],
  ecdn: [],
  mrt: [],
};

/** Metrics that count failures: their log searches look at errors only. */
const ERROR_METRICS = new Set(['errors4xx', 'errors5xx', 'hookErrors', 'remoteExceptions', 'totalErrors']);

const ERROR_LEVELS = ['ERROR', 'FATAL'];

/** Combined point widths, so a lane says "peak per 5m" rather than an odd interval. */
const PEAK_STEPS_MS = [60_000, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].map((m, i) =>
  i === 0 ? m : m * 60_000,
);

type Metric = NonNullable<MetricsDataResponse['data']>[number];

interface TaggedSeries {
  key: string;
  label: string;
  points: Array<[number, number]>;
  query?: {label: string; query: LogSearchQuery};
  sum: number;
}

/** Quotes a value for an LCQL phrase. */
function phrase(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

/** The series identity (stable across a category's lanes) and its label. */
export function seriesIdentity(
  category: ExplorerMetricCategory,
  tags: MetricSeriesTags,
  name: string,
): {key: string; label: string} {
  // These categories have one unlabeled series per metric: the lane title says what it is.
  if (category === 'overall' || category === 'sales') return {key: 'all', label: 'All'};
  const parts: string[] = [];
  if (tags.controller) parts.push(tags.controller);
  if (tags.apiFamily) parts.push(tags.apiFamily);
  if (tags.ocapiCategory) parts.push(tags.ocapiCategory);
  if (tags.host) parts.push(tags.host);
  if (tags.exceptionType) parts.push(tags.exceptionType);
  if (tags.cacheStatus) parts.push(tags.cacheStatus);
  if (tags.statusClass) parts.push(tags.statusClass);
  if (parts.length > 0) return {key: parts.join(' '), label: parts.join(' · ')};
  if (tags.aggregation) return {key: `aggregation:${tags.aggregation}`, label: tags.aggregation};
  if (tags.series) return {key: tags.series, label: tags.series};
  return {key: 'all', label: name || 'All'};
}

/**
 * A log search for the entries a series counts, matched through the thread
 * name (the Logs API has no request path or controller field). Undefined
 * when the logs can't be narrowed, as for overall or eCDN metrics.
 */
export function seriesLogQuery(
  category: ExplorerMetricCategory,
  metricId: string,
  tags: MetricSeriesTags,
): {label: string; query: LogSearchQuery} | undefined {
  const levels = ERROR_METRICS.has(metricId) ? ERROR_LEVELS : undefined;
  const lcql = (search: string, label: string) => ({
    label,
    query: {search, lcql: true, filters: [], ...(levels ? {levels} : {})},
  });
  switch (category) {
    case 'controller':
      // Storefront requests run on `PipelineCallServlet|<id>|<site>|<Controller-Action>|…` threads.
      return tags.controller
        ? lcql(`thread:${phrase(tags.controller)} AND thread:PipelineCallServlet*`, `controller ${tags.controller}`)
        : undefined;
    case 'scapi':
      if (tags.aggregation || tags.cacheStatus) return undefined;
      // SCAPI threads name the path: `ShopAPIServlet|<id>|<site>|/_scapi/<family>/…`.
      return tags.apiFamily
        ? lcql(`thread:${phrase(`_scapi/${tags.apiFamily}`)}`, `SCAPI ${tags.apiFamily} requests`)
        : lcql('thread:ShopAPIServlet*', 'SCAPI requests');
    case 'ocapi':
      return tags.ocapiCategory
        ? lcql(`thread:${phrase(`dw/${tags.ocapiCategory}`)}`, `OCAPI ${tags.ocapiCategory} requests`)
        : undefined;
    case 'scapi-hooks':
      return lcql('thread:ShopAPIServlet*', 'SCAPI requests');
    case 'third-party':
      // Service calls are logged by the code that makes them; the host is the best clue.
      return tags.host
        ? {
            label: `entries that mention ${tags.host}`,
            query: {search: tags.host, lcql: false, filters: [], ...(levels ? {levels} : {})},
          }
        : undefined;
    default:
      return undefined;
  }
}

/** Combines points into at most `maxPoints` peaks of a round width. */
export function downsample(
  points: Array<[number, number]>,
  from: number,
  to: number,
  maxPoints = MAX_POINTS,
): {peakOfMs?: number; points: Array<[number, number]>} {
  if (points.length <= maxPoints) return {points};
  const span = Math.max(1, to - from);
  const step = PEAK_STEPS_MS.find((ms) => span / ms <= maxPoints) ?? PEAK_STEPS_MS.at(-1)!;
  const buckets = new Map<number, number>();
  for (const [time, value] of points) {
    const start = Math.floor(time / step) * step;
    const current = buckets.get(start);
    if (current === undefined || value > current) buckets.set(start, value);
  }
  return {peakOfMs: step, points: [...buckets.entries()].sort((a, b) => a[0] - b[0])};
}

function taggedSeries(
  category: ExplorerMetricCategory,
  tenantId: string,
  metric: Metric,
  from: number,
  to: number,
): TaggedSeries[] {
  const result: TaggedSeries[] = [];
  for (const series of metric.dataSeries ?? []) {
    const points = (series.data ?? [])
      .filter((p) => p.timestamp >= from && p.timestamp <= to && Number.isFinite(p.value))
      .map((p): [number, number] => [p.timestamp, p.value]);
    // The API returns a placeholder series named after the metric when it has no data.
    if (points.length === 0) continue;
    const tags = parseSeriesTags({category, metricId: metric.metricId, seriesId: series.id, context: {tenantId}});
    const {key, label} = seriesIdentity(category, tags, series.name);
    result.push({
      key,
      label,
      points,
      query: seriesLogQuery(category, metric.metricId, tags),
      sum: points.reduce((total, [, value]) => total + value, 0),
    });
  }
  return result;
}

function orderMetrics(category: ExplorerMetricCategory, metrics: Metric[]): Metric[] {
  const order = METRIC_ORDER[category];
  const rank = (id: string) => {
    const index = order.indexOf(id);
    return index === -1 ? order.length : index;
  };
  return [...metrics].sort((a, b) => rank(a.metricId) - rank(b.metricId));
}

function toLane(
  metric: Metric,
  series: Array<TaggedSeries & {color: number}>,
  more: number,
  from: number,
  to: number,
): MetricLane {
  let peakOfMs = 0;
  const laneSeries = series.map((s): MetricLaneSeries => {
    const sampled = downsample(s.points, from, to);
    peakOfMs = Math.max(peakOfMs, sampled.peakOfMs ?? 0);
    return {
      key: s.key,
      label: s.label,
      color: s.color,
      points: sampled.points,
      ...(s.query ? {query: s.query.query, queryLabel: s.query.label} : {}),
    };
  });
  return {
    metricId: metric.metricId,
    title: metric.title || metric.metricId,
    description: metric.description || undefined,
    unit: metric.unit ?? '',
    series: laneSeries,
    more,
    ...(peakOfMs ? {peakOfMs} : {}),
  };
}

/**
 * Lanes for a category response: metrics with data in a fixed order, each
 * with its largest series. A series keeps its color in every lane: colors
 * follow the ranking in the first lane, then the series first seen later.
 */
export function buildMetricLanes(
  response: MetricsDataResponse,
  options: {
    category: ExplorerMetricCategory;
    from: number;
    tenantId: string;
    to: number;
  },
): ExplorerMetrics {
  const {category, from, tenantId, to} = options;
  const withData = orderMetrics(category, response.data ?? [])
    .map((metric) => ({metric, series: taggedSeries(category, tenantId, metric, from, to)}))
    .filter((m) => m.series.length > 0);

  // Rank series keys: by size in each lane, earlier lanes first.
  const ranked: string[] = [];
  for (const {series} of withData) {
    for (const s of [...series].sort((a, b) => b.sum - a.sum)) {
      if (!ranked.includes(s.key)) ranked.push(s.key);
    }
  }
  const shown = new Set(ranked.slice(0, MAX_SERIES));
  const color = new Map(ranked.slice(0, MAX_SERIES).map((key, index) => [key, index]));

  const lanes = withData.map(({metric, series}) => {
    let visible = series
      .filter((s) => shown.has(s.key))
      .map((s) => ({...s, color: color.get(s.key)!}))
      .sort((a, b) => a.color - b.color);
    // A lane that shares no series with the others (third-party exceptions by
    // host and type, say) ranks and colors its own.
    if (visible.length === 0) {
      visible = [...series]
        .sort((a, b) => b.sum - a.sum)
        .slice(0, MAX_SERIES)
        .map((s, index) => ({...s, color: index}));
    }
    return toLane(metric, visible, series.length - visible.length, from, to);
  });
  return {category, from, to, lanes};
}

/** The metrics to show for an entry from a thread dimension. */
export interface EntryMetricsPlan {
  category: ExplorerMetricCategory;
  dimension: string;
  match: (tags: MetricSeriesTags) => boolean;
  metrics: string[];
}

export function entryMetricsPlan(dimension: ThreadDimension): EntryMetricsPlan {
  const plain = (tags: MetricSeriesTags) => !tags.aggregation && !tags.cacheStatus && !tags.statusClass;
  switch (dimension.kind) {
    case 'controller':
      return {
        category: 'controller',
        dimension: `Controller ${dimension.controller}`,
        metrics: ['callsMean', 'totalErrors', 'totalCalls'],
        match: (tags) => tags.controller === dimension.controller,
      };
    case 'scapi':
      return {
        category: 'scapi',
        dimension: `SCAPI ${dimension.family}`,
        metrics: ['p95Latency', 'errors5xx', 'responseCount'],
        match: (tags) => tags.apiFamily === dimension.family && plain(tags),
      };
    case 'ocapi':
      return {
        category: 'ocapi',
        dimension: `OCAPI ${dimension.ocapiCategory}`,
        metrics: ['callsMean', 'totalErrors', 'totalCalls'],
        match: (tags) => tags.ocapiCategory === dimension.ocapiCategory,
      };
    default:
      return {
        category: 'overall',
        dimension: 'All requests',
        metrics: ['responseTimeP95', 'requests', 'systemWorkload'],
        match: () => true,
      };
  }
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The value at `at`: the latest point at or before it, within `withinMs`. */
export function valueAt(points: Array<[number, number]>, at: number, withinMs = 15 * 60_000): number | undefined {
  let found: number | undefined;
  for (const [time, value] of points) {
    if (time > at) break;
    if (at - time <= withinMs) found = value;
  }
  return found;
}

/** Figures for an entry: each planned metric's matching series around `at`. */
export function buildEntryFigures(
  response: MetricsDataResponse,
  plan: EntryMetricsPlan,
  options: {at: number; from: number; tenantId: string; to: number},
): EntryMetricFigure[] {
  const {at, from, tenantId, to} = options;
  const byId = new Map((response.data ?? []).map((m) => [m.metricId, m]));
  const figures: EntryMetricFigure[] = [];
  for (const metricId of plan.metrics) {
    const metric = byId.get(metricId);
    if (!metric) continue;
    const match = (metric.dataSeries ?? []).find((series) => {
      if (!series.data?.length) return false;
      return plan.match(parseSeriesTags({category: plan.category, metricId, seriesId: series.id, context: {tenantId}}));
    });
    if (!match) continue;
    const points = match.data
      .filter((p) => p.timestamp >= from && p.timestamp <= to)
      .map((p): [number, number] => [p.timestamp, p.value]);
    if (points.length === 0) continue;
    figures.push({
      lane: {
        metricId,
        title: metric.title || metricId,
        description: metric.description || undefined,
        unit: metric.unit ?? '',
        more: 0,
        series: [{key: 'entry', label: plan.dimension, color: 0, points}],
      },
      atEntry: valueAt(points, at),
      typical: median(points.map(([, value]) => value)),
    });
  }
  return figures;
}

/** The parts of a job execution the events use (OCAPI and SCAPI shapes). */
export interface JobRunLike {
  end_time?: string;
  execution_status?: string;
  exit_status?: {code?: string; message?: string};
  id?: string;
  job_id?: string;
  start_time?: string;
}

const ACTIVE = new Set(['pausing', 'pending', 'restarting', 'resuming', 'retrying', 'running']);

function jobStatus(run: JobRunLike): ExplorerEvent['status'] {
  if (ACTIVE.has((run.execution_status ?? '').toLowerCase())) return 'running';
  const code = (run.exit_status?.code ?? '').toUpperCase();
  if (code === 'ERROR' || (run.execution_status ?? '').toLowerCase() === 'aborted') return 'error';
  return 'ok';
}

function duration(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.floor(ms / 3_600_000)}h ${Math.round((ms % 3_600_000) / 60_000)}m`;
}

/** Platform jobs that people start (imports, exports, search indexing): always shown. */
export const USER_SYSTEM_JOBS: ReadonlySet<string> = new Set([
  'sfcc-search-index-active-data-full-update',
  'sfcc-search-index-active-data-incremental-update',
  'sfcc-search-index-content-full-update',
  'sfcc-search-index-content-incremental-update',
  'sfcc-search-index-product-full-update',
  'sfcc-search-index-product-incremental-update',
  'sfcc-site-archive-export',
  'sfcc-site-archive-import',
]);

/** A platform housekeeping job, rather than one a person runs. */
export function isQuietSystemJob(jobId: string): boolean {
  return jobId.startsWith('sfcc-') && !USER_SYSTEM_JOBS.has(jobId);
}

/**
 * Job runs that overlap [from, to], with a search for the logs each wrote.
 * Finished platform jobs (`sfcc-` prefix) are left out unless `systemJobs` is set or
 * a person runs them ({@link USER_SYSTEM_JOBS}); they would cover the chart.
 */
export function jobEvents(
  runs: JobRunLike[],
  from: number,
  to: number,
  now = Date.now(),
  options: {systemJobs?: boolean} = {},
): ExplorerEvent[] {
  const events: ExplorerEvent[] = [];
  for (const run of runs) {
    const start = Date.parse(run.start_time ?? '');
    if (!run.job_id || Number.isNaN(start)) continue;
    const status = jobStatus(run);
    // Platform housekeeping jobs run every few minutes; show them only when they fail or are running.
    if (status === 'ok' && !options.systemJobs && isQuietSystemJob(run.job_id)) continue;
    const parsedEnd = Date.parse(run.end_time ?? '');
    const end = Number.isNaN(parsedEnd) ? (status === 'running' ? now : start) : parsedEnd;
    if (start > to || end < from) continue;
    const state = status === 'running' ? 'Running' : status === 'error' ? 'Failed' : 'Finished';
    const took = status === 'running' ? `running for ${duration(now - start)}` : `took ${duration(end - start)}`;
    const message = run.exit_status?.message && status === 'error' ? ` · ${run.exit_status.message}` : '';
    events.push({
      id: `job:${run.id ?? `${run.job_id}:${start}`}`,
      at: start,
      end,
      label: run.job_id,
      detail: `${state} · ${took}${message}`,
      status,
      query: {
        // Job threads are `CustomJobThread|<id>|<job ID>` (or SystemJobThread).
        search: `thread:${phrase(run.job_id)}`,
        lcql: true,
        filters: [],
        levels: ['FATAL', 'ERROR', 'WARN', 'INFO'],
        from: new Date(start).toISOString(),
        to: new Date(Math.min(now, end + 60_000)).toISOString(),
      },
    });
  }
  return events.sort((a, b) => a.at - b.at);
}

/**
 * What a failed Metrics API request means for the Explorer. A refused scope or
 * an organization that isn't enrolled make metrics unavailable for the tenant,
 * and a category that isn't enabled (404) makes that category unavailable, until
 * the configuration changes or the user retries; anything else is an error to
 * show and retry.
 */
export function metricsAvailabilityFor(
  error: unknown,
  tenantId: string,
  category?: ExplorerMetricCategory,
): MetricsAvailability {
  if (error instanceof MetricsRequestError) {
    switch (error.unavailableReason) {
      case 'scope':
        return {
          state: 'unavailable',
          reason: 'scope',
          message: `The API client can't read metrics for tenant ${tenantId}.`,
          hint: `It needs the sfcc.metrics scope and access to the tenant (SALESFORCE_COMMERCE_API:${tenantId}). ${error.detail}`,
        };
      case 'organization':
        return {state: 'unavailable', reason: 'organization', message: error.detail};
      case 'category':
        return {
          state: 'unavailable',
          reason: 'category',
          message: `${category ? METRIC_CATEGORY_LABELS[category] : 'These'} metrics aren't enabled for tenant ${tenantId}.`,
          hint: 'Pick another category. The Metrics API answered 404 (not found) for this one.',
        };
    }
  }
  return {state: 'error', message: error instanceof Error ? error.message : String(error)};
}
