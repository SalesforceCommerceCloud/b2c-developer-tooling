#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Builds a plain-language HTML report of the storefront search page with Agentic Commerce
// Search on and off, next to the Shopper Search API with ACS (semantic) and native (lexical)
// search. It reads the files this skill writes, by name:
//
//   storefront-acs-on<sort>.json   storefront-acs-off<sort>.json
//   scapi-semantic<api><sort>.json scapi-lexical<api><sort>.json
//
// where <sort> is "", -relevance, -price-asc, or -price-desc and <api> is --api-suffix
// (default -24). A missing file is shown as "Not captured yet", so the report can be built
// after phase 1. It only reads the captures. No dependencies.
//
// Usage:
//   node build-storefront-report.mjs [--dir .] [--output storefront-acs-report.html] [--title "..."] [--api-suffix -24]

import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';

const {values: args} = parseArgs({
  options: {
    dir: {type: 'string', default: '.'},
    output: {type: 'string', default: 'storefront-acs-report.html'},
    title: {type: 'string'},
    'api-suffix': {type: 'string', default: '-24'},
    help: {type: 'boolean', short: 'h', default: false},
  },
});

if (args.help) {
  console.log(`Build a plain-language HTML report: storefront with ACS on and off, API with ACS and native.

  --dir <folder>        Folder with the storefront-acs-* and scapi-* captures (default .)
  --output <file>       Output HTML (default storefront-acs-report.html)
  --title <text>        Report title
  --api-suffix <text>   Suffix of the API captures, as in scapi-semantic-24.json (default -24)`);
  process.exit(0);
}

const TOP = 10;
const SHOW = 5;
const API = args['api-suffix'];

const COLS = [
  {
    key: 'on',
    label: 'Storefront · ACS on',
    short: 'Storefront with ACS on',
    file: (s) => `storefront-acs-on${s}.json`,
    color: '#7c3aed',
  },
  {
    key: 'off',
    label: 'Storefront · ACS off',
    short: 'Storefront with ACS off',
    file: (s) => `storefront-acs-off${s}.json`,
    color: '#db2777',
  },
  {
    key: 'sem',
    label: 'API · ACS',
    short: 'API with ACS',
    file: (s) => `scapi-semantic${API}${s}.json`,
    color: '#0b8a6b',
  },
  {
    key: 'lex',
    label: 'API · Native',
    short: 'API with native search',
    file: (s) => `scapi-lexical${API}${s}.json`,
    color: '#c2410c',
  },
];
const CHECKS = [
  {suffix: '', name: 'Default order'},
  {suffix: '-relevance', name: 'Sorted by relevance'},
  {suffix: '-price-asc', name: 'Sorted by price, low to high', dir: 'up'},
  {suffix: '-price-desc', name: 'Sorted by price, high to low', dir: 'down'},
];

// --- Load ---------------------------------------------------------------------

const files = [];
function load(file) {
  const path = join(args.dir, file);
  if (!existsSync(path)) return undefined;
  const c = JSON.parse(readFileSync(path, 'utf8'));
  if (c?.schemaVersion !== 1 || !Array.isArray(c.results)) throw new Error(`${file} is not a search capture`);
  files.push(file);
  return c;
}

const checks = CHECKS.map((ch) => ({
  ...ch,
  caps: Object.fromEntries(COLS.map((c) => [c.key, load(c.file(ch.suffix))])),
})).filter((ch) => Object.values(ch.caps).some(Boolean));
if (!checks.length) {
  console.error(`ERROR: no storefront-acs-*.json or scapi-*${API}*.json captures in ${args.dir}`);
  process.exit(2);
}

// --- Compare ------------------------------------------------------------------

// Storefront tiles carry the master ID (100410) where the API returns its variation group
// (VG-100410), so IDs also match with a leading uppercase prefix such as "VG-" removed.
const ids = (h) =>
  [h.productId, h.representedProductId].filter(Boolean).flatMap((id) => [id, String(id).replace(/^[A-Z]+-/, '')]);
const same = (a, b) => ids(b).some((id) => ids(a).includes(id));
const norm = (s) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const ok = (r) =>
  r && r.error == null && (r.status === undefined || r.status === 0 || (r.status >= 200 && r.status < 300));
const hitsOf = (r) => (ok(r) ? (r.hits ?? []) : undefined);

