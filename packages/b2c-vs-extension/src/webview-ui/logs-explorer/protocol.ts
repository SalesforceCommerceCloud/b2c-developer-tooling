/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Message contract between the Logs Explorer webview and the extension host.
// Types only (plus constant labels), so both sides can import it.

/** Fields that can be filtered on (included or excluded). */
export type ExplorerFilterField = 'activityId' | 'category' | 'externalId' | 'requestId' | 'sessionId' | 'thread';

export const FILTER_FIELD_LABELS: Record<ExplorerFilterField, string> = {
  category: 'Category',
  thread: 'Thread',
  requestId: 'Request ID',
  sessionId: 'Session ID',
  activityId: 'Activity ID',
  externalId: 'External ID',
};

/** One filter chip. */
export interface ExplorerFilter {
  /** Leave out entries that match. */
  exclude?: boolean;
  field: ExplorerFilterField;
  value: string;
}

/** The Logs Explorer search, as posted by the webview. */
export interface ExplorerSearchForm {
  count?: number;
  filters?: ExplorerFilter[];
  /** Start: ISO 8601 or relative ("2h"). With `to`, overrides `window`. */
  from?: string;
  /** Read `search` as a LogCenter query (LCQL) instead of words. */
  lcql?: boolean;
  levels?: string[];
  /** Words to find (all must match), or an LCQL query with `lcql`. */
  search?: string;
  to?: string;
  /** Duration like "1h"; used when from and to are empty. */
  window?: string;
}

/** A cartridge source reference in an entry's message, such as a stack frame. */
export interface ExplorerSourceRef {
  column?: number;
  /** End offset in the message (exclusive). */
  end: number;
  /** Function name from the frame, when the log gives one. */
  function?: string;
  line?: number;
  /** The local file, relative to the workspace, when it is in the workspace. */
  local?: string;
  /** End offset of the path and line, before a trailing ` (function)`. */
  locationEnd: number;
  /** `<cartridge>/<path>` as the server wrote it. */
  remotePath: string;
  /** Start offset in the message. */
  start: number;
}

/**
 * A search to run again: the words or LCQL query, severities, filters, and a
 * relative window (or, when chosen, a fixed start and end).
 */
export interface LogSearchQuery {
  filters?: ExplorerFilter[];
  from?: string;
  lcql?: boolean;
  levels?: string[];
  search?: string;
  to?: string;
  window?: string;
}

/** A named search. `shared` searches come from the `b2c-dx.logs.savedSearches` setting. */
export interface SavedLogSearch extends LogSearchQuery {
  id: string;
  name: string;
  scope: 'shared' | 'workspace';
}

/** An instance the Logs Explorer can read from. */
export interface ExplorerInstanceOption {
  description?: string;
  /** Empty for the workspace's active instance. */
  key: string;
  label: string;
}

/** One entry, pre-formatted for the list and details pane. */
export interface ExplorerRow {
  activityId?: string;
  category?: string;
  externalId?: string;
  /** Stable key; logEntryId changes on every response. */
  key: string;
  level: string;
  logEntryId?: string;
  /** Full message including the stack trace. */
  message: string;
  requestId?: string;
  sessionId?: string;
  /** Cartridge source references in `message`. */
  sources?: ExplorerSourceRef[];
  stackTraceId?: string;
  /** First line of the message. */
  summary: string;
  thread?: string;
  timestamp: string;
  timestampMs: number;
}

/** Results posted back to the webview. */
export interface ExplorerResults {
  cappedWindows: number;
  /** More entries match; send `loadMore` for the next, older page. */
  hasMore: boolean;
  from: string;
  rows: ExplorerRow[];
  /** Set for a stack trace lookup instead of a search. */
  stackTraceId?: string;
  to: string;
  total: number;
  totalIsApproximate: boolean;
  truncated: boolean;
}

/** An autocomplete suggestion for the LCQL search box. */
export interface LcqlSuggestion {
  detail: string;
  /** Text inserted in place of the word being typed. */
  insert: string;
  kind: 'field' | 'operator' | 'value';
  label: string;
}

/** Metrics API categories the Explorer can chart. */
export const EXPLORER_METRIC_CATEGORIES = [
  'overall',
  'controller',
  'scapi',
  'ocapi',
  'third-party',
  'scapi-hooks',
  'sales',
  'ecdn',
  'mrt',
] as const;
export type ExplorerMetricCategory = (typeof EXPLORER_METRIC_CATEGORIES)[number];

export const METRIC_CATEGORY_LABELS: Record<ExplorerMetricCategory, string> = {
  overall: 'Overall',
  controller: 'Controllers',
  scapi: 'SCAPI',
  ocapi: 'OCAPI',
  'third-party': 'Third-party services',
  'scapi-hooks': 'SCAPI hooks',
  sales: 'Sales',
  ecdn: 'eCDN',
  mrt: 'Managed Runtime',
};

/** One line in a metric lane. */
export interface MetricLaneSeries {
  /** Position in the fixed color order; follows the series across lanes. */
  color: number;
  /** Stable across lanes of one category, such as the controller name. */
  key: string;
  label: string;
  /** `[time ms, value]`, sorted. Intervals without data are absent. */
  points: Array<[number, number]>;
  /** A log search for this series, without a time range. */
  query?: LogSearchQuery;
  /** Text for the "Show logs" action, such as `thread "Product-Show"`. */
  queryLabel?: string;
}

