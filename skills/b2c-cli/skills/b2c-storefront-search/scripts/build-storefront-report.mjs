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
    'no-api': {type: 'boolean', default: false},
    help: {type: 'boolean', short: 'h', default: false},
  },
});

if (args.help) {
  console.log(`Build a plain-language HTML report: storefront with ACS on and off, SCAPI with ACS and native.

  --dir <folder>        Folder with the storefront-acs-* and scapi-* captures (default .)
  --output <file>       Output HTML (default storefront-acs-report.html)
  --title <text>        Report title
  --api-suffix <text>   Suffix of the SCAPI captures, as in scapi-semantic-24.json (default -24)
  --no-api              Storefront only: leave out the SCAPI columns and tables 4 and 5`);
  process.exit(0);
}

const TOP = 10;
const SHOW = 5;
const API = args['api-suffix'];
const NO_API = args['no-api'];

const ALL_COLS = [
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
    label: 'SCAPI · ACS',
    short: 'SCAPI with ACS',
    file: (s) => `scapi-semantic${API}${s}.json`,
    color: '#0b8a6b',
  },
  {
    key: 'lex',
    label: 'SCAPI · Native',
    short: 'SCAPI with native search',
    file: (s) => `scapi-lexical${API}${s}.json`,
    color: '#c2410c',
  },
];
const COLS = NO_API ? ALL_COLS.filter((c) => c.key === 'on' || c.key === 'off') : ALL_COLS;
const inCols = (...keys) => keys.every((k) => COLS.some((c) => c.key === k));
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
  {a: 'on', b: 'sem', text: 'Storefront ACS on vs SCAPI · ACS'},
  {a: 'off', b: 'lex', text: 'Storefront ACS off vs SCAPI · Native'},
  {a: 'sem', b: 'lex', text: 'SCAPI · ACS vs SCAPI · Native'},
].filter((p) => inCols(p.a, p.b));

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
// A sort captured with a sample queries file (not --sort-queries-file) is a sample too.
for (const ch of checks) if (ch !== base && ch.rows.length < base.rows.length) ch.sampled = true;
// Filters, variants, and prices are compared for the sample searches only: the queries the
// sorts ran on (--sort-queries-file), or every search when the sorts ran on all of them.
const sampleQueries = new Set(
  checks.filter((ch) => ch.sampled).flatMap((ch) => ch.rows.map((r) => r.query.toLowerCase())),
);
const sampleRows = sampleQueries.size ? base.rows.filter((r) => sampleQueries.has(r.query.toLowerCase())) : base.rows;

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
const dot = (key) => `<span class="key" style="background:${ALL_COLS.find((c) => c.key === key).color}"></span>`;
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
        `<tr${/class="warn"/.test(compareRow(ch, row)) ? ' class="attn"' : ''}><th scope="row" class="query">${esc(row.query)}</th>${COLS.map((c) => `<td class="src">${cell(ch, row, c.key)}</td>`).join('')}<td class="cmp">${compareRow(ch, row)}</td></tr>`,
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

// --- Shared by tables 3 to 5 ------------------------------------------------------

const label = Object.fromEntries(COLS.map((c) => [c.key, c.short]));
const fmt = (n) => Number(n).toLocaleString('en-US');
const COUNT_PAIRS = [
  {a: 'on', b: 'off', text: 'Storefront ACS on vs off'},
  {a: 'sem', b: 'lex', text: 'SCAPI · ACS vs SCAPI · Native'},
  {a: 'on', b: 'sem', text: 'Storefront ACS on vs SCAPI · ACS'},
  {a: 'off', b: 'lex', text: 'Storefront ACS off vs SCAPI · Native'},
].filter((p) => inCols(p.a, p.b));

function unavailable(ch, row, key) {
  if (pending(ch, key)) return '<span class="muted">Not captured yet</span>';
  const r = row.res[key];
  if (!r) return missingCell(ch, key);
  if (!ok(r)) return `<span class="bad">Failed: ${esc(String(r.error ?? `HTTP ${r.status}`).slice(0, 80))}</span>`;
  if (r.redirected && !row.hits[key].length)
    return `<span class="info-text">Redirected to <code>${esc(pathOf(r.finalUrl))}</code></span>`;
  return undefined;
}

// --- Table 3: filters (facets) --------------------------------------------------------