function common(a, b) {
  if (!a?.length || !b?.length) return undefined;
  const depth = Math.min(TOP, a.length, b.length);
  return {n: a.slice(0, depth).filter((h) => b.slice(0, depth).some((x) => same(h, x))).length, depth};
}

function priceOrder(hits) {
  const p = (hits ?? []).map((h) => h.price).filter((x) => typeof x === 'number');
  if (p.length < 2) return undefined;
  let up = true;
  let down = true;
  for (let i = 1; i < p.length; i++) {
    if (p[i] < p[i - 1]) up = false;
    if (p[i] > p[i - 1]) down = false;
  }
  return up && down ? 'flat' : up ? 'up' : down ? 'down' : 'mixed';
}

// Pairs compared in the Comparison column, most important first.
const PAIRS = [
  {a: 'on', b: 'off', text: 'Storefront ACS on vs off'},
  {a: 'on', b: 'sem', text: 'Storefront ACS on vs API · ACS'},
  {a: 'off', b: 'lex', text: 'Storefront ACS off vs API · Native'},
  {a: 'sem', b: 'lex', text: 'API · ACS vs API · Native'},
];

for (const ch of checks) {
  const queries = [];
  for (const c of COLS)
    for (const r of ch.caps[c.key]?.results ?? [])
      if (!queries.some((q) => q.toLowerCase() === String(r.query).toLowerCase())) queries.push(String(r.query));
  ch.rows = queries.map((query) => {
    const res = Object.fromEntries(
      COLS.map((c) => [
        c.key,
        ch.caps[c.key]?.results.find((r) => String(r.query).toLowerCase() === query.toLowerCase()),
      ]),
    );
    const hits = Object.fromEntries(COLS.map((c) => [c.key, hitsOf(res[c.key])]));
    const order = Object.fromEntries(COLS.map((c) => [c.key, priceOrder(hits[c.key])]));
    const pairs = PAIRS.map((p) => ({...p, ...common(hits[p.a], hits[p.b])}));
    return {query, res, hits, order, pairs};
  });
  ch.avg = PAIRS.map((p, i) => {
    const xs = ch.rows.map((r) => r.pairs[i]).filter((x) => x.depth);
    return {...p, value: xs.length ? xs.reduce((s, x) => s + (x.n / x.depth) * TOP, 0) / xs.length : undefined};
  });
}
const base = checks.find((c) => c.suffix === '') ?? checks[0];

// --- Text helpers ---------------------------------------------------------------

