#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Builds a plain-language HTML report that compares native search (lexical) with Agentic
// Commerce Search (semantic) from the captures this skill writes. It finds every pair
// scapi-lexical<suffix>.json + scapi-semantic<suffix>.json in a folder, and the matching
// analysis<suffix>.json if there is one. It only reads those files. No dependencies.
//
// Usage:
//   node build-acs-report.mjs [--dir .] [--output acs-report.html] [--title "..."] [--exclude <regex>]

import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';

const {values: args} = parseArgs({
  options: {
    dir: {type: 'string', default: '.'},
    output: {type: 'string', default: 'acs-report.html'},
    title: {type: 'string'},
    exclude: {type: 'string'},
    help: {type: 'boolean', short: 'h', default: false},
  },
});

if (args.help) {
  console.log(`Build a plain-language HTML report: native search vs Agentic Commerce Search.

  --dir <folder>      Folder with scapi-lexical*.json and scapi-semantic*.json (default .)
  --output <file>     Output HTML (default acs-report.html)
  --title <text>      Report title (default "<SiteID>: native search vs Agentic Commerce Search")
  --exclude <regex>   Skip file suffixes that match, for example "^-24" for scapi-lexical-24*.json`);
  process.exit(0);
}

const TOP = 10;
const exclude = args.exclude ? new RegExp(args.exclude) : undefined;
const read = (file) => JSON.parse(readFileSync(join(args.dir, file), 'utf8'));

// --- Find the pairs ---------------------------------------------------------

const variants = [];
for (const file of readdirSync(args.dir).sort()) {
  const m = file.match(/^scapi-lexical(.*)\.json$/);
  if (!m) continue;
  const suffix = m[1];
  if (exclude?.test(suffix)) continue;
  if (!existsSync(join(args.dir, `scapi-semantic${suffix}.json`))) continue;
  const lex = read(file);
  const sem = read(`scapi-semantic${suffix}.json`);
  if (lex.schemaVersion !== 1 || sem.schemaVersion !== 1) continue;
  const analysisFile = `analysis${suffix}.json`;
  variants.push({
    suffix,
    lex,
    sem,
    files: [file, `scapi-semantic${suffix}.json`],
    analysis: existsSync(join(args.dir, analysisFile)) ? {file: analysisFile, ...read(analysisFile)} : undefined,
  });
}
if (variants.length === 0) {
  console.error(`ERROR: no scapi-lexical*.json + scapi-semantic*.json pairs in ${args.dir}`);
  process.exit(2);
}

// --- Helpers ----------------------------------------------------------------

const ids = (h) => [h.productId, h.representedProductId].filter(Boolean);
const same = (a, b) => ids(b).some((id) => ids(a).includes(id));
const norm = (s) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const ok = (r) => r && r.error === undefined && (r.status === undefined || (r.status >= 200 && r.status < 300));
const labelOf = (capture, id) => capture.results.find((r) => r.sortingOptionLabels?.[id])?.sortingOptionLabels[id];

function sortDirection(capture) {
  const id = capture.request?.sort;
  if (!id) return undefined;
  const text = `${id} ${labelOf(capture, id) ?? ''}`.toLowerCase();
  if (!text.includes('price')) return undefined;
  if (/low.?to.?high|asc/.test(text)) return 'up';
  if (/high.?to.?low|desc/.test(text)) return 'down';
  return undefined;
}

function priceOrder(hits) {
  const p = hits.map((h) => h.price).filter((x) => typeof x === 'number');
  if (p.length < 2) return undefined;
  let up = true;
  let down = true;
  for (let i = 1; i < p.length; i++) {
    if (p[i] < p[i - 1]) up = false;
    if (p[i] > p[i - 1]) down = false;
  }
  return up && down ? 'flat' : up ? 'up' : down ? 'down' : 'mixed';
}

