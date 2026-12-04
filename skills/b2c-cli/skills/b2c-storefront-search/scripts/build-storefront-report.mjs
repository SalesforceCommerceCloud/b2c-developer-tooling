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

const missingCell = () => '<span class="muted">Not in this capture</span>';
// Order name, with the number of searches when the order ran on a sample of the queries.
const checkName = (ch) => (ch.sampled ? `${ch.name} (${plural(ch.rows.length, 'sample search')})` : ch.name);

function cell(ch, row, key) {
  if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
  const r = row.res[key];
  if (!r) return missingCell(ch, key);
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

// --- Table 3: total products found --------------------------------------------------

const label = Object.fromEntries(COLS.map((c) => [c.key, c.short]));
const fmt = (n) => Number(n).toLocaleString('en-US');
const totalOf = (r) => (ok(r) && !(r.redirected && !r.hits?.length) ? (r.total ?? r.hits?.length ?? 0) : undefined);
const COUNT_PAIRS = [
  {a: 'on', b: 'off', text: 'Storefront ACS on vs off'},
  {a: 'sem', b: 'lex', text: 'API · ACS vs API · Native'},
  {a: 'on', b: 'sem', text: 'Storefront ACS on vs API · ACS'},
  {a: 'off', b: 'lex', text: 'Storefront ACS off vs API · Native'},
];

function unavailable(ch, row, key) {
  if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
  const r = row.res[key];
  if (!r) return missingCell(ch, key);
  if (!ok(r)) return `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
  if (r.redirected && !row.hits[key].length)
    return `<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
  return undefined;
}

function totalCell(row, key) {
  const not = unavailable(base, row, key);
  if (not) return not;
  const t = totalOf(row.res[key]);
  return t === 0 ? '<span class="zero">0</span>' : `<span class="total">${fmt(t)}</span>`;
}

function totalCompare(row) {
  const out = [];
  for (const p of COUNT_PAIRS) {
    if (pending(base, p.a) || pending(base, p.b)) {
      if (p.a === 'on' && p.b === 'off') out.push(point('muted', 'ACS off is not captured yet.'));
      continue;
    }
    const a = totalOf(row.res[p.a]);
    const b = totalOf(row.res[p.b]);
    if (a === undefined || b === undefined) continue;
    if (a === b) {
      out.push(point('ok', `${esc(p.text)}: the same count (${fmt(a)}).`));
      continue;
    }
    const [hi, lo] = a > b ? [a, b] : [b, a];
    const more = a > b ? label[p.a] : label[p.b];
    const big = lo === 0 || hi >= 1.5 * lo;
    out.push(
      point(
        lo === 0 ? 'warn' : big ? 'info' : 'ok',
        `${esc(p.text)}: ${esc(more)} finds ${lo === 0 ? `<b>${fmt(hi)}</b>, the other none` : `<b>${fmt(hi - lo)} more</b> (${fmt(a)} vs ${fmt(b)})`}.`,
      ),
    );
  }
  return points(out);
}

function totalSummary() {
  const cellOf = (key) => {
    if (pending(base, key)) return '<span class="muted">Not captured yet</span>';
    const ts = base.rows.map((r) => totalOf(r.res[key])).filter((t) => t !== undefined);
    if (!ts.length) return '<span class="muted">No counts</span>';
    const sorted = [...ts].sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)];
    return `<div>Median <b>${fmt(median)}</b> per search</div><div class="small">Range ${fmt(sorted[0])} – ${fmt(sorted.at(-1))}</div><div>${plural(ts.filter((t) => t === 0).length, 'search')} with 0</div>`;
  };
  const out = [];
  for (const p of COUNT_PAIRS) {
    if (pending(base, p.a) || pending(base, p.b)) continue;
    let more = 0;
    let less = 0;
    let same = 0;
    for (const r of base.rows) {
      const a = totalOf(r.res[p.a]);
      const b = totalOf(r.res[p.b]);
      if (a === undefined || b === undefined) continue;
      if (a > b) more++;
      else if (a < b) less++;
      else same++;
    }
    if (more + less + same)
      out.push(
        point(
          'info',
          `${esc(p.text)}: ${esc(label[p.a])} finds more on <b>${more}</b>, ${esc(label[p.b])} on <b>${less}</b>, the same on <b>${same}</b>.`,
        ),
      );
  }
  if (!out.length) out.push(point('muted', 'Nothing to compare yet.'));
  return `<tr class="sum"><th scope="row" class="query">All searches</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp">${points(out)}</td></tr>`;
}

