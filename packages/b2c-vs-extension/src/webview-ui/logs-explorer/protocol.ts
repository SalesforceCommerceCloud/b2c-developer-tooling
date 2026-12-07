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
  | {type: 'ready'};

export type FromHostMessage =
  | {
      instance?: string;
      /** Selected entry of `instances`. */
      instanceKey: string;
      instances: ExplorerInstanceOption[];
      lcql: LcqlSuggestion[];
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
  | {type: 'loadingMore'};
