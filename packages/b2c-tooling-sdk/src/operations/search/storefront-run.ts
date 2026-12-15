/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the steps read capture, log, and plan JSON as the other commands write it, without a schema */
/**
 * The steps of the storefront search test between the captures: the sort plan, the stale page
 * check, the merge of the two capture passes, the server log summary (7d), the API capture with the
 * storefront's ACS parameters (7e), the availability rule (7f), the API sort captures (6b), and the
 * notes on the failed searches and what the storefront and the API applied (7, 7a, 7b, 7c).
 *
 * Each function reads and writes the files the storefront commands use, by name, in one folder, and
 * returns the lines to print, so `b2c search storefront run` and the single-step commands print the
 * same. The API captures go through a {@link StorefrontApiCapture} the caller provides.
 *
 * @module operations/search/storefront-run
 */
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {
  captureArgsFromSearchLogPayload,
  searchLogAttributeId,
  searchLogAvailability,
  summarizeSearchLog,
  type SearchLog,
  type SearchLogQuerySummary,
} from './storefront-log.js';
import type {SearchCapture} from './types.js';

/** A phase of the storefront test: Agentic Commerce Search on or off. */
export type StorefrontPhase = 'off' | 'on';

const readJson = (file: string): any => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2));
const lastLine = (text: string) => text.trim().split('\n').pop();

/** The file of the sort searches of a phase: `storefront-sort-queries-<phase>.txt`. */
export const storefrontSortQueriesFile = (phase: StorefrontPhase) => `storefront-sort-queries-${phase}.txt`;

/**
 * The search queries without blanks, `#` comments, and repeats, in order.
 *
 * @param lines - Queries or file lines
 * @returns The queries
 */
export function cleanStorefrontQueries(lines: unknown[]): string[] {
  return lines.map((l) => String(l).trim()).filter((l, i, all) => l && !l.startsWith('#') && all.indexOf(l) === i);
}

const words = (q: string) => q.trim().split(/\s+/).length;

/** The query lists of a run; see {@link storefrontQueryLists}. */
export interface StorefrontQueryLists {
  /** ACS on: every storefront sort option runs on these. */
  acsSortQueries: string[];
  /** ACS off: the native price low to high sort runs on these. */
  nativeSortQueries: string[];
  /** The sample searches the filters, variants, and prices tables compare; undefined for all. */
  sampleQueries?: string[];
  /** The multi-word queries `b2c search status` checks. */
  statusQueries: string[];
}

/**
 * The sort, sample, and status queries of a run: the given lists, else the defaults. ACS on sorts
 * the first two queries of three words or more, ACS off the first two one-word queries, and status
 * checks the first two multi-word queries.
 *
 * @param queries - The query list
 * @param given - The lists given, by option
 * @param given.acsSortQueries - `--acs-sort-query`
 * @param given.nativeSortQueries - `--native-sort-query`
 * @param given.sampleQueries - `--sample-query`
 * @param given.statusQueries - `--status-query`
 * @returns The lists
 * @throws Error when a given query is not in the query list
 */
export function storefrontQueryLists(
  queries: string[],
  given: {
    acsSortQueries?: string[];
    nativeSortQueries?: string[];
    sampleQueries?: string[];
    statusQueries?: string[];
  } = {},
): StorefrontQueryLists {
  const check = (list: string[], what: string) => {
    const unknown = list.filter((q) => !queries.some((x) => x.toLowerCase() === q.toLowerCase()));
    if (unknown.length > 0) throw new Error(`${what} not in the query list: ${unknown.join(', ')}`);
    return list;
  };
  const sortList = (list: string[] | undefined, what: string, pick: (q: string) => boolean) =>
    check(list ? cleanStorefrontQueries(list) : queries.filter(pick).slice(0, 2), `--${what} queries`);
  return {
    ...(given.sampleQueries && {sampleQueries: check(cleanStorefrontQueries(given.sampleQueries), 'Sample queries')}),
    acsSortQueries: sortList(given.acsSortQueries, 'acs-sort-query', (q) => words(q) >= 3),
    nativeSortQueries: sortList(given.nativeSortQueries, 'native-sort-query', (q) => words(q) === 1),
    statusQueries: given.statusQueries ?? queries.filter((q) => q.split(/\s+/).length > 1).slice(0, 2),
  };
}

// --- Sorts -------------------------------------------------------------------------------------

/** A sorting option a capture lists. */
export interface StorefrontSortOption {
  id: string;
  label: string;
}

/**
 * The sort options a capture lists (the storefront menu, or what the API returned), in order.
 *
 * @param capture - A storefront or API capture
 * @returns The options with their labels
 */
export function storefrontSortMenu(capture: any): StorefrontSortOption[] {
  const out: StorefrontSortOption[] = [];
  for (const r of capture?.results ?? [])
    for (const id of r.sortingOptions ?? [])
      if (!out.some((o) => o.id === id)) out.push({id, label: r.sortingOptionLabels?.[id] ?? id});
  return out;
}

/**
 * The ID of a sorting option, matched on the ID or the label: relevance, or price ascending or
 * descending.
 *
 * @param capture - A storefront or API capture
 * @param direction - `relevance`, `asc`, or `desc`
 * @returns The ID, or undefined when no option matches
 */
export function storefrontSortId(capture: any, direction: 'asc' | 'desc' | 'relevance'): string | undefined {
  if (!capture) return undefined;
  const labels: Record<string, string> = {};
  const ids: string[] = [];
  for (const r of capture.results ?? []) {
    Object.assign(labels, r.sortingOptionLabels ?? {});
    for (const id of r.sortingOptions ?? []) if (!ids.includes(id)) ids.push(id);
  }
  return ids.find((id) => {
    const t = `${id} ${labels[id] ?? ''}`.toLowerCase();
    if (direction === 'relevance') return /relevan|best.?match/.test(t);
    return /price/.test(t) && (direction === 'asc' ? /low.?to.?high|asc/ : /high.?to.?low|desc/).test(t);
  });
}

