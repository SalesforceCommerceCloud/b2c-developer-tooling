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

export type ToHostMessage =
  | {form: ExplorerSearchForm; stackTraceId: string; type: 'stackTrace'}
  | {form: ExplorerSearchForm; type: 'search'}
  | {row: ExplorerRow; type: 'openEntry'}
  | {text: string; type: 'copy'}
  | {type: 'loadMore'}
  | {type: 'ready'};

export type FromHostMessage =
  | {instance?: string; lcql: LcqlSuggestion[]; type: 'context'}
  | {message: string; type: 'error'}
  | {message: string; type: 'moreError'}
  | {results: ExplorerResults; type: 'results'}
  /** The next page of the current results: `rows` to append; totals are cumulative. */
  | {results: ExplorerResults; type: 'more'}
  | {type: 'loading'}
  | {type: 'loadingMore'};