// undefined: the capture has no filter data (an older storefront capture); [] : none shown.
// Filters the site hides from shoppers (in the page's filter markup but not displayed) are left
// out of the comparison and listed under the cell.
const facetsOf = (r) => (ok(r) ? r.refinements?.filter((f) => !f.hidden) : undefined);
const hiddenFacetsOf = (r) => (ok(r) ? (r.refinements ?? []).filter((f) => f.hidden) : []);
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
  const hid = hiddenFacetsOf(row.res[key]);
  const hidNote = hid.length
    ? `<div class="small muted">Hidden by the site: ${hid.map((f) => `${esc(facetName(f))} (${plural(f.values?.length ?? 0, 'value')})`).join(', ')}</div>`
    : '';
  if (!fs.length)
    return (
      (row.res[key].filtersFound === false
        ? '<span class="muted">No filter panel found on the page</span>'
        : '<span class="muted">No filters</span>') + hidNote
    );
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
    .join('')}</ul>${hidNote}`;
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
    for (const r of sampleRows)
      for (const f of facetsOf(r.res[key]) ?? []) {
        const k = facetKey(f);
        const e = m.get(k) ?? {f, n: 0};
        e.n++;
        m.set(k, e);
      }
    return m;
  };
  const sets = Object.fromEntries(COLS.map((c) => [c.key, pending(base, c.key) ? undefined : all(c.key)]));
  const hasData = (key) => sampleRows.some((r) => facetsOf(r.res[key]) !== undefined);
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
  {sf: 'on', api: 'sem', text: 'ACS on: storefront vs SCAPI · ACS'},
  {sf: 'off', api: 'lex', text: 'ACS off: storefront vs SCAPI · Native'},
].filter((h) => inCols(h.sf, h.api));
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
      `${esc(h.text)}: <b>${found.length} of ${m.length}</b> SCAPI products are on the storefront page.`,
    ),
  );
  const master = found.filter((x) => x.how === 'master');
  if (master.length)
    out.push(
      point(
        'info',
        `${plural(master.length, 'product')} returned by SCAPI as a variation group shown as the master tile (<code>${esc(master[0].api.productId)}</code> → <code>${esc(master[0].sf.productId)}</code>).`,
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
        `${plural(variant.length, 'product')} where SCAPI points at a variant the tile does not show (${variant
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
  if (t.length) out.push(point('muted', `SCAPI hit types besides plain products: ${t.join(', ')}.`));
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
              `${esc(x.api.productName ?? x.api.productId)} SCAPI ${money(x.api.price)} vs page ${money(x.sf.price)}${x.sf.priceMax !== undefined && eq(x.api.price, x.sf.priceMax) ? ' (the top of the range)' : ''}`,
          )
          .join('; ')}${diff.length > 3 ? ` and ${diff.length - 3} more` : ''}.`,
      ),
    );
  const range = found.filter((x) => x.sf.priceMax !== undefined);
  if (range.length)
    out.push(
      point('info', `The page shows a price range on ${plural(range.length, 'product')}; SCAPI gives one price.`),
    );
  const sale = found.filter((x) => x.sf.listPrice !== undefined);
  if (sale.length)
    out.push(point('info', `The page shows a list (strike-through) price on ${plural(sale.length, 'product')}.`));
  const noPrice = m.filter((x) => x.sf && typeof x.api.price !== 'number');
  if (noPrice.length)
    out.push(point('info', `SCAPI has no price for ${plural(noPrice.length, 'product')} the page shows.`));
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
    const byRow = sampleRows.map((r) => ({query: r.query, m: pairOf(r, h) ?? []}));
    const all = byRow.flatMap((x) => x.m);
    const found = all.filter((x) => x.sf);
    if (!all.length) continue;
    if (mode === 'variant') {
      const master = found.filter((x) => x.how === 'master').length;
      const byName = found.filter((x) => x.how === 'name').length;
      out.push(
        point(
          'info',
          `${esc(h.text)}: <b>${found.length} of ${all.length}</b> SCAPI products are on the storefront page; ${master} shown as the master of a variation group${byName ? `, ${byName} matched by name only` : ''}.`,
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
    const hs = sampleRows.flatMap((r) => r.hits[key] ?? []);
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
  sampleRows
    .map(
      (row) =>
        `<tr${/class="(warn|info)"/.test(cmpFn(row)) ? ' class="attn"' : ''}><th scope="row" class="query">${esc(row.query)}</th>${COLS.map((c) => `<td class="src">${cellFn(row, c.key)}</td>`).join('')}<td class="cmp">${cmpFn(row)}</td></tr>`,
    )
    .join('');
const sfFilters = ['on', 'off'].some((k) => base.caps[k]?.results.some((r) => r.refinements !== undefined));

// --- Problems identified ------------------------------------------------------
// Plain-language findings for the merchant, built from the same comparisons as the tables: what
// shoppers would notice, how many searches it affects, and what to check. Each links to its table.
// `level`: high (shoppers get no or wrong results), medium (shoppers see a difference), info.
const isZero = (r, key) => ok(r.res[key]) && r.hits[key]?.length === 0 && !r.res[key].redirected;
const hasHits = (r, key) => (r.hits[key]?.length ?? 0) > 0;
function actionItems() {
  const items = [];
  const add = (level, title, detail, next, link) => items.push({level, title, detail, next, link});
  const rows = base.rows;
  const have = (k) => !pending(base, k);

  if (have('on') && have('off')) {
    const lostOff = rows.filter((r) => hasHits(r, 'on') && isZero(r, 'off'));
    if (lostOff.length)
      add(
        'high',
        `${plural(lostOff.length, 'search')} ${lostOff.length === 1 ? 'finds' : 'find'} nothing on the storefront without ACS`,
        `With ACS on these return products; with ACS off the page says no results: ${quoteList(lostOff.map((r) => r.query))}.`,
        'Keep ACS on for these searches, or add synonyms or search redirects for them before switching ACS off.',
        'results',
      );
    const lostOn = rows.filter((r) => hasHits(r, 'off') && isZero(r, 'on'));
    if (lostOn.length)
      add(
        'high',
        `${plural(lostOn.length, 'search')} ${lostOn.length === 1 ? 'finds' : 'find'} nothing on the storefront with ACS`,
        `With ACS off these return products; with ACS on the page says no results: ${quoteList(lostOn.map((r) => r.query))}.`,
        'Review these searches in the ACS search dashboard; they may need synonyms or product data that ACS reads.',
        'results',
      );
    const fewer = rows.filter((r) => {
      const a = r.res.on?.total;
      const b = r.res.off?.total;
      return ok(r.res.on) && ok(r.res.off) && a && b && b >= 20 && b >= 3 * a;
    });
    if (fewer.length)
      add(
        'medium',
        `${plural(fewer.length, 'search')} ${fewer.length === 1 ? 'shows' : 'show'} far fewer products with ACS`,
        `For example ${quoteList(
          fewer.map((r) => `${r.query} (${fmt(r.res.on.total)} vs ${fmt(r.res.off.total)})`),
          4,
        )}.`,
        'Check that the products shoppers expect for these searches are still found with ACS on.',
        'results',
      );
  }
  const zeroSf = rows.filter(
    (r) => ['on', 'off'].filter(have).every((k) => isZero(r, k)) && ['sem', 'lex'].some((k) => hasHits(r, k)),
  );
  if (zeroSf.length)
    add(
      'medium',
      `${plural(zeroSf.length, 'search')} ${zeroSf.length === 1 ? 'finds' : 'find'} nothing on the storefront but products in SCAPI`,
      `${quoteList(zeroSf.map((r) => r.query))}. The storefront may filter or redirect these searches.`,
      'Check the storefront search settings for these searches (search redirects, default filters).',
      'results',
    );
  const redirected = rows.filter((r) => ['on', 'off'].some((k) => r.res[k]?.redirected));
  if (redirected.length)
    add(
      'info',
      redirected.length === 1
        ? 'A search goes to another page instead of search results'
        : `${redirected.length} searches go to another page instead of search results`,
      redirected
        .map((r) => `“${esc(r.query)}” goes to <code>${esc(pathOf((r.res.on ?? r.res.off).finalUrl))}</code>`)
        .join('; ') + '.',
      'Confirm each redirect is intended; shoppers who type this see no product list.',
      'results',
    );

  // Price sorts: one item per source, listing every price sort that was out of order.
  for (const c of COLS) {
    const bad = checks
      .filter((ch) => ch.dir && !pending(ch, c.key))
      .map((ch) => ({
        ch,
        qs: ch.rows.filter((r) => r.order[c.key] && r.order[c.key] !== ch.dir && r.order[c.key] !== 'flat'),
      }))
      .filter((x) => x.qs.length);
    if (!bad.length) continue;
    const qs = [...new Set(bad.flatMap((x) => x.qs.map((r) => r.query)))];
    const sf = c.key === 'on' || c.key === 'off';
    add(
      sf ? 'high' : 'medium',
      `Sorting by price does not put products in price order (${esc(c.short)})`,
      `${bad.map((x) => esc(x.ch.name)).join(' and ')}: out of order on ${plural(qs.length, 'search')}, ${quoteList(qs, 4)}.`,
      sf
        ? 'Shoppers who sort by price see products out of order. Check that every product has a price in the active price book and that the price sort is set up for this search engine.'
        : 'Check that every product has a price in the active price book; products without one do not sort by price.',
      'sorting',
    );
  }
  const opts = (k) => (base.caps[k] ? optionsOf(base.caps[k]) : undefined);
  if (opts('on') && opts('off')) {
    const changed = [...opts('off').keys()].some((id) => !opts('on').has(id)) || opts('off').size !== opts('on').size;
    if (!changed)
      add(
        'medium',
        'With ACS off the storefront still offers the ACS sort options',
        'The sort menu did not change after ACS was switched off.',
        'Clear the site page cache after switching ACS, then check the sort menu again.',
        'sorting',
      );
  }

  // Filters: default filters, filters only one phase offers, filters the site hides.
  for (const key of ['on', 'off'].filter(have)) {
    const rs = base.caps[key].results.filter((r) => r.searchParams);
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
    const only = (a, b) => {
      const m = new Map();
      for (const r of rows) {
        const fa = facetsOf(r.res[a]);
        const fb = facetsOf(r.res[b]);
        if (!fa || !fb || !hasHits(r, a) || !hasHits(r, b)) continue;
        for (const f of fa.filter((x) => !fb.some((y) => facetKey(y) === facetKey(x)))) {
          const vals = [
            ...new Set(
              (f.values ?? [])
                .map((v) => String(v.label ?? v.value ?? '').replace(/\s*\(?\d+\)?$/, ''))
                .filter(Boolean),
            ),
          ].slice(0, 3);
          const name = vals.length ? `${facetName(f)}: ${vals.join(', ')}` : facetName(f);
          m.set(name, [...(m.get(name) ?? []), r.query]);
        }
      }
      return m;
    };
    for (const [name, qs] of only('off', 'on'))
      add(
        'medium',
        `The “${esc(name)}” filter is missing with ACS on`,
        `Shoppers see it with ACS off but not with ACS on, on ${plural(qs.length, 'search')}: ${quoteList(qs, 4)}.`,
        'Check that this filter is set up as a search refinement ACS returns, and that its values have products.',
        'facets',
      );
    for (const [name, qs] of only('on', 'off'))
      add(
        'info',
        `The “${esc(name)}” filter shows only with ACS on`,
        `On ${plural(qs.length, 'search')}: ${quoteList(qs, 4)}.`,
        'Nothing to fix if this is intended; shoppers lose this filter when ACS is off.',
        'facets',
      );
  }
  for (const key of ['on', 'off'].filter(have)) {
    const m = new Map();
    for (const r of rows)
      for (const f of hiddenFacetsOf(r.res[key])) m.set(facetName(f), [...(m.get(facetName(f)) ?? []), r.query]);
    for (const [name, qs] of m)
      add(
        'info',
        `The page has a “${esc(name)}” filter it does not show (${esc(label[key])})`,
        `It is in the page on ${plural(qs.length, 'search')} but hidden from shoppers, for example ${quoteList(qs, 3)}.`,
        'Check whether the storefront template should show this filter.',
        'facets',
      );
  }

  // Prices: API price vs tile price.
  for (const h of HYD) {
    if (pending(base, h.sf) || pending(base, h.api)) continue;
    const byRow = sampleRows.map((r) => ({query: r.query, m: pairOf(r, h) ?? []}));
    const priced = byRow
      .flatMap((x) => x.m)
      .filter((x) => x.sf && typeof x.api.price === 'number' && typeof x.sf.price === 'number');
    const diff = priced.filter((x) => Math.abs(x.api.price - x.sf.price) >= 0.005);
    if (diff.length)
      add(
        'medium',
        `${plural(diff.length, 'product')} show a different price on the page than search returns (${esc(h.sf === 'on' ? 'ACS on' : 'ACS off')})`,
        `For example ${diff
          .slice(0, 3)
          .map(
            (x) =>
              `${esc(x.api.productName ?? x.api.productId)}: page ${money(x.sf.price)}, search ${money(x.api.price)}`,
          )
          .join('; ')}.`,
        'Usually a case pack, a variant, or a promotion price on the tile; check the price books and the tile template.',
        'prices',
      );
  }
  const rank = {high: 0, medium: 1, info: 2};
  return items.sort((a, b) => rank[a.level] - rank[b.level]);
}
const actions = actionItems();
const LEVEL = {high: 'Fix first', medium: 'Look into', info: 'Good to know'};
const count = (lvl) => actions.filter((a) => a.level === lvl).length;
// The problems box at the top: the count row opens and closes the list in place.
const actionList = actions.length
  ? `<p class="hint">Found by comparing the searches below, most important first. Each problem says what shoppers would notice and what to check; the link opens the table with the details.</p>