const slug = (id: string) =>
  String(id)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');

/** A sort the storefront test captures. */
export interface StorefrontPlannedSort {
  /** Short name, used in the file names, for example `sort-price-low-to-high`. */
  name: string;
  /** The storefront sort ID. */
  id: string;
  label?: string;
  /** The ID of the same option on the Shopper Search API with ACS, when it offers it. */
  scapiId?: string;
}

/**
 * The sorts of a phase, from the probe capture. ACS on: every option of the storefront sort menu,
 * custom ones included. ACS off: the native price low to high sort.
 *
 * @param phase - `on` or `off`
 * @param probe - The probe capture of the phase
 * @param sortQueries - The sort searches of the phase
 * @returns The sorts, and a warning when none is captured
 */
export function planStorefrontSorts(
  phase: StorefrontPhase,
  probe: any,
  sortQueries: string[],
): {sorts: StorefrontPlannedSort[]; warning?: string} {
  if (sortQueries.length === 0)
    return {sorts: [], warning: `no ${phase === 'on' ? '--acs-sort-query' : '--native-sort-query'}; sorts skipped.`};
  if (phase === 'on') {
    const menu = storefrontSortMenu(probe);
    return {
      sorts: menu.map((o) => ({name: `sort-${slug(o.id)}`, id: o.id, label: o.label})),
      ...(menu.length === 0 && {warning: 'the storefront sort menu lists no options; sorts skipped.'}),
    };
  }
  const id = storefrontSortId(probe, 'asc');
  if (!id) return {sorts: [], warning: 'the storefront offers no price low to high sort with ACS off; skipped.'};
  return {sorts: [{name: 'native-price-asc', id, label: storefrontSortMenu(probe).find((o) => o.id === id)?.label}]};
}

/**
 * Sets the ID of each storefront sort on the Shopper Search API with ACS: the same ID, else the same
 * label.
 *
 * @param sorts - The storefront sorts; `scapiId` is set on each match
 * @param scapi - The API capture with ACS
 * @returns One warning per sort the API does not offer
 */
export function matchStorefrontApiSorts(sorts: StorefrontPlannedSort[], scapi: any): string[] {
  const offered = storefrontSortMenu(scapi);
  const warnings: string[] = [];
  for (const s of sorts) {
    const hit =
      offered.find((o) => o.id === s.id) ??
      offered.find((o) => s.label && o.label.toLowerCase() === s.label.toLowerCase());
    s.scapiId = hit?.id;
    if (!hit) warnings.push(`SCAPI · ACS offers no "${s.label ?? s.id}" sort (${s.id}); skipped.`);
  }
  return warnings;
}

/**
 * The ACS sort IDs still on the page with ACS off: the page is probably cached. The ACS IDs come
 * from the API capture with ACS when there is one, else from the ACS on probe.
 *
 * @param probe - The ACS off probe result (one search)
 * @param acs - The API capture with ACS, or the ACS on probe capture
 * @returns The stale IDs
 */
export function staleStorefrontSorts(probe: any, acs: any): string[] {
  const acsIds = new Set(
    (['relevance', 'asc', 'desc'] as const).map((d) => storefrontSortId(acs, d)).filter(Boolean) as string[],
  );
  return (probe?.sortingOptions ?? []).filter((id: string) => acsIds.has(id));
}

/**
 * Writes the sort plan part of a phase to `sort-plan.json`, keeping the other phase.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param sortQueries - The sort searches of the phase
 * @param sorts - The sorts captured
 * @returns The plan
 */
export function saveStorefrontSortPlan(
  dir: string,
  phase: StorefrontPhase,
  sortQueries: string[],
  sorts: StorefrontPlannedSort[],
): Record<string, unknown> {
  const file = join(dir, 'sort-plan.json');
  const plan = readJson(file) ?? {};
  plan[phase] =
    phase === 'on'
      ? {queries: sortQueries, options: sorts.map(({name, id, label, scapiId}) => ({name, id, label, scapiId}))}
      : sorts[0] && {queries: sortQueries, ...sorts[0]};
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  return plan;
}

// --- The two capture passes --------------------------------------------------------------------

/**
 * Joins the two first-pass captures (the searches loaded while debug logging was on, then the rest)
 * into `storefront-acs-<phase>.json` and its network log, in the order of the query list, and
 * removes the parts.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param queries - The query list
 * @returns The files written
 */