const ENT = {amp: '&', reg: '®', trade: '™', copy: '©', quot: '"', apos: "'", nbsp: ' '};
const esc = (s) =>
  String(s ?? '')
    .replace(/&(amp|reg|trade|copy|quot|apos|nbsp);/g, (_, e) => ENT[e])
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('h') ? 'es' : 's'}`;
const quoteList = (xs, n = 6) => {
  const q = xs.slice(0, n).map((x) => `“${esc(x)}”`);
  return xs.length > n ? `${q.join(', ')} and ${xs.length - n} more` : q.join(', ');
};
const point = (tone, text) => `<li class="${tone}">${text}</li>`;
const points = (xs) => `<ul class="points">${xs.join('')}</ul>`;
const dot = (key) => `<span class="key" style="background:${COLS.find((c) => c.key === key).color}"></span>`;
const pathOf = (u) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
const pending = (ch, key) => !ch.caps[key];

// --- Table 1: every search ------------------------------------------------------

// Green: the product is also in the top 10 of the column it is compared with first.
const PARTNER = {on: 'off', off: 'on', sem: 'on', lex: 'off'};

function cell(ch, row, key) {
  if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
  const r = row.res[key];
  if (!r) return '<span class="muted">Not in this capture</span>';
  if (!ok(r)) return `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
  const hits = row.hits[key];
  if (r.redirected && !hits.length)
    return `<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
  const total = `<div class="total">${(r.total ?? hits.length).toLocaleString('en-US')} result${r.total === 1 ? '' : 's'}</div>`;
  if (!hits.length) return `${total}<span class="zero">No products</span>`;
  const other = row.hits[PARTNER[key]]?.slice(0, TOP);
  const li = (h) => {
    const both = other?.some((x) => same(h, x));
    const twin = !both && other?.some((x) => norm(x.productName) && norm(x.productName) === norm(h.productName));
    const price = typeof h.price === 'number' ? `<span class="price">${h.price.toFixed(2)}</span>` : '';
    return `<li class="${both ? 'both' : twin ? 'twin' : ''}">${price}<span>${esc(h.productName ?? h.productId)}</span></li>`;
  };
  const rest = hits.slice(SHOW, TOP).map(li).join('');
  return `${total}<ol>${hits.slice(0, SHOW).map(li).join('')}</ol>${rest ? `<details><summary>Show ${Math.min(TOP, hits.length) - SHOW} more</summary><ol start="${SHOW + 1}">${rest}</ol></details>` : ''}`;
}

function compareRow(ch, row) {
  const out = [];
  const label = Object.fromEntries(COLS.map((c) => [c.key, c.short]));
  for (const p of row.pairs) {
    if (pending(ch, p.a) || pending(ch, p.b)) {
      if (p.a === 'on' && p.b === 'off') out.push(point('muted', `ACS off is not captured yet.`));
      continue;
    }
    if (!p.depth) continue;
    const tone = p.n >= Math.ceil(p.depth * 0.7) ? 'ok' : p.n === 0 ? 'warn' : 'info';
    const what =
      p.n === 0 ? `<b>none of the top ${p.depth}</b> the same` : `<b>${p.n} of the top ${p.depth}</b> the same`;
    out.push(point(tone, `${esc(p.text)}: ${what}.`));
  }
  const avail = COLS.filter((c) => !pending(ch, c.key) && row.hits[c.key]);
  const zero = avail.filter((c) => row.hits[c.key].length === 0 && !row.res[c.key]?.redirected);
  const some = avail.filter((c) => row.hits[c.key].length > 0);
  if (zero.length && some.length)
    out.push(point('warn', `No results: ${zero.map((c) => esc(label[c.key])).join(', ')}.`));
  if (!some.length && zero.length) out.push(point('muted', 'No source found anything.'));
  const redirected = COLS.filter((c) => row.res[c.key]?.redirected);
  if (redirected.length)
    out.push(
      point('info', `The storefront sends this search to another page (a search redirect), so it has no result list.`),
    );
  const on = row.res.on;
  const off = row.res.off;
  if (ok(on) && ok(off) && on.total && off.total) {
    const [hi, lo] = on.total > off.total ? [on.total, off.total] : [off.total, on.total];
    if (hi >= 20 && hi >= 3 * lo)
      out.push(
        point(
          'info',
          `The storefront finds far more with ACS ${on.total > off.total ? 'on' : 'off'} (${on.total} vs ${off.total}).`,
        ),
      );
  }
  if (ch.dir) {
    const wrong = COLS.filter((c) => row.order[c.key] && row.order[c.key] !== ch.dir && row.order[c.key] !== 'flat');
    if (wrong.length) out.push(point('warn', `Not in price order: ${wrong.map((c) => esc(label[c.key])).join(', ')}.`));
  }
  return points(out);
}

const searchTable = (ch) =>
  ch.rows
    .map(
      (row) =>
        `<tr><th scope="row" class="query">${esc(row.query)}</th>${COLS.map((c) => `<td class="src">${cell(ch, row, c.key)}</td>`).join('')}<td class="cmp">${compareRow(ch, row)}</td></tr>`,
    )
    .join('');

// --- Table 2: sorting and sort options --------------------------------------------

function checkCell(ch, key) {
  if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
  const rows = ch.rows.filter((r) => r.res[key]);
  const failed = rows.filter((r) => !ok(r.res[key]));
  const good = rows.filter((r) => ok(r.res[key]));
  const zero = good.filter((r) => r.hits[key].length === 0 && !r.res[key].redirected);
  const redirected = good.filter((r) => r.res[key].redirected);
  const lines = [];
  const sort = ch.caps[key].request?.sort;
  lines.push(`<span class="small">Sort ID <code>${esc(sort ?? 'default')}</code></span>`);
  if (ch.dir) {
    const sortable = good.filter((r) => r.order[key]);
    const sorted = sortable.filter((r) => r.order[key] === ch.dir || r.order[key] === 'flat');
    lines.push(
      `<span class="tag ${sorted.length === sortable.length ? 'ok' : 'warn'}">Price order correct on ${sorted.length} of ${plural(sortable.length, 'search')}</span>`,
    );
    const not = sortable.filter((r) => !sorted.includes(r));
    if (not.length) lines.push(`<span class="small">Not in price order: ${quoteList(not.map((r) => r.query))}</span>`);
  }
  lines.push(zero.length ? `${plural(zero.length, 'search')} with no results` : 'Every search found products');
  if (redirected.length)
    lines.push(`<span class="small">Redirected: ${quoteList(redirected.map((r) => r.query))}</span>`);
  if (failed.length) lines.push(`<span class="bad">${plural(failed.length, 'search')} failed</span>`);
  return lines.map((x) => `<div>${x}</div>`).join('');
}

function checkCompare(ch) {
  const out = [];
  for (const a of ch.avg) {
    if (pending(ch, a.a) || pending(ch, a.b)) {
      if (a.a === 'on' && a.b === 'off') out.push(point('muted', `ACS off is not captured yet.`));
      continue;
    }
    if (a.value === undefined) continue;
    out.push(
      point(
        a.value >= 7 ? 'ok' : 'info',
        `${esc(a.text)}: on average <b>${a.value.toFixed(1)} of the top ${TOP}</b> the same.`,
      ),
    );
  }
  return points(out);
}

function optionsOf(capture) {
  const m = new Map();
  for (const r of capture?.results ?? [])
    for (const id of r.sortingOptions ?? []) m.set(id, r.sortingOptionLabels?.[id] ?? id);
  return m;
}
function optionsRow() {
  const opts = Object.fromEntries(COLS.map((c) => [c.key, base.caps[c.key] ? optionsOf(base.caps[c.key]) : undefined]));
  const cellOf = (key) =>
    !opts[key]
      ? '<span class="muted">Not captured yet</span>'
      : opts[key].size
        ? `<ul class="plain">${[...opts[key]].map(([id, l]) => `<li>${esc(l)} <code>${esc(id)}</code></li>`).join('')}</ul>`
        : '<span class="muted">None returned</span>';
  const out = [];
  const labels = (m) => new Set([...m.values()].map(norm));
  if (opts.on && opts.sem) {
    const sameAsAcs =
      [...labels(opts.on)].every((l) => labels(opts.sem).has(l)) && [...opts.on.keys()].every((id) => opts.sem.has(id));
    out.push(
      sameAsAcs
        ? point('ok', 'With ACS on, the storefront menu offers the ACS sort options.')
        : point('warn', 'With ACS on, the storefront menu differs from the ACS sort options.'),
    );
  }
  if (opts.off && opts.on) {
    const changed = [...opts.off.keys()].some((id) => !opts.on.has(id)) || opts.off.size !== opts.on.size;
    out.push(
      changed
        ? point('ok', 'With ACS off, the storefront menu changes to other sort options.')
        : point('warn', 'With ACS off, the storefront menu still lists the ACS sort options; the page may be cached.'),
    );
  } else if (!opts.off) out.push(point('muted', 'ACS off is not captured yet.'));
  if (opts.sem && opts.lex) {
    const onlyLex = [...opts.lex.values()].filter((l) => !labels(opts.sem).has(norm(l)));
    if (onlyLex.length)
      out.push(point('info', `Only native search offers ${onlyLex.map((l) => `<b>${esc(l)}</b>`).join(', ')}.`));
  }
  return `<tr><th scope="row" class="query">Sort options offered</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp">${points(out)}</td></tr>`;
}