// --- Table 4: filters (facets) --------------------------------------------------------

// undefined: the capture has no filter data (an older storefront capture); [] : none shown.
const facetsOf = (r) => (ok(r) ? r.refinements : undefined);
const facetName = (f) => f.label ?? f.attributeId;
const facetKey = (f) => (f.attributeId === 'cgid' ? 'cgid' : norm(f.attributeId));
function sameFacet(f, list) {
  return list.find((x) => facetKey(x) === facetKey(f) || (f.label && x.label && norm(x.label) === norm(f.label)));
}
const OLD_SF = '<span class="muted">Filters are not in this capture; capture again with the current script</span>';

function facetCell(row, key) {
  const not = unavailable(base, row, key);
  if (not) return not;
  const fs = facetsOf(row.res[key]);
  if (fs === undefined) return key === 'on' || key === 'off' ? OLD_SF : '<span class="muted">No filter data</span>';
  if (!fs.length)
    return row.res[key].filtersFound === false
      ? '<span class="muted">No filter panel found on the page</span>'
      : '<span class="muted">No filters</span>';
  return `<ul class="plain">${fs
    .map((f) => {
      const vals = f.values ?? [];
      const top = vals
        .slice(0, 3)
        .map(
          (v) =>
            `${esc(v.label ?? v.value)}${v.hitCount !== undefined ? ` <span class="muted">${fmt(v.hitCount)}</span>` : ''}`,
        )
        .join(', ');
      return `<li><b>${esc(facetName(f))}</b> <span class="muted">${plural(vals.length, 'value')}</span>${top ? `<div class="small">${top}${vals.length > 3 ? ', …' : ''}</div>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

function facetDiff(fa, fb, p) {
  const out = [];
  const onlyA = fa.filter((f) => !sameFacet(f, fb));
  const onlyB = fb.filter((f) => !sameFacet(f, fa));
  const shared = fa.filter((f) => sameFacet(f, fb));
  const valueGaps = shared
    .map((f) => [f, sameFacet(f, fb)])
    .filter(([x, y]) => (x.values?.length ?? 0) !== (y.values?.length ?? 0))
    .map(([x, y]) => `${esc(facetName(x))} ${x.values?.length ?? 0} vs ${y.values?.length ?? 0}`);
  if (!fa.length && !fb.length) return [point('muted', `${esc(p.text)}: no filters on either.`)];
  if (!onlyA.length && !onlyB.length && !valueGaps.length)
    return [point('ok', `${esc(p.text)}: the same ${plural(shared.length, 'filter')} with the same number of values.`)];
  const bits = [];
  if (onlyA.length) bits.push(`only ${esc(label[p.a])}: <b>${onlyA.map((f) => esc(facetName(f))).join(', ')}</b>`);
  if (onlyB.length) bits.push(`only ${esc(label[p.b])}: <b>${onlyB.map((f) => esc(facetName(f))).join(', ')}</b>`);
  if (valueGaps.length) bits.push(`values ${valueGaps.join('; ')}`);
  out.push(point(onlyA.length || onlyB.length ? 'info' : 'ok', `${esc(p.text)}: ${bits.join('; ')}.`));
  return out;
}

function facetCompare(row) {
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
  const all = (key) => {
    const m = new Map();
    for (const r of base.rows)
      for (const f of facetsOf(r.res[key]) ?? []) {
        const k = facetKey(f);
        const e = m.get(k) ?? {f, n: 0};
        e.n++;
        m.set(k, e);
      }
    return m;
  };
  const sets = Object.fromEntries(COLS.map((c) => [c.key, pending(base, c.key) ? undefined : all(c.key)]));
  const hasData = (key) => base.rows.some((r) => facetsOf(r.res[key]) !== undefined);
  const cellOf = (key) =>
    !sets[key]
      ? '<span class="muted">Not captured yet</span>'
      : !hasData(key)
        ? key === 'on' || key === 'off'
          ? OLD_SF
          : '<span class="muted">No filter data</span>'
        : sets[key].size
          ? `<ul class="plain">${[...sets[key].values()].map((e) => `<li>${esc(facetName(e.f))} <span class="muted">on ${plural(e.n, 'search')}</span></li>`).join('')}</ul>`
          : '<span class="muted">No filters</span>';
  const out = [];
  for (const p of COUNT_PAIRS) {
    if (!sets[p.a] || !sets[p.b] || !hasData(p.a) || !hasData(p.b)) continue;
    const fa = [...sets[p.a].values()].map((e) => e.f);
    const fb = [...sets[p.b].values()].map((e) => e.f);
    const onlyA = fa.filter((f) => !sameFacet(f, fb)).map(facetName);
    const onlyB = fb.filter((f) => !sameFacet(f, fa)).map(facetName);
    out.push(
      !onlyA.length && !onlyB.length
        ? point('ok', `${esc(p.text)}: the same filters.`)
        : point(
            'info',
            `${esc(p.text)}: ${[onlyA.length && `only ${esc(label[p.a])}: <b>${onlyA.map(esc).join(', ')}</b>`, onlyB.length && `only ${esc(label[p.b])}: <b>${onlyB.map(esc).join(', ')}</b>`].filter(Boolean).join('; ')}.`,
          ),
    );
  }
  if (!out.length) out.push(point('muted', 'Nothing to compare yet.'));
  return `<tr class="sum"><th scope="row" class="query">All searches</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp">${points(out)}</td></tr>`;
}

// --- Tables 5 and 6: variant and price, API vs storefront ------------------------------

// Each storefront phase is compared with the API answering with the same engine.
const HYD = [
  {sf: 'on', api: 'sem', text: 'ACS on: storefront vs API · ACS'},
  {sf: 'off', api: 'lex', text: 'ACS off: storefront vs API · Native'},
];
const strip = (id) => String(id ?? '').replace(/^[A-Z]+-/, '');
const urlId = (u) => {
  try {
    const url = new URL(u);
    return url.searchParams.get('pid') ?? url.pathname.match(/-([A-Za-z0-9_]+)\.html$/)?.[1] ?? undefined;
  } catch {
    return undefined;
  }
};
const money = (n) => (typeof n === 'number' ? n.toFixed(2) : '–');

// Pairs every API product with the storefront tile for the same product on the same search.
function matchHits(sfHits, apiHits) {
  return apiHits.map((api) => {
    let sf = sfHits.find((h) => h.productId === api.productId);
    let how = sf && 'id';
    if (!sf) {
      sf = sfHits.find((h) => h.productId === strip(api.productId));
      how = sf && 'master';
    }
    if (!sf && api.representedProductId) {
      sf = sfHits.find((h) => same(h, {productId: api.representedProductId}));
      how = sf && 'represented';
    }
    if (!sf && norm(api.productName)) {
      sf = sfHits.find((h) => norm(h.productName) === norm(api.productName));
      how = sf && 'name';
    }
    return {api, sf, how};
  });
}
const pairOf = (row, h) => {
  const s = hitsOf(row.res[h.sf]);
  const a = hitsOf(row.res[h.api]);
  return s && a && !pending(base, h.sf) && !pending(base, h.api) ? matchHits(s, a) : undefined;
};

function detailCell(row, key, mode) {
  const not = unavailable(base, row, key);
  if (not) return not;
  const hits = row.hits[key];
  if (!hits.length) return '<span class="zero">No products</span>';
  const sf = key === 'on' || key === 'off';
  const li = (h) => {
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

function variantPoints(h, m) {
  const out = [];
  const found = m.filter((x) => x.sf);
  if (!m.length) return out;
  out.push(
    point(
      found.length === m.length ? 'ok' : found.length ? 'info' : 'warn',
      `${esc(h.text)}: <b>${found.length} of ${m.length}</b> API products are on the storefront page.`,
    ),
  );
  const master = found.filter((x) => x.how === 'master');
  if (master.length)
    out.push(
      point(
        'info',
        `${plural(master.length, 'product')} returned by the API as a variation group shown as the master tile (<code>${esc(master[0].api.productId)}</code> → <code>${esc(master[0].sf.productId)}</code>).`,
      ),
    );
  const variant = found.filter(
    (x) =>
      x.api.representedProductId &&
      strip(x.api.representedProductId) !== strip(x.api.productId) &&
      x.sf.productId !== x.api.representedProductId,
  );
  if (variant.length)
    out.push(
      point(
        'info',
        `${plural(variant.length, 'product')} where the API points at a variant the tile does not show (${variant
          .slice(0, 2)
          .map((x) => `<code>${esc(x.api.representedProductId)}</code> → tile <code>${esc(x.sf.productId)}</code>`)
          .join(', ')}).`,
      ),
    );
  const byName = found.filter((x) => x.how === 'name');
  if (byName.length)
    out.push(
      point(
        'warn',
        `${plural(byName.length, 'product')} matched by name only, under another ID (${byName
          .slice(0, 2)
          .map((x) => `<code>${esc(x.api.productId)}</code> ↔ <code>${esc(x.sf.productId)}</code>`)
          .join(', ')}).`,
      ),
    );
  const links = found.filter((x) => urlId(x.sf.url) && urlId(x.sf.url) !== x.sf.productId);
  if (links.length)
    out.push(point('info', `${plural(links.length, 'tile')} link to another product ID than the tile's own.`));
  const types = {};
  for (const x of m)
    if (x.api.hitType && x.api.hitType !== 'product') types[x.api.hitType] = (types[x.api.hitType] ?? 0) + 1;
  const t = Object.entries(types).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}${n === 1 ? '' : 's'}`);
  if (t.length) out.push(point('muted', `API hit types besides plain products: ${t.join(', ')}.`));
  return out;
}

function pricePoints(h, m) {
  const out = [];
  const found = m.filter((x) => x.sf && typeof x.api.price === 'number' && typeof x.sf.price === 'number');
  if (!found.length) return m.some((x) => x.sf) ? [point('muted', `${esc(h.text)}: no prices to compare.`)] : out;
  const eq = (a, b) => Math.abs(a - b) < 0.005;
  const diff = found.filter((x) => !eq(x.api.price, x.sf.price));
  out.push(
    point(
      diff.length ? 'warn' : 'ok',
      `${esc(h.text)}: the same price on <b>${found.length - diff.length} of ${found.length}</b> matched products.`,
    ),
  );
  if (diff.length)
    out.push(
      point(
        'warn',
        `Different: ${diff
          .slice(0, 3)
          .map(
            (x) =>
              `${esc(x.api.productName ?? x.api.productId)} API ${money(x.api.price)} vs page ${money(x.sf.price)}${x.sf.priceMax !== undefined && eq(x.api.price, x.sf.priceMax) ? ' (the top of the range)' : ''}`,
          )
          .join('; ')}${diff.length > 3 ? ` and ${diff.length - 3} more` : ''}.`,
      ),
    );
  const range = found.filter((x) => x.sf.priceMax !== undefined);
  if (range.length)
    out.push(
      point('info', `The page shows a price range on ${plural(range.length, 'product')}; the API gives one price.`),
    );
  const sale = found.filter((x) => x.sf.listPrice !== undefined);
  if (sale.length)
    out.push(point('info', `The page shows a list (strike-through) price on ${plural(sale.length, 'product')}.`));
  const noPrice = m.filter((x) => x.sf && typeof x.api.price !== 'number');
  if (noPrice.length)
    out.push(point('info', `The API has no price for ${plural(noPrice.length, 'product')} the page shows.`));
  const oos = m.filter((x) => x.sf?.available === false);
  if (oos.length) out.push(point('muted', `${plural(oos.length, 'matched tile')} show out of stock.`));
  return out;
}

function hydCompare(row, fn) {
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

function hydSummary(mode) {
  const out = [];
  for (const h of HYD) {
    if (pending(base, h.sf) || pending(base, h.api)) {
      if (h.sf === 'off') out.push(point('muted', 'ACS off is not captured yet.'));
      continue;
    }
    const byRow = base.rows.map((r) => ({query: r.query, m: pairOf(r, h) ?? []}));
    const all = byRow.flatMap((x) => x.m);
    const found = all.filter((x) => x.sf);
    if (!all.length) continue;
    if (mode === 'variant') {
      const master = found.filter((x) => x.how === 'master').length;
      const byName = found.filter((x) => x.how === 'name').length;
      out.push(
        point(
          'info',
          `${esc(h.text)}: <b>${found.length} of ${all.length}</b> API products are on the storefront page; ${master} shown as the master of a variation group${byName ? `, ${byName} matched by name only` : ''}.`,
        ),
      );
    } else {
      const priced = found.filter((x) => typeof x.api.price === 'number' && typeof x.sf.price === 'number');
      const diff = priced.filter((x) => Math.abs(x.api.price - x.sf.price) >= 0.005);
      const where = byRow.filter((x) => x.m.some((y) => diff.includes(y))).map((x) => x.query);
      out.push(
        point(
          diff.length ? 'warn' : 'ok',
          `${esc(h.text)}: the same price on <b>${priced.length - diff.length} of ${priced.length}</b> matched products${where.length ? `; different on ${quoteList(where, 4)}` : ''}.`,
        ),
      );
    }
  }
  const cellOf = (key) => {
    if (pending(base, key)) return '<span class="muted">Not captured yet</span>';
    const hs = base.rows.flatMap((r) => r.hits[key] ?? []);
    if (mode === 'variant') {
      if (key === 'on' || key === 'off') {
        const sw = hs.filter((x) => x.swatches).length;
        const oos = hs.filter((x) => x.available === false).length;
        return `<div>${plural(hs.length, 'tile')}</div>${sw ? `<div class="small">${sw} with swatches</div>` : ''}${oos ? `<div class="small">${oos} out of stock</div>` : ''}`;
      }
      const types = {};
      for (const x of hs) types[x.hitType ?? 'unknown'] = (types[x.hitType ?? 'unknown'] ?? 0) + 1;
      return `<div>${plural(hs.length, 'product')}</div>${Object.entries(types)
        .map(([k, n]) => `<div class="small">${n} ${esc(k.replace(/_/g, ' '))}</div>`)
        .join('')}`;
    }
    const priced = hs.filter((x) => typeof x.price === 'number').length;
    const range = hs.filter((x) => x.priceMax !== undefined).length;
    const list = hs.filter((x) => x.listPrice !== undefined).length;
    return `<div>${priced} of ${plural(hs.length, 'product')} priced</div>${range ? `<div class="small">${range} with a price range</div>` : ''}${list ? `<div class="small">${list} with a list price</div>` : ''}`;
  };
  if (!out.length) out.push(point('muted', 'Nothing to compare yet.'));
  return `<tr class="sum"><th scope="row" class="query">All searches</th>${COLS.map((c) => `<td class="src">${cellOf(c.key)}</td>`).join('')}<td class="cmp">${points(out)}</td></tr>`;
}

const rowsOf = (cellFn, cmpFn) =>
  base.rows
    .map(
      (row) =>
        `<tr><th scope="row" class="query">${esc(row.query)}</th>${COLS.map((c) => `<td class="src">${cellFn(row, c.key)}</td>`).join('')}<td class="cmp">${cmpFn(row)}</td></tr>`,
    )
    .join('');
const sfFilters = ['on', 'off'].some((k) => base.caps[k]?.results.some((r) => r.refinements !== undefined));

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
// Refinements the storefront's server applied that the search URL does not carry (read from the
// "more results" and sort menu URLs the page builds); the API captures do not add them.
const appliedNotes = ['on', 'off']
  .map((key) => {
    const rs = (base.caps[key]?.results ?? []).filter((r) => r.searchParams);
    const n = new Map();
    for (const r of rs) for (const f of r.searchParams.addedRefinements ?? []) n.set(f, (n.get(f) ?? 0) + 1);
    return n.size
      ? `${dot(key)}<b>${esc(COLS.find((c) => c.key === key).label)}</b> applies ${[...n]
          .map(([f, k]) => `<code>${esc(f)}</code> (${k} of ${plural(rs.length, 'search')})`)
          .join(', ')}`
      : '';
  })
  .filter(Boolean);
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
tr.sum>*{background:var(--bg);border-top:2px solid var(--line)}s{color:var(--muted)}a{color:var(--info)}
footer{color:var(--muted);font-size:12px;margin-top:24px}
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
<p class="lead">The same searches on the storefront search page with Agentic Commerce Search (ACS) switched on and switched off, next to the Shopper Search API answering with ACS and with native search. This page shows how the results differ. It does not judge which is better.</p>
<p class="meta">${sfCap?.request?.baseUrl ? `Storefront <b>${esc(sfCap.request.baseUrl)}</b> · ` : ''}${siteId ? `Site <b>${esc(siteId)}</b> · ` : ''}Captured <b>${esc(when)}</b> · ${plural(base.rows.length, 'search')} · up to ${esc(anyCap?.request?.limit ?? '')} products each</p>
${appliedNotes.length ? `<p class="notice">Filters the storefront applies without a URL parameter, read from the page's own search links: ${appliedNotes.join('; ')}. The API columns are captured without them, so results and totals can differ for that reason alone.</p>` : ''}
${missing.length ? `<p class="notice">Not captured yet: ${missing.map((c) => `${dot(c.key)}<b>${esc(c.label)}</b>`).join(', ')}. Those cells are empty until the capture is added and the report is built again.</p>` : ''}

<p class="meta">Tables: <a href="#results">1. Search results</a> · <a href="#sorting">2. Sorting</a> · <a href="#totals">3. Total products found</a> · <a href="#facets">4. Filters</a> · <a href="#variants">5. Products and variants</a> · <a href="#prices">6. Prices</a></p>

<h2 id="results">1. Search results</h2>
<p class="hint">Each column lists the first ${SHOW} products of that source (open “Show more” for the rest of the top ${TOP}). Pick the order to show:</p>
<div class="tabs" role="group" aria-label="Order">${checks.map((ch, i) => `<button type="button" data-t="${i}" aria-pressed="${i === 0}">${esc(checkName(ch))}</button>`).join('')}</div>
<div class="legend"><span><i style="background:var(--both)"></i>Also in the top ${TOP} it is compared with: ACS on ↔ ACS off, API · ACS ↔ Storefront ACS on, API · Native ↔ Storefront ACS off</span><span><i style="background:var(--twin)"></i>Same name there, under another product ID</span><span>Product IDs also match without a variation group prefix, so <code>100410</code> and <code>VG-100410</code> are the same product</span></div>
${checks.map((ch, i) => `<table class="t1" data-t="${i}"${i ? ' hidden' : ''}>${colgroup}${head('Search')}<tbody>${searchTable(ch)}</tbody></table>`).join('')}

<h2 id="sorting">2. Sorting and sort options</h2>
<p class="hint">Each row is one order, run on all searches, or on the sample searches named in the row. “Price order correct” counts the result lists whose prices follow the requested order. “The same” counts the products both sources have in their top ${TOP}, in any order.</p>
<table>${colgroup}${head('Check')}<tbody>${checks
  .map(
    (ch) =>
      `<tr><th scope="row" class="query">${esc(checkName(ch))}</th>${COLS.map((c) => `<td class="src">${checkCell(ch, c.key)}</td>`).join('')}<td class="cmp">${checkCompare(ch)}</td></tr>`,
  )
  .join('')}${optionsRow()}</tbody></table>

<h2 id="totals">3. Total products found</h2>
<p class="hint">The result count each source reports for the search, in the default order. The storefront count is the number the page shows (for example “Showing 24 of 137”).</p>
<table>${colgroup}${head('Search')}<tbody>${rowsOf(totalCell, totalCompare)}${totalSummary()}</tbody></table>

<h2 id="facets">4. Filters (facets)</h2>
<p class="hint">The filters each source offers for the search, with the number of values and the first three (with the product count where the source shows one). Filters are matched by attribute ID, or by name.${sfFilters ? '' : ' The storefront captures in this folder were taken before filters were read; capture them again to fill the storefront columns.'}</p>
<table>${colgroup}${head('Search')}<tbody>${rowsOf(facetCell, facetCompare)}${facetSummary()}</tbody></table>

<h2 id="variants">5. Products and variants: API vs storefront</h2>
<p class="hint">Which product the API returns and which tile the page shows for it. Each storefront phase is compared with the API on the same engine: ACS on with API · ACS, ACS off with API · Native. API products are matched to tiles by ID, by ID without the variation group prefix, by the represented product, and last by name, across all products on the page.</p>
<table>${colgroup}${head('Search')}<tbody>${rowsOf(
  (r, k) => detailCell(r, k, 'variant'),
  (r) => hydCompare(r, variantPoints),
)}${hydSummary('variant')}</tbody></table>

<h2 id="prices">6. Prices: API vs storefront</h2>
<p class="hint">The price the API returns next to the price the tile shows for the same product, matched as in table 5. Storefront tiles can show a price range (lowest – highest variant) and a struck-through list price; the API returns one price.</p>
<table>${colgroup}${head('Search')}<tbody>${rowsOf(
  (r, k) => detailCell(r, k, 'price'),
  (r) => hydCompare(r, pricePoints),
)}${hydSummary('price')}</tbody></table>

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