<ol class="act">${actions
      .map(
        (a) =>
          `<li class="${a.level}"><span class="lvl">${LEVEL[a.level]}</span><div><b>${a.title}</b><div>${a.detail}</div><div class="next">Next step: ${esc(a.next)} <a href="#${a.link}">Details</a></div></div></li>`,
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
// Searches the storefront served as a category (a cgid the server added, a category breadcrumb or
// banner) or redirected elsewhere, per storefront column.
const categoryNotes = ['on', 'off']
  .map((key) => {
    const rs = (base.caps[key]?.results ?? []).filter((r) => r.categorySearch);
    if (!rs.length) return '';
    const what = (r) => {
      const c = r.categorySearch;
      if (c.cgid) return `category <code>${esc(c.cgid)}</code>`;
      if (c.signs.includes('redirected')) {
        try {
          return `redirected to <code>${esc(new URL(r.finalUrl).pathname)}</code>`;
        } catch {
          return 'redirected';
        }
      }
      return c.breadcrumb ? `category page (${esc(c.breadcrumb.join(' > '))})` : 'category page';
    };
    return `${dot(key)}<b>${esc(COLS.find((c) => c.key === key).label)}</b>: ${rs.map((r) => `<b>${esc(r.query)}</b> ${what(r)}`).join(', ')}`;
  })
  .filter(Boolean);
// Filters or query changes the Shopper Search API reports it applied on its own: refinements in
// selectedRefinements the capture did not send, and the query processors in processedQuery.
const apiAppliedNotes = ['sem', 'lex']
  .map((key) => {
    const cap = base.caps[key];
    if (!cap) return '';
    const sent = new Set((cap.request?.refine ?? []).map((f) => String(f).split('=')[0]));
    const items = (cap.results ?? [])
      .map((r) => {
        const own = Object.entries(r.selectedRefinements ?? {}).filter(([k]) => !sent.has(k));
        const procs = r.processedQuery?.appliedProcessors ?? [];
        const bits = [
          ...own.map(([k, v]) => `<code>${esc(`${k}=${v}`)}</code>`),
          ...procs.map((p) => esc(p.processorName ?? 'query processor') + (p.result ? ` → "${esc(p.result)}"` : '')),
        ];
        return bits.length ? `<b>${esc(r.query)}</b> ${bits.join(', ')}` : '';
      })
      .filter(Boolean);
    return items.length ? `${dot(key)}<b>${esc(COLS.find((c) => c.key === key).label)}</b>: ${items.join('; ')}` : '';
  })
  .filter(Boolean);
const head = (first) =>
  `<thead><tr><th>${first}</th>${COLS.map((c) => `<th class="src" style="border-top-color:${c.color}">${dot(c.key)}${esc(c.label)}</th>`).join('')}<th>Comparison</th></tr></thead>`;
const colgroup =
  '<colgroup><col class="c1">' + COLS.map(() => '<col class="cs">').join('') + '<col class="cc"></colgroup>';

const sampleNote = sampleQueries.size
  ? ` Only the ${plural(sampleRows.length, 'sample search')} are compared here, the same ones the sorts ran on.`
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
tr.sum>*{background:var(--bg);border-bottom:2px solid var(--line)}s{color:var(--muted)}a{color:var(--info)}
footer{color:var(--muted);font-size:12px;margin-top:24px}
ol.act{list-style:none;margin:0;padding:0}ol.act>li{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--line);font-size:13.5px}
ol.act>li:first-child{border-top:0}ol.act .next{color:var(--muted);margin-top:3px}
.lvl{flex:0 0 96px;font-size:12px;font-weight:700;border-radius:999px;padding:2px 8px;text-align:center;height:fit-content}
li.high .lvl{background:var(--warn-bg);color:var(--bad)}li.medium .lvl{background:var(--warn-bg);color:var(--warn)}li.info .lvl{background:var(--info-bg);color:var(--info)}
details.sec>summary{list-style:none;cursor:pointer}details.sec>summary h2{display:inline-block}details.sec>summary::before{content:"▸ ";color:var(--muted)}details.sec[open]>summary::before{content:"▾ "}
body.attn-only tbody tr:not(.attn):not(.sum){display:none}.switch{cursor:pointer}
.probox{background:var(--panel);border:1px solid var(--line);border-left:6px solid var(--ok);border-radius:12px;margin:16px 0 4px;padding:10px 16px}
.probox.medium{border-left-color:var(--warn)}.probox.high{border-left-color:var(--bad)}
.probox summary{display:flex;align-items:center;gap:14px;color:var(--ink);cursor:pointer;list-style:none}.probox summary::-webkit-details-marker{display:none}.probox summary:hover .go{text-decoration:underline}
.probox .hide,.probox details[open] .see{display:none}.probox details[open] .hide{display:inline}.plist{border-top:1px solid var(--line);margin-top:10px;padding-top:4px}
.pnum{font-size:30px;font-weight:800;min-width:44px;text-align:center}.probox.high .pnum{color:var(--bad)}.probox.medium .pnum{color:var(--warn)}
.ptext{display:flex;flex-direction:column;font-size:15px}.go{margin-left:auto;color:var(--info);font-size:13.5px;white-space:nowrap}
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
<p class="lead">The same searches on the storefront search page with Agentic Commerce Search (ACS) switched on and switched off${NO_API ? '' : ', next to the Shopper Search API (SCAPI) answering with ACS and with native search'}. This page shows how the results differ. It does not judge which is better.</p>
<p class="meta">${sfCap?.request?.baseUrl ? `Storefront <b>${esc(sfCap.request.baseUrl)}</b> · ` : ''}${siteId ? `Site <b>${esc(siteId)}</b> · ` : ''}Captured <b>${esc(when)}</b> · ${plural(base.rows.length, 'search')} · up to ${esc(anyCap?.request?.limit ?? '')} products each</p>
${problemBox}
${appliedNotes.length ? `<p class="notice">Filters the storefront applies without a URL parameter, read from the page's own search links: ${appliedNotes.join('; ')}.${NO_API ? '' : ' SCAPI columns are captured without them, so results and totals can differ for that reason alone.'}</p>` : ''}
${categoryNotes.length ? `<p class="notice">Searches the storefront served as a category or redirected: ${categoryNotes.join('; ')}.${NO_API ? '' : ' SCAPI columns search the phrase across the whole catalog, so these rows can differ for that reason alone.'}</p>` : ''}
${apiAppliedNotes.length ? `<p class="notice">Filters or query changes SCAPI reported applying on its own: ${apiAppliedNotes.join('; ')}.</p>` : ''}
${NO_API ? '<p class="notice">Storefront only: the Shopper Search API (SCAPI) was not compared. Tables 4 and 5 of the full report (products, variants, and prices against SCAPI) are left out.</p>' : ''}
${missing.length ? `<p class="notice">Not captured yet: ${missing.map((c) => `${dot(c.key)}<b>${esc(c.label)}</b>`).join(', ')}. Those cells are empty until the capture is added and the report is built again.</p>` : ''}


<p class="meta"><label class="switch"><input type="checkbox" id="attn"> Show only searches with a difference to look at</label></p>
<p class="meta">Tables: <a href="#results">1. Search results</a> · <a href="#sorting">2. Sorting</a> · <a href="#facets">3. Filters</a>${NO_API ? '' : ' · <a href="#variants">4. Products and variants</a> · <a href="#prices">5. Prices</a>'} · <a href="#actions">Problems identified</a></p>

<h2 id="results">1. Search results</h2>
<p class="hint">Each column starts with the total number of products that source reports for the search (on the storefront, the count the page shows), then lists the first ${SHOW} products (open “Show more” for the rest of the top ${TOP}). Pick the order to show:</p>
<div class="tabs" role="group" aria-label="Order">${checks.map((ch, i) => `<button type="button" data-t="${i}" aria-pressed="${i === 0}">${esc(checkName(ch))}</button>`).join('')}</div>
<div class="legend"><span><i style="background:var(--both)"></i>Also in the top ${TOP} it is compared with: ACS on ↔ ACS off${NO_API ? '' : ', SCAPI · ACS ↔ Storefront ACS on, SCAPI · Native ↔ Storefront ACS off'}</span><span><i style="background:var(--twin)"></i>Same name there, under another product ID</span><span>Product IDs also match without a variation group prefix, so <code>100410</code> and <code>VG-100410</code> are the same product</span></div>
${checks.map((ch, i) => `<table class="t1" data-t="${i}"${i ? ' hidden' : ''}>${colgroup}${head('Search')}<tbody>${searchTable(ch)}</tbody></table>`).join('')}

<h2 id="sorting">2. Sorting and sort options</h2>
<p class="hint">Each row is one order, run on all searches, or on the sample searches named in the row. “Price order correct” counts the result lists whose prices follow the requested order. “The same” counts the products both sources have in their top ${TOP}, in any order.</p>
<table>${colgroup}${head('Check')}<tbody>${checks
  .map(
    (ch) =>
      `<tr><th scope="row" class="query">${esc(checkName(ch))}</th>${COLS.map((c) => `<td class="src">${checkCell(ch, c.key)}</td>`).join('')}<td class="cmp">${checkCompare(ch)}</td></tr>`,
  )
  .join('')}${optionsRow()}</tbody></table>

<details class="sec" id="facets" open><summary><h2>3. Filters (facets)</h2></summary>
<p class="hint">The filters each source offers for the search, with the number of values and the first three (with the product count where the source shows one). Filters are matched by attribute ID, or by name.${sampleNote}${sfFilters ? '' : ' The storefront captures in this folder were taken before filters were read; capture them again to fill the storefront columns.'}</p>
<table>${colgroup}${head('Search')}<tbody>${facetSummary()}${rowsOf(facetCell, facetCompare)}</tbody></table></details>

${
  NO_API
    ? ''
    : `<details class="sec" id="variants" open><summary><h2>4. Products and variants: SCAPI vs storefront</h2></summary>
<p class="hint">Which product SCAPI returns and which tile the page shows for it. Each storefront phase is compared with SCAPI on the same engine: ACS on with SCAPI · ACS, ACS off with SCAPI · Native. SCAPI products are matched to tiles by ID, by ID without the variation group prefix, by the represented product, and last by name, across all products on the page.${sampleNote}</p>
<table>${colgroup}${head('Search')}<tbody>${hydSummary('variant')}${rowsOf(
        (r, k) => detailCell(r, k, 'variant'),
        (r) => hydCompare(r, variantPoints),
      )}</tbody></table></details>

<details class="sec" id="prices" open><summary><h2>5. Prices: SCAPI vs storefront</h2></summary>
<p class="hint">The price SCAPI returns next to the price the tile shows for the same product, matched as in table 4. Storefront tiles can show a price range (lowest – highest variant) and a struck-through list price; SCAPI returns one price.${sampleNote}</p>
<table>${colgroup}${head('Search')}<tbody>${hydSummary('price')}${rowsOf(
        (r, k) => detailCell(r, k, 'price'),
        (r) => hydCompare(r, pricePoints),
      )}</tbody></table></details>`
}

<footer>Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from ${esc(files.join(', '))}. The capture files are only read, never changed.</footer>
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

writeFileSync(args.output, html);
console.log(
  `Wrote ${args.output}: ${plural(base.rows.length, 'search')}, ${checks.length} orders${missing.length ? `; not captured yet: ${missing.map((c) => c.label).join(', ')}` : ''}`,
);