export function mergeStorefrontCaptures(dir: string, phase: StorefrontPhase, queries: string[]): string[] {
  const parts = ['logged', 'rest'];
  const f = (name: string) => join(dir, name);
  const written: string[] = [];
  const caps = parts.map((p) => readJson(f(`storefront-acs-${phase}-${p}.json`))).filter(Boolean);
  if (caps.length > 0) {
    const at = (q: unknown) => queries.findIndex((x) => x.toLowerCase() === String(q).toLowerCase());
    const results = caps.flatMap((c) => c.results ?? []).sort((a: any, b: any) => at(a.query) - at(b.query));
    writeJson(f(`storefront-acs-${phase}.json`), {...caps[0], results});
    written.push(`storefront-acs-${phase}.json`);
  }
  const nets = parts.map((p) => readJson(f(`storefront-acs-${phase}-${p}-network.json`))).filter(Boolean);
  if (nets.length > 0) {
    // Counts add up; host and request maps add up per key; lists are joined.
    const add = (a: any, b: any): any => {
      if (typeof a === 'number' && typeof b === 'number') return a + b;
      if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        const o = {...a};
        for (const [k, v] of Object.entries(b)) o[k] = k in o ? add(o[k], v) : v;
        return o;
      }
      return a ?? b;
    };
    const net = nets.reduce((a, b) => ({
      ...a,
      queries: [...a.queries, ...b.queries],
      summary: add(a.summary, b.summary),
    }));
    writeJson(f(`storefront-acs-${phase}-network.json`), net);
    written.push(`storefront-acs-${phase}-network.json`);
  }
  for (const p of parts)
    for (const name of [
      `storefront-acs-${phase}-${p}.json`,
      `storefront-acs-${phase}-${p}-network.json`,
      `storefront-queries-${p}.txt`,
    ])
      rmSync(f(name), {force: true});
  return written;
}

// --- API captures ------------------------------------------------------------------------------

/** One Shopper Search API capture, as {@link StorefrontApiCapture} runs it. */
export interface StorefrontApiCaptureRequest {
  queries: string[];
  searchMode: 'lexical' | 'semantic';
  label: string;
  /** Hits per query; the capture default (25) when absent. */
  limit?: number;
  sort?: string;
  refine?: string[];
  /** Overrides the site locale. */
  locale?: string;
  /** Overrides the site currency. */
  currency?: string;
}

/**
 * Runs one Shopper Search API capture for the site, for example {@link captureProductSearch} with
 * the site settings. It throws when the capture cannot run.
 */
export type StorefrontApiCapture = (request: StorefrontApiCaptureRequest) => Promise<SearchCapture>;

/**
 * The capture request of `b2c search capture` options: `--limit`, `--sort`, `--currency`,
 * `--locale`, and `--refine`.
 *
 * @param args - The options, as {@link captureArgsFromSearchLogPayload} returns them
 * @returns The request fields
 */
export function storefrontCaptureRequestFromArgs(
  args: string[],
): Pick<StorefrontApiCaptureRequest, 'currency' | 'limit' | 'locale' | 'refine' | 'sort'> {
  const out: Pick<StorefrontApiCaptureRequest, 'currency' | 'limit' | 'locale' | 'refine' | 'sort'> = {};
  for (let i = 0; i < args.length; i += 2) {
    const [k, v] = [args[i], args[i + 1]];
    if (k === '--limit') out.limit = Number(v);
    else if (k === '--sort') out.sort = v;
    else if (k === '--currency') out.currency = v;
    else if (k === '--locale') out.locale = v;
    else if (k === '--refine') (out.refine ??= []).push(v);
  }
  return out;
}

/**
 * Runs an API capture and writes it to a file. When every search request failed the file is still
 * written and the outcome reports it, as `b2c search capture` does.
 *
 * @param capture - Runs the capture
 * @param request - The capture
 * @param file - The file to write
 * @returns `done`, or why it failed
 */
export async function runStorefrontApiCapture(
  capture: StorefrontApiCapture,
  request: StorefrontApiCaptureRequest,
  file: string,
): Promise<{ok: boolean; outcome: string}> {
  let result: SearchCapture;
  try {
    result = await capture(request);
  } catch (error) {
    return {ok: false, outcome: `exit 1: ${lastLine((error as Error).message)}`};
  }
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  const failed = result.results.filter((e) => e.error !== undefined);
  if (failed.length > 0 && failed.length === result.results.length)
    return {
      ok: false,
      outcome: `exit 1: All ${failed.length} search request(s) failed. First error (HTTP ${failed[0].status}): ${failed[0].error}`,
    };
  return {ok: true, outcome: 'done'};
}

const knownAttributeIds = (scapi: any): string[] => [
  ...new Set<string>((scapi?.results ?? []).flatMap((r: any) => (r.refinements ?? []).map((f: any) => f.attributeId))),
];

// --- Server log (7d) ---------------------------------------------------------------------------

/** Said whenever the server log is not available: the run then works as one without the log. */
export const STOREFRONT_NO_LOG =
  '  Continuing without the server log, as a run without --server-log: every search loads in one pass, the\n' +
  '  Engine column comes from the page (Category: <ID> from the cgid, otherwise the sort menu), the availability\n' +
  '  rule from the totals (step 7f), and the SCAPI captures use the default settings.';

/** The availability rule one logged ACS request asked for. */
export interface StorefrontLogAvailability {
  query: string;
  orderableOnly: boolean;
  field?: string;
}

/** What {@link summarizeStorefrontLog} found. */
export interface StorefrontLogSummary {
  lines: string[];
  /** The logged queries found in the log. */
  summaries: SearchLogQuerySummary[];
  /** ACS on: the availability rule of each logged ACS request. */
  availability?: StorefrontLogAvailability[];
}

/**
 * Step 7d: the engine behind each logged storefront search. ACS on: the searches not served by ACS
 * and the availability rule of each ACS request. ACS off: any search that still went through the
 * ACS search service (Cimulate).
 *
 * @param phase - `on` or `off`
 * @param log - The search log of the phase, or undefined when it was not read
 * @param loggedQueries - The searches loaded while debug logging was on
 * @param queries - The query list
 * @returns The lines and what was found
 */