// --- Page -----------------------------------------------------------------------

const anyCap = Object.values(base.caps).find(Boolean);
const sfCap = base.caps.on ?? base.caps.off;
const apiCap = base.caps.sem ?? base.caps.lex;
const siteId = apiCap?.request?.siteId ?? '';
const title = args.title ?? `${siteId ? `${siteId} ` : ''}storefront search: Agentic Commerce Search on vs off`;
const captured = checks
  .flatMap((ch) => Object.values(ch.caps).filter(Boolean))
  .map((c) => c.capturedAt)
  .filter(Boolean)
  .sort();
const when = captured.length
  ? `${captured[0].slice(0, 16).replace('T', ' ')} – ${captured.at(-1).slice(0, 16).replace('T', ' ')} UTC`
  : '';
const missing = COLS.filter((c) => checks.every((ch) => pending(ch, c.key)));
const head = (first) =>
  `<thead><tr><th>${first}</th>${COLS.map((c) => `<th class="src" style="border-top-color:${c.color}">${dot(c.key)}${esc(c.label)}</th>`).join('')}<th>Comparison</th></tr></thead>`;
const colgroup =
  '<colgroup><col class="c1">' + COLS.map(() => '<col class="cs">').join('') + '<col class="cc"></colgroup>';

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
col.c1{width:10%}col.cs{width:18%}col.cc{width:18%}
td.src,td.cmp{border-left:1px solid var(--line)}td.cmp{background:color-mix(in srgb,var(--bg) 55%,var(--panel))}
.query{font-weight:600}.total{font-weight:700;margin-bottom:3px}
ol{margin:0;padding-left:20px}ol li{padding:1px 3px;border-radius:4px;font-size:12.5px}ol li.both{background:var(--both)}ol li.twin{background:var(--twin)}
.price{float:right;color:var(--muted);font-variant-numeric:tabular-nums;margin-left:6px}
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
footer{color:var(--muted);font-size:12px;margin-top:24px}
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
<p class="lead">The same searches on the storefront search page with Agentic Commerce Search (ACS) switched on and switched off, next to the Shopper Search API answering with ACS and with native search. This page shows how the results differ. It does not judge which is better.</p>
<p class="meta">${sfCap?.request?.baseUrl ? `Storefront <b>${esc(sfCap.request.baseUrl)}</b> · ` : ''}${siteId ? `Site <b>${esc(siteId)}</b> · ` : ''}Captured <b>${esc(when)}</b> · ${plural(base.rows.length, 'search')} · up to ${esc(anyCap?.request?.limit ?? '')} products each</p>
${missing.length ? `<p class="notice">Not captured yet: ${missing.map((c) => `${dot(c.key)}<b>${esc(c.label)}</b>`).join(', ')}. Those cells are empty until the capture is added and the report is built again.</p>` : ''}

