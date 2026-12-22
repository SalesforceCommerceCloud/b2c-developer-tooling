/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the report reads capture and plan JSON as the other commands write it, without a schema */
/**
 * The storefront search report: a plain-language HTML page of the storefront search results with
 * Agentic Commerce Search on and off, next to the Shopper Search API with ACS (semantic) and native
 * (lexical) search.
 *
 * {@link buildStorefrontReport} reads the files the storefront commands write, by name, from one
 * folder:
 *
 * - `storefront-acs-on.json`, `storefront-acs-off.json` (`b2c search storefront capture`)
 * - `scapi-semantic<api>.json`, `scapi-lexical<api>.json` (`b2c search capture`), where `<api>` is
 *   the API suffix (default `-24`)
 * - optional: `sort-plan.json` with the sort captures it names, `scapi-semantic-matched.json`,
 *   `scapi-lexical-matched.json`, `availability-check.json`, and the sample queries file.
 *
 * A missing capture is shown as "Not captured yet", so the report can be built after phase 1. The
 * files are only read.
 *
 * @module operations/search/storefront-report
 */
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {storefrontServedAsCategory} from './storefront.js';

/** Default suffix of the SCAPI capture names, as in `scapi-semantic-24.json`. */
/** The IDs of the built-in Agentic Commerce Search sort options, on the storefront sort menu. */
export const ACS_SORT_IDS = ['best-match', 'price-asc', 'price-desc'];
export const DEFAULT_STOREFRONT_REPORT_API_SUFFIX = '-24';
/** Default file of the sample searches the filters, variants, and prices tables compare. */
export const DEFAULT_STOREFRONT_REPORT_SAMPLE_FILE = 'storefront-sample-queries.txt';
/** Default report file name. */
export const DEFAULT_STOREFRONT_REPORT_OUTPUT = 'storefront-acs-report.html';

/** Options of {@link buildStorefrontReport}. */
export interface StorefrontReportOptions {
  /** Suffix of the SCAPI captures (default `-24`). */
  apiSuffix?: string;
  /** Storefront only: leave the SCAPI columns out, even when `scapi-*` files are there. */
  noApi?: boolean;
  /** When the report was generated (default now); shown in the footer. */
  now?: Date;
  /** The sample queries file in the folder (default `storefront-sample-queries.txt`). */
  sampleQueriesFile?: string;
  /** Report title (default from the site ID). */
  title?: string;
}

/** What {@link buildStorefrontReport} returns. */
export interface StorefrontReportResult {
  /** The files read, in order. */
  files: string[];
  /** The HTML page. */
  html: string;
  /** The source columns no capture was found for. */
  missing: string[];
  /** The orders compared in table 1. */
  orders: number;
  /** The problems identified, by level. */
  problems: {high: number; info: number; medium: number};
  /** The searches in table 1. */
  searches: number;
}

/**
 * Builds the storefront search report from the captures in a folder.
 *
 * @param dir - The folder with the captures
 * @param options - Report options
 * @returns The HTML and what it covers
 * @throws Error when the folder has no storefront or SCAPI capture, or a file is not a capture
 */