export function summarizeStorefrontLog(
  phase: StorefrontPhase,
  log: Pick<SearchLog, 'searches'> | undefined,
  loggedQueries: string[],
  queries: string[],
): StorefrontLogSummary {
  const noLog = STOREFRONT_NO_LOG.replace('every search loads in one pass, the', 'the');
  if (!log) return {lines: [noLog], summaries: []};
  const sf = loggedQueries.map((q) => summarizeSearchLog(log, q)).filter(Boolean) as SearchLogQuerySummary[];
  if (sf.length === 0)
    return {
      lines: [
        '  No storefront searches in the log. Turn on debug logging for the server log in Business Manager,\n' +
          `  then run this phase again.\n${noLog}`,
      ],
      summaries: [],
    };
  const lines: string[] = [];
  const missing = loggedQueries.filter((q) => !sf.some((s) => s.query === q));
  const by = (e: string) => sf.filter((s) => s.engine === e).length;
  lines.push(
    `  ${sf.length} of ${loggedQueries.length} logged queries in the log: ${by('acs')} served by ACS, ${by('native')} by native search` +
      `${by('mixed') ? `, ${by('mixed')} by both` : ''}${by('none') ? `, ${by('none')} without an engine line` : ''}.`,
  );
  if (missing.length > 0)
    lines.push(`  Not in the log: ${missing.slice(0, 8).join(' | ')}${missing.length > 8 ? ' …' : ''}`);
  const calls = sf.reduce((a, s) => a + s.calls, 0);
  const answered = sf.reduce((a, s) => a + s.answered, 0);
  if (calls)
    lines.push(
      `  ACS search service: ${answered} of ${calls} requests answered, ${sf.reduce((a, s) => a + s.slow, 0)} reported slow` +
        `${sf.some((s) => s.errors.length) ? `, errors on ${sf.filter((s) => s.errors.length).length} queries` : ''}.`,
    );
  let availability: StorefrontLogAvailability[] | undefined;
  if (phase === 'on') {
    const rules = sf
      .filter((s) => s.product?.payload)
      .map((s) => ({query: s.query, ...searchLogAvailability(s.product!.payload as any)}));
    if (rules.length > 0) availability = rules;
    const off = sf.filter((s) => s.engine !== 'acs').map((s) => s.query);
    if (off.length > 0) lines.push(`  WARN: not served by ACS with ACS on: ${off.join(' | ')}`);
  } else {
    // With ACS off no storefront search may reach the ACS search service (Cimulate): not the
    // results page, not a filter bar, and not a search outside the query list.
    const viaAcs = sf.filter((s) => s.calls || s.engine === 'acs' || s.engine === 'mixed');
    const listed = new Set(queries.map((q) => q.trim().toLowerCase()));
    const others = log.searches.filter(
      (s) =>
        s.source === 'storefront' &&
        (s.calls.length > 0 || s.mode === 'SEMANTIC') &&
        !listed.has(s.query.trim().toLowerCase()),
    );
    if (viaAcs.length > 0)
      lines.push(
        `  WARN: with ACS off, ${viaAcs.length} queries still went through Cimulate: ` +
          viaAcs.map((s) => `${s.query} (${s.calls} requests)`).join(' | '),
      );
    if (others.length > 0)
      lines.push(`  WARN: with ACS off, ${others.length} other storefront searches in the log went through Cimulate.`);
    if (viaAcs.length === 0 && others.length === 0)
      lines.push('  No storefront search went through Cimulate with ACS off, as expected.');
  }
  return {lines, summaries: sf, ...(availability && {availability})};
}

// --- The API with the storefront's ACS parameters (7e) ----------------------------------------

/** Searches the storefront sent ACS with the same parameters, as capture options. */
export interface StorefrontMatchedGroup {
  args: string[];
  notes: string[];
  queries: string[];
}

/**
 * Groups the logged searches by the capture options their ACS request maps to. The searches that
 * are not in the log (not logged, or logged but not found) get the options most logged searches were sent with (the storefront builds every
 * search request the same way), unless that set names a category; redirected searches are left out.
 *
 * @param summaries - The logged searches found in the log (step 7d)
 * @param options - What the groups need
 * @param options.knownIds - Attribute IDs the API with ACS returned
 * @param options.queries - The query list
 * @param options.loggedQueries - The searches loaded while debug logging was on
 * @param options.last - The storefront capture of the phase
 * @returns The groups, in order
 */
export function storefrontMatchedGroups(
  summaries: SearchLogQuerySummary[],
  options: {knownIds: string[]; last?: any; loggedQueries: string[]; queries: string[]},
): StorefrontMatchedGroup[] {
  const groups = new Map<string, StorefrontMatchedGroup>();
  for (const s of summaries) {
    if (!s.product?.payload) continue;
    const {args, notes} = captureArgsFromSearchLogPayload(s.product.payload as any, options.knownIds);
    const key = JSON.stringify(args);
    const g = groups.get(key) ?? {args, notes, queries: []};
    g.queries.push(s.query);
    groups.set(key, g);
  }
  if (groups.size === 0) return [];
  const main = [...groups.values()]
    .filter((g) => !g.args.some((a) => /^cgid=/.test(a)))
    .sort((a, b) => b.queries.length - a.queries.length)[0];
  const lastSf = options.last?.results ?? [];
  // Every search not in the log: the ones loaded without debug logging, and logged ones the read
  // did not find (a read stopped by --max-seconds or --max-mb, for example).
  const unlogged = options.queries.filter(
    (q) =>
      !summaries.some((x) => x.query === q) &&
      !lastSf.find((r: any) => r.query?.toLowerCase() === q.toLowerCase())?.redirected,
  );
  if (main && unlogged.length > 0) {
    main.queries.push(...unlogged);
    const missed = unlogged.filter((q) => options.loggedQueries.includes(q)).length;
    const rest = unlogged.length - missed;
    if (rest > 0) main.notes.push(`${rest} searches not loaded while debug logging was on use these parameters too`);
    if (missed > 0) main.notes.push(`${missed} logged searches not found in the log use these parameters too`);
  }
  return [...groups.values()];
}

