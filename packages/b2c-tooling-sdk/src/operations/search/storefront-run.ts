/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the steps read capture and plan JSON as the other commands write it, without a schema */
/**
 * The steps of the storefront search test between the captures: the sort plan, the stale page
 * check, the API capture with the search parameters the storefront pages applied (7e), the
 * availability rule (7f), the API sort captures (6b), and the notes on the failed searches and what the storefront and the API applied (7, 7a, 7b, 7c).
 *
 * Each function reads and writes the files the storefront commands use, by name, in one folder, and
 * returns the lines to print, so `b2c search storefront run` and the single-step commands print the
 * same. The API captures go through a {@link StorefrontApiCapture} the caller provides.
 *
 * @module operations/search/storefront-run
 */
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {storefrontServedAsCategory} from './storefront.js';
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
 * The ACS sort IDs still on the page with ACS off: the page does not show ACS off yet. The ACS IDs come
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
 * @param args - The options, as a {@link StorefrontMatchedGroup} holds them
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

/** System attributes the Shopper Search API names without c_. */
const SYSTEM_ATTRIBUTES = new Set(['brand', 'manufacturerName', 'manufacturerSKU', 'name', 'UPC', 'EAN', 'ID', 'unit']);

/**
 * A storefront attribute name as the Shopper Search API attribute ID: system attributes as they
 * are, custom ones with c_. The attribute IDs the API returned settle which is which.
 *
 * @param field - Attribute name, with or without `_displayvalue`
 * @param knownIds - Attribute IDs the Shopper Search API returned
 * @returns The attribute ID
 */
export function storefrontAttributeId(field: string, knownIds: string[] = []): string {
  const known = new Set(knownIds);
  const a = String(field).replace(/_displayvalue$/, '');
  if (a === 'category_id' || a === 'cgid') return 'cgid';
  if (known.has(`c_${a}`)) return `c_${a}`;
  if (known.has(a) || SYSTEM_ATTRIBUTES.has(a)) return a;
  return `c_${a}`;
}

// --- The API with the storefront's parameters (7e) --------------------------------------------

/** Searches the storefront pages show were sent with the same parameters, as capture options. */
export interface StorefrontMatchedGroup {
  args: string[];
  notes: string[];
  queries: string[];
}

/**
 * Groups the searches of a phase by the parameters the storefront page shows it applied (step 7a):
 * the refinements and the sort rule in the "more results" or sort menu URL the page builds, which
 * SFRA takes from its search model. The searches whose page has no such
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
      if (i > 0) args.push('--refine', `${storefrontAttributeId(f.slice(0, i), knownIds)}=${f.slice(i + 1)}`);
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
 * groups come from the storefront pages ({@link storefrontPageGroups}).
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

// --- Availability (7f) -------------------------------------------------------------------------

/**
 * Step 7f: whether the storefront shows only orderable products, which decides whether the
 * like-for-like API captures use `--refine orderable_only=true`. The API totals with and without
 * orderable_only (and the storefront's default filters) are compared with the totals the storefront
 * page shows. Writes `availability-check.json`.
 *
 * @param dir - The folder
 * @param options - The API suffix and the capture
 * @param options.limit - Products per search, as in `scapi-semantic-<limit>.json`
 * @param options.capture - Runs an API capture; needed when there are totals to compare
 * @returns The lines and the rule (undefined when it cannot be told)
 */
export async function checkStorefrontAvailability(
  dir: string,
  options: {capture?: StorefrontApiCapture; limit: number | string},
): Promise<{lines: string[]; orderableOnly?: boolean}> {
  const out = join(dir, 'availability-check.json');
  const sf = readJson(join(dir, 'storefront-acs-on.json'));
  const known = knownAttributeIds(readJson(join(dir, `scapi-semantic-${options.limit}.json`)));
  const rows = (sf?.results ?? []).filter(
    (r: any) => r.error == null && r.total > 0 && !r.redirected && !storefrontServedAsCategory(r.categorySearch),
  );
  if (rows.length === 0) return {lines: ['  No storefront totals to compare; skipped.']};
  if (!options.capture) throw new Error('An API capture is needed to compare the totals.');
  // The storefront's default filters, as API refinements, so only availability differs.
  const defaults = [...new Set<string>(rows.flatMap((r: any) => r.searchParams?.addedRefinements ?? []))].map((f) => {
    const [a, ...v] = f.split('=');
    return `${storefrontAttributeId(a, known)}=${v.join('=')}`;
  });
  const lines = [
    `  Comparing API totals for ${rows.length} queries${defaults.length > 0 ? ` with ${defaults.join(', ')}` : ''},\n  with and without orderable_only=true, against the storefront totals.`,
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
 * Groups the sort searches by the parameters the storefront pages applied (step 7e), the sort
 * taken out. Searches without them use the default settings.
 *
 * @param sortQueries - The sort searches
 * @param groups - The matched groups (step 7e), when there are any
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
 * searches, each set with the storefront's parameters and only the sort replaced, written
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
      `  ${set.queries.join(' | ')}: ${set.args ? `the storefront's parameters (${set.args.join(' ') || 'no options'}), sort replaced` : 'no storefront parameters, so the default settings'}`,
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
  const found = results.filter((r: any) => storefrontServedAsCategory(r.categorySearch));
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
