/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Saved and recent Logs Explorer searches: the shape that is stored, and how a
// stored search is applied to the form. Used by both the webview and the host.
import type {ExplorerFilter, ExplorerSearchForm, LogSearchQuery, SavedLogSearch} from './protocol.js';

const FILTER_FIELDS = new Set(['activityId', 'category', 'externalId', 'requestId', 'sessionId', 'thread']);

/** Most recent searches kept. */
export const MAX_RECENT_SEARCHES = 15;

/**
 * The part of a form to save. With `keepTime`, an explicit start and end are
 * kept; otherwise the relative window is, so the search runs over a new
 * period each time.
 */
export function queryFromForm(form: ExplorerSearchForm, options: {keepTime?: boolean} = {}): LogSearchQuery {
  const query: LogSearchQuery = {};
  const search = form.search?.trim();
  if (search) query.search = search;
  if (form.lcql) query.lcql = true;
  if (form.levels?.length) query.levels = [...form.levels];
  if (form.filters?.length) query.filters = form.filters.map((f) => ({...f}));
  if (options.keepTime && form.from && form.to) {
    query.from = form.from;
    query.to = form.to;
  } else {
    query.window = form.window || '1h';
  }
  return query;
}

/**
 * Applies a stored search to the form. The words, LCQL mode, and filters are
 * replaced. Severities are replaced when the search has them. The time range is
 * replaced when the search has one, so a search saved without a time range
 * keeps the current one.
 */
export function applyQuery(form: ExplorerSearchForm, query: LogSearchQuery): ExplorerSearchForm {
  const next: ExplorerSearchForm = {
    ...form,
    search: query.search ?? '',
    lcql: Boolean(query.lcql),
    filters: query.filters ? query.filters.map((f) => ({...f})) : [],
  };
  if (query.levels) next.levels = [...query.levels];
  if (query.from && query.to) {
    next.from = query.from;
    next.to = query.to;
  } else if (query.window) {
    next.window = query.window;
    delete next.from;
    delete next.to;
  }
  return next;
}

/** Identifies the same search regardless of time range and order of levels or filters. */
export function queryKey(query: LogSearchQuery): string {
  const filters = (query.filters ?? [])
    .map((f) => `${f.exclude ? '-' : '+'}${f.field}=${f.value}`)
    .sort()
    .join('\u0001');
  const levels = [...(query.levels ?? [])].sort().join(',');
  return [query.lcql ? 'lcql' : 'words', query.search ?? '', levels, filters].join('\u0000');
}

/** Whether a search has words or filters worth remembering. */
export function isMeaningfulQuery(query: LogSearchQuery): boolean {
  return Boolean(query.search?.trim()) || Boolean(query.filters?.length);
}

/** Adds a search to the front of the recent list, without its time range. */
export function pushRecent(recent: readonly LogSearchQuery[], query: LogSearchQuery): LogSearchQuery[] {
  const {from: _from, to: _to, window: _window, ...rest} = query;
  const key = queryKey(rest);
  return [rest, ...recent.filter((q) => queryKey(q) !== key)].slice(0, MAX_RECENT_SEARCHES);
}

/** One-line description of a search, for menus. */
export function describeQuery(query: LogSearchQuery): string {
  const parts: string[] = [];
  if (query.search) parts.push(query.lcql ? query.search : `“${query.search}”`);
  for (const f of query.filters ?? []) parts.push(`${f.exclude ? '−' : ''}${f.field}:${f.value}`);
  if (query.levels?.length) parts.push(query.levels.join('/'));
  if (query.from && query.to) parts.push(`${query.from.slice(0, 16)}–${query.to.slice(0, 16)} UTC`);
  else if (query.window) parts.push(`last ${query.window}`);
  return parts.join(' · ') || 'All entries';
}

function isFilter(value: unknown): value is ExplorerFilter {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return typeof f.field === 'string' && FILTER_FIELDS.has(f.field) && typeof f.value === 'string';
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value] : undefined;
}

/**
 * Reads one stored search, dropping fields of the wrong type. Returns
 * undefined without a name.
 */
export function parseSavedSearch(value: unknown): Omit<SavedLogSearch, 'id' | 'scope'> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  if (!name) return undefined;
  const out: Omit<SavedLogSearch, 'id' | 'scope'> = {name};
  if (typeof v.search === 'string' && v.search.trim()) out.search = v.search.trim();
  if (v.lcql === true) out.lcql = true;
  const levels = stringList(v.levels);
  if (levels?.length) out.levels = levels.map((l) => l.toUpperCase());
  if (Array.isArray(v.filters)) {
    const filters = v.filters.filter(isFilter).map((f) => {
      const filter: ExplorerFilter = {field: f.field, value: f.value};
      if (f.exclude) filter.exclude = true;
      return filter;
    });
    if (filters.length) out.filters = filters;
  }
  if (typeof v.from === 'string' && typeof v.to === 'string' && v.from && v.to) {
    out.from = v.from;
    out.to = v.to;
  } else if (typeof v.window === 'string' && /^\d+[mhd]$/i.test(v.window)) {
    out.window = v.window.toLowerCase();
  }
  return out;
}

/** The stored (settings) form of a search: no id or scope. */
export function toStoredSearch(name: string, query: LogSearchQuery): Omit<SavedLogSearch, 'id' | 'scope'> {
  return {name: name.trim(), ...query};
}