/**
 * Groups the searches of a phase by the parameters the storefront page shows it applied (step 7a):
 * the refinements and the sort rule in the "more results" or sort menu URL the page builds, which
 * SFRA takes from its search model. No server log is needed. The searches whose page has no such
 * URL get the parameters most searches had; redirected and failed searches are left out.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param options - What the groups need
 * @param options.knownIds - Attribute IDs the API returned, to name custom attributes with c_ (default:
 *   from `scapi-semantic-<limit>.json` and `scapi-lexical-<limit>.json`)
 * @param options.limit - Products per search, as the other API captures
 * @param options.queries - The query list
 * @returns The groups, largest first; none when no page showed a parameter beyond the search URL
 */
export function storefrontPageGroups(
  dir: string,
  phase: StorefrontPhase,
  options: {knownIds?: string[]; limit?: number | string; queries: string[]},
): StorefrontMatchedGroup[] {
  const results: any[] = readJson(join(dir, `storefront-acs-${phase}.json`))?.results ?? [];
  const knownIds =
    options.knownIds ??
    ['semantic', 'lexical'].flatMap((m) =>
      knownAttributeIds(readJson(join(dir, `scapi-${m}-${options.limit ?? 24}.json`))),
    );
  const resultOf = (q: string) => results.find((r) => String(r.query).toLowerCase() === q.toLowerCase());
  const groups = new Map<string, StorefrontMatchedGroup>();
  const without: string[] = [];
  for (const q of options.queries) {
    const r = resultOf(q);
    if (!r || r.error != null || r.redirected) continue;
    if (!r.searchParams) {
      without.push(q);
      continue;
    }
    const {added = {}, addedRefinements = []} = r.searchParams;
    const args: string[] = options.limit ? ['--limit', String(options.limit)] : [];
    for (const f of [...addedRefinements].sort()) {
      const i = String(f).indexOf('=');
      if (i > 0) args.push('--refine', `${searchLogAttributeId(f.slice(0, i), knownIds)}=${f.slice(i + 1)}`);
    }
    if (added.srule) args.push('--sort', String(added.srule));
    const key = JSON.stringify(args);
    const g = groups.get(key) ?? {args, notes: [], queries: []};
    g.queries.push(q);
    groups.set(key, g);
  }
  const sorted = [...groups.values()].sort((a, b) => b.queries.length - a.queries.length);
  const limitArgs = options.limit ? 2 : 0;
  if (!sorted.some((g) => g.args.length > limitArgs)) return [];
  const main = sorted.find((g) => !g.args.some((a) => /^cgid=/.test(a)));
  for (const g of sorted)
    g.notes.push(`from the "more results" or sort menu URL on ${g.queries.length} storefront pages (ACS ${phase})`);
  if (main && without.length > 0) {
    main.queries.push(...without);
    main.notes.push(`${without.length} searches whose page showed no such URL use these parameters too`);
  }
  return sorted;
}

/**
 * Step 7e: the Shopper Search API asked what the storefront asked for, one capture per group,
 * written to `scapi-<mode>-matched.json` (parts `-<n>` merged into it when there are more). The
 * groups come from the server log ({@link storefrontMatchedGroups}) or from the storefront pages
 * ({@link storefrontPageGroups}).
 *
 * @param dir - The folder
 * @param groups - The groups
 * @param capture - Runs an API capture
 * @param mode - The engine to ask: `semantic` (ACS, default) or `lexical` (native search)
 * @returns The lines
 */
export async function captureStorefrontMatched(
  dir: string,
  groups: StorefrontMatchedGroup[],
  capture: StorefrontApiCapture,
  mode: 'lexical' | 'semantic' = 'semantic',
): Promise<{lines: string[]; written: string[]}> {
  if (groups.length === 0) return {lines: ['  No storefront search parameters found; skipped.'], written: []};
  const lines: string[] = [];
  const parts: any[] = [];
  const file = `scapi-${mode}-matched.json`;
  let n = 0;
  for (const g of groups) {
    n++;
    const out = groups.length === 1 ? file : `scapi-${mode}-matched-${n}.json`;
    lines.push(`  ${g.queries.length} queries: b2c search capture --search-mode ${mode} ${g.args.join(' ')}`.trimEnd());
    for (const note of g.notes) lines.push(`    note: ${note}`);
    const r = await runStorefrontApiCapture(
      capture,
      {
        queries: g.queries,
        searchMode: mode,
        label: 'API · storefront parameters',
        ...storefrontCaptureRequestFromArgs(g.args),
      },
      join(dir, out),
    );
    lines.push(`    ${out}: ${r.outcome}`);
    if (r.ok) parts.push(readJson(join(dir, out)));
  }
  if (groups.length > 1 && parts.length > 0) {
    const merged = {...parts[0], results: parts.flatMap((p) => p.results), parts: parts.map((p) => p.request)};
    writeJson(join(dir, file), merged);
  }
  return {lines, written: parts.length > 0 ? [file] : []};
}

/**
 * Steps 7d and 7e from the folder: reads `search-log-acs-<phase>.json`, summarizes it, and with
 * ACS on builds the matched groups.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param options - The query lists and the API suffix
 * @param options.queries - The query list
 * @param options.loggedQueries - The searches loaded while debug logging was on
 * @param options.limit - Products per search, as in `scapi-semantic-<limit>.json`
 * @returns The log summary and the groups
 */