<h2>1. Search results</h2>
<p class="hint">Each column lists the first ${SHOW} products of that source (open “Show more” for the rest of the top ${TOP}). Pick the order to show:</p>
<div class="tabs" role="group" aria-label="Order">${checks.map((ch, i) => `<button type="button" data-t="${i}" aria-pressed="${i === 0}">${esc(ch.name)}</button>`).join('')}</div>
<div class="legend"><span><i style="background:var(--both)"></i>Also in the top ${TOP} it is compared with: ACS on ↔ ACS off, API · ACS ↔ Storefront ACS on, API · Native ↔ Storefront ACS off</span><span><i style="background:var(--twin)"></i>Same name there, under another product ID</span><span>Product IDs also match without a variation group prefix, so <code>100410</code> and <code>VG-100410</code> are the same product</span></div>
${checks.map((ch, i) => `<table class="t1" data-t="${i}"${i ? ' hidden' : ''}>${colgroup}${head('Search')}<tbody>${searchTable(ch)}</tbody></table>`).join('')}

<h2>2. Sorting and sort options</h2>
<p class="hint">Each row is one order, run on all searches. “Price order correct” counts the result lists whose prices follow the requested order. “The same” counts the products both sources have in their top ${TOP}, in any order.</p>
<table>${colgroup}${head('Check')}<tbody>${checks
  .map(
    (ch) =>
      `<tr><th scope="row" class="query">${esc(ch.name)}</th>${COLS.map((c) => `<td class="src">${checkCell(ch, c.key)}</td>`).join('')}<td class="cmp">${checkCompare(ch)}</td></tr>`,
  )
  .join('')}${optionsRow()}</tbody></table>

<footer>Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from ${esc(files.join(', '))}. The capture files are only read, never changed.</footer>
</div>
<script>
document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>{
  document.querySelectorAll('.tabs button').forEach(x=>x.setAttribute('aria-pressed',x===b));
  document.querySelectorAll('table.t1').forEach(t=>t.hidden=t.dataset.t!==b.dataset.t);
}));
</script></body></html>
`;

writeFileSync(args.output, html);
console.log(
  `Wrote ${args.output}: ${plural(base.rows.length, 'search')}, ${checks.length} orders${missing.length ? `; not captured yet: ${missing.map((c) => c.label).join(', ')}` : ''}`,
);