/** One metric, drawn as a small line chart on the Explorer's time axis. */
export interface MetricLane {
  description?: string;
  metricId: string;
  /** Series left out of the lane (fewer than the largest five). */
  more: number;
  /** Set when points were combined: each point is the peak of this many milliseconds. */
  peakOfMs?: number;
  series: MetricLaneSeries[];
  title: string;
  unit: string;
}

/** Metrics for the Explorer's time range. */
export interface ExplorerMetrics {
  category: ExplorerMetricCategory;
  from: number;
  lanes: MetricLane[];
  to: number;
}

/**
 * Whether the Metrics API can be used for the Explorer's instance (or, for
 * `reason: 'category'`, for one category). `unavailable` stays until the
 * configuration changes or Retry is pressed; `error` is a failed request that
 * may work next time.
 */
export type MetricsAvailability =
  | {
      hint?: string;
      message: string;
      reason: 'category' | 'not-configured' | 'organization' | 'scope';
      state: 'unavailable';
    }
  | {message: string; state: 'error'}
  | {state: 'available'}
  | {state: 'disabled'};

/** A job run, marked on the charts. */
export interface ExplorerEvent {
  at: number;
  detail: string;
  /** End of a job run (or now while it runs). */
  end?: number;
  /** Unique within one response. */
  id: string;
  /** The job ID. */
  label: string;
  /** The logs the run wrote: its thread over the run. */
  query: LogSearchQuery;
  status: 'error' | 'ok' | 'running';
}

/** Events for the Explorer's time range. */
export interface ExplorerEvents {
  events: ExplorerEvent[];
  from: number;
  /** Sources that could not be read, as short notes. */
  notes: string[];
  to: number;
  /** More job runs than were read; the oldest are left out. */
  truncated: boolean;
}

/** One metric figure for the selected entry. */
export interface EntryMetricFigure {
  /** Value at the entry's time (the nearest point within its interval). */
  atEntry?: number;
  lane: MetricLane;
  /** Median over the window, for comparison. */
  typical?: number;
}

/** Metrics around one entry: the dimension its thread belongs to, over ±30 minutes. */
export interface EntryMetricsContext {
  at: number;
  /** What the figures describe, such as `Controller Product-Show`. */
  dimension: string;
  figures: EntryMetricFigure[];
  from: number;
  /** The job run the entry was written by, when its thread is a job thread (filled in by the webview). */
  job?: ExplorerEvent;
  key: string;
  to: number;
}

export type ToHostMessage =
  | {form: ExplorerSearchForm; stackTraceId: string; type: 'stackTrace'}
  | {form: ExplorerSearchForm; type: 'search'}
  | {row: ExplorerRow; type: 'openEntry'}
  | {row: ExplorerRow; type: 'peekFrames'}
  | {column?: number; line?: number; remotePath: string; type: 'openSource'}
  | {form: ExplorerSearchForm; type: 'saveSearch'}
  | {id: string; type: 'deleteSearch'}
  | {key: string; type: 'selectInstance'}
  | {text: string; type: 'copy'}
  | {type: 'loadMore'}
  | {type: 'ready'}
  /** Metrics for a range; the host answers with `metrics` or `metricsStatus`. */
  | {category: ExplorerMetricCategory; from: number; to: number; type: 'metrics'}
  /** `systemJobs` includes finished platform jobs, which are left out by default. */
  | {from: number; systemJobs?: boolean; to: number; type: 'events'}
  | {key: string; thread?: string; timestampMs: number; type: 'entryMetrics'}
  /** Ask again after the Metrics API was unavailable. */
  | {type: 'retryMetrics'};

export type FromHostMessage =
  | {
      instance?: string;
      /** Selected entry of `instances`. */
      instanceKey: string;
      instances: ExplorerInstanceOption[];
      lcql: LcqlSuggestion[];
      /** Changes when the configuration is reloaded, so charts for the old one are dropped. */
      generation: number;
      /** Metrics API charts are turned on (`b2c-dx.logs.explorerMetrics`). */
      metrics: boolean;
      type: 'context';
    }
  | {recent: LogSearchQuery[]; saved: SavedLogSearch[]; type: 'library'}
  /** Replace the search with this one and run it. */
  | {query: LogSearchQuery; type: 'apply'}
  | {message: string; type: 'error'}
  | {message: string; type: 'moreError'}
  | {results: ExplorerResults; type: 'results'}
  /** The next page of the current results: `rows` to append; totals are cumulative. */
  | {results: ExplorerResults; type: 'more'}
  | {type: 'loading'}
  | {type: 'loadingMore'}
  | {metrics: ExplorerMetrics; type: 'metrics'}
  /** Metrics are loading (`loading`), or the reason they are not shown. */
  | {loading?: boolean; status: MetricsAvailability; type: 'metricsStatus'}
  | {events: ExplorerEvents; type: 'events'}
  | {context?: EntryMetricsContext; key: string; type: 'entryMetrics'};