export function storefrontLogSteps(
  dir: string,
  phase: StorefrontPhase,
  options: {limit: number | string; loggedQueries: string[]; queries: string[]},
): StorefrontLogSummary & {groups: StorefrontMatchedGroup[]} {
  const log = readJson(join(dir, `search-log-acs-${phase}.json`));
  const summary = summarizeStorefrontLog(phase, log, options.loggedQueries, options.queries);
  const groups =
    phase === 'on' && summary.summaries.length > 0
      ? storefrontMatchedGroups(summary.summaries, {
          knownIds: knownAttributeIds(readJson(join(dir, `scapi-semantic-${options.limit}.json`))),
          queries: options.queries,
          loggedQueries: options.loggedQueries,
          last: readJson(join(dir, `storefront-acs-${phase}.json`)),
        })
      : [];
  return {...summary, groups};
}

// --- Availability (7f) -------------------------------------------------------------------------

/**
 * Step 7f: whether the storefront shows only orderable products, which decides whether the
 * like-for-like API captures use `--refine orderable_only=true`. The server log settles it from the
 * storefront's ACS requests; without it, the API totals with and without orderable_only (and the
 * storefront's default filters) are compared with the totals the storefront page shows. Writes
 * `availability-check.json`.
 *
 * @param dir - The folder
 * @param options - The log rules, the API suffix, and the capture
 * @param options.fromLog - The availability rule of each logged ACS request (step 7d)
 * @param options.limit - Products per search, as in `scapi-semantic-<limit>.json`
 * @param options.capture - Runs an API capture; needed without the log
 * @returns The lines and the rule (undefined when it cannot be told)
 */
export async function checkStorefrontAvailability(
  dir: string,
  options: {capture?: StorefrontApiCapture; fromLog?: StorefrontLogAvailability[]; limit: number | string},
): Promise<{lines: string[]; orderableOnly?: boolean}> {
  const out = join(dir, 'availability-check.json');
  const logRules = options.fromLog;
  if (logRules?.length) {
    const orderable = logRules.filter((r) => r.orderableOnly);
    const rule = orderable.length > logRules.length / 2;
    const field = (rule ? orderable : logRules.filter((r) => !r.orderableOnly))[0]?.field;
    writeJson(out, {method: 'server-log', orderableOnly: rule, field, queries: logRules});
    return {
      orderableOnly: rule,
      lines: [
        `  From the server log: the storefront asks ACS for ${field ? `"${field}"` : 'no availability filter'} on ${
          (rule ? orderable : logRules).length
        } of ${logRules.length} queries.\n  Like-for-like SCAPI captures: ${rule ? 'WITH' : 'WITHOUT'} --refine orderable_only=true.`,
      ],
    };
  }
  const sf = readJson(join(dir, 'storefront-acs-on.json'));
  const known = knownAttributeIds(readJson(join(dir, `scapi-semantic-${options.limit}.json`)));
  const rows = (sf?.results ?? []).filter(
    (r: any) => r.error == null && r.total > 0 && !r.redirected && !r.categorySearch,
  );
  if (rows.length === 0) return {lines: ['  No storefront totals to compare; skipped.']};
  if (!options.capture) throw new Error('An API capture is needed to compare the totals without the server log.');
  // The storefront's default filters, as API refinements, so only availability differs.
  const defaults = [...new Set<string>(rows.flatMap((r: any) => r.searchParams?.addedRefinements ?? []))].map((f) => {
    const [a, ...v] = f.split('=');
    return `${searchLogAttributeId(a, known)}=${v.join('=')}`;
  });
  const lines = [
    `  No server log: comparing API totals for ${rows.length} queries${defaults.length > 0 ? ` with ${defaults.join(', ')}` : ''},\n  with and without orderable_only=true, against the storefront totals.`,
  ];
  const base = {queries: rows.map((r: any) => r.query), limit: 1, searchMode: 'semantic' as const};
  const [a, b] = await Promise.all([
    runStorefrontApiCapture(
      options.capture,
      {...base, refine: defaults, label: 'API · all products'},
      join(dir, 'scapi-semantic-avail-all.json'),
    ),
    runStorefrontApiCapture(
      options.capture,
      {...base, refine: [...defaults, 'orderable_only=true'], label: 'API · orderable only'},
      join(dir, 'scapi-semantic-avail-orderable.json'),
    ),
  ]);
  if (!a.ok || !b.ok) {
    lines.push(`  WARN: an API capture failed; skipped. ${(a.ok ? b : a).outcome.replace(/^exit \d+: /, '')}`);
    return {lines};
  }
  const totals = (f: string) =>
    new Map<string, number>(
      (readJson(join(dir, f))?.results ?? [])
        .filter((r: any) => r.error == null)
        .map((r: any) => [String(r.query).toLowerCase(), r.total]),
    );
  const all = totals('scapi-semantic-avail-all.json');
  const ord = totals('scapi-semantic-avail-orderable.json');
  const per = rows.map((r: any) => ({
    query: r.query,
    storefront: r.total,
    without: all.get(String(r.query).toLowerCase()),
    with: ord.get(String(r.query).toLowerCase()),
  }));
  type Row = (typeof per)[number];
  const hit = (k: 'with' | 'without') => per.filter((x: Row) => x[k] === x.storefront).length;
  const gap = (k: 'with' | 'without') => per.reduce((s: number, x: Row) => s + Math.abs((x[k] ?? 0) - x.storefront), 0);
  const same = per.filter((x: Row) => x.with === x.without).length;
  const rule =
    same === per.length
      ? undefined // every product is orderable: the rule makes no difference here
      : hit('with') === hit('without')
        ? gap('with') === gap('without')
          ? undefined
          : gap('with') < gap('without')
        : hit('with') > hit('without');
  writeJson(out, {
    method: 'totals',
    orderableOnly: rule,
    refine: defaults,
    matches: {without: hit('without'), with: hit('with'), unaffected: same, of: per.length},
    queries: per,
  });
  lines.push(
    `  Storefront total matched: without orderable_only on ${hit('without')} of ${per.length}, with it on ${hit('with')} of ${per.length}` +
      ` (${same} queries have the same total either way).`,
    rule === undefined
      ? same === per.length
        ? '  Every product found is orderable, so the rule cannot be told apart here; either capture compares like for like.'
        : '  Neither setting matches the storefront better; other storefront logic changes the totals.'
      : `  Like-for-like SCAPI captures: ${rule ? 'WITH' : 'WITHOUT'} --refine orderable_only=true.`,
  );
  return {lines, orderableOnly: rule};
}