export function buildStorefrontReport(dir: string, options: StorefrontReportOptions = {}): StorefrontReportResult {
  const now = options.now ?? new Date();
  const TOP = 10;
  const SHOW = 5;
  const API = options.apiSuffix ?? DEFAULT_STOREFRONT_REPORT_API_SUFFIX;

  const NO_API = options.noApi ?? false;
  const ALL_COLS = [
    {
      key: 'on',
      label: 'Storefront · ACS on',
      short: 'Storefront with ACS on',
      file: (s: any) => `storefront-acs-on${s}.json`,
      color: '#7c3aed',
    },
    {
      key: 'off',
      label: 'Storefront · ACS off',
      short: 'Storefront with ACS off',
      file: (s: any) => `storefront-acs-off${s}.json`,
      color: '#db2777',
    },
    {
      key: 'sem',
      label: 'SCAPI · ACS',
      short: 'SCAPI with ACS',
      file: (s: any) => `scapi-semantic${API}${s}.json`,
      color: '#0b8a6b',
    },
    {
      key: 'lex',
      label: 'SCAPI · Native',
      short: 'SCAPI with native search',
      file: (s: any) => `scapi-lexical${API}${s}.json`,
      color: '#c2410c',
    },
  ];
  // With --no-api the report has the two storefront columns only.
  const COLS = NO_API ? ALL_COLS.filter((c) => c.key === 'on' || c.key === 'off') : ALL_COLS;
  const inCols = (...keys: any[]) => keys.every((k) => COLS.some((c) => c.key === k));
  // Table 1 shows the default order. The sorts are checked in table 2, from sort-plan.json.
  const CHECKS = [{suffix: '', name: 'Default order'}];

  // --- Load ---------------------------------------------------------------------

  const files = [];
  function load(file: any) {
    const path = join(dir, file);
    if (!existsSync(path)) return undefined;
    const c = JSON.parse(readFileSync(path, 'utf8'));
    if (c?.schemaVersion !== 1 || !Array.isArray(c.results)) throw new Error(`${file} is not a search capture`);
    files.push(file);
    return c;
  }

  const checks: any[] = CHECKS.map((ch) => ({
    ...ch,
    caps: Object.fromEntries(COLS.map((c) => [c.key, load(c.file(ch.suffix))])),
  })).filter((ch) => Object.values(ch.caps).some(Boolean));
  if (!checks.length) {
    throw new Error(`No storefront-acs-*.json or scapi-*${API}*.json captures in ${dir}`);
  }

  const matchedCap = NO_API ? undefined : load('scapi-semantic-matched.json');
  // Like for like: the SCAPI columns of the default order take the captures sent with the
  // storefront's parameters (step 7e, from the pages: scapi-semantic-matched.json for SCAPI · ACS,
  // scapi-lexical-matched.json for SCAPI · Native) for every search
  // they have, and the default captures for the rest.
  const matchedCaps: Record<string, any> = {
    sem: matchedCap,
    lex: NO_API ? undefined : load('scapi-lexical-matched.json'),
  };
  const matchedQueries: Record<string, Set<string>> = {sem: new Set(), lex: new Set()};
  const defaultCheck = checks.find((ch) => ch.suffix === '');
  for (const key of ['sem', 'lex']) {
    const cap = matchedCaps[key];
    if (!cap || !defaultCheck?.caps[key]) continue;
    const byQuery = new Map<string, any>(
      cap.results.filter((r: any) => !r.error).map((r: any) => [String(r.query).toLowerCase(), r]),
    );
    defaultCheck.caps[key] = {
      ...defaultCheck.caps[key],
      results: defaultCheck.caps[key].results.map((r: any) => {
        const m = byQuery.get(String(r.query).toLowerCase());
        if (!m) return r;
        matchedQueries[key].add(String(r.query).toLowerCase());
        return m;
      }),
    };
  }
  // Whether the storefront shows only orderable products ("b2c search storefront availability", step 7f of the run): from
  // SCAPI totals with and without orderable_only against the storefront.
  const availability = (() => {
    const path = join(dir, 'availability-check.json');
    if (NO_API || !existsSync(path)) return undefined;
    files.push('availability-check.json');
    return JSON.parse(readFileSync(path, 'utf8'));
  })();

  // --- Compare ------------------------------------------------------------------

  // Storefront tiles carry the master ID (100410) where the API returns its variation group
  // (VG-100410), so IDs also match with a leading uppercase prefix such as "VG-" removed.
  const ids = (h: any) =>
    [h.productId, h.representedProductId].filter(Boolean).flatMap((id) => [id, String(id).replace(/^[A-Z]+-/, '')]);
  const same = (a: any, b: any) => ids(b).some((id) => ids(a).includes(id));
  const norm = (s: any) =>
    (s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const ok = (r: any) =>
    r && r.error == null && (r.status === undefined || r.status === 0 || (r.status >= 200 && r.status < 300));
  const hitsOf = (r: any) => (ok(r) ? (r.hits ?? []) : undefined);

  function common(a: any, b: any) {
    if (!a?.length || !b?.length) return undefined;
    const depth = Math.min(TOP, a.length, b.length);
    return {n: a.slice(0, depth).filter((h: any) => b.slice(0, depth).some((x: any) => same(h, x))).length, depth};
  }

  function priceOrder(hits: any) {
    const p = (hits ?? []).map((h: any) => h.price).filter((x: any) => typeof x === 'number');
    if (p.length < 2) return undefined;
    let up = true;
    let down = true;
    for (let i = 1; i < p.length; i++) {
      if (p[i] < p[i - 1]) up = false;
      if (p[i] > p[i - 1]) down = false;
    }
    return up && down ? 'flat' : up ? 'up' : down ? 'down' : 'mixed';
  }

  // Pairs compared in the Comparison summary column: each storefront phase against SCAPI on the same engine.
  // ACS on and off are expected to differ, so they are compared only in a storefront-only run.
  const API_PAIRS = [
    {a: 'on', b: 'sem', text: 'Storefront ACS on vs SCAPI · ACS'},
    {a: 'off', b: 'lex', text: 'Storefront ACS off vs SCAPI · Native'},
  ].filter((p) => inCols(p.a, p.b));
  const PAIRS = API_PAIRS.length
    ? API_PAIRS
    : [{a: 'on', b: 'off', text: 'Storefront ACS on vs off'}].filter((p) => inCols(p.a, p.b));

  for (const ch of checks) {
    const queries: any[] = [];
    // A sort captured for a sample of the queries (--sort-queries-file) lists only those queries,
    // even where the API sort covers them all.
    const sampled = COLS.filter((c) => ch.caps[c.key]?.request?.sortSample);
    ch.sampled = sampled.length > 0;
    for (const c of sampled.length ? sampled : COLS)
      for (const r of ch.caps[c.key]?.results ?? [])
        if (!queries.some((q) => q.toLowerCase() === String(r.query).toLowerCase())) queries.push(String(r.query));
    ch.rows = queries.map((query) => {
      const res = Object.fromEntries(
        COLS.map((c) => [
          c.key,
          ch.caps[c.key]?.results.find((r: any) => String(r.query).toLowerCase() === query.toLowerCase()),
        ]),
      );
      const hits = Object.fromEntries(COLS.map((c) => [c.key, hitsOf(res[c.key])]));
      const order = Object.fromEntries(COLS.map((c) => [c.key, priceOrder(hits[c.key])]));
      const pairs = PAIRS.map((p) => ({...p, ...common(hits[p.a], hits[p.b])}));
      return {query, res, hits, order, pairs};
    });
    ch.avg = PAIRS.map((p, i) => {
      const xs = ch.rows.map((r: any) => r.pairs[i]).filter((x: any) => x.depth);
      return {
        ...p,
        value: xs.length ? xs.reduce((s: any, x: any) => s + (x.n / x.depth) * TOP, 0) / xs.length : undefined,
      };
    });
  }
  const base = checks.find((c) => c.suffix === '') ?? checks[0];
  // A sort captured with a sample queries file (not --sort-queries-file) is a sample too.
  for (const ch of checks) if (ch !== base && ch.rows.length < base.rows.length) ch.sampled = true;
  // Filters, variants, and prices are compared for the sample searches only: the queries the
  // sorts ran on (--sort-queries-file), or every search when the sorts ran on all of them.
  const sampleFile = join(dir, options.sampleQueriesFile ?? DEFAULT_STOREFRONT_REPORT_SAMPLE_FILE);
  const sampleQueries = new Set(
    existsSync(sampleFile)
      ? readFileSync(sampleFile, 'utf8')
          .split(/\r?\n/)
          .map((l) => l.trim().toLowerCase())
          .filter((l) => l && !l.startsWith('#'))
      : checks.filter((ch) => ch.sampled).flatMap((ch) => ch.rows.map((r: any) => r.query.toLowerCase())),
  );
  const sampleRows = sampleQueries.size
    ? base.rows.filter((r: any) => sampleQueries.has(r.query.toLowerCase()))
    : base.rows;

  // --- Sorts (table 2) --------------------------------------------------------------
  // sort-plan.json, from "b2c search storefront sorts":
  //   on:  {queries, options: [{name, id, label, scapiId}]}: every sort option the storefront menu
  //        offers with ACS on (custom ones included), on a few conversational searches, captured on
  //        the storefront and with SCAPI · ACS. The check: does SCAPI return the page's order?
  //   off: {queries, name, id, label}: the native price low to high sort on a few category searches,
  //        storefront only. The check: are the products in price order?
  const plan = (() => {
    const p = join(dir, 'sort-plan.json');
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
  })();
  const resOf = (cap: any, q: any) => cap?.results.find((r: any) => String(r.query).toLowerCase() === q.toLowerCase());
  // How far two ranked lists agree in their top TOP: products both have, products at the same
  // position, and of the shared products, the pairs both lists put in the same order.
  function orderMatch(a: any, b: any) {
    if (!a?.length || !b?.length) return undefined;
    const depth = Math.min(TOP, a.length, b.length);
    const B = b.slice(0, depth);
    const shared = a
      .slice(0, depth)
      .map((h: any, i: any) => ({i, j: B.findIndex((x: any) => same(h, x))}))
      .filter((x: any) => x.j >= 0);
    let pairs = 0;
    let agree = 0;
    for (let x = 0; x < shared.length; x++)
      for (let y = x + 1; y < shared.length; y++) {
        pairs++;
        if (shared[y].j > shared[x].j) agree++;
      }
    return {depth, shared: shared.length, samePos: shared.filter((x: any) => x.i === x.j).length, pairs, agree};
  }
  // The positions (1-based) where a price breaks the order, in the top TOP.
  function priceBreaks(hits: any, dir: any) {
    const p = (hits ?? []).slice(0, TOP).map((h: any, i: any) => ({pos: i + 1, price: h.price}));
    const priced = p.filter((x: any) => typeof x.price === 'number');
    const breaks = [];
    for (let k = 1; k < priced.length; k++) {
      const [a, b] = [priced[k - 1].price, priced[k].price];
      if (dir === 'up' ? b < a : b > a) breaks.push({pos: priced[k].pos, prev: a, price: b});
    }
    return {priced: priced.length, unpriced: p.length - priced.length, breaks};
  }
  const matchTone = (m: any) =>
    !m
      ? undefined
      : m.shared >= Math.ceil(m.depth * 0.7) && (!m.pairs || m.agree / m.pairs >= 0.8)
        ? 'ok'
        : m.shared < Math.ceil(m.depth * 0.4) || (m.pairs && m.agree / m.pairs < 0.6)
          ? 'warn'
          : 'info';
  const sortOn = (plan.on?.options ?? []).map((o: any) => {
    const sf = load(`storefront-acs-on-${o.name}.json`);
    const api = NO_API || !o.scapiId ? undefined : load(`scapi-semantic${API}-${o.name}.json`);
    // ACS on compares the order only: SCAPI · ACS against the page, for every option (most are
    // not by price, such as relevance or newest).
    const rows = (plan.on.queries ?? []).map((query: any) => {
      const a = resOf(sf, query);
      const b = resOf(api, query);
      const ha = hitsOf(a);
      const hb = hitsOf(b);
      return {
        query,
        sf: a,
        api: b,
        hits: {sf: ha, api: hb},
        match: orderMatch(ha, hb),
      };
    });
    return {...o, sfCap: sf, apiCap: api, rows};
  });
  const sortOff = plan.off
    ? (() => {
        const cap = load(`storefront-acs-off-${plan.off.name}.json`);
        return {
          ...plan.off,
          cap,
          rows: (plan.off.queries ?? []).map((query: any) => {
            const r = resOf(cap, query);
            const hits = hitsOf(r);
            return {query, res: r, hits, price: hits && priceBreaks(hits, 'up')};
          }),
        };
      })()
    : undefined;

  // --- Text helpers ---------------------------------------------------------------

  const ENT: Record<string, string> = {amp: '&', reg: '®', trade: '™', copy: '©', quot: '"', apos: "'", nbsp: ' '};
  const esc = (s: any) =>
    String(s ?? '')
      .replace(/&(amp|reg|trade|copy|quot|apos|nbsp);/g, (_, e) => ENT[e])
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const plural = (n: any, word: any) => `${n} ${word}${n === 1 ? '' : word.endsWith('h') ? 'es' : 's'}`;
  const quoteList = (xs: any, n = 6) => {
    const q = xs.slice(0, n).map((x: any) => `“${esc(x)}”`);
    return xs.length > n ? `${q.join(', ')} and ${xs.length - n} more` : q.join(', ');
  };
  const capFirst = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  // “a”, “b”, and “c”; a long list ends with "and N more".
  const quoteAnd = (xs: any[]) =>
    xs.length > 6
      ? quoteList(xs)
      : xs
          .map((x) => `“${esc(x)}”`)
          .reduce(
            (acc, q, i, all) =>
              i === 0 ? q : i === all.length - 1 ? `${acc}${all.length > 2 ? ',' : ''} and ${q}` : `${acc}, ${q}`,
            '',
          );
  const point = (tone: any, text: any) => `<li class="${tone}">${text}</li>`;
  const points = (xs: any) => `<ul class="points">${xs.join('')}</ul>`;
  // One Comparison summary cell for a whole table: each row's own comparison cell is dropped, and
  // the summary goes in the first row, spanning every row.
  const mergeSummary = (rows: string[], summary: string[]) =>
    rows
      .map((r, i) => {
        const tr = r.replace(/<td class="cmp">[\s\S]*<\/td><\/tr>$/, '</tr>');
        if (i) return tr;
        const lead = /^<tr class="/.test(tr)
          ? tr.replace(/^<tr class="/, '<tr class="lead ')
          : tr.replace(/^<tr/, '<tr class="lead"');
        return lead.replace(
          /<\/tr>$/,
          `<td class="cmp merged" rowspan="${rows.length}"><div class="sticky">${summary.length ? points(summary) : '<span class="muted">Nothing to compare yet.</span>'}</div></td></tr>`,
        );
      })
      .join('');
  // "the search", "both searches", "all 5 searches", "3 of 5 searches".
  const allOf = (n: number, total: number) =>
    n === total
      ? total === 1
        ? 'the search'
        : total === 2
          ? 'both searches'
          : `all ${total} searches`
      : `${n} of ${plural(total, 'search')}`;
  const worstTone = (tones: any[]) =>
    tones.includes('warn') ? 'warn' : tones.includes('info') ? 'info' : tones.includes('ok') ? 'ok' : 'muted';
  const dot = (key: any) =>
    `<span class="key" style="background:${ALL_COLS.find((c) => c.key === key)!.color}"></span>`;
  const pathOf = (u: any) => {
    try {
      return new URL(u).pathname;
    } catch {
      return u;
    }
  };
  const pending = (ch: any, key: any) => !ch.caps[key];

  const attrKey = (a: any) => {
    const k = norm(
      String(a ?? '')
        .replace(/^c_/, '')
        .replace(/_displayvalue$/, ''),
    );
    return k === 'category id' ? 'cgid' : k;
  };
  const fmtN = (n: any) => Number(n).toLocaleString('en-US');

  // Table 1's engine column: per phase, the engine that served the storefront search, in this
  // order: the network log (the page called Cimulate, ACS's engine); the page URL (a category
  // page, served by native search; a category ID only in the links the server built is the
  // category every search runs in, not a category page); then the sort menu on the page (the
  // ACS sort IDs mean ACS, the site's own sort rule IDs mean native search); and last the phase
  // (a text search with ACS on is taken as ACS, with ACS off as native search).
  const scapiEngine = (query: any) => {
    const r = base.caps.sem?.results.find((x: any) => norm(x.query) === norm(query));
    return r && ok(r) ? r.effectiveSearchMode : undefined;
  };
  const urlOf = (href: any) => {
    try {
      return href ? new URL(href) : undefined;
    } catch {
      return undefined;
    }
  };
  // The searches the page called Cimulate for, per phase, from storefront-acs-<phase>-network.json.
  const cimulated: Record<string, Set<string>> = {};
  for (const key of ['on', 'off']) {
    const file = join(dir, `storefront-acs-${key}-network.json`);
    if (!existsSync(file)) continue;
    try {
      const log = JSON.parse(readFileSync(file, 'utf8'));
      cimulated[key] = new Set(
        (log.queries ?? [])
          .filter((q: any) => (q.requests ?? []).some((x: any) => x.cimulate))
          .map((q: any) => norm(q.query)),
      );
    } catch {
      // A network log that cannot be read leaves the other rules.
    }
  }
  // The ACS sort IDs: its built-in options, and the ones SCAPI with ACS returned when ACS served.
  const acsSortIds = new Set(ACS_SORT_IDS);
  for (const r of base.caps.sem?.results ?? [])
    if (ok(r) && r.effectiveSearchMode !== 'lexical') for (const id of r.sortingOptions ?? []) acsSortIds.add(id);
  const sortEngine = (r: any) => {
    const ids: string[] = r.sortingOptions ?? [];
    if (!ids.length) return undefined;
    const acs = ids.filter((id) => acsSortIds.has(id));
    return acs.length
      ? {tone: 'acs', text: 'Semantic', why: `the sort menu has the ACS sort options (${acs.join(', ')})`}
      : {
          tone: 'native',
          text: 'Lexical',
          why: `the sort menu has the site's own sort rules (${ids.slice(0, 4).join(', ')})`,
        };
  };
  // A nonsense query (every word without a vowel, or with a letter three times in a row, such as
  // xqzv) is a no-result control: native search finds nothing for it, ACS usually finds products.
  const isNonsense = (q: any) =>
    String(q)
      .toLowerCase()
      .split(/\s+/)
      .every((w: any) => !/[aeiouy]/.test(w) || /(.)\1\1/.test(w));
  function pageEngine(query: any, key: any): {tone: string; text: string; why?: string} | undefined {
    const r = base.caps[key]?.results.find((x: any) => norm(x.query) === norm(query));
    if (!r) return undefined;
    if (!ok(r)) return {tone: 'muted', text: 'Page did not load'};
    if (cimulated[key]?.has(norm(query)))
      return {
        tone: 'acs',
        text: 'Semantic',
        why: 'the page called Cimulate, the ACS engine, for this search (network log)',
      };
    const url = urlOf(r.finalUrl);
    const cat = r.categorySearch;
    const cgid =
      url?.searchParams.get('cgid') ??
      (cat?.cgid && storefrontServedAsCategory(cat) && cat.signs.some((x: any) => /url|querystring/.test(x))
        ? cat.cgid
        : undefined);
    if (cgid)
      return {
        tone: 'native',
        text: 'Lexical',
        why: `the page URL has category ID ${cgid} (cgid): the storefront sent the search to a category page, served by native search`,
      };
    if (r.redirected && !(r.hits ?? []).length) return {tone: 'muted', text: 'Redirected'};
    const bySort = sortEngine(r);
    if (bySort) return bySort;
    const hasQuery = url && [...url.searchParams].some(([name, value]) => name === 'q' || norm(value) === norm(query));
    if (!hasQuery) return undefined;
    if (key === 'off')
      return {tone: 'native', text: 'Lexical', why: 'a text search (q in the URL, no cgid) with ACS off'};
    // SCAPI · ACS reports the engine that served the same query: a hint, as a separate request, that
    // the storefront search fell back to native search too.
    const api = scapiEngine(query);
    return {
      tone: 'acs',
      text: 'Semantic',
      why:
        api === 'lexical'
          ? 'a text search (q in the URL, no cgid) with ACS on. Hint: SCAPI · ACS fell back to native search for this query, so the storefront search may have fallen back too'
          : 'a text search (q in the URL, no cgid) with ACS on',
    };
  }
  function engineOf(query: any, key: any): {tone: string; text: string; title?: string} {
    if (pending(base, key)) return {tone: 'muted', text: 'Not captured yet'};
    const pg = pageEngine(query, key);
    if (pg) return {...pg, title: pg.why ? `${pg.why[0].toUpperCase()}${pg.why.slice(1)}` : undefined};
    return {tone: 'muted', text: 'Unknown', title: 'the page URL does not show the search'};
  }
  function engineCell(query: any) {
    // One engine per search: the one that served it with ACS on. With ACS off every search is
    // expected to be lexical, so that phase is shown only when a search was not.
    const line = (key: any, phase: any) => {
      const v = engineOf(query, key);
      return `<div class="srv" title="${esc(`${phase}: ${v.title ?? v.text}`)}"><span class="eng ${v.tone}">${esc(v.text)}</span>${key === 'off' ? '<span class="small"> with ACS off</span>' : ''}</div>`;
    };
    const off = engineOf(query, 'off');
    const offOdd = off.tone !== 'native' && off.tone !== 'muted';
    return `${line('on', 'ACS on')}${offOdd ? line('off', 'ACS off') : ''}`;
  }
  // Filters the storefront applies to every search (addedRefinements, such as attribute=false), by
  // attribute. The page can still show them as a filter group (for example on a second tab's
  // filter bar), but shoppers do not choose them, so the filter comparisons leave them out.
  const defaultFilters = new Map();
  for (const key of ['on', 'off'])
    for (const r of base.caps[key]?.results ?? [])
      for (const f of r.searchParams?.addedRefinements ?? []) defaultFilters.set(attrKey(f.split('=')[0]), f);
  const isDefaultFilter = (f: any) => defaultFilters.has(attrKey(f.attributeId));

  // Captures taken on different days describe different states of the site.
  const capDates = [
    ...checks.flatMap((ch) => COLS.filter((c) => ch.caps[c.key]).map((c) => [c.file(ch.suffix), ch.caps[c.key]])),
    ...(matchedCap ? [['scapi-semantic-matched.json', matchedCap]] : []),
  ]
    .filter(([, c]) => c.capturedAt)
    .map(([file, c]) => ({file, at: c.capturedAt}));
  const day = (iso: any) => String(iso).slice(0, 10);
  const days = [...new Set(capDates.map((x) => day(x.at)))].sort();
  const spreadH = capDates.length
    ? (Math.max(...capDates.map((x) => Date.parse(x.at))) - Math.min(...capDates.map((x) => Date.parse(x.at)))) / 36e5
    : 0;
  const staleCaps = spreadH > 24;
  // --- Table 1: every search ------------------------------------------------------

  // Green: the product is also in the top 10 of the column it is compared with.
  const PARTNER: Record<string, string> = Object.fromEntries(
    PAIRS.flatMap((p) => [
      [p.a, p.b],
      [p.b, p.a],
    ]),
  );

  const missingCell = () => '<span class="muted">Not in this capture</span>';
  // Order name, with the number of searches when the order ran on a sample of the queries.
  const checkName = (ch: any) => (ch.sampled ? `${ch.name} (${plural(ch.rows.length, 'sample search')})` : ch.name);

  function cell(ch: any, row: any, key: any) {
    if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
    const r = row.res[key];
    if (!r) return missingCell();
    if (!ok(r)) return `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
    const hits = row.hits[key];
    const srv = ''; // the engine is in its own column (engineCell)
    if (r.redirected && !hits.length)
      return `${srv}<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
    const params =
      ch === defaultCheck && matchedQueries[key]?.has(row.query.toLowerCase())
        ? ` <span class="small muted" title="Captured with the storefront's search parameters (scapi-${key === 'sem' ? 'semantic' : 'lexical'}-matched.json)">· storefront parameters</span>`
        : '';
    const total = `${srv}<div class="total">${(r.total ?? hits.length).toLocaleString('en-US')} result${r.total === 1 ? '' : 's'}${params}</div>`;
    if (!hits.length) return `${total}<span class="zero">No products</span>`;
    const other = row.hits[PARTNER[key]]?.slice(0, TOP);
    const li = (h: any) => {
      const both = other?.some((x: any) => same(h, x));
      const twin = !both && other?.some((x: any) => norm(x.productName) && norm(x.productName) === norm(h.productName));
      const price = typeof h.price === 'number' ? `<span class="price">${h.price.toFixed(2)}</span>` : '';
      return `<li class="${both ? 'both' : twin ? 'twin' : ''}">${price}<span>${esc(h.productName ?? h.productId)}</span></li>`;
    };
    const rest = hits.slice(SHOW, TOP).map(li).join('');
    return `${total}<ol>${hits.slice(0, SHOW).map(li).join('')}</ol>${rest ? `<details><summary>Show ${Math.min(TOP, hits.length) - SHOW} more</summary><ol start="${SHOW + 1}">${rest}</ol></details>` : ''}`;
  }

  // The first 10 tiles of a storefront phase against SCAPI on the same engine: whether every product
  // has a price on both, and whether the page shows the price SCAPI returns. A tile with a price
  // range matches when the SCAPI price is inside the range.
  function priceTop(row: any, h: any) {
    const sf = hitsOf(row.res[h.sf])?.slice(0, TOP);
    const api = hitsOf(row.res[h.api]);
    if (!sf?.length || !api || pending(base, h.sf) || pending(base, h.api)) return undefined;
    // By product ID only (with or without the variation group prefix, or the represented product):
    // a name can stand for several products (a jar and its case pack), so it is not used here.
    const idOf = (x: any) => strip(x?.productId);
    const m = sf.map((tile: any) => ({
      sf: tile,
      api:
        api.find((x: any) => idOf(x) === idOf(tile)) ??
        api.find((x: any) => x.representedProductId && strip(x.representedProductId) === idOf(tile)),
    }));
    const has = (x: any) => typeof x?.price === 'number';
    const eq = (a: any, b: any) => Math.abs(a - b) < 0.005;
    const inRange = (x: any) =>
      eq(x.api.price, x.sf.price) ||
      (x.sf.priceMax !== undefined && x.api.price >= x.sf.price - 0.005 && x.api.price <= x.sf.priceMax + 0.005);
    const both = m.filter((x: any) => x.api && has(x.sf) && has(x.api));
    return {
      n: sf.length,
      noPage: m.filter((x: any) => !has(x.sf)),
      noApi: m.filter((x: any) => x.api && !has(x.api)),
      notInApi: m.filter((x: any) => !x.api),
      both,
      diff: both.filter((x: any) => !inRange(x)),
    };
  }
  // Joins names as "a", "a and b", or "a, b, and c".
  const andList = (xs: string[]) =>
    xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]}`;
  const phaseOf = (key: string) => (key === 'on' ? 'ACS on' : 'ACS off');

  // The top TOP price check of one storefront phase against SCAPI, in full sentences.
  function pricePoint(row: any, h: any) {
    const p = priceTop(row, h);
    if (!p) return undefined;
    const api = esc(COLS.find((c) => c.key === h.api)!.short);
    const name = (x: any) => esc(x.sf.productName ?? x.sf.productId);
    const out = [`With ${phaseOf(h.sf)}, `];
    if (!p.both.length)
      out.push(`no product in the top ${p.n} has a price on both the storefront page and ${api} to compare.`);
    else if (p.diff.length) {
      const list = p.diff
        .slice(0, 2)
        .map((x: any) => `${name(x)} is ${money(x.sf.price)} on the storefront page and ${money(x.api.price)} in SCAPI`)
        .join('; ');
      out.push(
        `<b>${p.diff.length} of the ${p.both.length}</b> priced products in the top ${p.n} show a different price on the storefront page than in ${api}: ${list}${p.diff.length > 2 ? `, and ${p.diff.length - 2} more` : ''}.`,
      );
    } else
      out.push(
        `all ${p.both.length} priced products in the top ${p.n} show the same price on the storefront page as in ${api}.`,
      );
    const missing = [
      p.noPage.length &&
        `${plural(p.noPage.length, 'product')} ${p.noPage.length === 1 ? 'has' : 'have'} no price on the storefront page`,
      p.noApi.length &&
        `${plural(p.noApi.length, 'product')} ${p.noApi.length === 1 ? 'has' : 'have'} no price in SCAPI`,
    ].filter(Boolean) as string[];
    if (missing.length) out.push(` ${andList(missing).replace(/^./, (x) => x.toUpperCase())}.`);
    if (p.notInApi.length)
      out.push(
        ` ${plural(p.notInApi.length, 'product')} on the storefront page ${p.notInApi.length === 1 ? 'is' : 'are'} not in the SCAPI results, so ${p.notInApi.length === 1 ? 'its price is' : 'their prices are'} not compared.`,
      );
    return point(p.diff.length || missing.length ? 'warn' : 'ok', out.join(''));
  }

  // What the Comparison summary says about one search, shared by its cell and the "All searches" row.
  function rowFacts(ch: any, row: any) {
    const pairs = row.pairs.filter((p: any) => !pending(ch, p.a) && !pending(ch, p.b) && p.depth);
    const offPending = row.pairs.some((p: any) => p.a === 'on' && p.b === 'off' && pending(ch, 'off'));
    const avail = COLS.filter((c) => !pending(ch, c.key) && row.hits[c.key]);
    const zero = avail.filter((c) => row.hits[c.key].length === 0 && !row.res[c.key]?.redirected);
    const some = avail.filter((c) => row.hits[c.key].length > 0);
    const redirected = COLS.some((c) => row.res[c.key]?.redirected);
    const on = row.res.on;
    const off = row.res.off;
    let gap;
    if (ok(on) && ok(off) && on.total && off.total) {
      const [hi, lo] = on.total > off.total ? [on.total, off.total] : [off.total, on.total];
      if (hi >= 20 && hi >= 3 * lo) gap = {on: on.total, off: off.total};
    }
    const prices = ch === base ? HYD.map((h) => ({h, p: priceTop(row, h)})).filter((x) => x.p) : [];
    const wrong = ch.dir
      ? COLS.filter((c) => row.order[c.key] && row.order[c.key] !== ch.dir && row.order[c.key] !== 'flat')
      : [];
    return {pairs, offPending, zero, some, redirected, gap, prices, wrong};
  }

  // One pair's overlap as a sentence: a storefront phase against SCAPI, or ACS on against off.
  function overlapSentence(p: any) {
    const shorter = p.depth < TOP ? ` (one of the lists has only ${plural(p.depth, 'product')})` : '';
    if (p.b === 'off')
      return p.n === p.depth
        ? `The storefront page shows the same top ${p.depth} products with ACS on and with ACS off${shorter}.`
        : `The storefront page shows <b>${p.n === 0 ? 'none' : p.n} of the same top ${p.depth}</b> products with ACS on and with ACS off${shorter}.`;
    const api = esc(COLS.find((c) => c.key === p.b)!.short);
    if (p.n === p.depth)
      return `With ${phaseOf(p.a)}, the storefront page shows the same top ${p.depth} products as ${api}${shorter}.`;
    if (p.n === 0)
      return `With ${phaseOf(p.a)}, the storefront page and ${api} have <b>none</b> of their top ${p.depth} products in common${shorter}.`;
    return `With ${phaseOf(p.a)}, <b>${p.n} of the top ${p.depth}</b> products on the storefront page are also in the top ${p.depth} of ${api}${shorter}.`;
  }

  function compareRow(ch: any, row: any) {
    const f = rowFacts(ch, row);
    const label = Object.fromEntries(COLS.map((c) => [c.key, esc(c.short)]));
    const out = [];
    if (f.offPending) out.push(point('muted', 'ACS off is not captured yet.'));
    for (const p of f.pairs)
      out.push(point(p.n >= Math.ceil(p.depth * 0.7) ? 'ok' : p.n === 0 ? 'warn' : 'info', overlapSentence(p)));
    if (f.zero.length && f.some.length)
      out.push(
        point(
          'warn',
          `${andList(f.zero.map((c) => label[c.key]))} ${f.zero.length === 1 ? 'finds' : 'find'} no products for this search, while ${andList(f.some.map((c) => label[c.key]))} ${f.some.length === 1 ? 'does' : 'do'}.`,
        ),
      );
    if (!f.some.length && f.zero.length) out.push(point('muted', 'No source finds any products for this search.'));
    if (f.redirected)
      out.push(point('info', 'The storefront redirects this search to another page, so it has no result list.'));
    if (f.gap) {
      const more = f.gap.on > f.gap.off ? 'on' : 'off';
      const less = more === 'on' ? 'off' : 'on';
      out.push(
        point(
          'info',
          `The storefront finds many more products with ACS ${more} (${f.gap[more]}) than with ACS ${less} (${f.gap[less]}).`,
        ),
      );
    }
    for (const x of f.prices) {
      const pt = pricePoint(row, x.h);
      if (pt) out.push(pt);
    }
    if (f.wrong.length)
      out.push(point('warn', `The results of ${andList(f.wrong.map((c) => label[c.key]))} are not in price order.`));
    return points(out);
  }

  // The Comparison summary column: one cell across every search, in full sentences.
  function summaryPoints(ch: any) {
    const facts = ch.rows.map((row: any) => ({row, f: rowFacts(ch, row)}));
    const out = [];
    // The searches where a pair does not share its whole top list, with the number shared.
    const differ = (pair: any) => {
      const xs = facts
        .map((x: any) => ({q: x.row.query, p: x.f.pairs.find((p: any) => p.a === pair.a && p.b === pair.b)}))
        .filter((x: any) => x.p && x.p.n < x.p.depth);
      return xs.length
        ? ` The ${xs.length === 1 ? 'search that differs is' : 'searches that differ are'} ${andList(xs.slice(0, 6).map((x: any) => `“${esc(x.q)}” (${x.p.n} of ${x.p.depth})`))}${xs.length > 6 ? `, and ${xs.length - 6} more` : ''}.`
        : '';
    };
    for (const pair of PAIRS) {
      const xs = facts.flatMap((x: any) => x.f.pairs.filter((p: any) => p.a === pair.a && p.b === pair.b));
      if (!xs.length) continue;
      const full = xs.filter((p: any) => p.n === p.depth).length;
      const none = xs.filter((p: any) => p.n === 0).length;
      const avg = xs.reduce((sum: number, p: any) => sum + (p.n / p.depth) * TOP, 0) / xs.length;
      const api = pair.b === 'off' ? '' : esc(COLS.find((c) => c.key === pair.b)!.short);
      const avgText = avg.toFixed(1).replace(/\.0$/, '');
      out.push(
        point(
          full === xs.length ? 'ok' : none ? 'warn' : 'info',
          `${
            pair.b === 'off'
              ? `On <b>${full} of ${plural(xs.length, 'search')}</b>, the storefront page shows the same top products (up to ${TOP}) with ACS on and with ACS off`
              : `On <b>${full} of ${plural(xs.length, 'search')}</b> with ${phaseOf(pair.a)}, the storefront page shows the same top products (up to ${TOP}) as ${api}`
          }${none ? `, and none of them on ${none}` : ''}. On average, ${avgText} of the top ${TOP} are the same.${differ(pair)}`.replace(
            /^./,
            (x) => x.toUpperCase(),
          ),
        ),
      );
    }
    for (const h of ch === base ? HYD : []) {
      const xs = facts.flatMap((x: any) =>
        x.f.prices.filter((y: any) => y.h === h).map((y: any) => ({...y, query: x.row.query})),
      );
      if (!xs.length) continue;
      const diff = xs.filter((x: any) => x.p.diff.length);
      const products = diff.reduce((sum: number, x: any) => sum + x.p.diff.length, 0);
      const compared = xs.reduce((sum: number, x: any) => sum + x.p.both.length, 0);
      const api = esc(COLS.find((c) => c.key === h.api)!.short);
      out.push(
        point(
          diff.length ? 'info' : 'ok',
          diff.length
            ? `With ${phaseOf(h.sf)}, <b>${compared - products} of ${plural(compared, 'priced product')}</b> in the top ${TOP} show the same price on the storefront page as in ${api}, across ${plural(xs.length, 'search')}. ${products === 1 ? 'The 1 product that differs is' : `The ${products} that differ are`} on ${diff.length === 1 ? 'the search' : `${diff.length} searches`}: ${quoteList(
                diff.map((x: any) => x.query),
                5,
              )}; see the product list of ${diff.length === 1 ? 'that search' : 'those searches'} for the prices.`
            : `With ${phaseOf(h.sf)}, all ${plural(compared, 'priced product')} in the top ${TOP} show the same price on the storefront page as in ${api}, across ${plural(xs.length, 'search')}.`,
        ),
      );
    }
    const zero = facts.filter((x: any) => x.f.zero.length && x.f.some.length).map((x: any) => x.row.query);
    if (zero.length)
      out.push(
        point(
          'warn',
          `${plural(zero.length, 'search')} ${zero.length === 1 ? 'finds' : 'find'} no products in at least one column: ${quoteList(zero, 5)}.`,
        ),
      );
    const red = facts.filter((x: any) => x.f.redirected).map((x: any) => x.row.query);
    if (red.length)
      out.push(
        point(
          'info',
          `The storefront redirects ${plural(red.length, 'search')} to another page: ${quoteList(red, 5)}.`,
        ),
      );
    // Many more products with ACS on is the expected gain on descriptive searches: native search
    // matches the words against the catalog index, so a phrase such as "gift for a runner" finds
    // little without ACS. Many more with ACS off is listed as a change to look at.
    const gapRows = facts.filter((x: any) => x.f.gap);
    const onMore = gapRows.filter((x: any) => x.f.gap.on > x.f.gap.off).map((x: any) => x.row.query);
    const offMore = gapRows.filter((x: any) => x.f.gap.on < x.f.gap.off).map((x: any) => x.row.query);
    if (onMore.length)
      out.push(
        point(
          'ok',
          `As expected, the storefront finds many more products with ACS on for ${plural(onMore.length, 'search')}: ${quoteList(onMore, 5)}. Agentic Commerce Search understands what the shopper means, while native search with ACS off only matches the words against product names, keywords, and categories, so searches like these find few or no products without ACS.`,
        ),
      );
    if (offMore.length)
      out.push(
        point(
          'info',
          `The storefront finds many more products with ACS off than with ACS on for ${plural(offMore.length, 'search')}: ${quoteList(offMore, 5)}.`,
        ),
      );
    const wrong = facts.filter((x: any) => x.f.wrong.length).map((x: any) => x.row.query);
    if (wrong.length)
      out.push(
        point(
          'warn',
          `${plural(wrong.length, 'search')} ${wrong.length === 1 ? 'is' : 'are'} not in price order: ${quoteList(wrong, 5)}.`,
        ),
      );
    return out;
  }

  const searchTable = (ch: any) => {
    const summary = summaryPoints(ch);
    return ch.rows
      .map(
        (row: any, i: number) =>
          `<tr class="${[/class="warn"/.test(compareRow(ch, row)) && 'attn', i === 0 && 'lead'].filter(Boolean).join(' ')}"><th scope="row" class="query">${esc(row.query)}</th><td class="eng-col">${engineCell(row.query)}</td>${COLS.map((c) => `<td class="src">${cell(ch, row, c.key)}</td>`).join('')}${i === 0 ? `<td class="cmp merged" rowspan="${ch.rows.length}"><div class="sticky">${summary.length ? points(summary) : '<span class="muted">Nothing to compare yet.</span>'}</div></td>` : ''}</tr>`,
      )
      .join('');
  };

  // --- Table 2: sorting and sort options --------------------------------------------

  function optionsOf(capture: any) {
    const m = new Map();
    for (const r of capture?.results ?? [])
      for (const id of r.sortingOptions ?? []) m.set(id, r.sortingOptionLabels?.[id] ?? id);
    return m;
  }
  function optionsRow() {
    const opts: Record<string, any> = Object.fromEntries(
      COLS.map((c) => [c.key, base.caps[c.key] ? optionsOf(base.caps[c.key]) : undefined]),
    );
    const cellOf = (key: any) =>
      !opts[key]
        ? '<span class="muted">Not captured yet</span>'
        : opts[key].size
          ? `<ul class="plain">${[...opts[key]].map(([id, l]) => `<li>${esc(l)} <code>${esc(id)}</code></li>`).join('')}</ul>`
          : '<span class="muted">None returned</span>';
    const out = [];
    const labels = (m: any) => new Set([...m.values()].map(norm));
    if (opts.on && opts.sem) {
      const sameAsAcs =
        [...labels(opts.on)].every((l) => labels(opts.sem).has(l)) &&
        [...opts.on.keys()].every((id) => opts.sem.has(id));
      out.push(
        sameAsAcs
          ? point(
              'ok',
              'With ACS on, the sort menu on the storefront page offers the same sort options as SCAPI with ACS.',
            )
          : point(
              'warn',
              'With ACS on, the sort menu on the storefront page offers other sort options than SCAPI with ACS.',
            ),
      );
    }
    if (opts.off && opts.on) {
      const changed = [...opts.off.keys()].some((id) => !opts.on.has(id)) || opts.off.size !== opts.on.size;
      out.push(
        changed
          ? point(
              'ok',
              'With ACS off, the sort menu on the storefront page changes to the native sort options, as expected.',
            )
          : point(
              'warn',
              'With ACS off, the sort menu on the storefront page still lists the ACS sort options, so the page does not show ACS off yet.',
            ),
      );
    } else if (!opts.off) out.push(point('muted', 'ACS off is not captured yet.'));
    if (opts.sem && opts.lex) {
      const onlyLex = [...opts.lex.values()].filter((l) => !labels(opts.sem).has(norm(l)));
      if (onlyLex.length)
        out.push(
          point(
            'info',
            `SCAPI with native search also offers ${andList(onlyLex.map((l) => `<b>${esc(l)}</b>`))}, which SCAPI with ACS does not offer, so shoppers do not get ${onlyLex.length === 1 ? 'this sort option' : 'these sort options'} with ACS on.`,
          ),
        );
    }
    return `<tr><th scope="row" class="query">Sort options offered</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp">${points(out)}</td></tr>`;
  }

  // Table 2: the planned sorts, ACS on and ACS off in one table.
  const failedText = (r: any) =>
    `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
  // A ranked list for a sort, top TOP, as a small table with the product ID and price labeled.
  // Green where the other list has the product at the same position, light where it has it at
  // another position; a red price breaks the price order (ACS off).
  function sortList(r: any, hits: any, other: any, breaks?: any) {
    if (!r) return '<span class="muted">Not captured yet</span>';
    if (!ok(r)) return failedText(r);
    if (r.redirected && !hits.length)
      return `<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
    if (!hits.length) return '<span class="zero">No products</span>';
    const bad = new Set((breaks ?? []).map((b: any) => b.pos));
    const tr = (h: any, i: any) => {
      const j = other?.slice(0, TOP).findIndex((x: any) => same(h, x)) ?? -1;
      const cls = j === i ? 'both' : j >= 0 ? 'twin' : '';
      const price = typeof h.price === 'number' ? h.price.toFixed(2) : '-';
      return `<tr${cls ? ` class="${cls}"` : ''}><td class="num">${i + 1}</td><td><code>${esc(h.productId ?? '-')}</code></td><td class="num${bad.has(i + 1) ? ' bad' : ''}">${price}</td><td>${esc(h.productName ?? '')}</td></tr>`;
    };
    return `<div class="total">${(r.total ?? hits.length).toLocaleString('en-US')} result${r.total === 1 ? '' : 's'}</div><table class="ptab"><thead><tr><th>#</th><th>Product ID</th><th>Price</th><th>Product name</th></tr></thead><tbody>${hits
      .slice(0, TOP)
      .map(tr)
      .join('')}</tbody></table>`;
  }
  function priceText(pb: any, dir: any, who: any) {
    if (!pb) return undefined;
    if (pb.priced < 2) return point('muted', `${esc(who)}: too few prices to check the order.`);
    const word = dir === 'up' ? 'low to high' : 'high to low';
    if (!pb.breaks.length)
      return point(
        'ok',
        `${esc(who)}: prices in order, ${word}${pb.unpriced ? ` (${plural(pb.unpriced, 'product')} without a price)` : ''}.`,
      );
    return point(
      'warn',
      `${esc(who)}: <b>not in price order</b> at ${pb.breaks
        .slice(0, 4)
        .map((b: any) => `#${b.pos} (${b.prev.toFixed(2)} → ${b.price.toFixed(2)})`)
        .join(', ')}${pb.breaks.length > 4 ? ` and ${pb.breaks.length - 4} more` : ''}.`,
    );
  }
  function matchText(m: any) {
    if (!m) return undefined;
    const order = !m.pairs
      ? ''
      : m.agree === m.pairs
        ? ' The shared products are in the same order.'
        : ` Of the shared products, ${m.agree} of ${plural(m.pairs, 'pair')} are in the same order.`;
    return point(
      matchTone(m),
      `SCAPI · ACS vs storefront: <b>${m.shared} of the top ${m.depth}</b> the same, <b>${m.samePos}</b> at the same position.${order}`,
    );
  }
  function sortOnRows(): string[] {
    if (!plan.on) return [];
    return sortOn.flatMap((o: any) =>
      o.rows.map((row: any, ri: any) => {
        const pts = [];
        if (NO_API) pts.push(point('muted', 'Storefront only: SCAPI is not compared.'));
        else {
          if (!o.scapiId) pts.push(point('info', 'SCAPI · ACS does not offer this sort option.'));
          else if (row.sf && row.api && ok(row.sf) && ok(row.api))
            pts.push(matchText(row.match) ?? point('muted', 'One side has no products.'));
        }
        const attn = /class="warn"/.test(pts.join(''));
        const name =
          ri === 0
            ? `<th scope="rowgroup" rowspan="${o.rows.length}" class="query">${dot('on')}ACS on<div>${esc(o.label ?? o.id)}</div><div class="small"><code>${esc(o.id)}</code>${o.scapiId && o.scapiId !== o.id ? ` · SCAPI <code>${esc(o.scapiId)}</code>` : ''}</div></th>`
            : '';
        return `<tr${attn ? ' class="attn"' : ''}>${name}<th scope="row" class="query">${esc(row.query)}</th><td class="src">${sortList(row.sf, row.hits.sf ?? [], row.hits.api)}</td>${NO_API ? '' : `<td class="src">${o.scapiId ? sortList(row.api, row.hits.api ?? [], row.hits.sf) : '<span class="muted">Not offered</span>'}</td>`}<td class="cmp">${points(pts.filter(Boolean))}</td></tr>`;
      }),
    );
  }
  // ACS off: the native price low to high sort, storefront only; the check is the price order.
  function sortOffRows(): string[] {
    if (!sortOff) return [];
    return sortOff.rows.map((row: any, ri: any) => {
      const pts = [row.res && ok(row.res) ? priceText(row.price, 'up', 'Storefront') : undefined].filter(Boolean);
      const attn = /class="warn"/.test(pts.join(''));
      const name =
        ri === 0
          ? `<th scope="rowgroup" rowspan="${sortOff.rows.length}" class="query">${dot('off')}ACS off · native<div>${esc(sortOff.label ?? sortOff.id)}</div><div class="small"><code>${esc(sortOff.id)}</code></div></th>`
          : '';
      return `<tr${attn ? ' class="attn"' : ''}>${name}<th scope="row" class="query">${esc(row.query)}</th><td class="src">${sortList(row.res, row.hits ?? [], undefined, row.price?.breaks)}</td>${NO_API ? '' : '<td class="src"><span class="muted">Not compared with ACS off</span></td>'}<td class="cmp">${points(pts)}</td></tr>`;
    });
  }
  // Table 2's Comparison summary: every sort and search, in full sentences.
  function sortSummary() {
    const out: string[] = [];
    const sortName = (o: any) => `“${esc(o.label ?? o.id)}”`;
    if (plan.on && NO_API)
      out.push(point('muted', 'This run is storefront only, so the sorts with ACS on are not compared with SCAPI.'));
    else if (plan.on) {
      const queries = plan.on.queries ?? [];
      const same = (m: any) => m && m.shared === m.depth && m.samePos === m.depth;
      const offered = sortOn.filter((o: any) => o.scapiId);
      const allSame = offered.filter((o: any) => o.rows.length && o.rows.every((r: any) => same(r.match)));
      if (allSame.length)
        out.push(
          point(
            'ok',
            `Sorted by ${andList(allSame.map(sortName))} with ACS on, the storefront page and SCAPI with ACS show the same products in the same order in the top ${TOP} on ${allOf(queries.length, queries.length)}: ${quoteAnd(queries)}.`,
          ),
        );
      for (const o of offered.filter((x: any) => !allSame.includes(x))) {
        const empty = o.rows.filter((r: any) => !r.match);
        const bits = o.rows
          .filter((r: any) => r.match)
          .map((r: any) => {
            const m = r.match;
            const at =
              m.samePos === m.shared
                ? m.shared === 1
                  ? 'at the same position'
                  : 'all at the same position'
                : `${m.samePos} of them at the same position`;
            return m.shared
              ? `${m.shared} of the top ${m.depth} products on “${esc(r.query)}”, ${at}`
              : `none of the top ${m.depth} products on “${esc(r.query)}”`;
          });
        // Which side has no products, per search that could not be compared.
        const noneOn = (r: any) =>
          !r.hits.sf?.length && !r.hits.api?.length
            ? 'neither the storefront page nor SCAPI with ACS shows any products'
            : !r.hits.sf?.length
              ? 'the storefront page shows no products'
              : 'SCAPI with ACS returns no products';
        const groups = new Map<string, string[]>();
        for (const r of empty) groups.set(noneOn(r), [...(groups.get(noneOn(r)) ?? []), r.query]);
        const emptyText = [...groups]
          .map(([why, qs]) => `${why} on ${quoteAnd(qs)}, so the order cannot be compared`)
          .join('; ');
        out.push(
          point(
            worstTone(o.rows.map((r: any) => matchTone(r.match) ?? 'muted')),
            `Sorted by ${sortName(o)} with ACS on, ${bits.length ? `the storefront page and SCAPI with ACS share ${bits.join('; ')}.${emptyText ? ` ${capFirst(emptyText)}.` : ''}` : `${emptyText}.`}`,
          ),
        );
      }
      const notOffered = sortOn.filter((o: any) => !o.scapiId);
      if (notOffered.length)
        out.push(
          point(
            'info',
            `SCAPI with ACS does not offer the ${andList(notOffered.map(sortName))} sort option${notOffered.length === 1 ? ', so it is' : 's, so they are'} checked on the storefront page only.`,
          ),
        );
    }
    if (sortOff) {
      const rows = sortOff.rows.filter((r: any) => r.res && ok(r.res) && r.price);
      const name = sortName(sortOff);
      const inOrder = rows.filter((r: any) => r.price.priced >= 2 && !r.price.breaks.length);
      if (inOrder.length)
        out.push(
          point(
            'ok',
            `Sorted by ${name} with ACS off, the storefront page lists the prices in order, low to high, on ${allOf(inOrder.length, rows.length)}: ${quoteAnd(inOrder.map((r: any) => r.query))}.`,
          ),
        );
      for (const r of rows.filter((x: any) => x.price.breaks.length))
        out.push(
          point(
            'warn',
            `Sorted by ${name} with ACS off, the storefront page is not in price order on “${esc(r.query)}”: a lower price follows a higher one at ${r.price.breaks
              .slice(0, 4)
              .map((b: any) => `#${b.pos} (${b.prev.toFixed(2)} → ${b.price.toFixed(2)})`)
              .join(', ')}${r.price.breaks.length > 4 ? ` and ${r.price.breaks.length - 4} more` : ''}.`,
          ),
        );
      const few = rows.filter((r: any) => r.price.priced < 2).map((r: any) => r.query);
      if (few.length)
        out.push(point('muted', `On ${quoteAnd(few)}, the storefront page shows too few prices to check the order.`));
      const unpriced = rows.reduce((n: number, r: any) => n + r.price.unpriced, 0);
      if (unpriced)
        out.push(
          point(
            'muted',
            `${plural(unpriced, 'product')} in the top ${TOP} ${unpriced === 1 ? 'has' : 'have'} no price on the storefront page, so ${unpriced === 1 ? 'it is' : 'they are'} left out of the price order check.`,
          ),
        );
    }
    return out;
  }

  // --- Shared by tables 3 to 5 ------------------------------------------------------

  const label = Object.fromEntries(COLS.map((c) => [c.key, c.short]));
  const fmt = (n: any) => Number(n).toLocaleString('en-US');
  const COUNT_PAIRS = [
    {a: 'on', b: 'off', text: 'Storefront ACS on vs off'},
    {a: 'sem', b: 'lex', text: 'SCAPI · ACS vs SCAPI · Native'},
    {a: 'on', b: 'sem', text: 'Storefront ACS on vs SCAPI · ACS'},
    {a: 'off', b: 'lex', text: 'Storefront ACS off vs SCAPI · Native'},
  ].filter((p) => inCols(p.a, p.b));

  function unavailable(ch: any, row: any, key: any) {
    if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
    const r = row.res[key];
    if (!r) return missingCell();
    if (!ok(r)) return `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
    if (r.redirected && !row.hits[key].length)
      return `<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
    return undefined;
  }

  // --- Table 3: filters (facets) --------------------------------------------------------

  // undefined: the capture has no filter data (an older storefront capture); [] : none shown.
  // Filters the site hides from shoppers (in the page's filter markup but not displayed) are left
  // out of the comparison and listed under the cell.
  // The storefront's default filter (addedRefinements) is left out, and a filter the page shows twice
  // (two filter bars) is kept once, with the most values.
  const facetKey = (f: any) => (f.attributeId === 'cgid' ? 'cgid' : attrKey(f.attributeId));
  function dedupe(fs: any) {
    const m = new Map();
    for (const f of fs) {
      const k = facetKey(f);
      if (!m.has(k) || (f.values?.length ?? 0) > (m.get(k).values?.length ?? 0)) m.set(k, f);
    }
    return [...m.values()];
  }
  const facetsOf = (r: any) =>
    ok(r) && r.refinements ? dedupe(r.refinements.filter((f: any) => !f.hidden && !isDefaultFilter(f))) : undefined;
  const hiddenFacetsOf = (r: any) =>
    ok(r) ? dedupe((r.refinements ?? []).filter((f: any) => f.hidden && !isDefaultFilter(f))) : [];
  const facetName = (f: any) => f.label ?? f.attributeId;
  // Default filters the page showed as a filter group, per result.
  const defaultFacetsOf = (r: any) => (ok(r) ? (r.refinements ?? []).filter(isDefaultFilter) : []);
  function sameFacet(f: any, list: any) {
    return list.find(
      (x: any) => facetKey(x) === facetKey(f) || (f.label && x.label && norm(x.label) === norm(f.label)),
    );
  }
  const OLD_SF = '<span class="muted">Filters are not in this capture; capture again with the current script</span>';

  function facetCell(row: any, key: any) {
    const not = unavailable(base, row, key);
    if (not) return not;
    const fs = facetsOf(row.res[key]);
    if (fs === undefined) return key === 'on' || key === 'off' ? OLD_SF : '<span class="muted">No filter data</span>';
    const hid = hiddenFacetsOf(row.res[key]);
    const dflt = dedupe(defaultFacetsOf(row.res[key]));
    const hidNote =
      (hid.length
        ? `<div class="small muted">Hidden by the site: ${hid.map((f) => `${esc(facetName(f))} (${plural(f.values?.length ?? 0, 'value')})`).join(', ')}</div>`
        : '') +
      (dflt.length
        ? `<div class="small muted">Not compared, the storefront's default filter: ${dflt.map((f) => `${esc(facetName(f))} (<code>${esc(f.attributeId)}</code>)`).join(', ')}</div>`
        : '');
    if (!fs.length)
      return (
        (row.res[key].filtersFound === false
          ? '<span class="muted">No filter panel found on the storefront page</span>'
          : '<span class="muted">No filters</span>') + hidNote
      );
    return `<ul class="plain">${fs
      .map((f) => {
        const vals = f.values ?? [];
        const top = vals
          .slice(0, 3)
          .map(
            (v: any) =>
              `${esc(v.label ?? v.value)}${v.hitCount !== undefined ? ` <span class="muted">${fmt(v.hitCount)}</span>` : ''}`,
          )
          .join(', ');
        return `<li><b>${esc(facetName(f))}</b> <span class="muted">${plural(vals.length, 'value')}</span>${top ? `<div class="small">${top}${vals.length > 3 ? ', …' : ''}</div>` : ''}</li>`;
      })
      .join('')}</ul>${hidNote}`;
  }

  function facetDiff(fa: any, fb: any, p: any) {
    const out = [];
    const onlyA = fa.filter((f: any) => !sameFacet(f, fb));
    const onlyB = fb.filter((f: any) => !sameFacet(f, fa));
    const shared = fa.filter((f: any) => sameFacet(f, fb));
    const valueGaps = shared
      .map((f: any) => [f, sameFacet(f, fb)])
      .filter(([x, y]: any) => (x.values?.length ?? 0) !== (y.values?.length ?? 0))
      .map(([x, y]: any) => `${esc(facetName(x))} ${x.values?.length ?? 0} vs ${y.values?.length ?? 0}`);
    if (!fa.length && !fb.length) return [point('muted', `${esc(p.text)}: no filters on either.`)];
    if (!onlyA.length && !onlyB.length && !valueGaps.length)
      return [
        point('ok', `${esc(p.text)}: the same ${plural(shared.length, 'filter')} with the same number of values.`),
      ];
    const bits = [];
    if (onlyA.length)
      bits.push(`only ${esc(label[p.a])}: <b>${onlyA.map((f: any) => esc(facetName(f))).join(', ')}</b>`);
    if (onlyB.length)
      bits.push(`only ${esc(label[p.b])}: <b>${onlyB.map((f: any) => esc(facetName(f))).join(', ')}</b>`);
    if (valueGaps.length) bits.push(`values ${valueGaps.join('; ')}`);
    out.push(point(onlyA.length || onlyB.length ? 'info' : 'ok', `${esc(p.text)}: ${bits.join('; ')}.`));
    return out;
  }

  function facetCompare(row: any) {
    const out = [];
    for (const p of COUNT_PAIRS) {
      if (pending(base, p.a) || pending(base, p.b)) {
        if (p.a === 'on' && p.b === 'off') out.push(point('muted', 'ACS off is not captured yet.'));
        continue;
      }
      const fa = facetsOf(row.res[p.a]);
      const fb = facetsOf(row.res[p.b]);
      if (!fa || !fb) continue;
      out.push(...facetDiff(fa, fb, p));
    }
    if (!out.length && ['on', 'off'].some((k) => ok(row.res[k]) && !row.res[k].refinements))
      out.push(point('muted', 'Capture the storefront again to compare filters.'));
    return points(out);
  }

  function facetSummary() {
    const all = (key: any) => {
      const m = new Map();
      for (const r of sampleRows)
        for (const f of facetsOf(r.res[key]) ?? []) {
          const k = facetKey(f);
          const e = m.get(k) ?? {f, n: 0};
          e.n++;
          m.set(k, e);
        }
      return m;
    };
    const sets: Record<string, any> = Object.fromEntries(
      COLS.map((c) => [c.key, pending(base, c.key) ? undefined : all(c.key)]),
    );
    const hasData = (key: any) => sampleRows.some((r: any) => facetsOf(r.res[key]) !== undefined);
    const cellOf = (key: any) =>
      !sets[key]
        ? '<span class="muted">Not captured yet</span>'
        : !hasData(key)
          ? key === 'on' || key === 'off'
            ? OLD_SF
            : '<span class="muted">No filter data</span>'
          : sets[key].size
            ? `<ul class="plain">${[...sets[key].values()].map((e) => `<li>${esc(facetName(e.f))} <span class="muted">on ${plural(e.n, 'search')}</span></li>`).join('')}</ul>`
            : '<span class="muted">No filters</span>';
    return `<tr class="sum"><th scope="row" class="query">All searches</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp"></td></tr>`;
  }

  // Table 3's Comparison summary: each pair of sources across the sample searches, in full
  // sentences. Storefront vs SCAPI first, then ACS on vs off.
  const SIDE: Record<string, string> = {
    on: 'the storefront page with ACS on',
    off: 'the storefront page with ACS off',
    sem: 'SCAPI with ACS',
    lex: 'SCAPI with native search',
  };
  function facetSummaryPoints() {
    const out: string[] = [];
    const order = ['on|sem', 'off|lex', 'on|off', 'sem|lex'];
    const pairs = [...COUNT_PAIRS].sort((x, y) => order.indexOf(`${x.a}|${x.b}`) - order.indexOf(`${y.a}|${y.b}`));
    if (inCols('on', 'off') && pending(base, 'off')) out.push(point('muted', 'ACS off is not captured yet.'));
    const add = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v]);
    for (const p of pairs) {
      if (pending(base, p.a) || pending(base, p.b)) continue;
      const rows = sampleRows
        .map((r: any) => ({query: r.query, fa: facetsOf(r.res[p.a]), fb: facetsOf(r.res[p.b])}))
        .filter((x: any) => x.fa && x.fb);
      if (!rows.length) continue;
      const sfApi = ['on', 'off'].includes(p.a) && ['sem', 'lex'].includes(p.b);
      const [ctx, wa, wb] = sfApi
        ? [`With ${phaseOf(p.a)}`, 'on the storefront page', 'in SCAPI']
        : p.a === 'on'
          ? ['On the storefront page', 'with ACS on', 'with ACS off']
          : ['In SCAPI', 'with ACS', 'with native search'];
      const only = {a: new Map<string, string[]>(), b: new Map<string, string[]>()};
      const gaps: string[] = [];
      let same = 0;
      for (const x of rows) {
        const oa = x.fa.filter((f: any) => !sameFacet(f, x.fb));
        const ob = x.fb.filter((f: any) => !sameFacet(f, x.fa));
        const g = x.fa
          .map((f: any) => [f, sameFacet(f, x.fb)])
          .filter(([f, y]: any) => y && (f.values?.length ?? 0) !== (y.values?.length ?? 0));
        if (!oa.length && !ob.length && !g.length) same++;
        for (const f of oa) add(only.a, facetName(f), x.query);
        for (const f of ob) add(only.b, facetName(f), x.query);
        if (g.length)
          gaps.push(
            `on “${esc(x.query)}”, ${andList(g.map(([f, y]: any) => `${esc(facetName(f))} (${f.values?.length ?? 0} and ${y.values?.length ?? 0})`))}`,
          );
      }
      if (same)
        out.push(
          point(
            'ok',
            `${capFirst(SIDE[p.a])} and ${SIDE[p.b]} show the same filters, with the same number of values, on ${allOf(same, rows.length)}.`,
          ),
        );
      for (const [side, other, m] of [
        [p.a, p.b, only.a],
        [p.b, p.a, only.b],
      ] as const) {
        // The storefront page can have the filter in its markup but hidden by the site.
        const hiddenOn = (key: string, e: {names: string[]; queries: string[]}) =>
          (key === 'on' || key === 'off') &&
          e.queries.every((q) => {
            const r = sampleRows.find((x: any) => x.query === q);
            const hid = hiddenFacetsOf(r?.res[key]).map(facetName).map(norm);
            return e.names.every((n) => hid.includes(norm(n)));
          });
        // Filters found on the same searches go in one sentence.
        const byQueries = new Map<string, {names: string[]; queries: string[]}>();
        for (const [name, qs] of m) {
          const k = qs.join('\n');
          const e = byQueries.get(k) ?? {names: [], queries: qs};
          e.names.push(name);
          byQueries.set(k, e);
        }
        for (const e of byQueries.values())
          out.push(
            point(
              'info',
              `${hiddenOn(other, e) ? `${capFirst(SIDE[side])} shows the` : `Only ${SIDE[side]} has the`} ${andList(e.names.map((n) => `<b>${esc(n)}</b>`))} filter${e.names.length === 1 ? '' : 's'}, on ${allOf(e.queries.length, rows.length)}${e.queries.length < rows.length ? `: ${quoteList(e.queries)}` : ''}; ${hiddenOn(other, e) ? `${SIDE[other]} has ${e.names.length === 1 ? 'it' : 'them'} too, but the site hides ${e.names.length === 1 ? 'it' : 'them'} from shoppers` : `${SIDE[other]} does not show ${e.names.length === 1 ? 'it' : 'them'}`}.`,
            ),
          );
      }
      if (!gaps.length && same < rows.length)
        out.push(
          point(
            'ok',
            `The filters that both show have the same number of values on ${allOf(rows.length, rows.length)}.`,
          ),
        );
      if (gaps.length)
        out.push(
          point(
            'info',
            `${ctx}, some filters list a different number of values ${wa} and ${wb} (in that order): ${gaps.join('; ')}.`,
          ),
        );
    }
    if (!out.length && sampleRows.some((r: any) => ['on', 'off'].some((k) => ok(r.res[k]) && !r.res[k].refinements)))
      out.push(point('muted', 'Capture the storefront again to compare filters.'));
    return out;
  }

  // --- Table 4: variants, API vs storefront (prices are in table 1) ---------------------

  // Each storefront phase is compared with the API answering with the same engine.
  const HYD = [
    {sf: 'on', api: 'sem', text: 'ACS on: storefront vs SCAPI · ACS'},
    {sf: 'off', api: 'lex', text: 'ACS off: storefront vs SCAPI · Native'},
  ].filter((h) => inCols(h.sf, h.api));
  const strip = (id: any) => String(id ?? '').replace(/^[A-Z]+-/, '');
  const urlId = (u: any) => {
    try {
      const url = new URL(u);
      return url.searchParams.get('pid') ?? url.pathname.match(/-([A-Za-z0-9_]+)\.html$/)?.[1] ?? undefined;
    } catch {
      return undefined;
    }
  };
  const money = (n: any) => (typeof n === 'number' ? n.toFixed(2) : '–');

  // Pairs every API product with the storefront tile for the same product on the same search.
  function matchHits(sfHits: any, apiHits: any) {
    return apiHits.map((api: any) => {
      let sf = sfHits.find((h: any) => h.productId === api.productId);
      let how = sf && 'id';
      if (!sf) {
        sf = sfHits.find((h: any) => h.productId === strip(api.productId));
        how = sf && 'master';
      }
      if (!sf && api.representedProductId) {
        sf = sfHits.find((h: any) => same(h, {productId: api.representedProductId}));
        how = sf && 'represented';
      }
      if (!sf && norm(api.productName)) {
        sf = sfHits.find((h: any) => norm(h.productName) === norm(api.productName));
        how = sf && 'name';
      }
      return {api, sf, how};
    });
  }
  const pairOf = (row: any, h: any) => {
    const s = hitsOf(row.res[h.sf]);
    const a = hitsOf(row.res[h.api]);
    return s && a && !pending(base, h.sf) && !pending(base, h.api) ? matchHits(s, a) : undefined;
  };

  function detailCell(row: any, key: any, mode: any) {
    const not = unavailable(base, row, key);
    if (not) return not;
    const hits = row.hits[key];
    if (!hits.length) return '<span class="zero">No products</span>';
    const sf = key === 'on' || key === 'off';
    const li = (h: any) => {
      const name = `<span>${esc(h.productName ?? h.productId)}</span>`;
      if (mode === 'price') {
        const p = sf
          ? `${h.priceMax !== undefined ? `${money(h.price)}–${money(h.priceMax)}` : money(h.price)}${h.listPrice !== undefined ? ` <s>${money(h.listPrice)}</s>` : ''}`
          : money(h.price);
        return `<li><span class="price">${p}</span>${name}${sf && h.available === false ? ' <span class="tag warn">Out of stock</span>' : ''}</li>`;
      }
      const link = sf ? urlId(h.url) : undefined;
      const detail = sf
        ? [
            link && link !== h.productId && `links to ${esc(link)}`,
            h.swatches && plural(h.swatches, 'swatch'),
            ...(h.badges ?? []).map(esc),
            h.available === false && 'out of stock',
          ]
        : [
            h.hitType && esc(h.hitType.replace(/_/g, ' ')),
            h.representedProductId &&
              h.representedProductId !== h.productId &&
              `represents <code>${esc(h.representedProductId)}</code>`,
          ];
      const extra = detail.filter(Boolean).join(' · ');
      return `<li>${name}<div class="small"><code>${esc(h.productId)}</code>${extra ? ` · ${extra}` : ''}</div></li>`;
    };
    return `<ol>${hits.slice(0, SHOW).map(li).join('')}</ol>${hits.length > SHOW ? `<details><summary>Show ${Math.min(TOP, hits.length) - SHOW} more</summary><ol start="${SHOW + 1}">${hits.slice(SHOW, TOP).map(li).join('')}</ol></details>` : ''}`;
  }

  function variantPoints(h: any, m: any) {
    const out: any[] = [];
    const found = m.filter((x: any) => x.sf);
    if (!m.length) return out;
    out.push(
      point(
        found.length === m.length ? 'ok' : found.length ? 'info' : 'warn',
        `${esc(h.text)}: <b>${found.length} of ${m.length}</b> SCAPI products are on the storefront page.`,
      ),
    );
    const master = found.filter((x: any) => x.how === 'master');
    if (master.length)
      out.push(
        point(
          'info',
          `${plural(master.length, 'product')} returned by SCAPI as a variation group shown as the master tile (<code>${esc(master[0].api.productId)}</code> → <code>${esc(master[0].sf.productId)}</code>).`,
        ),
      );
    const variant = found.filter(
      (x: any) =>
        x.api.representedProductId &&
        strip(x.api.representedProductId) !== strip(x.api.productId) &&
        x.sf.productId !== x.api.representedProductId,
    );
    if (variant.length)
      out.push(
        point(
          'info',
          `${plural(variant.length, 'product')} where SCAPI points at a variant the tile does not show (${variant
            .slice(0, 2)
            .map(
              (x: any) => `<code>${esc(x.api.representedProductId)}</code> → tile <code>${esc(x.sf.productId)}</code>`,
            )
            .join(', ')}).`,
        ),
      );
    const byName = found.filter((x: any) => x.how === 'name');
    if (byName.length)
      out.push(
        point(
          'warn',
          `${plural(byName.length, 'product')} matched by name only, under another ID (${byName
            .slice(0, 2)
            .map((x: any) => `<code>${esc(x.api.productId)}</code> ↔ <code>${esc(x.sf.productId)}</code>`)
            .join(', ')}).`,
        ),
      );
    const links = found.filter((x: any) => urlId(x.sf.url) && urlId(x.sf.url) !== x.sf.productId);
    if (links.length)
      out.push(point('info', `${plural(links.length, 'tile')} link to another product ID than the tile's own.`));
    const types: Record<string, number> = {};
    for (const x of m)
      if (x.api.hitType && x.api.hitType !== 'product') types[x.api.hitType] = (types[x.api.hitType] ?? 0) + 1;
    const t = Object.entries(types).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}${n === 1 ? '' : 's'}`);
    if (t.length) out.push(point('muted', `SCAPI hit types besides plain products: ${t.join(', ')}.`));
    return out;
  }

  function hydCompare(row: any, fn: any) {
    const out = [];
    for (const h of HYD) {
      if (pending(base, h.sf) || pending(base, h.api)) {
        if (h.sf === 'off') out.push(point('muted', 'ACS off is not captured yet.'));
        continue;
      }
      const m = pairOf(row, h);
      if (m) out.push(...fn(h, m));
    }
    return points(out);
  }

  // Table 4's Comparison summary: each storefront phase against SCAPI on the same engine, across
  // the sample searches, in full sentences.
  function hydSummaryPoints() {
    const out: string[] = [];
    const ex = (xs: any[], f: (x: any) => string) => ` (for example ${xs.slice(0, 2).map(f).join(', ')})`;
    for (const h of HYD) {
      if (pending(base, h.sf) || pending(base, h.api)) {
        if (h.sf === 'off') out.push(point('muted', 'ACS off is not captured yet.'));
        continue;
      }
      const byRow = sampleRows
        .map((r: any) => ({query: r.query, m: pairOf(r, h) ?? []}))
        .filter((x: any) => x.m.length);
      const all = byRow.flatMap((x: any) => x.m);
      if (!all.length) continue;
      const found = all.filter((x: any) => x.sf);
      const phase = phaseOf(h.sf);
      const api = SIDE[h.api];
      const where = (pred: (x: any) => boolean) => byRow.filter((x: any) => x.m.some(pred)).map((x: any) => x.query);
      const searches = allOf(byRow.length, byRow.length);
      if (found.length === all.length)
        out.push(
          point(
            'ok',
            `With ${phase}, all ${all.length} products that ${api} returns on ${searches} are on the storefront page as well.`,
          ),
        );
      else
        out.push(
          point(
            found.length ? 'info' : 'warn',
            `With ${phase}, ${found.length} of the ${all.length} products that ${api} returns on ${searches} are on the storefront page as well; the ${plural(all.length - found.length, 'product')} not found ${all.length - found.length === 1 ? 'is' : 'are'} on ${quoteAnd(where((x) => !x.sf))}.`,
          ),
        );
      const master = found.filter((x: any) => x.how === 'master');
      if (master.length)
        out.push(
          point(
            'ok',
            `${master.length} of them come${master.length === 1 ? 's' : ''} from SCAPI as a variation group, and the storefront page shows ${master.length === 1 ? 'it' : 'each'} as the tile of the master product, which is the same product${ex(master, (x) => `<code>${esc(x.api.productId)}</code> → <code>${esc(x.sf.productId)}</code>`)}.`,
          ),
        );
      const isVariant = (x: any) =>
        x.sf &&
        x.api.representedProductId &&
        strip(x.api.representedProductId) !== strip(x.api.productId) &&
        x.sf.productId !== x.api.representedProductId;
      const variant = found.filter(isVariant);
      if (variant.length)
        out.push(
          point(
            'info',
            `On ${quoteAnd(where(isVariant))}, ${plural(variant.length, 'product')} from SCAPI name${variant.length === 1 ? 's' : ''} a variant that the tile on the storefront page does not show; the tile shows another variant or the master product${ex(variant, (x) => `<code>${esc(x.api.representedProductId)}</code> → tile <code>${esc(x.sf.productId)}</code>`)}.`,
          ),
        );
      const isName = (x: any) => x.sf && x.how === 'name';
      const byName = found.filter(isName);
      if (byName.length)
        out.push(
          point(
            'warn',
            `On ${quoteAnd(where(isName))}, ${plural(byName.length, 'product')} match${byName.length === 1 ? 'es' : ''} a tile on the storefront page only by name, under another product ID${ex(byName, (x) => `<code>${esc(x.api.productId)}</code> ↔ <code>${esc(x.sf.productId)}</code>`)}.`,
          ),
        );
      const isLink = (x: any) => x.sf && urlId(x.sf.url) && urlId(x.sf.url) !== x.sf.productId;
      const links = found.filter(isLink);
      if (links.length)
        out.push(
          point(
            'info',
            `On ${quoteAnd(where(isLink))}, ${plural(links.length, 'tile')} on the storefront page link${links.length === 1 ? 's' : ''} to another product ID than the tile's own.`,
          ),
        );
      const types: Record<string, number> = {};
      for (const x of all)
        if (x.api.hitType && x.api.hitType !== 'product') types[x.api.hitType] = (types[x.api.hitType] ?? 0) + 1;
      const t = Object.entries(types).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}${n === 1 ? '' : 's'}`);
      if (t.length) out.push(point('muted', `Besides plain products, ${api} returns ${andList(t)} on these searches.`));
    }
    return out;
  }

  function hydSummary() {
    const cellOf = (key: any) => {
      if (pending(base, key)) return '<span class="muted">Not captured yet</span>';
      const hs = sampleRows.flatMap((r: any) => r.hits[key] ?? []);
      if (key === 'on' || key === 'off') {
        const sw = hs.filter((x: any) => x.swatches).length;
        const oos = hs.filter((x: any) => x.available === false).length;
        return `<div>${plural(hs.length, 'tile')}</div>${sw ? `<div class="small">${sw} with swatches</div>` : ''}${oos ? `<div class="small">${oos} out of stock</div>` : ''}`;
      }
      const types: Record<string, number> = {};
      for (const x of hs) types[x.hitType ?? 'unknown'] = (types[x.hitType ?? 'unknown'] ?? 0) + 1;
      return `<div>${plural(hs.length, 'product')}</div>${Object.entries(types)
        .map(([k, n]) => `<div class="small">${n} ${esc(k.replace(/_/g, ' '))}</div>`)
        .join('')}`;
    };
    return `<tr class="sum"><th scope="row" class="query">All searches</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp"></td></tr>`;
  }

  const rowsOf = (cellFn: any, cmpFn: any): string[] =>
    sampleRows.map(
      (row: any) =>
        `<tr${/class="(warn|info)"/.test(cmpFn(row)) ? ' class="attn"' : ''}><th scope="row" class="query">${esc(row.query)}</th>${COLS.map((c) => `<td class="src">${cellFn(row, c.key)}</td>`).join('')}<td class="cmp">${cmpFn(row)}</td></tr>`,
    );
  const sfFilters = ['on', 'off'].some((k) => base.caps[k]?.results.some((r: any) => r.refinements !== undefined));

  // --- Problems identified ------------------------------------------------------
  // Plain-language findings for the merchant, built from the same comparisons as the tables: what
  // shoppers would notice, how many searches it affects, and what to check. Each links to its table.
  // `level`: high (shoppers get no or wrong results), medium (shoppers see a difference), info.
  const isZero = (r: any, key: any) => ok(r.res[key]) && r.hits[key]?.length === 0 && !r.res[key].redirected;
  const hasHits = (r: any, key: any) => (r.hits[key]?.length ?? 0) > 0;
  function actionItems() {
    const items: any[] = [];
    const add = (level: any, title: any, detail: any, next: any, link: any) =>
      items.push({level, title, detail, next, link});
    // The same problem found more than once (one filter after another, ACS on and ACS off) is
    // one box: one entry keeps its own title; more get a combined title and a list.
    const addMany = (level: any, entries: any[], many: (n: number) => string, next: any, link: any) => {
      const step = (n: number) => (typeof next === 'function' ? next(n) : next);
      if (entries.length === 1) add(level, entries[0].title, entries[0].detail, step(1), link);
      else if (entries.length > 1)
        add(
          level,
          many(entries.length),
          `<ul class="dup">${entries.map((e) => `<li><b>${e.title}</b>: ${e.detail}</li>`).join('')}</ul>`,
          step(entries.length),
          link,
        );
    };
    const rows = base.rows;
    const have = (k: any) => !pending(base, k);

    if (have('on') && have('off')) {
      // A nonsense query (every word without a vowel, or with a letter three times in a row) is a
      // no-result control: no results without ACS is expected, so it is reported for information.
      const nonsense = isNonsense;
      const lostAll = rows.filter((r: any) => hasHits(r, 'on') && isZero(r, 'off'));
      const control = lostAll.filter((r: any) => nonsense(r.query));
      const lostOff = lostAll.filter((r: any) => !nonsense(r.query));
      if (control.length)
        add(
          'info',
          `${plural(control.length, 'nonsense search')} ${control.length === 1 ? 'finds' : 'find'} nothing without ACS, as expected`,
          `${quoteList(control.map((r: any) => r.query))} ${control.length === 1 ? 'looks' : 'look'} like a no-result control: with ACS off the storefront page says no results, as it should. With ACS on ${control.length === 1 ? 'it returns' : 'they return'} ${control.map((r: any) => fmtN(r.res.on.total ?? r.hits.on.length)).join(', ')} products.`,
          'Nothing to fix without ACS. If shoppers should see no results for nonsense, review in the ACS search dashboard why ACS returns products for it.',
          'results',
        );
      if (lostOff.length)
        add(
          'high',
          `${plural(lostOff.length, 'search')} ${lostOff.length === 1 ? 'finds' : 'find'} nothing on the storefront without ACS`,
          `With ACS on these return products; with ACS off the storefront page says no results: ${quoteList(lostOff.map((r: any) => r.query))}.`,
          'Keep ACS on for these searches, or add synonyms or search redirects for them before switching ACS off.',
          'results',
        );
      const lostOn = rows.filter((r: any) => hasHits(r, 'off') && isZero(r, 'on'));
      if (lostOn.length)
        add(
          'high',
          `${plural(lostOn.length, 'search')} ${lostOn.length === 1 ? 'finds' : 'find'} nothing on the storefront with ACS`,
          `With ACS off these return products; with ACS on the storefront page says no results: ${quoteList(lostOn.map((r: any) => r.query))}.`,
          'Review these searches in the ACS search dashboard; they may need synonyms or product data that ACS reads.',
          'results',
        );
      const fewer = rows.filter((r: any) => {
        const a = r.res.on?.total;
        const b = r.res.off?.total;
        return ok(r.res.on) && ok(r.res.off) && a && b && b >= 20 && b >= 3 * a;
      });
      if (fewer.length)
        add(
          'medium',
          `${plural(fewer.length, 'search')} ${fewer.length === 1 ? 'shows' : 'show'} far fewer products with ACS`,
          `For example ${quoteList(
            fewer.map((r: any) => `${r.query} (${fmt(r.res.on.total)} vs ${fmt(r.res.off.total)})`),
            4,
          )}.`,
          'Check that the products shoppers expect for these searches are still found with ACS on.',
          'results',
        );
    }
    const zeroSf = rows.filter(
      (r: any) => ['on', 'off'].filter(have).every((k) => isZero(r, k)) && ['sem', 'lex'].some((k) => hasHits(r, k)),
    );
    if (zeroSf.length)
      add(
        'medium',
        `${plural(zeroSf.length, 'search')} ${zeroSf.length === 1 ? 'finds' : 'find'} nothing on the storefront but products in SCAPI`,
        `${quoteList(zeroSf.map((r: any) => r.query))}. The storefront may filter or redirect these searches.`,
        'Check the storefront search settings for these searches (search redirects, default filters).',
        'results',
      );
    const redirected = rows.filter((r: any) => ['on', 'off'].some((k) => r.res[k]?.redirected));
    if (redirected.length)
      add(
        'info',
        redirected.length === 1
          ? 'A search goes to another page instead of search results'
          : `${redirected.length} searches go to another page instead of search results`,
        redirected
          .map((r: any) => `“${esc(r.query)}” goes to <code>${esc(pathOf((r.res.on ?? r.res.off).finalUrl))}</code>`)
          .join('; ') + '.',
        'Confirm each redirect is intended; shoppers who type this see no product list.',
        'results',
      );

    // Sorts (table 2): the native price sort with ACS off, and SCAPI · ACS returning another order
    // than the page with ACS on.
    const offBad = (sortOff?.rows ?? []).filter((r: any) => r.price?.breaks.length).map((r: any) => r.query);
    if (offBad.length)
      add(
        'high',
        'Native price sort is not in price order (storefront with ACS off)',
        `${esc(sortOff.label ?? sortOff.id)} out of order on ${quoteList(offBad)}.`,
        'Shoppers who sort by price with native search see products out of order. Check the sort rule and the price books.',
        'sorting',
      );
    if (!NO_API) {
      const differ = sortOn.flatMap((o: any) =>
        o.scapiId
          ? o.rows.filter((r: any) => matchTone(r.match) === 'warn').map((r: any) => `${o.label ?? o.id}: ${r.query}`)
          : [],
      );
      if (differ.length)
        add(
          'medium',
          'SCAPI with ACS returns another order than the storefront',
          `Same sort option, different order: ${quoteList(differ, 4)}.`,
          'Compare the search settings the storefront page applies (step 7a, the notice under the heading) with the API request; a filter or a page setting can change the order.',
          'sorting',
        );
      const missingOpt = sortOn.filter((o: any) => !o.scapiId).map((o: any) => o.label ?? o.id);
      if (missingOpt.length)
        add(
          'info',
          'The storefront offers sort options SCAPI with ACS does not',
          `${quoteList(missingOpt)}.`,
          'Apps and headless clients that use SCAPI cannot offer these options; check whether that matters.',
          'sorting',
        );
    }
    const opts = (k: any): any => (base.caps[k] ? optionsOf(base.caps[k]) : undefined);
    if (opts('on') && opts('off')) {
      const changed = [...opts('off').keys()].some((id) => !opts('on').has(id)) || opts('off').size !== opts('on').size;
      if (!changed)
        add(
          'medium',
          'With ACS off the storefront still offers the ACS sort options',
          'The sort menu did not change after ACS was switched off.',
          'Wait a few minutes after switching ACS off, then capture ACS off again.',
          'sorting',
        );
    }

    // Filters: default filters, filters only one phase offers, filters the site hides.
    for (const key of ['on', 'off'].filter(have)) {
      const rs = base.caps[key].results.filter((r: any) => r.searchParams);
      const n = new Map();
      for (const r of rs) for (const f of r.searchParams.addedRefinements ?? []) n.set(f, (n.get(f) ?? 0) + 1);
      if (key === 'off' && have('on')) continue; // reported once, from the ACS on phase, unless only off exists
      if (n.size)
        add(
          'info',
          'The storefront applies a filter to every search by default',
          `${[...n].map(([f, k]) => `<code>${esc(f)}</code> on ${k} of ${plural(rs.length, 'search')}`).join(', ')}. Products it excludes never show in search results, with ACS on or off.`,
          `Confirm this default is intended.${NO_API ? '' : ' Comparisons with SCAPI should use the same filter.'}`,
          'facets',
        );
    }
    if (have('on') && have('off')) {
      const only = (a: any, b: any) => {
        const m = new Map();
        for (const r of rows) {
          const fa = facetsOf(r.res[a]);
          const fb = facetsOf(r.res[b]);
          if (!fa || !fb || !hasHits(r, a) || !hasHits(r, b)) continue;
          for (const f of fa.filter((x) => !fb.some((y) => facetKey(y) === facetKey(x)))) {
            const vals = [
              ...new Set(
                (f.values ?? [])
                  .map((v: any) => String(v.label ?? v.value ?? '').replace(/\s*\(?\d+\)?$/, ''))
                  .filter(Boolean),
              ),
            ].slice(0, 3);
            const name = vals.length ? `${facetName(f)}: ${vals.join(', ')}` : facetName(f);
            const e = m.get(name) ?? {qs: [], f};
            e.qs.push(r.query);
            m.set(name, e);
          }
        }
        return m;
      };
      addMany(
        'medium',
        [...only('off', 'on')].map(([name, {qs}]) => ({
          title: `The “${esc(name)}” filter is missing with ACS on`,
          detail: `Shoppers see it with ACS off but not with ACS on, on ${plural(qs.length, 'search')}: ${quoteList(qs, 4)}.`,
        })),
        (n) => `${n} filters are missing with ACS on`,
        (n: number) =>
          n === 1
            ? 'Check that this filter is set up as a search refinement ACS returns, and that its values have products.'
            : 'Check that these filters are set up as search refinements ACS returns, and that their values have products.',
        'facets',
      );
      addMany(
        'info',
        [...only('on', 'off')].map(([name, {qs}]) => ({
          title: `The “${esc(name)}” filter shows only with ACS on`,
          detail: `On ${plural(qs.length, 'search')}: ${quoteList(qs, 4)}.`,
        })),
        (n) => `${n} filters show only with ACS on`,
        (n: number) =>
          `Nothing to fix if this is intended; shoppers lose ${n === 1 ? 'this filter' : 'these filters'} when ACS is off.`,
        'facets',
      );
    }
    // A filter hidden in both phases is one entry, with the phases it is hidden in.
    const hidden = new Map<string, {keys: string[]; qs: Set<string>}>();
    for (const key of ['on', 'off'].filter(have))
      for (const r of rows)
        for (const f of hiddenFacetsOf(r.res[key])) {
          const e = hidden.get(facetName(f)) ?? {keys: [], qs: new Set()};
          if (!e.keys.includes(key)) e.keys.push(key);
          e.qs.add(r.query);
          hidden.set(facetName(f), e);
        }
    addMany(
      'info',
      [...hidden].map(([name, {keys, qs}]) => ({
        title: `The storefront page has a “${esc(name)}” filter it does not show (${keys.map((k) => esc(label[k])).join(', ')})`,
        detail: `It is in the storefront page on ${plural(qs.size, 'search')} but hidden from shoppers, for example ${quoteList([...qs], 3)}.`,
      })),
      (n) => `The storefront page has ${n} filters it does not show`,
      (n: number) => `Check whether the storefront template should show ${n === 1 ? 'this filter' : 'these filters'}.`,
      'facets',
    );

    if (availability && availability.orderableOnly !== undefined) {
      const flag = availability.orderableOnly ? 'with' : 'without';
      const m = availability.matches;
      add(
        'info',
        `Like-for-like SCAPI captures for this site are ${flag} orderable_only`,
        `SCAPI totals ${flag} <code>orderable_only=true</code> match the storefront totals on <b>${m[flag]} of ${m.of}</b> searches, against ${m[availability.orderableOnly ? 'without' : 'with']} the other way${availability.refine?.length ? ` (both with ${availability.refine.map((x: any) => `<code>${esc(x)}</code>`).join(', ')}, the storefront's default filter)` : ''}.`,
        availability.orderableOnly
          ? 'Capture SCAPI with --refine orderable_only=true when comparing it with the storefront.'
          : 'Capture SCAPI without --refine orderable_only=true when comparing it with the storefront; adding it hides products shoppers see.',
        'results',
      );
      for (const key of ['sem', 'lex'].filter(have)) {
        const has = (base.caps[key].request?.refine ?? []).some((f: any) =>
          String(f).startsWith('orderable_only=true'),
        );
        if (has !== availability.orderableOnly)
          add(
            'medium',
            `${esc(label[key])} was captured ${has ? 'with' : 'without'} orderable_only, unlike the storefront`,
            'Its results and totals can differ from the storefront for that reason alone.',
            `Capture it again ${availability.orderableOnly ? 'with' : 'without'} --refine orderable_only=true.`,
            'results',
          );
      }
    }
    if (staleCaps)
      add(
        'medium',
        'The captures in this report are from different days',
        `They were taken on ${days.join(', ')}. The site may have changed in between (filters, prices, the ACS setup), so differences between columns can come from the date alone.`,
        'Run both phases again in one run, so every column is from the same day.',
        'results',
      );

    // Prices: the first 10 tiles of each search against SCAPI on the same engine (table 1).
    // ACS on and ACS off with the same price problem are one box.
    const diffs: any[] = [];
    const noPrices: any[] = [];
    for (const h of HYD) {
      if (pending(base, h.sf) || pending(base, h.api)) continue;
      const per = base.rows.map((r: any) => priceTop(r, h)).filter(Boolean);
      const diff = per.flatMap((p: any) => p.diff);
      const noPrice = per.flatMap((p: any) => p.noPage);
      const phase = h.sf === 'on' ? 'ACS on' : 'ACS off';
      if (diff.length)
        diffs.push({
          title: `${plural(diff.length, 'product')} ${diff.length === 1 ? 'shows' : 'show'} a different price on the storefront page than SCAPI returns (${phase}, top ${TOP})`,
          detail: `For example ${diff
            .slice(0, 3)
            .map(
              (x: any) =>
                `${esc(x.sf.productName ?? x.sf.productId)}: page ${money(x.sf.price)}, SCAPI ${money(x.api.price)}`,
            )
            .join('; ')}.`,
        });
      if (noPrice.length)
        noPrices.push({
          title: `${plural(noPrice.length, 'product')} ${noPrice.length === 1 ? 'shows' : 'show'} no price on the storefront page (${phase}, top ${TOP})`,
          detail: `For example ${noPrice
            .slice(0, 3)
            .map((x: any) => esc(x.sf.productName ?? x.sf.productId))
            .join('; ')}.`,
        });
    }
    addMany(
      'medium',
      diffs,
      () =>
        `Products show a different price on the storefront page than SCAPI returns (ACS on and ACS off, top ${TOP})`,
      'Usually a case pack, a variant, or a promotion price on the tile; check the price books and the tile template.',
      'results',
    );
    addMany(
      'medium',
      noPrices,
      () => `Products show no price on the storefront page (ACS on and ACS off, top ${TOP})`,
      'Check the price books assigned to the site and the products without a price.',
      'results',
    );
    // Any other box with the same level and title as an earlier one joins it.
    const merged: any[] = [];
    for (const it of items) {
      const same = merged.find((m) => m.level === it.level && m.title === it.title);
      if (!same) merged.push(it);
      else if (!same.detail.includes(it.detail)) same.detail += ` ${it.detail}`;
    }
    const rank: Record<string, number> = {high: 0, medium: 1, info: 2};
    return merged.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  const actions = actionItems();
  const LEVEL: Record<string, string> = {high: 'Fix first', medium: 'Look into', info: 'Good to know'};
  const count = (lvl: any) => actions.filter((a) => a.level === lvl).length;
  // The problems box at the top: the count row opens and closes the list in place.
  const actionList = actions.length
    ? `<p class="hint">Found by comparing the searches below, most important first. Each problem says what shoppers would notice and what to check; the link opens the table with the details.</p>
<ol class="act">${actions
        .map(
          (a) =>
            `<li class="${a.level}"><span class="lvl">${LEVEL[a.level]}</span><div><b>${a.title}</b><div>${a.detail}</div><div class="next">Next step: ${esc(a.next)}</div></div></li>`,
        )
        .join('')}</ol>`
    : '<p class="hint">No problems were identified.</p>';
  const problemBox = `<div class="probox${count('high') ? ' high' : count('medium') ? ' medium' : ''}"><details id="actions"><summary><span class="pnum">${actions.length}</span><span class="ptext"><b>${actions.length === 1 ? 'problem' : 'problems'} identified</b><span class="small">${
    ['high', 'medium', 'info']
      .filter(count)
      .map((l) => `${count(l)} ${LEVEL[l].toLowerCase()}`)
      .join(' · ') || 'nothing to look into'
  }</span></span><span class="go"><span class="see">See the list ↓</span><span class="hide">Hide the list ↑</span></span></summary><div class="plist">${actionList}</div></details></div>`;
  // --- Page -----------------------------------------------------------------------

  const anyCap: any = Object.values(base.caps).find(Boolean);
  const sfCap = base.caps.on ?? base.caps.off;
  const apiCap = base.caps.sem ?? base.caps.lex;
  const siteId = apiCap?.request?.siteId ?? '';
  const title = options.title ?? `${siteId ? `${siteId} ` : ''}storefront search: Agentic Commerce Search on vs off`;
  const captured = checks
    .flatMap((ch) => Object.values(ch.caps).filter(Boolean))
    .map((c: any) => c.capturedAt)
    .filter(Boolean)
    .sort();
  const when = captured.length
    ? `${captured[0].slice(0, 16).replace('T', ' ')} – ${captured.at(-1).slice(0, 16).replace('T', ' ')} UTC`
    : '';
  const missing = COLS.filter((c) => checks.every((ch) => pending(ch, c.key)));
  // Notes on how the searches were run, grouped so each finding is listed once: by filter for the
  // storefront and SCAPI, by search for categories and redirects, with the columns it applies to.
  const NOTE_COL: Record<string, string> = {on: 'ACS on', off: 'ACS off', sem: 'SCAPI · ACS', lex: 'SCAPI · Native'};
  const coverage = (keys: string[], hit: Record<string, number>, of: Record<string, number>) =>
    keys.every((k) => hit[k] === of[k])
      ? `every search (${keys.map((k) => NOTE_COL[k]).join(', ')})`
      : keys.map((k) => `${NOTE_COL[k]} ${hit[k] ?? 0} of ${of[k]}`).join(', ');
  // A filter in plain words: attr=value (values separated by |) as "only products whose attr is value".
  const explainFilter = (f: string) => {
    const [attr, ...rest] = f.split('=');
    const vs = rest
      .join('=')
      .split('|')
      .filter(Boolean)
      .map((v) => `<code>${esc(v)}</code>`)
      .join(' or ');
    return `only products whose <code>${esc(attr)}</code> attribute is ${vs || 'set'} are shown`;
  };
  // Refinements the storefront's server applied that the search URL does not carry (read from the
  // "more results" and sort menu URLs the page builds); the API captures do not add them.
  const appliedNotes = (() => {
    const of: Record<string, number> = {};
    const by = new Map<string, Record<string, number>>();
    for (const key of ['on', 'off']) {
      const rs = (base.caps[key]?.results ?? []).filter((r: any) => r.searchParams);
      if (!rs.length) continue;
      of[key] = rs.length;
      for (const r of rs)
        for (const f of r.searchParams.addedRefinements ?? []) {
          const m = by.get(f) ?? {};
          m[key] = (m[key] ?? 0) + 1;
          by.set(f, m);
        }
    }
    return [...by].map(
      ([f, m]) =>
        `<code>${esc(f)}</code> on ${coverage(
          Object.keys(of).filter((k) => m[k]),
          m,
          of,
        )}: ${explainFilter(f)}`,
    );
  })();
  // Searches the storefront served as a category (a cgid the server added, a category breadcrumb or
  // banner) or redirected elsewhere; one entry per search and outcome, with the phases it happened in.
  const categoryNotes = (() => {
    const by = new Map<string, string[]>();
    for (const key of ['on', 'off'])
      for (const r of (base.caps[key]?.results ?? []).filter((x: any) =>
        storefrontServedAsCategory(x.categorySearch),
      )) {
        const c = r.categorySearch;
        let what = c.breadcrumb ? `category page (${esc(c.breadcrumb.join(' > '))})` : 'category page';
        if (c.cgid) what = `category <code>${esc(c.cgid)}</code>`;
        else if (c.signs.includes('redirected')) {
          try {
            what = `redirected to <code>${esc(new URL(r.finalUrl).pathname)}</code>`;
          } catch {
            what = 'redirected';
          }
        }
        const k = `<b>${esc(r.query)}</b> → ${what}`;
        by.set(k, [...(by.get(k) ?? []), key]);
      }
    return [...by].map(([k, keys]) => `${k} (${keys.length === 2 ? 'ACS on and off' : `${NOTE_COL[keys[0]]} only`})`);
  })();
  // Filters or query changes the Shopper Search API reports it applied on its own: refinements in
  // selectedRefinements the capture did not send, and the query processors in processedQuery.
  // Grouped by what was applied; the searches are named only when it is not every search.
  const apiAppliedNotes = (() => {
    const of: Record<string, number> = {};
    const by = new Map<string, Record<string, string[]>>();
    for (const key of ['sem', 'lex']) {
      const cap = base.caps[key];
      if (!cap) continue;
      of[key] = (cap.results ?? []).length;
      const sent = new Set((cap.request?.refine ?? []).map((f: any) => String(f).split('=')[0]));
      for (const r of cap.results ?? []) {
        const own = Object.entries(r.selectedRefinements ?? {}).filter(([k]) => !sent.has(k));
        const procs = r.processedQuery?.appliedProcessors ?? [];
        const bits = [
          ...own.map(([k, v]) => `<code>${esc(`${k}=${v}`)}</code>`),
          ...procs.map(
            (p: any) => esc(p.processorName ?? 'query processor') + (p.result ? ` → "${esc(p.result)}"` : ''),
          ),
        ];
        for (const bit of bits) {
          const m = by.get(bit) ?? {};
          m[key] = [...(m[key] ?? []), String(r.query)];
          by.set(bit, m);
        }
      }
    }
    return [...by].map(([bit, m]) => {
      const keys = Object.keys(of).filter((k) => m[k]);
      const hit = Object.fromEntries(keys.map((k) => [k, m[k].length]));
      const queries = [...new Set(keys.flatMap((k) => m[k]))];
      if (keys.every((k) => hit[k] === of[k])) return `${bit} on ${coverage(keys, hit, of)}`;
      // Applied almost everywhere: name the searches without it instead.
      const without = [
        ...new Set(
          keys.flatMap((k) =>
            (base.caps[k].results ?? []).map((r: any) => String(r.query)).filter((q: string) => !m[k].includes(q)),
          ),
        ),
      ];
      return without.length < queries.length
        ? `${bit} on every search except ${quoteList(without, 5)} (${keys.map((k) => NOTE_COL[k]).join(', ')})`
        : `${bit} on ${coverage(keys, hit, of)}: ${quoteList(queries, 5)}`;
    });
  })();
  const head = (first: any) =>
    `<thead><tr><th>${first}</th>${COLS.map((c) => `<th class="src" style="border-top-color:${c.color}">${dot(c.key)}${esc(c.label)}</th>`).join('')}<th>Comparison summary</th></tr></thead>`;
  const colgroup =
    '<colgroup><col class="c1">' + COLS.map(() => '<col class="cs">').join('') + '<col class="cc"></colgroup>';

  const defaultLabels = [
    ...new Set(
      ['on', 'off'].flatMap((k) =>
        (base.caps[k]?.results ?? []).flatMap((r: any) => defaultFacetsOf(r).map(facetName)),
      ),
    ),
  ];
  const orderableNote = !availability
    ? ''
    : availability.orderableOnly === undefined
      ? 'could not be told apart from the totals (every product found is orderable, or other storefront logic changes them).'
      : `the storefront shows ${availability.orderableOnly ? 'orderable products only' : 'products that are not orderable too'}, so SCAPI is compared <b>${availability.orderableOnly ? 'with' : 'without'}</b> <code>orderable_only=true</code> (totals matched on ${availability.matches[availability.orderableOnly ? 'with' : 'without']} of ${availability.matches.of} searches this way, ${availability.matches[availability.orderableOnly ? 'without' : 'with']} the other way).`;
  const storefrontFilters = [
    ...new Set(
      ['on', 'off'].flatMap((k) =>
        (base.caps[k]?.results ?? []).flatMap((r: any) => r.searchParams?.addedRefinements ?? []),
      ),
    ),
  ] as string[];
  // SCAPI attributes it applied on its own, to tell whether it already leaves out the same products.
  const apiOwnAttrs = new Set(
    ['sem', 'lex'].flatMap((k) => {
      const cap = base.caps[k];
      const sent = new Set((cap?.request?.refine ?? []).map((f: any) => String(f).split('=')[0]));
      return (cap?.results ?? []).flatMap((r: any) =>
        Object.keys(r.selectedRefinements ?? {})
          .filter((a) => !sent.has(a))
          .map(attrKey),
      );
    }),
  );
  const apiSameFilters =
    storefrontFilters.length > 0 && storefrontFilters.every((f) => apiOwnAttrs.has(attrKey(f.split('=')[0])));
  // The no-result control confirms each phase: products with ACS on (ACS answered), none with
  // ACS off (native search answered).
  const controlNotes = base.rows
    .map((r: any) => r.query)
    .filter((q: any) => isNonsense(q))
    .map((q: any) => {
      const tot = (key: any) => {
        const r = base.caps[key]?.results.find((x: any) => norm(x.query) === norm(q));
        return r && ok(r) ? (r.total ?? r.hits?.length ?? 0) : undefined;
      };
      const on = tot('on');
      const off = tot('off');
      if (on === undefined && off === undefined) return '';
      const said = [
        on !== undefined && `${on ? `${fmtN(on)} products` : 'no products'} with ACS on`,
        off !== undefined && `${off ? `${fmtN(off)} products` : 'no products'} with ACS off`,
      ]
        .filter(Boolean)
        .join(' and ');
      const meaning = [
        on !== undefined && (on ? 'ACS served the ACS on phase' : 'ACS may not have served the ACS on phase'),
        off !== undefined &&
          (off ? 'ACS may still have served the ACS off phase' : 'native search served the ACS off phase'),
      ]
        .filter(Boolean)
        .join(', and ');
      return `“${esc(q)}”: ${said}, so ${meaning}`;
    })
    .filter(Boolean);
  const settingsItems = [
    controlNotes.length &&
      `<b>No-result control</b>: ${controlNotes.join('; ')}. Native search finds nothing for a nonsense search; ACS usually finds products.`,
    appliedNotes.length &&
      `<b>Storefront default filters</b>: ${appliedNotes.join('; ')}. A default filter is a condition the storefront adds on the server to every search; it is not in the search URL, and shoppers do not choose it. The exact request the storefront sends to the search engine is available only on the server, which needs additional access, so this report reads the filter from the search links the storefront page builds instead.${NO_API ? '' : apiSameFilters ? ' SCAPI applies the same filter on its own (next line), so both leave out the same products.' : ' SCAPI is captured without it, so its totals can be higher for that reason alone.'}${defaultLabels.length ? ` The storefront page also lists it as the filter group ${defaultLabels.map((l) => `“${esc(l)}”`).join(', ')}; it is not compared as a filter, since it is the storefront page's default.` : ''}`,
    !appliedNotes.length &&
      defaultFilters.size &&
      `<b>Not compared as filters</b>: ${[...defaultFilters.values()].map((f) => `<code>${esc(f)}</code>`).join(', ')}, which the storefront applies to every search.`,
    apiAppliedNotes.length &&
      `<b>Applied by SCAPI on its own</b>: ${apiAppliedNotes.join('; ')}. These are filters or query changes SCAPI reported in its response without the capture asking for them${apiOwnAttrs.size ? '; SCAPI names custom attributes with a <code>c_</code> prefix, so <code>c_name</code> is the same attribute as <code>name</code> on the storefront' : ''}.`,
    categoryNotes.length &&
      `<b>Category pages and redirects</b>: ${categoryNotes.join('; ')}.${NO_API ? '' : ' SCAPI searches the phrase across the whole catalog, so these rows can differ for that reason alone.'}`,
    orderableNote &&
      `<b>Orderable only</b> (products shoppers can buy now, in stock or available to order): ${orderableNote}`,
  ].filter(Boolean);
  const settingsNotes = settingsItems.length
    ? `<div class="notice"><b>How the searches were run</b><ul class="notes">${settingsItems.map((x) => `<li>${x}</li>`).join('')}</ul></div>`
    : '';
  const sampleNote = sampleQueries.size
    ? ` Only the ${plural(sampleRows.length, 'sample search')} are compared here.`
    : '';

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#f7f8fa;--panel:#fff;--ink:#1d2330;--muted:#667085;--line:#e4e7ec;
--ok:#067647;--ok-bg:#ecfdf3;--warn:#b54708;--warn-bg:#fffaeb;--info:#175cd3;--info-bg:#eff8ff;--bad:#b42318;--both:#dcfae6;--twin:#fef0c7}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--panel:#171b23;--ink:#e6e9ef;--muted:#98a2b3;--line:#2a303c;
--ok:#47cd89;--ok-bg:#0b2a1c;--warn:#fdb022;--warn-bg:#2e2108;--info:#84caff;--info-bg:#0f2240;--bad:#f97066;--both:#12382a;--twin:#3a2e0c}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}
.wrap{max-width:1560px;margin:0 auto;padding:28px 28px 60px}
h1{font-size:23px;margin:0 0 6px}h2{font-size:18px;margin:30px 0 4px}.lead{color:var(--muted);margin:0 0 4px;max-width:960px}
.meta{color:var(--muted);font-size:13px}.meta b{color:var(--ink)}.hint{color:var(--muted);font-size:13px;margin:0 0 8px}
.notice{background:var(--info-bg);color:var(--info);border-radius:10px;padding:8px 14px;margin:14px 0 0;font-size:13.5px}
.key{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:1px}
table{width:100%;border-collapse:separate;border-spacing:0;background:var(--panel);border:1px solid var(--line);border-radius:12px;table-layout:fixed}
th,td{padding:9px 11px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr:last-child>*{border-bottom:0}
thead th{font-size:12.5px;background:var(--bg);position:sticky;top:0;z-index:1}thead th.src{border-top:3px solid}
thead tr:first-child th:first-child{border-top-left-radius:12px}thead tr:first-child th:last-child{border-top-right-radius:12px}
col.c1{width:10%}col.cs{width:18%}col.cc{width:18%}.t1 col.cs{width:15%}.t1 col.ce{width:7%}.eng-col .eng{font-size:11px;padding:1px 6px}.src-of{color:var(--muted)}.eng-col .srv{margin-bottom:4px}
td.src,td.cmp{border-left:1px solid var(--line)}td.cmp{background:color-mix(in srgb,var(--bg) 55%,var(--panel))}
.query{font-weight:600}.total{font-weight:700;margin-bottom:3px}
ol{margin:0;padding-left:20px}ol li{padding:1px 3px;border-radius:4px;font-size:12.5px}ol li.both{background:var(--both)}ol li.twin{background:var(--twin)}
.price{float:right;color:var(--muted);font-variant-numeric:tabular-nums;margin-left:6px}
.price.bad{color:var(--bad);font-weight:700}
.ptab{width:100%;border-collapse:collapse;font-size:12px;margin:4px 0 0}.ptab th,.ptab td{padding:2px 5px;border:0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;background:none}.ptab th{color:var(--muted);font-weight:600}.ptab .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.ptab .num.bad{color:var(--bad);font-weight:700}.ptab th:last-child,.ptab td:last-child{width:55%}.ptab tr.both td{background:var(--both)}.ptab tr.twin td{background:var(--twin)}
details summary{cursor:pointer;color:var(--muted);font-size:12px;margin:3px 0 0 3px}
ul.points{list-style:none;margin:0;padding:0}ul.points li{position:relative;padding-left:14px;margin:0 0 6px;font-size:13px}
ul.points li::before{content:"";position:absolute;left:1px;top:.5em;width:6px;height:6px;border-radius:50%;background:var(--muted)}
ul.points li.ok::before{background:var(--ok)}ul.points li.warn::before{background:var(--warn)}ul.points li.info::before{background:var(--info)}
ul.points li.muted{color:var(--muted)}

ul.plain{margin:0;padding-left:16px;font-size:12.5px}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600}
.tag.ok{background:var(--ok-bg);color:var(--ok)}.tag.warn{background:var(--warn-bg);color:var(--warn)}
.small{font-size:12px;color:var(--muted)}.muted{color:var(--muted)}.zero{color:var(--warn);font-weight:700}.bad{color:var(--bad)}.info-text{color:var(--info)}
td>div{margin-bottom:3px}code{font-size:11.5px}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--muted);margin:6px 0 10px}.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:5px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 10px}.tabs button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:999px;padding:4px 12px;cursor:pointer}
.tabs button[aria-pressed=true]{background:var(--ink);color:var(--panel);border-color:var(--ink)}
tr.sum>*{background:var(--bg);border-bottom:2px solid var(--line)}s{color:var(--muted)}a{color:var(--info)}
footer{color:var(--muted);font-size:12px;margin-top:24px}
.actions{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:6px 18px 12px;margin:18px 0}
ol.act{list-style:none;margin:0;padding:0}ol.act>li{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--line);font-size:13.5px}
ol.act>li:first-child{border-top:0}ol.act .next{color:var(--muted);margin-top:3px}ol.act ul.dup{margin:4px 0 0;padding-left:18px}ol.act ul.dup li{margin:2px 0}
.lvl{flex:0 0 96px;font-size:12px;font-weight:700;border-radius:999px;padding:2px 8px;text-align:center;height:fit-content}
li.high .lvl{background:var(--warn-bg);color:var(--bad)}li.medium .lvl{background:var(--warn-bg);color:var(--warn)}li.info .lvl{background:var(--info-bg);color:var(--info)}
details.sec>summary{list-style:none;cursor:pointer}details.sec>summary h2{display:inline-block}details.sec>summary::before{content:"▸ ";color:var(--muted)}details.sec[open]>summary::before{content:"▾ "}
body.attn-only tbody tr:not(.attn):not(.sum):not(.lead){display:none}
td.cmp.merged .sticky{position:sticky;top:12px}.switch{cursor:pointer}
.notice.warn{background:var(--warn-bg);color:var(--warn)}
.notice ul.notes{margin:4px 0 0;padding-left:18px}.notice ul.notes li{margin:2px 0}
.probox{background:var(--panel);border:1px solid var(--line);border-left:6px solid var(--ok);border-radius:12px;margin:16px 0 4px;padding:10px 16px}
.probox.medium{border-left-color:var(--warn)}.probox.high{border-left-color:var(--bad)}
.probox summary{display:flex;align-items:center;gap:14px;color:var(--ink);cursor:pointer;list-style:none}.probox summary::-webkit-details-marker{display:none}.probox summary:hover .go{text-decoration:underline}
.probox .hide,.probox details[open] .see{display:none}.probox details[open] .hide{display:inline}.plist{border-top:1px solid var(--line);margin-top:10px;padding-top:4px}
.pnum{font-size:30px;font-weight:800;min-width:44px;text-align:center}.probox.high .pnum{color:var(--bad)}.probox.medium .pnum{color:var(--warn)}
.ptext{display:flex;flex-direction:column;font-size:15px}.go{margin-left:auto;color:var(--info);font-size:13.5px;white-space:nowrap}
.eng{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:700}
.eng.acs{background:#f3e8ff;color:#6b21a8}.eng.native{background:#ffedd5;color:#9a3412}.eng.warn{background:var(--warn-bg);color:var(--warn)}.eng.bad{background:var(--warn-bg);color:var(--bad)}.eng.muted{background:var(--bg);color:var(--muted)}
@media (prefers-color-scheme:dark){.eng.acs{background:#2e1a47;color:#d8b4fe}.eng.native{background:#3b1d0b;color:#fdba74}}
.srv{margin-bottom:4px}col.cl{width:24%}pre{font-size:11px;white-space:pre-wrap;word-break:break-all;max-height:260px;overflow:auto;background:var(--bg);padding:6px;border-radius:6px}
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
<p class="lead">The same searches on the storefront search page with Agentic Commerce Search (ACS) switched on and switched off${NO_API ? '' : ', next to the Shopper Search API (SCAPI) answering with ACS and with native search'}. This page shows how the results differ. It does not judge which is better.</p>
<p class="meta">${sfCap?.request?.baseUrl ? `Storefront <b>${esc(sfCap.request.baseUrl)}</b> · ` : ''}${siteId ? `Site <b>${esc(siteId)}</b> · ` : ''}Captured <b>${esc(when)}</b> · ${plural(base.rows.length, 'search')} · up to ${esc(anyCap?.request?.limit ?? '')} products each</p>
${problemBox}
${settingsNotes}
${staleCaps ? `<p class="notice warn">The captures are from different days (${days.map(esc).join(', ')}): ${[...new Set(capDates.map((x) => `${x.file.replace(/\.json$/, '')} ${day(x.at)}`))].slice(0, 8).map(esc).join(', ')}${capDates.length > 8 ? ', …' : ''}. Differences between columns can come from the date alone.</p>` : ''}
${NO_API ? '<p class="notice">Storefront only: the Shopper Search API (SCAPI) was not compared. Tables 4 and 5 of the full report (products, variants, and prices against SCAPI) are left out.</p>' : ''}
${missing.length ? `<p class="notice">Not captured yet: ${missing.map((c) => `${dot(c.key)}<b>${esc(c.label)}</b>`).join(', ')}. Those cells are empty until the capture is added and the report is built again.</p>` : ''}


<p class="meta"><label class="switch"><input type="checkbox" id="attn"> Show only searches with a difference to look at</label></p>
<p class="meta">Tables: <a href="#results">1. Search results</a> · <a href="#sorting">2. Sorting</a> · <a href="#facets">3. Filters</a>${NO_API ? '' : ' · <a href="#variants">4. Products and variants</a>'} · <a href="#actions">Problems identified</a></p>

<h2 id="results">1. Search results</h2>
<p class="hint">Each column starts with the total number of products that source reports for the search (for the storefront columns, the count the storefront page shows), then lists the first ${SHOW} products (open “Show more” for the rest of the top ${TOP}). <b>Engine</b>: the engine that served the storefront search with ACS on, Semantic (ACS) or Lexical (native search). With ACS off every search should be Lexical, so that phase is shown only for a search that was not. It comes from the page URL: Lexical when it has a category ID (cgid), so the search went to a category page; Semantic when it has the search phrase (q) and no cgid. With SCAPI, hovering over Semantic also says when SCAPI · ACS fell back to native search for that query, a hint that the storefront search fell back too. Hover for the source.${(
    ['sem', 'lex'] as const
  )
    .filter((k) => matchedQueries[k].size)
    .map(
      (k) =>
        ` <b>${k === 'sem' ? 'SCAPI · ACS' : 'SCAPI · Native'}</b> shows the capture sent with the storefront's search parameters (<code>scapi-${k === 'sem' ? 'semantic' : 'lexical'}-matched.json</code>, ${esc(matchedCaps[k].request?.refine?.join(', ') ?? 'no filter')}${matchedCaps[k].request?.sort ? `, sort ${esc(matchedCaps[k].request.sort)}` : ''}) for ${plural(matchedQueries[k].size, 'search')}, marked “storefront parameters”, and the default capture for the rest.`,
    )
    .join(
      '',
    )}${NO_API ? '' : ` The comparison also checks the prices of the first ${TOP} products on the storefront page against SCAPI on the same engine: whether every product has a price, and whether the storefront page shows the SCAPI price (a price range on the tile matches when the SCAPI price is inside it).`} Pick the order to show:</p>
<div class="tabs" role="group" aria-label="Order">${checks.map((ch, i) => `<button type="button" data-t="${i}" aria-pressed="${i === 0}">${esc(checkName(ch))}</button>`).join('')}</div>
<div class="legend"><span><i style="background:var(--both)"></i>Also in the top ${TOP} it is compared with: ${API_PAIRS.length ? 'Storefront ACS on ↔ SCAPI · ACS, Storefront ACS off ↔ SCAPI · Native' : 'ACS on ↔ ACS off'}</span><span><i style="background:var(--twin)"></i>Same name there, under another product ID</span><span>Product IDs also match without a variation group prefix, so <code>100410</code> and <code>VG-100410</code> are the same product</span></div>
${checks.map((ch, i) => `<table class="t1" data-t="${i}"${i ? ' hidden' : ''}>${colgroup.replace('<col class="c1">', '<col class="c1"><col class="ce">')}${head('Search').replace('<th>Search</th>', '<th>Search</th><th>Engine</th>')}<tbody>${searchTable(ch)}</tbody></table>`).join('')}

<h2 id="sorting">2. Sorting</h2>
<p class="hint">The sort options each source offers, then the sorts checked.</p>
<table>${colgroup}${head('Check')}<tbody>${optionsRow()}</tbody></table>
${
  plan.on || sortOff
    ? `<p class="hint">One row per sort and search. <b>ACS on</b>: every option of the storefront sort menu${plan.on ? ` on ${quoteList(plan.on.queries ?? [])}` : ''}, compared with SCAPI · ACS for the order only (green: SCAPI has the product at the same position; light: at another position in the top ${TOP}). <b>ACS off</b>: the native price low to high sort${sortOff ? ` on ${quoteList(sortOff.queries ?? [])}` : ''}, checked for the price order (a red price is lower than the one before it).</p>
<table><colgroup><col class="c1"><col class="c1"><col class="cs">${NO_API ? '' : '<col class="cs">'}<col class="cc"></colgroup><thead><tr><th>Sort</th><th>Search</th><th class="src" style="border-top-color:${ALL_COLS[0].color}">Storefront</th>${NO_API ? '' : `<th class="src" style="border-top-color:${ALL_COLS[2].color}">${dot('sem')}SCAPI · ACS</th>`}<th>Comparison summary</th></tr></thead><tbody>${mergeSummary([...sortOnRows(), ...sortOffRows()], sortSummary())}</tbody></table>`
    : '<p class="muted">Sorts not captured yet.</p>'
}

<details class="sec" id="facets" open><summary><h2>3. Filters (facets)</h2></summary>
<p class="hint">The filters each source offers for the search, with the number of values and the first three (with the product count where the source shows one). Filters are matched by attribute ID, or by name.${sampleNote}${sfFilters ? '' : ' The storefront captures in this folder were taken before filters were read; capture them again to fill the storefront columns.'}</p>
<table>${colgroup}${head('Search')}<tbody>${mergeSummary([facetSummary(), ...rowsOf(facetCell, facetCompare)], facetSummaryPoints())}</tbody></table></details>

${
  NO_API
    ? ''
    : `<details class="sec" id="variants" open><summary><h2>4. Products and variants: SCAPI vs storefront</h2></summary>
<p class="hint">Which product SCAPI returns and which tile the storefront page shows for it. Each storefront phase is compared with SCAPI on the same engine: ACS on with SCAPI · ACS, ACS off with SCAPI · Native. SCAPI products are matched to tiles by ID, by ID without the variation group prefix, by the represented product, and last by name, across all products on the storefront page.${sampleNote}</p>
<table>${colgroup}${head('Search')}<tbody>${mergeSummary(
        [
          hydSummary(),
          ...rowsOf(
            (r: any, k: any) => detailCell(r, k, 'variant'),
            (r: any) => hydCompare(r, variantPoints),
          ),
        ],
        hydSummaryPoints(),
      )}</tbody></table></details>
`
}



<footer>Generated ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC from ${esc(files.join(', '))}. The capture files are only read, never changed.</footer>
</div>
<script>
document.querySelectorAll('a[href="#actions"]').forEach(a=>a.addEventListener('click',()=>{document.getElementById('actions').open=true}));
document.getElementById('attn').addEventListener('change',e=>document.body.classList.toggle('attn-only',e.target.checked));
document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>{
  document.querySelectorAll('.tabs button').forEach(x=>x.setAttribute('aria-pressed',x===b));
  document.querySelectorAll('table.t1').forEach(t=>t.hidden=t.dataset.t!==b.dataset.t);
}));
</script></body></html>
`;

  return {
    html,
    files,
    searches: base.rows.length,
    orders: checks.length,
    missing: missing.map((c: any) => c.label),
    problems: {high: count('high'), medium: count('medium'), info: count('info')},
  };
}
