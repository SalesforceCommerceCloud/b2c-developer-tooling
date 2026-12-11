/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the report reads capture and analysis JSON as the other commands write it, without a schema */
/**
 * The Shopper Search API report: a plain-language HTML page that compares native search (lexical)
 * with Agentic Commerce Search (semantic) from the captures `b2c search capture` writes.
 *
 * {@link buildSearchReport} finds every pair `scapi-lexical<suffix>.json` +
 * `scapi-semantic<suffix>.json` in one folder, and the matching `analysis<suffix>.json`
 * (`b2c search analyze`) when there is one. The files are only read.
 *
 * @module operations/search/search-report
 */
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

/** Default report file name. */
export const DEFAULT_SEARCH_REPORT_OUTPUT = 'acs-report.html';

/** Options of {@link buildSearchReport}. */
export interface SearchReportOptions {
  /** Skip the file suffixes that match this regular expression, for example `^-24`. */
  exclude?: string;
  /** When the report was generated (default now); shown in the footer. */
  now?: Date;
  /** Report title (default `<SiteID>: Agentic Commerce Search vs native search`). */
  title?: string;
}

/** What {@link buildSearchReport} returns. */
export interface SearchReportResult {
  /** The checks in table 2 (one per capture pair). */
  checks: number;
  /** The files read, in order. */
  files: string[];
  /** The HTML page. */
  html: string;
  /** The searches in table 1. */
  searches: number;
}

/**
 * Builds the Shopper Search API report from the capture pairs in a folder.
 *
 * @param dir - The folder with the captures
 * @param options - Report options
 * @returns The HTML and what it covers
 * @throws Error when the folder has no `scapi-lexical*.json` + `scapi-semantic*.json` pair
 */