// --- The API sort captures (6b) ----------------------------------------------------------------

/** Sort searches sent with the same options; `args` is undefined for the default settings. */
export interface StorefrontSortSet {
  args?: string[];
  queries: string[];
}

/**
 * Groups the sort searches by the options the storefront sent ACS for them (step 7e), the sort
 * taken out. Searches not in the server log use the default settings.
 *
 * @param sortQueries - The sort searches
 * @param groups - The matched groups, when the log was read
 * @returns The sets, in order
 */
export function storefrontSortSets(sortQueries: string[], groups: StorefrontMatchedGroup[] = []): StorefrontSortSet[] {
  const argsOf = new Map<string, string[]>();
  for (const g of groups) for (const q of g.queries) argsOf.set(q.toLowerCase(), g.args);
  const noSort = (a: string[]) => a.filter((x, i) => x !== '--sort' && a[i - 1] !== '--sort');
  const sets = new Map<string, StorefrontSortSet>();
  for (const q of sortQueries) {
    const a = argsOf.get(q.toLowerCase());
    const key = a ? JSON.stringify(noSort(a)) : '';
    const set = sets.get(key) ?? {args: a ? noSort(a) : undefined, queries: []};
    set.queries.push(q);
    sets.set(key, set);
  }
  return [...sets.values()];
}

/**
 * Step 6b: the Shopper Search API with ACS for each storefront sort option it offers, on the sort
 * searches, each set with the storefront's own ACS parameters and only the sort replaced, written
 * to `scapi-semantic-<limit>-<name>.json`.
 *
 * @param dir - The folder
 * @param options - The sorts, the sets, the limit, and the capture
 * @param options.sorts - The sorts; those without `scapiId` are skipped
 * @param options.sets - The sort searches by options ({@link storefrontSortSets})
 * @param options.limit - Products per search, when the set does not set it
 * @param options.capture - Runs an API capture
 * @returns The lines and the files written
 */
export async function captureStorefrontApiSorts(
  dir: string,
  options: {
    capture: StorefrontApiCapture;
    limit: number | string;
    sets: StorefrontSortSet[];
    sorts: StorefrontPlannedSort[];
  },
): Promise<{lines: string[]; written: string[]}> {
  const {sets, limit} = options;
  const lines = sets.map(
    (set) =>
      `  ${set.queries.join(' | ')}: ${set.args ? `the storefront's ACS parameters from the server log (${set.args.join(' ') || 'no options'}), sort replaced` : 'not in the server log, so the default settings'}`,
  );
  const written: string[] = [];
  await Promise.all(
    options.sorts
      .filter((s) => s.scapiId)
      .map(async (s) => {
        const out = `scapi-semantic-${limit}-${s.name}.json`;
        const parts: string[] = [];
        let n = 0;
        for (const set of sets) {
          n++;
          const own = storefrontCaptureRequestFromArgs(set.args ?? []);
          const file = sets.length === 1 ? out : `${out.replace(/\.json$/, '')}-${n}.json`;
          const r = await runStorefrontApiCapture(
            options.capture,
            {
              queries: set.queries,
              searchMode: 'semantic',
              label: 'SCAPI · ACS',
              ...own,
              limit: own.limit ?? Number(limit),
              sort: s.scapiId,
            },
            join(dir, file),
          );
          lines.push(`  ${file.padEnd(44)} ${r.outcome}`);
          if (r.ok) parts.push(file);
        }
        if (sets.length > 1 && parts.length > 0) {
          const caps = parts.map((p) => readJson(join(dir, p)));
          writeJson(join(dir, out), {...caps[0], results: caps.flatMap((c) => c.results)});
          for (const p of parts) rmSync(join(dir, p), {force: true});
        }
        if (parts.length > 0) written.push(out);
      }),
  );
  return {lines, written};
}

// --- Notes (7, 7a, 7b, 7c) ---------------------------------------------------------------------

/**
 * Step 7: the failed searches per capture file.
 *
 * @param dir - The folder
 * @param files - The capture files of the phase
 * @returns The lines and the number of failed searches
 */
export function storefrontFailedSearches(dir: string, files: string[]): {failures: number; lines: string[]} {
  let failures = 0;
  const lines = files.map((f) => {
    const c = readJson(join(dir, f));
    const bad = (c?.results ?? []).filter((r: any) => r.error != null).map((r: any) => r.query);
    failures += bad.length;
    return `  ${f.padEnd(40)} ${c ? (bad.length > 0 ? `${bad.length} failed: ${bad.slice(0, 5).join(', ')}` : 'ok') : 'not written'}`;
  });
  return {failures, lines};
}

/**
 * Step 7a: the search parameters the storefront's server applied that the search URL does not
 * carry, read from the "more results" and sort menu URLs SFRA builds from its search model, and the
 * browser's calls to the Shopper API from the network log.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param storefrontOnly - Whether the run leaves the API out
 * @returns The lines
 */
