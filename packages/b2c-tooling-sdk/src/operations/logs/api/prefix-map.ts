/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {LogsApiQuery} from './search.js';

/**
 * WebDAV log files are named by severity and origin (`error-*`, `customerror-*`,
 * `jobs-*`), while the Logs API has no files: entries carry a severity and a
 * logger category. This maps file prefixes to equivalent API queries so the
 * same `--filter` works on both backends.
 *
 * Severity files (`error`, `warn`, `info`, `debug`, `fatal`) hold system
 * entries; script logger entries go to the `custom*` files. Logger categories
 * match hierarchically, so `custom` matches `custom.payments`.
 */
const SEVERITY_PREFIXES = new Set(['debug', 'error', 'fatal', 'info', 'warn']);

const CATEGORY_PREFIXES: Record<string, string[]> = {
  jobs: ['job'],
  sysevent: ['sysevent'],
};

const CUSTOM_SEVERITY_PREFIX = /^custom(error|warn|info|debug|fatal)$/;

/**
 * Result of {@link prefixesToQueries}.
 */
export interface PrefixQueryMapping {
  /** One query per prefix that has an API equivalent. */
  queries: LogsApiQuery[];
  /** Prefixes with no API equivalent (named custom files, security, and other file-only logs). */
  unmapped: string[];
}

/**
 * Maps WebDAV log file prefixes to Logs API queries.
 *
 * - `error`, `warn`, `info`, `debug`, `fatal`: that severity, excluding script loggers
 * - `customerror`, `customwarn`, `custominfo`, `customdebug`, `customfatal`: script loggers at that severity
 * - `custom-` / `custom`: all script loggers
 * - `jobs`, `sysevent`: the matching logger category
 *
 * Named custom files (`custom-<name>`) are unmapped: the API keeps the logger
 * category of each entry, not the file it was written to. Filter by category
 * instead (for example `custom.payments`).
 */
export function prefixesToQueries(prefixes: string[]): PrefixQueryMapping {
  const queries: LogsApiQuery[] = [];
  const unmapped: string[] = [];

  for (const raw of prefixes) {
    const prefix = raw.trim().toLowerCase();
    if (!prefix) continue;
    if (SEVERITY_PREFIXES.has(prefix)) {
      queries.push({severity: [prefix], notFilter: {category: ['custom']}});
      continue;
    }
    const custom = prefix.match(CUSTOM_SEVERITY_PREFIX);
    if (custom) {
      queries.push({severity: [custom[1]], filter: {category: ['custom']}});
      continue;
    }
    if (prefix === 'custom' || prefix === 'custom-') {
      queries.push({filter: {category: ['custom']}});
      continue;
    }
    if (prefix in CATEGORY_PREFIXES) {
      queries.push({filter: {category: CATEGORY_PREFIXES[prefix]}});
      continue;
    }
    unmapped.push(raw);
  }

  return {queries, unmapped};
}

/**
 * Combines a base query (from file prefixes) with extra user filters. User
 * severities narrow the base severities; filter and notFilter keys are merged.
 * Returns `undefined` when the severities do not overlap, so the query can be skipped.
 */
export function mergeQueries(base: LogsApiQuery, extra: LogsApiQuery): LogsApiQuery | undefined {
  const merged: LogsApiQuery = {...base};
  if (extra.keywords) merged.keywords = extra.keywords;
  if (extra.advanced) merged.advanced = extra.advanced;
  if (extra.severity?.length) {
    const wanted = new Set(extra.severity.map((s) => s.toLowerCase()));
    merged.severity = base.severity?.length ? base.severity.filter((s) => wanted.has(s.toLowerCase())) : [...wanted];
    if (merged.severity.length === 0) return undefined;
  }
  for (const key of ['filter', 'notFilter'] as const) {
    if (!extra[key]) continue;
    merged[key] = {...base[key], ...extra[key]};
  }
  return merged;
}