export function buildSearchReport(dir: string, options: SearchReportOptions = {}): SearchReportResult {
  const now = options.now ?? new Date();
  const TOP = 10;
  const exclude = options.exclude ? new RegExp(options.exclude) : undefined;
  const read = (file: string): any => JSON.parse(readFileSync(join(dir, file), 'utf8'));

  // --- Find the pairs ---------------------------------------------------------

  const variants: any[] = [];
  for (const file of readdirSync(dir).sort()) {
    const m = file.match(/^scapi-lexical(.*)\.json$/);
    if (!m) continue;
    const suffix = m[1];
    if (exclude?.test(suffix)) continue;
    if (!existsSync(join(dir, `scapi-semantic${suffix}.json`))) continue;
    const lex = read(file);
    const sem = read(`scapi-semantic${suffix}.json`);
    if (lex.schemaVersion !== 1 || sem.schemaVersion !== 1) continue;
    const analysisFile = `analysis${suffix}.json`;
    variants.push({
      suffix,
      lex,
      sem,
      files: [file, `scapi-semantic${suffix}.json`],
      analysis: existsSync(join(dir, analysisFile)) ? {file: analysisFile, ...read(analysisFile)} : undefined,
    });
  }
  if (variants.length === 0) {
    throw new Error(`No scapi-lexical*.json + scapi-semantic*.json pairs in ${dir}`);
  }

  // --- Helpers ----------------------------------------------------------------

  const ids = (h: any) => [h.productId, h.representedProductId].filter(Boolean);
  const same = (a: any, b: any) => ids(b).some((id) => ids(a).includes(id));
  const norm = (s: any) =>
    (s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const ok = (r: any) => r && r.error === undefined && (r.status === undefined || (r.status >= 200 && r.status < 300));
  const labelOf = (capture: any, id: any) =>
    capture.results.find((r: any) => r.sortingOptionLabels?.[id])?.sortingOptionLabels[id];

  function sortDirection(capture: any) {
    const id = capture.request?.sort;
    if (!id) return undefined;
    const text = `${id} ${labelOf(capture, id) ?? ''}`.toLowerCase();
    if (!text.includes('price')) return undefined;
    if (/low.?to.?high|asc/.test(text)) return 'up';
    if (/high.?to.?low|desc/.test(text)) return 'down';
    return undefined;
  }

  function priceOrder(hits: any) {
    const p = hits.map((h: any) => h.price).filter((x: any) => typeof x === 'number');
    if (p.length < 2) return undefined;
    let up = true;
    let down = true;
    for (let i = 1; i < p.length; i++) {
      if (p[i] < p[i - 1]) up = false;
      if (p[i] > p[i - 1]) down = false;
    }
    return up && down ? 'flat' : up ? 'up' : down ? 'down' : 'mixed';
  }

  function describe(v: any) {
    const req = v.sem.request ?? {};
    const area = req.browse ? 'Category pages' : 'Search';
    const parts = [];
    if (req.sort) parts.push(`sorted by ${labelOf(v.sem, req.sort) ?? req.sort}`);
    for (const r of ([] as any[]).concat(req.refine ?? [])) {
      parts.push(r === 'orderable_only=true' ? 'only orderable products' : `filter ${r.replace('=', ' = ')}`);
    }
    return {
      area,
      browse: Boolean(req.browse),
      detail: parts.join(', ') || 'default order',
      name: `${area}: ${parts.join(', ') || 'default order'}`,
    };
  }

  // --- Compare ----------------------------------------------------------------

  for (const v of variants) {
    Object.assign(v, describe(v));
    v.dirLex = sortDirection(v.lex);
    v.dirSem = sortDirection(v.sem);
    const semBy = new Map<string, any>(v.sem.results.map((r: any) => [String(r.query).toLowerCase(), r]));
    v.rows = v.lex.results.map((lexR: any) => {
      const semR = semBy.get(String(lexR.query).toLowerCase());
      const lh = ok(lexR) ? (lexR.hits ?? []) : undefined;
      const sh = ok(semR) ? (semR.hits ?? []) : undefined;
      const depth = lh && sh ? Math.min(TOP, lh.length, sh.length) : 0;
      const shared = depth
        ? lh.slice(0, depth).filter((h: any) => sh.slice(0, depth).some((x: any) => same(h, x))).length
        : undefined;
      const twins = depth
        ? lh
            .slice(0, depth)
            .filter(
              (h: any) =>
                !sh.slice(0, depth).some((x: any) => same(h, x)) &&
                sh.slice(0, depth).some((x: any) => norm(x.productName) && norm(x.productName) === norm(h.productName)),
            ).length
        : undefined;
      return {
        query: lexR.query,
        lexR,
        semR,
        lh,
        sh,
        depth,
        shared,
        twins,
        lexOrder: lh ? priceOrder(lh) : undefined,
        semOrder: sh ? priceOrder(sh) : undefined,
        semServed: semR?.effectiveSearchMode,
      };
    });
    const both = v.rows.filter((r: any) => r.lh && r.sh);
    v.stats = {
      queries: v.rows.length,
      failed: v.rows.filter((r: any) => !r.lh || !r.sh).length,
      lexZero: both.filter((r: any) => r.lh.length === 0).length,
      semZero: both.filter((r: any) => r.sh.length === 0).length,
      semOnlyZero: both.filter((r: any) => r.sh.length === 0 && r.lh.length > 0).map((r: any) => r.query),
      lexOnlyZero: both.filter((r: any) => r.lh.length === 0 && r.sh.length > 0).map((r: any) => r.query),
      avgShared: (() => {
        const xs = both.filter((r: any) => r.depth > 0).map((r: any) => (r.shared / r.depth) * TOP);
        return xs.length ? xs.reduce((a: any, b: any) => a + b, 0) / xs.length : undefined;
      })(),
      sameTop: both.filter((r: any) => r.lh[0] && r.sh[0] && same(r.lh[0], r.sh[0])).length,
      sameTopOf: both.filter((r: any) => r.lh[0] && r.sh[0]).length,
      fallback: v.rows.filter((r: any) => r.semServed && r.semServed !== 'semantic').length,
      lexSorted: v.dirLex
        ? both.filter((r: any) => r.lexOrder === v.dirLex || r.lexOrder === 'flat').length
        : undefined,
      lexSortable: v.dirLex ? both.filter((r: any) => r.lexOrder).length : undefined,
      semSorted: v.dirSem
        ? both.filter((r: any) => r.semOrder === v.dirSem || r.semOrder === 'flat').length
        : undefined,
      semSortable: v.dirSem ? both.filter((r: any) => r.semOrder).length : undefined,
    };
  }

  // Baseline first: search default order, then other search variants, then category pages.
  variants.sort(
    (a, b) =>
      Number(a.browse) - Number(b.browse) ||
      Number(a.detail !== 'default order') - Number(b.detail !== 'default order') ||
      a.suffix.localeCompare(b.suffix),
  );
  const base = variants.find((v) => !v.browse && v.detail === 'default order') ?? variants[0];
  const meta = base.sem.request ?? {};

  // --- Text helpers -----------------------------------------------------------

  const ENT: Record<string, string> = {amp: '&', reg: '®', trade: '™', copy: '©', quot: '"', apos: "'", nbsp: ' '};
  const esc = (s: any) =>
    String(s ?? '')
      .replace(/&(amp|reg|trade|copy|quot|apos|nbsp);/g, (_, e) => ENT[e])
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const quoteList = (xs: any, n = 8) => {
    const q = xs.slice(0, n).map((x: any) => `“${esc(x)}”`);
    return xs.length > n ? `${q.join(', ')} and ${xs.length - n} more` : q.join(', ');
  };
  const bigGap = (l: any, s: any) => Math.max(l, s) >= 3 * Math.max(1, Math.min(l, s)) && Math.max(l, s) >= 20;
  const SHOW = 5;
  const point = (tone: any, text: any) => `<li class="${tone}">${text}</li>`;
  const points = (xs: any) => `<ul class="points">${xs.join('')}</ul>`;

  // --- Table 1: every search ---------------------------------------------------

  function products(hits: any, other: any) {
    if (!hits) return '<span class="bad">Request failed</span>';
    if (!hits.length) return '<span class="zero">No products</span>';
    const li = (h: any) => {
      const both = other?.slice(0, TOP).some((x: any) => same(h, x));
      const twin =
        !both &&
        other?.slice(0, TOP).some((x: any) => norm(x.productName) && norm(x.productName) === norm(h.productName));
      const price = typeof h.price === 'number' ? `<span class="price">${h.price.toFixed(2)}</span>` : '';
      return `<li class="${both ? 'both' : twin ? 'twin' : ''}"><span>${esc(h.productName ?? h.productId)}</span>${price}</li>`;
    };
    const first = hits.slice(0, SHOW).map(li).join('');
    const rest = hits.slice(SHOW, TOP).map(li).join('');
    return `<ol>${first}</ol>${rest ? `<details><summary>Show ${Math.min(TOP, hits.length) - SHOW} more</summary><ol start="${SHOW + 1}">${rest}</ol></details>` : ''}`;
  }

  function results(r: any) {
    if (!ok(r)) return '';
    return `<div class="total">${(r.total ?? 0).toLocaleString('en-US')} result${r.total === 1 ? '' : 's'}</div>`;
  }

  function compareSearch(r: any) {
    if (!r.lh || !r.sh) return points([point('bad', 'A request failed, so this search cannot be compared.')]);
    if (!r.sh.length && !r.lh.length) return points([point('muted', 'Neither engine found anything.')]);
    if (!r.sh.length) return points([point('warn', '<b>ACS found nothing</b>; native search found products.')]);
    if (!r.lh.length) return points([point('info', '<b>Native search found nothing</b>; ACS found products.')]);
    const out = [];
    const n = r.shared;
    out.push(
      point(
        n >= Math.ceil(r.depth * 0.7) ? 'ok' : n === 0 ? 'warn' : 'info',
        n === 0
          ? `<b>None of the top ${r.depth}</b> products are the same.`
          : `<b>${n} of the top ${r.depth}</b> products are the same (in any order).`,
      ),
    );
    if (r.twins)
      out.push(
        point(
          'muted',
          `${r.twins} more ${r.twins === 1 ? 'has' : 'have'} the same name under another product ID (yellow).`,
        ),
      );
    out.push(same(r.lh[0], r.sh[0]) ? point('ok', 'Same first product.') : point('muted', 'Different first product.'));
    const l = r.lexR.total ?? 0;
    const s = r.semR.total ?? 0;
    if (bigGap(l, s)) out.push(point('info', `${l > s ? 'Native search' : 'ACS'} finds far more results.`));
    if (r.semServed && r.semServed !== 'semantic') out.push(point('info', 'ACS was not used; native search answered.'));
    return points(out);
  }

  const searchRows = base.rows
    .map(
      (r: any) => `<tr>
  <th scope="row" class="query">${esc(r.query)}</th>
  <td class="sem">${results(r.semR)}${products(r.sh, r.lh)}</td>
  <td class="lex">${results(r.lexR)}${products(r.lh, r.sh)}</td>
  <td class="cmp">${compareSearch(r)}</td></tr>`,
    )
    .join('');

  // --- Table 2: filters, sorting, and category pages ---------------------------

  const plural = (n: any, word: any) => `${n} ${word}${n === 1 ? '' : word.endsWith('h') ? 'es' : 's'}`;

  function engineCell(v: any, which: any) {
    const s = v.stats;
    const unit = v.browse ? 'category page' : 'search';
    const lines = [];
    const sorted = which === 'sem' ? s.semSorted : s.lexSorted;
    const sortable = which === 'sem' ? s.semSortable : s.lexSortable;
    if (sortable !== undefined) {
      lines.push(
        `<span class="tag ${sorted === sortable ? 'ok' : 'warn'}">Price order correct on ${sorted} of ${plural(sortable, unit)}</span>`,
      );
      const rowsNot = v.rows.filter((r: any) => {
        const order = which === 'sem' ? r.semOrder : r.lexOrder;
        const dir = which === 'sem' ? v.dirSem : v.dirLex;
        return order && order !== dir && order !== 'flat';
      });
      if (rowsNot.length)
        lines.push(
          `<span class="small">Not in price order: ${quoteList(
            rowsNot.map((r: any) => r.query),
            6,
          )}</span>`,
        );
    } else if ((which === 'sem' ? v.dirLex : v.dirSem) && !(which === 'sem' ? v.dirSem : v.dirLex)) {
      lines.push('<span class="muted">No price sort found</span>');
    }
    const zero = which === 'sem' ? s.semZero : s.lexZero;
    lines.push(zero ? `${plural(zero, unit)} with no results` : `Every ${unit} found products`);
    if (which === 'sem' && s.fallback)
      lines.push(`<span class="tag info">Native search answered ${s.fallback} of ${s.queries}</span>`);
    return lines.map((x) => `<div>${x}</div>`).join('');
  }

  function compareCheck(v: any) {
    const s = v.stats;
    const out = [];
    if (v.browse && s.fallback === s.queries) {
      out.push(
        point('info', 'ACS was not used on category pages: native search answered both columns, so they are the same.'),
      );
    } else if (s.avgShared !== undefined) {
      out.push(
        point(
          s.avgShared >= 7 ? 'ok' : 'info',
          `On average <b>${s.avgShared.toFixed(1)} of the top ${TOP}</b> products are the same.`,
        ),
      );
    }
    if (s.semSortable !== undefined && s.lexSortable !== undefined && s.semSorted !== s.lexSorted) {
      out.push(
        point(
          'info',
          `${s.semSorted > s.lexSorted ? 'ACS' : 'Native search'} puts more ${v.browse ? 'category pages' : 'searches'} in price order.`,
        ),
      );
    }
    if (v !== base) {
      const newZero = s.semOnlyZero.filter((q: any) => !base.stats.semOnlyZero.includes(q));
      if (newZero.length)
        out.push(
          point(
            'warn',
            `Only with this ${v.detail.startsWith('sorted') ? 'sort' : 'filter'}, ACS finds nothing for ${quoteList(newZero)}.`,
          ),
        );
    } else {
      if (s.semOnlyZero.length) out.push(point('warn', `ACS finds nothing for ${quoteList(s.semOnlyZero)}.`));
      if (s.lexOnlyZero.length) out.push(point('info', `Native search finds nothing for ${quoteList(s.lexOnlyZero)}.`));
      if (s.sameTopOf) out.push(point('muted', `Same first product on ${s.sameTop} of ${s.sameTopOf} searches.`));
    }
    if (s.failed)
      out.push(point('bad', `${plural(s.failed, 'request')} failed and ${s.failed === 1 ? 'is' : 'are'} left out.`));
    return points(out);
  }

  const checkRow = (name: any, sem: any, lex: any, cmp: any) =>
    `<tr><th scope="row" class="query">${name}</th><td class="sem">${sem}</td><td class="lex">${lex}</td><td class="cmp">${cmp}</td></tr>`;

  const optionLabels = (c: any) => {
    const m = new Map();
    for (const r of c.results)
      for (const id of r.sortingOptions ?? [])
        m.set(norm(r.sortingOptionLabels?.[id] ?? id), r.sortingOptionLabels?.[id] ?? id);
    return m;
  };
  const facetLabels = (c: any) => {
    const m = new Map();
    for (const r of c.results) for (const f of r.refinements ?? []) m.set(f.attributeId, f.label ?? f.attributeId);
    return m;
  };
  function offeredRow(name: any, sem: any, lex: any, what: any) {
    const onlyLex = [...lex].filter(([k]) => !sem.has(k)).map(([, l]) => l);
    const onlySem = [...sem].filter(([k]) => !lex.has(k)).map(([, l]) => l);
    const cell = (m: any) =>
      m.size
        ? `<ul class="plain">${[...m.values()].map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`
        : '<span class="muted">None</span>';
    const out = [];
    if (onlyLex.length)
      out.push(
        point(
          'warn',
          `Only native search offers ${onlyLex.map((l) => `<b>${esc(l)}</b>`).join(', ')}; shoppers lose ${onlyLex.length === 1 ? 'it' : 'them'} with ACS.`,
        ),
      );
    if (onlySem.length)
      out.push(point('info', `Only ACS offers ${onlySem.map((l) => `<b>${esc(l)}</b>`).join(', ')}.`));
    if (!out.length) out.push(point('ok', `Both offer the same ${what}.`));
    return checkRow(name, cell(sem), cell(lex), points(out));
  }

  const checkRows = [
    ...variants.map((v) =>
      checkRow(
        `${esc(v.area)}<div class="sub">${esc(v.detail[0].toUpperCase() + v.detail.slice(1))}</div>`,
        engineCell(v, 'sem'),
        engineCell(v, 'lex'),
        compareCheck(v),
      ),
    ),
    offeredRow('Sort options offered', optionLabels(base.sem), optionLabels(base.lex), 'sort options'),
    offeredRow('Filters offered', facetLabels(base.sem), facetLabels(base.lex), 'filters'),
  ].join('');

  // --- Page ---------------------------------------------------------------------

  const title = options.title ?? `${meta.siteId}: Agentic Commerce Search vs native search`;
  const findings = variants.filter((v) => v.analysis?.findings?.length);
  const head = `<thead><tr><th class="first"></th><th class="sem"><span class="key sem"></span>Agentic Commerce Search</th><th class="lex"><span class="key lex"></span>Native search</th><th>Comparison</th></tr></thead>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#f7f8fa;--panel:#fff;--ink:#1d2330;--muted:#667085;--line:#e4e7ec;--lex:#c2410c;--sem:#0b8a6b;
--ok:#067647;--ok-bg:#ecfdf3;--warn:#b54708;--warn-bg:#fffaeb;--info:#175cd3;--info-bg:#eff8ff;--bad:#b42318;--both:#dcfae6;--twin:#fef0c7}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--panel:#171b23;--ink:#e6e9ef;--muted:#98a2b3;--line:#2a303c;
--ok:#47cd89;--ok-bg:#0b2a1c;--warn:#fdb022;--warn-bg:#2e2108;--info:#84caff;--info-bg:#0f2240;--bad:#f97066;--both:#12382a;--twin:#3a2e0c}}
*{box-sizing:border-box}body{margin:0;font:14.5px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}
.wrap{max-width:1280px;margin:0 auto;padding:28px 28px 60px}
h1{font-size:23px;margin:0 0 6px}h2{font-size:18px;margin:32px 0 4px}.lead{color:var(--muted);margin:0 0 4px;max-width:900px}
.meta{color:var(--muted);font-size:13px}.meta b{color:var(--ink)}.hint{color:var(--muted);font-size:13px;margin:0 0 10px}
.key{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:7px}.key.lex{background:var(--lex)}.key.sem{background:var(--sem)}
table{width:100%;border-collapse:separate;border-spacing:0;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;table-layout:fixed}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr:last-child>*{border-bottom:0}
thead th{font-size:13px;background:var(--bg);position:sticky;top:0;z-index:1}
thead th.sem{border-top:3px solid var(--sem)}thead th.lex{border-top:3px solid var(--lex)}
col.c1{width:15%}col.c2,col.c3{width:28%}col.c4{width:29%}
td.sem,td.lex{border-left:1px solid var(--line)}td.cmp{border-left:1px solid var(--line);background:color-mix(in srgb,var(--bg) 55%,var(--panel))}
.query{font-weight:600}.sub{font-weight:400;color:var(--muted);font-size:13px}
.total{font-weight:700;margin-bottom:4px}
ol{margin:0;padding-left:22px}ol li{padding:1px 4px;border-radius:4px;font-size:13px}ol li.both{background:var(--both)}ol li.twin{background:var(--twin)}
.price{float:right;color:var(--muted);font-variant-numeric:tabular-nums;margin-left:8px}
details summary{cursor:pointer;color:var(--muted);font-size:12.5px;margin:3px 0 0 4px}
ul.points{list-style:none;margin:0;padding:0}ul.points li{position:relative;padding-left:16px;margin:0 0 5px}
ul.points li::before{content:"";position:absolute;left:2px;top:.55em;width:7px;height:7px;border-radius:50%;background:var(--muted)}
ul.points li.ok::before{background:var(--ok)}ul.points li.warn::before{background:var(--warn)}ul.points li.info::before{background:var(--info)}ul.points li.bad::before{background:var(--bad)}
ul.points li.muted{color:var(--muted)}
ul.plain{margin:0;padding-left:18px;font-size:13px}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12.5px;font-weight:600;margin:0 0 3px}
.tag.ok{background:var(--ok-bg);color:var(--ok)}.tag.warn{background:var(--warn-bg);color:var(--warn)}.tag.info{background:var(--info-bg);color:var(--info)}
.small{font-size:12.5px;color:var(--muted)}.muted{color:var(--muted)}.zero{color:var(--warn);font-weight:700}.bad{color:var(--bad)}
td>div{margin-bottom:3px}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--muted);margin:6px 0 10px}.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:5px}
details.tech{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 16px;margin-top:28px}details.tech>summary{font-size:14px;font-weight:600;color:var(--ink);margin:0}
details.tech li{margin:5px 0;font-size:13px}code{font-size:12px}
footer{color:var(--muted);font-size:12px;margin-top:24px}
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
<p class="lead">The same searches were sent to both engines through the Shopper Search API: <b>Agentic Commerce Search</b> (ACS, matches meaning) and <b>native search</b> (matches words). This page shows how their results differ. It does not judge which is better.</p>
<p class="meta">Site <b>${esc(meta.siteId)}</b> · Captured <b>${esc(
    String(base.lex.capturedAt ?? '')
      .slice(0, 16)
      .replace('T', ' '),
  )} UTC</b> · ${plural(base.rows.length, 'search')} · up to ${esc(meta.limit)} products each</p>

<h2>1. Search results</h2>
<p class="hint">Default order, no filters. Each column lists the engine's first ${SHOW} products (open “Show more” for the rest of the top ${TOP}).</p>
<div class="legend"><span><i style="background:var(--both)"></i>Also in the other engine's top ${TOP}</span><span><i style="background:var(--twin)"></i>Same name in the other list, under another product ID</span></div>
<table><colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"></colgroup>${head.replace('<th class="first"></th>', '<th class="first">Search</th>')}<tbody>${searchRows}</tbody></table>

<h2>2. Sorting, filters, and category pages</h2>
<p class="hint">Each row repeats the searches above (or opens category pages) with one change. “Price order correct” counts the result lists whose prices follow the requested order.</p>
<table><colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"></colgroup>${head.replace('<th class="first"></th>', '<th class="first">Check</th>')}<tbody>${checkRows}</tbody></table>
${
  findings.length
    ? `<details class="tech"><summary>Technical details from <code>b2c search analyze</code></summary>${findings
        .map(
          (v) =>
            `<p><b>${esc(v.name)}</b> <span class="muted">(${esc(v.analysis.file)})</span></p><ul>${v.analysis.findings
              .map(
                (f: any) =>
                  `<li><code>${esc(f.code)}</code> ${esc(f.message)}${f.queries?.length ? ` <span class="muted">Queries: ${esc(f.queries.join(', '))}</span>` : ''}</li>`,
              )
              .join('')}</ul>`,
        )
        .join('')}</details>`
    : ''
}
<footer>Generated ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC from ${esc(variants.flatMap((v) => [...v.files, ...(v.analysis ? [v.analysis.file] : [])]).join(', '))}. The capture files are only read, never changed.</footer>
</div></body></html>
`;

  return {
    checks: variants.length,
    files: variants.flatMap((v) => [...v.files, ...(v.analysis ? [v.analysis.file] : [])]),
    html,
    searches: base.rows.length,
  };
}