export function storefrontAppliedParams(dir: string, phase: StorefrontPhase, storefrontOnly = false): string[] {
  const results = readJson(join(dir, `storefront-acs-${phase}.json`))?.results ?? [];
  const read = results.filter((r: any) => r.searchParams);
  if (read.length === 0) return ['  None read: the pages have no sort menu or "more results" link with a search URL.'];
  const lines: string[] = [];
  const counts = new Map<string, number>();
  for (const r of read) {
    const {added, addedRefinements = []} = r.searchParams;
    const other = Object.entries(added)
      .filter(([k]) => !/^pref[nv]\d+$|^pm(in|ax)$|^cgid$/.test(k))
      .map(([k, v]) => `${k}=${v}`);
    for (const x of [...addedRefinements.map((f: string) => `refine ${f}`), ...other.map((f) => `param ${f}`)])
      counts.set(x, (counts.get(x) ?? 0) + 1);
  }
  lines.push(
    `  Read from ${read.length} of ${results.length} searches (the "more results" or sort menu URL the page builds).`,
  );
  if (counts.size === 0) lines.push('  The storefront applied nothing beyond the search URL.');
  for (const [x, n] of [...counts].sort((a, b) => b[1] - a[1]))
    lines.push(`  ${x.padEnd(44)} ${n} of ${read.length} searches`);
  const refines = [...counts.keys()].filter((x) => x.startsWith('refine ')).map((x) => x.slice(7));
  if (refines.length > 0 && !storefrontOnly)
    lines.push(
      `  The API captures do not add these. To search the API the same way, add ${refines.map((f) => `--refine ${f}`).join(' ')}\n` +
        '  to b2c search capture (check the attribute ID the API returns; custom attributes often start with c_).',
    );
  const net = readJson(join(dir, `storefront-acs-${phase}-network.json`))?.summary;
  if (net)
    lines.push(
      `  Browser requests: ${net.requests}, storefront search calls ${net.searchCalls ?? 0}, Shopper API ${net.scapiRequests}, Cimulate ${net.cimulateRequests} (storefront-acs-${phase}-network.json).`,
    );
  return lines;
}

/**
 * Step 7b: the searches the storefront served as a category or sent elsewhere: a category ID (cgid)
 * the server added, a category breadcrumb or banner, or a search redirect.
 *
 * @param dir - The folder
 * @param phase - `on` or `off`
 * @param storefrontOnly - Whether the run leaves the API out
 * @returns The lines
 */
export function storefrontCategorySearches(dir: string, phase: StorefrontPhase, storefrontOnly = false): string[] {
  const results = readJson(join(dir, `storefront-acs-${phase}.json`))?.results ?? [];
  const found = results.filter((r: any) => r.categorySearch);
  if (found.length === 0) return [`  None of ${results.length} searches: each was served as a search for its phrase.`];
  const lines = found.map((r: any) => {
    const c = r.categorySearch;
    const what = c.cgid
      ? `category ${c.cgid}`
      : c.signs.includes('redirected')
        ? `redirected to ${new URL(r.finalUrl).pathname}`
        : 'category page';
    return `  ${String(r.query).padEnd(32)} ${what}${c.breadcrumb ? ` (breadcrumb: ${c.breadcrumb.join(' > ')})` : ''} · signs: ${c.signs.join(', ')}`;
  });
  if (found.some((r: any) => r.categorySearch.cgid) && !storefrontOnly)
    lines.push(
      '  To search the API the same way, capture these with --refine cgid=<id> next to the phrase, or browse the\n' +
        '  category with --categories-file.',
    );
  return lines;
}

/**
 * Step 7c: the filters or query changes the Shopper Search API reports it applied on its own:
 * refinements in selectedRefinements that the capture did not send, and the query processors that
 * ran.
 *
 * @param dir - The folder
 * @param limit - Products per search, as in `scapi-semantic-<limit>.json`
 * @returns The lines
 */
export function storefrontApiApplied(dir: string, limit: number | string): string[] {
  const lines: string[] = [];
  let any = false;
  for (const mode of ['semantic', 'lexical']) {
    const c = readJson(join(dir, `scapi-${mode}-${limit}.json`));
    if (!c) continue;
    const sent = new Set((c.request?.refine ?? []).map((f: string) => f.split('=')[0]));
    const own: string[] = [];
    for (const r of c.results ?? []) {
      const applied = Object.entries(r.selectedRefinements ?? {}).filter(([k]) => !sent.has(k));
      const procs = r.processedQuery?.appliedProcessors ?? [];
      if (applied.length === 0 && procs.length === 0) continue;
      const bits = [
        ...(applied.length > 0 ? [`applied ${applied.map(([k, v]) => `${k}=${v}`).join(', ')}`] : []),
        ...procs.map(
          (p: any) =>
            `${p.processorName ?? 'processor'}${p.result ? ` -> "${p.result}"` : ''}${
              p.refinements
                ? ` (${Object.entries(p.refinements)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(', ')})`
                : ''
            }`,
        ),
      ];
      own.push(`  ${String(r.query).padEnd(32)} ${bits.join('; ')}`);
    }
    any ||= own.length > 0;
    lines.push(
      `  ${mode === 'semantic' ? 'API with ACS' : 'API with native search'}:${own.length > 0 ? '' : ' nothing reported'}`,
      ...own,
    );
  }
  if (!any)
    lines.push(
      '  The API reported no filter or query change of its own (selectedRefinements and processedQuery). It may\n' +
        '  still interpret a query inside the engine without reporting it.',
    );
  return lines;
}