function describe(v) {
  const req = v.sem.request ?? {};
  const area = req.browse ? 'Category pages' : 'Search';
  const parts = [];
  if (req.sort) parts.push(`sorted by ${labelOf(v.sem, req.sort) ?? req.sort}`);
  for (const r of [].concat(req.refine ?? [])) {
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
  const semBy = new Map(v.sem.results.map((r) => [String(r.query).toLowerCase(), r]));
  v.rows = v.lex.results.map((lexR) => {
    const semR = semBy.get(String(lexR.query).toLowerCase());
    const lh = ok(lexR) ? (lexR.hits ?? []) : undefined;
    const sh = ok(semR) ? (semR.hits ?? []) : undefined;
    const depth = lh && sh ? Math.min(TOP, lh.length, sh.length) : 0;
    const shared = depth
      ? lh.slice(0, depth).filter((h) => sh.slice(0, depth).some((x) => same(h, x))).length
      : undefined;
    const twins = depth
      ? lh
          .slice(0, depth)
          .filter(
            (h) =>
              !sh.slice(0, depth).some((x) => same(h, x)) &&
              sh.slice(0, depth).some((x) => norm(x.productName) && norm(x.productName) === norm(h.productName)),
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
  const both = v.rows.filter((r) => r.lh && r.sh);
  v.stats = {
    queries: v.rows.length,
    failed: v.rows.filter((r) => !r.lh || !r.sh).length,
    lexZero: both.filter((r) => r.lh.length === 0).length,
    semZero: both.filter((r) => r.sh.length === 0).length,
    semOnlyZero: both.filter((r) => r.sh.length === 0 && r.lh.length > 0).map((r) => r.query),
    lexOnlyZero: both.filter((r) => r.lh.length === 0 && r.sh.length > 0).map((r) => r.query),
    avgShared: (() => {
      const xs = both.filter((r) => r.depth > 0).map((r) => (r.shared / r.depth) * TOP);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
    })(),
    sameTop: both.filter((r) => r.lh[0] && r.sh[0] && same(r.lh[0], r.sh[0])).length,
    sameTopOf: both.filter((r) => r.lh[0] && r.sh[0]).length,
    fallback: v.rows.filter((r) => r.semServed && r.semServed !== 'semantic').length,
    lexSorted: v.dirLex ? both.filter((r) => r.lexOrder === v.dirLex || r.lexOrder === 'flat').length : undefined,
    lexSortable: v.dirLex ? both.filter((r) => r.lexOrder).length : undefined,
    semSorted: v.dirSem ? both.filter((r) => r.semOrder === v.dirSem || r.semOrder === 'flat').length : undefined,
    semSortable: v.dirSem ? both.filter((r) => r.semOrder).length : undefined,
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

// --- Plain-language takeaways ---------------------------------------------

const ENT = {amp: '&', reg: '®', trade: '™', copy: '©', quot: '"', apos: "'", nbsp: ' '};
const esc = (s) =>
  String(s ?? '')
    .replace(/&(amp|reg|trade|copy|quot|apos|nbsp);/g, (_, e) => ENT[e])
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const list = (xs, n = 6) => {
  const q = xs.slice(0, n).map((x) => `“${esc(x)}”`);
  return xs.length > n ? `${q.join(', ')} and ${xs.length - n} more` : q.join(', ');
};
const similarityWords = (x) =>
  x === undefined ? 'cannot be compared' : x >= 7 ? 'mostly the same' : x >= 4 ? 'partly the same' : 'mostly different';

const takeaways = [];
const s0 = base.stats;
if (s0.avgShared !== undefined) {
  takeaways.push({
    tone: s0.avgShared >= 7 ? 'ok' : 'info',
    text: `On a typical search, the two engines have <b>${s0.avgShared.toFixed(1)} of their top ${TOP} products</b> in common, so shoppers see <b>${similarityWords(s0.avgShared)}</b> products. The first product is the same on ${s0.sameTop} of ${s0.sameTopOf} searches.`,
  });
}
if (s0.semOnlyZero.length)
  takeaways.push({
    tone: 'warn',
    text: `Agentic Commerce Search found <b>nothing</b> for ${list(s0.semOnlyZero)}, where native search found products.`,
  });
if (s0.lexOnlyZero.length)
  takeaways.push({
    tone: 'ok',
    text: `Native search found nothing for ${list(s0.lexOnlyZero)}, where Agentic Commerce Search found products.`,
  });
const bigGaps = base.rows
  .filter((r) => r.lh && r.sh && r.lh.length && r.sh.length)
  .map((r) => ({q: r.query, l: r.lexR.total ?? 0, s: r.semR.total ?? 0}))
  .filter((r) => Math.max(r.l, r.s) >= 3 * Math.max(1, Math.min(r.l, r.s)) && Math.max(r.l, r.s) >= 20)
  .sort(
    (a, b) =>
      Math.max(b.l, b.s) / Math.max(1, Math.min(b.l, b.s)) - Math.max(a.l, a.s) / Math.max(1, Math.min(a.l, a.s)),
  );
if (bigGaps.length) {
  takeaways.push({
    tone: 'info',
    text: `Very different result counts: ${bigGaps
      .slice(0, 5)
      .map((g) => `“${esc(g.q)}” (native ${g.l}, ACS ${g.s})`)
      .join(', ')}.`,
  });
}
for (const v of variants.filter((x) => x.dirLex || x.dirSem)) {
  const s = v.stats;
  const part = (name, sorted, of) => (of ? `${name} sorted ${sorted} of ${of}` : `${name} could not be checked`);
  const tone =
    (s.semSortable && s.semSorted < s.semSortable) || (s.lexSortable && s.lexSorted < s.lexSortable) ? 'warn' : 'ok';
  takeaways.push({
    tone,
    text: `<b>${esc(v.name)}</b>: ${part('ACS', s.semSorted, s.semSortable)}, ${part('native', s.lexSorted, s.lexSortable)} ${v.browse ? 'categories' : 'searches'} by price correctly.`,
  });
}
const browse = variants.filter((v) => v.browse);
if (browse.length && browse.every((v) => v.stats.fallback === v.stats.queries)) {
  takeaways.push({
    tone: 'info',
    text: 'Category pages were answered by <b>native search</b> even when Agentic Commerce Search was asked, so both columns show native results there.',
  });
}
const optionLabels = (c) => {
  const m = new Map();
  for (const r of c.results)
    for (const id of r.sortingOptions ?? [])
      m.set(norm(r.sortingOptionLabels?.[id] ?? id), r.sortingOptionLabels?.[id] ?? id);
  return m;
};
const lexOpts = optionLabels(base.lex);
const semOpts = optionLabels(base.sem);
const onlyLexOpts = [...lexOpts].filter(([k]) => !semOpts.has(k)).map(([, l]) => l);
if (onlyLexOpts.length)
  takeaways.push({
    tone: 'warn',
    text: `Sort options only native search offers (shoppers lose them with ACS): ${onlyLexOpts.map((l) => `<b>${esc(l)}</b>`).join(', ')}.`,
  });
const facets = (c) => {
  const m = new Map();
  for (const r of c.results) for (const f of r.refinements ?? []) m.set(f.attributeId, f.label ?? f.attributeId);
  return m;
};
const lexF = facets(base.lex);
const semF = facets(base.sem);
const onlyLexF = [...lexF].filter(([k]) => !semF.has(k));
const onlySemF = [...semF].filter(([k]) => !lexF.has(k));
if (onlyLexF.length)
  takeaways.push({
    tone: 'warn',
    text: `Filters only native search returns: ${onlyLexF.map(([id, l]) => `<b>${esc(l)}</b> (${esc(id)})`).join(', ')}.`,
  });
if (onlySemF.length)
  takeaways.push({
    tone: 'info',
    text: `Filters only Agentic Commerce Search returns: ${onlySemF.map(([id, l]) => `<b>${esc(l)}</b> (${esc(id)})`).join(', ')}.`,
  });
for (const v of variants.filter((x) => x !== base && !x.browse && !x.dirLex && !x.dirSem)) {
  const newZero = v.stats.semOnlyZero.filter((q) => !s0.semOnlyZero.includes(q));
  if (newZero.length)
    takeaways.push({tone: 'warn', text: `<b>${esc(v.name)}</b>: ACS also finds nothing for ${list(newZero)}.`});
}
const failedTotal = variants.reduce((n, v) => n + v.stats.failed, 0);
if (failedTotal)
  takeaways.push({
    tone: 'warn',
    text: `${failedTotal} requests failed across all checks; they are left out of the numbers.`,
  });

// --- HTML -------------------------------------------------------------------

const dots = (shared, depth, twins = 0) => {
  if (shared === undefined) return '<span class="muted">–</span>';
  const cells = Array.from(
    {length: depth},
    (_, i) => `<i class="${i < shared ? 'on' : i < shared + twins ? 'twin' : ''}"></i>`,
  ).join('');
  const more = twins ? ` <span class="twinnum">+${twins} same name</span>` : '';
  return `<span class="match"><span class="dots" title="${shared} of the top ${depth} products are in both lists${twins ? `; ${twins} more have the same name under another ID` : ''}">${cells}</span> <span class="num">${shared}/${depth}</span>${more}</span>`;
};
const count = (r) =>
  !r
    ? '–'
    : !ok(r)
      ? '<span class="bad">failed</span>'
      : (r.total ?? 0) === 0
        ? '<span class="zero">0</span>'
        : r.total;
const top = (hits) => (hits?.[0] ? esc(hits[0].productName ?? hits[0].productId) : '<span class="muted">–</span>');
const money = (p) => (typeof p === 'number' ? p.toFixed(2) : '');

function noteFor(r) {
  if (!r.lh || !r.sh) return '<span class="tag bad">Request failed</span>';
  if (!r.sh.length && r.lh.length) return '<span class="tag warn">ACS found nothing</span>';
  if (!r.lh.length && r.sh.length) return '<span class="tag info">Native found nothing</span>';
  if (!r.lh.length && !r.sh.length) return '<span class="tag muted">Neither found anything</span>';
  const notes = [];
  if (r.lh[0] && r.sh[0] && same(r.lh[0], r.sh[0])) notes.push('<span class="tag ok">Same first product</span>');
  const l = r.lexR.total ?? 0;
  const s = r.semR.total ?? 0;
  if (Math.max(l, s) >= 3 * Math.max(1, Math.min(l, s)) && Math.max(l, s) >= 20)
    notes.push(`<span class="tag info">${l > s ? 'Native' : 'ACS'} finds far more</span>`);
  if (r.semServed && r.semServed !== 'semantic')
    notes.push('<span class="tag info">ACS not used (native answered)</span>');
  return notes.join(' ');
}

function sideBySide(r) {
  const col = (title, hits, other, cls) => {
    if (!hits) return `<div class="list"><h4 class="${cls}">${title}</h4><p class="muted">Request failed</p></div>`;
    if (!hits.length) return `<div class="list"><h4 class="${cls}">${title}</h4><p class="muted">No products</p></div>`;
    const items = hits
      .slice(0, TOP)
      .map((h) => {
        const both = other?.slice(0, TOP).some((x) => same(h, x));
        const twin =
          !both && other?.slice(0, TOP).some((x) => norm(x.productName) && norm(x.productName) === norm(h.productName));
        return `<li class="${both ? 'both' : twin ? 'twin' : ''}"><span>${esc(h.productName ?? h.productId)}</span><span class="price">${money(h.price)}</span></li>`;
      })
      .join('');
    return `<div class="list"><h4 class="${cls}">${title}</h4><ol>${items}</ol></div>`;
  };
  return `<div class="pair">${col('Native search', r.lh, r.sh, 'lex')}${col('Agentic Commerce Search', r.sh, r.lh, 'sem')}</div>`;
}

function queryTable(v) {
  const rows = v.rows
    .map(
      (r, i) => `<tr class="q" tabindex="0" aria-expanded="false" data-i="${i}">
      <td class="query"><span class="chev">▸</span>${esc(r.query)}</td>
      <td class="num">${count(r.lexR)}</td><td class="num">${count(r.semR)}</td>
      <td>${dots(r.shared, r.depth, r.twins)}</td>
      <td class="topcell">${top(r.lh)}</td><td class="topcell">${top(r.sh)}</td>
      <td>${noteFor(r)}</td></tr>
      <tr class="detail" hidden><td colspan="7">${sideBySide(r)}</td></tr>`,
    )
    .join('');
  return `<table class="main">
    <thead><tr><th>${v.browse ? 'Category' : 'Search'}</th><th class="num"><span class="key lex"></span>Native<br>results</th><th class="num"><span class="key sem"></span>ACS<br>results</th><th>Same products<br>in top ${TOP}</th><th><span class="key lex"></span>Native first product</th><th><span class="key sem"></span>ACS first product</th><th>Note</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function checkRow(v, i) {
  const s = v.stats;
  const sortCell = (sorted, of) =>
    of === undefined ? '' : `<span class="tag ${sorted === of ? 'ok' : 'warn'}">${sorted} of ${of} sorted</span>`;
  const native =
    [sortCell(s.lexSorted, s.lexSortable), s.lexZero ? `${s.lexZero} with no results` : '']
      .filter(Boolean)
      .join('<br>') || '<span class="muted">–</span>';
  const acs =
    [
      sortCell(s.semSorted, s.semSortable),
      s.semZero ? `${s.semZero} with no results` : '',
      s.fallback ? `<span class="tag info">native answered ${s.fallback} of ${s.queries}</span>` : '',
    ]
      .filter(Boolean)
      .join('<br>') || '<span class="muted">–</span>';
  return `<tr class="q" tabindex="0" aria-expanded="false" data-v="${i}">
    <td class="query"><span class="chev">▸</span>${esc(v.name)}</td>
    <td class="num">${s.queries}</td>
    <td>${s.avgShared === undefined ? '–' : `${s.avgShared.toFixed(1)} of ${TOP}`}</td>
    <td>${native}</td><td>${acs}</td></tr>
    <tr class="detail" hidden><td colspan="5">${queryTable(v)}</td></tr>`;
}

const tone = {ok: '✓', warn: '!', info: 'i'};
const glance = [
  ['Searches tested', s0.queries, ''],
  [
    'Same products in top 10',
    s0.avgShared === undefined ? '–' : `${s0.avgShared.toFixed(1)} of ${TOP}`,
    `on average, ${similarityWords(s0.avgShared)}`,
  ],
  ['ACS found nothing', s0.semOnlyZero.length, 'searches where native search found products'],
  ['Checks run', variants.length, 'search, sorting, filters, category pages'],
];

const findings = variants.filter((v) => v.analysis);
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(args.title ?? `${meta.siteId}: native search vs Agentic Commerce Search`)}</title>
<style>
:root{--bg:#f7f8fa;--panel:#fff;--ink:#1d2330;--muted:#667085;--line:#e4e7ec;--lex:#c2410c;--sem:#0b8a6b;--accent:#0b5cab;
--ok:#067647;--ok-bg:#ecfdf3;--warn:#b54708;--warn-bg:#fffaeb;--info:#175cd3;--info-bg:#eff8ff;--bad:#b42318;--both:#dcfae6;--twin:#fef0c7}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--panel:#171b23;--ink:#e6e9ef;--muted:#98a2b3;--line:#2a303c;--accent:#6aa9ff;
--ok:#47cd89;--ok-bg:#0b2a1c;--warn:#fdb022;--warn-bg:#2e2108;--info:#84caff;--info-bg:#0f2240;--bad:#f97066;--both:#12382a;--twin:#3a2e0c}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}
.wrap{max-width:1180px;margin:0 auto;padding:28px 28px 60px}
h1{font-size:24px;margin:0 0 6px}h2{font-size:18px;margin:34px 0 6px}.lead{color:var(--muted);margin:0 0 6px}
.meta{color:var(--muted);font-size:13px}.meta b{color:var(--ink)}
.key{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}.key.lex{background:var(--lex)}.key.sem{background:var(--sem)}
.glance{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:20px 0}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card .l{color:var(--muted);font-size:13px}.card .v{font-size:28px;font-weight:700}.card .s{color:var(--muted);font-size:12.5px}
.takeaways{list-style:none;padding:0;margin:10px 0}.takeaways li{display:flex;gap:12px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin-bottom:8px}
.takeaways .ic{flex:0 0 22px;height:22px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px}
.ic.ok{background:var(--ok-bg);color:var(--ok)}.ic.warn{background:var(--warn-bg);color:var(--warn)}.ic.info{background:var(--info-bg);color:var(--info)}
.hint{color:var(--muted);font-size:13.5px;margin:0 0 10px}
table{width:100%;border-collapse:separate;border-spacing:0;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:middle}th{font-size:12.5px;color:var(--muted);font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums}.query{font-weight:600}.topcell{font-size:13.5px;max-width:230px}
tr.q{cursor:pointer}tr.q:hover{background:var(--bg)}tr.q:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.chev{display:inline-block;width:16px;color:var(--muted);transition:transform .15s}tr.q[aria-expanded=true]>td>.chev{transform:rotate(90deg)}
tr.detail>td{background:var(--bg);padding:14px}
.dots{display:inline-flex;gap:3px;vertical-align:middle}.dots i{width:9px;height:9px;border-radius:2px;background:var(--line)}.dots i.on{background:var(--sem)}.dots i.twin{background:#f5b83d}.match{white-space:nowrap}.twinnum{display:block;font-size:11.5px;color:var(--warn)}
.tag{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;margin:1px 0}
.tag.ok{background:var(--ok-bg);color:var(--ok)}.tag.warn{background:var(--warn-bg);color:var(--warn)}.tag.info{background:var(--info-bg);color:var(--info)}.tag.bad{color:var(--bad)}.tag.muted,.muted{color:var(--muted)}
.zero{color:var(--warn);font-weight:700}.bad{color:var(--bad)}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media (max-width:760px){.pair{grid-template-columns:1fr}}
.list{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.list h4{margin:0;padding:9px 12px;font-size:13.5px;border-bottom:1px solid var(--line);border-top:3px solid}.list h4.lex{border-top-color:var(--lex)}.list h4.sem{border-top-color:var(--sem)}
.list ol{margin:0;padding:4px 0 4px 34px}.list li{padding:4px 12px 4px 4px;font-size:13.5px}.list li span{display:inline}.list .price{float:right;color:var(--muted);font-variant-numeric:tabular-nums}
.list li.both{background:var(--both)}.list li.twin{background:var(--twin)}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--muted);margin:8px 0}.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:5px}
table.main{border-radius:10px}table.main th,table.main td{padding:8px 10px}
dl.gloss{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:6px 18px}dl.gloss dt{font-weight:600;margin-top:10px}dl.gloss dd{margin:2px 0 10px;color:var(--muted)}
details.tech{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 16px;margin-top:10px}details.tech summary{cursor:pointer;font-weight:600}
details.tech li{margin:6px 0;font-size:13.5px}code{font-size:12.5px}
footer{color:var(--muted);font-size:12px;margin-top:30px}
</style></head><body><div class="wrap">
<h1>${esc(args.title ?? `${meta.siteId}: native search vs Agentic Commerce Search`)}</h1>
<p class="lead">The same searches were sent to both search engines through the Shopper Search API: <span class="key lex"></span><b>native search</b> (lexical, word matching) and <span class="key sem"></span><b>Agentic Commerce Search</b> (ACS, semantic, meaning matching). This page shows where their results differ. It does not judge which is better.</p>
<p class="meta">Site <b>${esc(meta.siteId)}</b> · Org <b>${esc(meta.organizationId)}</b> · Captured <b>${esc(
  String(base.lex.capturedAt ?? '')
    .slice(0, 16)
    .replace('T', ' '),
)} UTC</b> · Up to <b>${esc(meta.limit)}</b> products per search</p>

<div class="glance">${glance.map(([l, v, s]) => `<div class="card"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('')}</div>

<h2>What stands out</h2>
<ul class="takeaways">${takeaways.map((t) => `<li><span class="ic ${t.tone}">${tone[t.tone]}</span><span>${t.text}</span></li>`).join('')}</ul>

<h2>Search results, query by query</h2>
<p class="hint">Default order, no filters. <b>Same products in top ${TOP}</b>: each square is one of the first ${TOP} products; a green square means that product also appears in the other engine's first ${TOP} (in any position); a yellow square means a product with the same name is there under a different product ID. Click a row to see both lists.</p>
<div class="legend"><span><i style="background:var(--both)"></i>In both top ${TOP} lists</span><span><i style="background:var(--twin)"></i>Same name in the other list, different product ID</span></div>
${queryTable(base)}

<h2>Sorting, filters, and category pages</h2>
<p class="hint">Each row is one check, run on the same searches (or on category pages). <b>Sorted</b> counts the searches whose listed prices follow the requested order. Click a row to see every search for that check.</p>
<table><thead><tr><th>Check</th><th class="num">Searches</th><th>Same products in top ${TOP}</th><th><span class="key lex"></span>Native search</th><th><span class="key sem"></span>Agentic Commerce Search</th></tr></thead>
<tbody>${variants
  .filter((v) => v !== base)
  .map((v) => checkRow(v, variants.indexOf(v)))
  .join('')}</tbody></table>

<h2>Words used on this page</h2>
<dl class="gloss">
<dt>Same products in top ${TOP} (also called overlap)</dt><dd>Take the first ${TOP} products each engine shows for a search and count how many are in both lists, in any order. 10 of 10 means the same products (perhaps in a different order); 0 of 10 means completely different products. If one engine returns fewer than ${TOP}, the shorter list is used, so 3/5 means 3 of 5.</dd>
<dt>Same first product</dt><dd>Both engines put the same product in first place.</dd>
<dt>Native answered (ACS not used)</dt><dd>ACS was asked, but the platform sent the request to native search instead. This happens on category pages and for some single-word searches.</dd>
<dt>Sorted</dt><dd>The prices shown follow the requested order (low to high or high to low). Products that show a starting price for a group can make a correct sort look out of order.</dd>
<dt>Same name, different product ID</dt><dd>The same product appears under two IDs (for example a variation group and its case-pack version). It counts as different, which lowers "same products".</dd>
</dl>

${
  findings.length
    ? `<details class="tech"><summary>Technical details from <code>b2c search analyze</code></summary>${findings
        .map(
          (v) =>
            `<p><b>${esc(v.name)}</b> <span class="muted">(${esc(v.analysis.file)})</span></p><ul>${v.analysis.findings
              .map(
                (f) =>
                  `<li><code>${esc(f.code)}</code> ${esc(f.message)}${f.queries?.length ? ` <span class="muted">Queries: ${esc(f.queries.join(', '))}</span>` : ''}</li>`,
              )
              .join('')}</ul>`,
        )
        .join('')}</details>`
    : ''
}
<footer>Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from ${esc(variants.flatMap((v) => [...v.files, ...(v.analysis ? [v.analysis.file] : [])]).join(', '))}. Read-only: the capture files are not changed.</footer>
</div>
<script>
document.querySelectorAll('tr.q').forEach(tr=>{
  const t=()=>{const d=tr.nextElementSibling;d.hidden=!d.hidden;tr.setAttribute('aria-expanded',!d.hidden)};
  tr.addEventListener('click',e=>{if(e.target.closest('tr.q')===tr)t()});
  tr.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target===tr){e.preventDefault();t()}});
});
</script></body></html>
`;

writeFileSync(args.output, html);
console.log(`Wrote ${args.output}: ${variants.length} checks (${variants.map((v) => v.name).join('; ')})`);
