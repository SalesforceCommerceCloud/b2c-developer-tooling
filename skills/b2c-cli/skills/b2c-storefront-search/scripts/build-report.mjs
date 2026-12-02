#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Builds one self-contained HTML report from search capture files: Shopper Search API captures
// (`b2c search capture`), storefront captures (b2c-storefront-search), and optional
// `b2c search analyze` output. Each tab (--set) compares any number of captures query by query.
// No dependencies.
//
// Usage:
//   node build-report.mjs --output search-report.html --title "..." \
//     --set "Relevance|API · Native=scapi-lexical.json|API · ACS=scapi-semantic.json|@analysis=analysis.json" \
//     --set "Price: low to high|scapi-lexical-price-asc.json|scapi-semantic-price-asc.json"
//
// A set is "<tab name>|<column>|<column>|...". A column is "<label>=<capture.json>" or just
// "<capture.json>" (the label is then taken from the capture: Storefront, API · ACS, API · Native).
// "@analysis=<analysis.json>" attaches `b2c search analyze` findings to the tab. Empty entries are skipped.

import {readFileSync, writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';

const HELP = `Build an HTML search comparison report.

  --set "<name>|[<label>=]<capture.json>|...|[@analysis=<analysis.json>]"   One tab; repeat
  --pairs "1:2,1:3!,..."  Column pairs to compare by position in each set; "!" flags queries
                          whose overlap is below 50% (default: every pair; storefront vs ACS flagged)
  --output <file>         Output HTML (default search-report.html)
  --title <text>          Report title
  --subtitle <text>       Text under the title
  --banner <text>         Notice shown at the top, for example for a preliminary run
  --k <n>                 Overlap depth (default 10)
  --show <n>              Products listed per column (default 12)`;

const {values: args} = parseArgs({
  options: {
    set: {type: 'string', multiple: true, default: []},
    pairs: {type: 'string'},
    output: {type: 'string', default: 'search-report.html'},
    title: {type: 'string', default: 'Search comparison report'},
    subtitle: {type: 'string'},
    banner: {type: 'string'},
    k: {type: 'string', default: '10'},
    show: {type: 'string', default: '12'},
    help: {type: 'boolean', short: 'h', default: false},
  },
});

if (args.help || args.set.length === 0) {
  console.log(HELP);
  process.exit(args.help ? 0 : 2);
}

const K = Number.parseInt(args.k, 10);
const SHOW = Number.parseInt(args.show, 10);

// --- Loading ----------------------------------------------------------------

const fileCache = new Map();
function readJson(file) {
  if (!fileCache.has(file)) fileCache.set(file, JSON.parse(readFileSync(file, 'utf8')));
  return fileCache.get(file);
}

function loadCapture(file) {
  const capture = readJson(file);
  if (capture?.schemaVersion !== 1 || !Array.isArray(capture.results)) {
    throw new Error(`${file} is not a search capture (schemaVersion 1 with results)`);
  }
  return capture;
}

function loadAnalysis(file) {
  const analysis = readJson(file);
  if (!Array.isArray(analysis?.findings)) throw new Error(`${file} is not \`b2c search analyze\` output`);
  return analysis;
}

const kindOf = (capture) => {
  const req = capture.request ?? {};
  if (req.source === 'storefront') return 'sf';
  if (req.searchMode === 'semantic') return 'sem';
  if (req.searchMode === 'lexical') return 'lex';
  return 'api';
};

const DEFAULT_LABEL = {sf: 'Storefront', sem: 'API · ACS', lex: 'API · Native', api: 'API · site default'};
const PALETTE = {
  sf: ['#7c3aed', '#db2777', '#9333ea'],
  sem: ['#0b8a6b', '#0e7490'],
  lex: ['#c2410c', '#a16207'],
  api: ['#0b5cab', '#475467'],
};

function hintOf(kind, capture) {
  const req = capture.request ?? {};
  if (kind === 'sf') return `Storefront search page ${req.baseUrl ?? ''}`.trim();
  if (kind === 'sem') return 'Shopper Search API, searchMode=semantic';
  if (kind === 'lex') return 'Shopper Search API, searchMode=lexical';
  return 'Shopper Search API, no search mode (site default)';
}

// Columns are registered by label so a label keeps its color across tabs.
const registry = new Map();
function register(label, kind, capture) {
  if (!registry.has(label)) {
    const used = [...registry.values()].filter((c) => c.kind === kind).length;
    const colors = PALETTE[kind];
    registry.set(label, {
      id: `c${registry.size}`,
      label,
      kind,
      hint: hintOf(kind, capture),
      color: colors[used % colors.length],
    });
  }
  return registry.get(label);
}

function parsePairs(spec) {
  if (!spec) return undefined;
  return spec
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(\d+)\s*:\s*(\d+)\s*(!?)$/);
      if (!m) throw new Error(`--pairs entry "${p}" is not "<n>:<m>" or "<n>:<m>!"`);
      return {a: Number(m[1]) - 1, b: Number(m[2]) - 1, flag: m[3] === '!'};
    });
}
const PAIRS = parsePairs(args.pairs);

// --- Metrics ----------------------------------------------------------------

const idsOf = (hit) => [hit.productId, hit.representedProductId].filter(Boolean);
const norm = (s) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const sameProduct = (a, b) => {
  const ids = new Set(idsOf(a));
  return idsOf(b).some((id) => ids.has(id));
};

function overlap(a, b) {
  if (!a || !b) return undefined;
  const depth = Math.min(K, a.length, b.length);
  if (depth === 0) return undefined;
  const top = b.slice(0, depth);
  return a.slice(0, depth).filter((hit) => top.some((other) => sameProduct(hit, other))).length / depth;
}

function priceOrder(hits) {
  const prices = (hits ?? []).map((h) => h.price).filter((p) => typeof p === 'number');
  if (prices.length < 2) return undefined;
  let up = true;
  let down = true;
  for (let i = 1; i < prices.length; i++) {
    if (prices[i] < prices[i - 1]) up = false;
    if (prices[i] > prices[i - 1]) down = false;
  }
  if (up && down) return 'equal';
  return up ? 'ascending' : down ? 'descending' : 'unordered';
}

// The direction a sort ID asks for, read from the ID and the label the capture returned for it.
function expectedDirection(capture) {
  const sort = capture.request?.sort;
  if (!sort) return undefined;
  const label = capture.results.find((r) => r.sortingOptionLabels?.[sort])?.sortingOptionLabels[sort] ?? '';
  const text = `${sort} ${label}`.toLowerCase();
  if (!text.includes('price')) return undefined;
  if (/low.?to.?high|asc/.test(text)) return 'ascending';
  if (/high.?to.?low|desc/.test(text)) return 'descending';
  return undefined;
}

const failed = (r) =>
  Boolean(r) &&
  (r.error !== undefined ||
    (typeof r.status === 'number' && r.status !== 0 && (r.status < 200 || r.status >= 300)) ||
    (r.status === 0 && !r.hits));
const fallbackOf = (r) =>
  r?.searchMode && r.effectiveSearchMode && r.searchMode !== r.effectiveSearchMode ? r.effectiveSearchMode : undefined;
const mean = (xs) => {
  const v = xs.filter((x) => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};

// --- Sets -------------------------------------------------------------------

function buildSet(spec) {
  const parts = spec.split('|').map((s) => s.trim());
  const name = parts.shift();
  const cols = [];
  const analyses = [];
  for (const part of parts) {
    if (!part) continue;
    const m = part.match(/^([^=]+?)\s*=\s*(.+)$/);
    const label = m ? m[1] : undefined;
    const file = m ? m[2] : part;
    if (label === '@analysis') {
      analyses.push({file, ...loadAnalysis(file)});
      continue;
    }
    const capture = loadCapture(file);
    const kind = kindOf(capture);
    const reg = register(label ?? DEFAULT_LABEL[kind], kind, capture);
    if (cols.some((c) => c.reg === reg)) throw new Error(`Set "${name}" uses the column label "${reg.label}" twice`);
    cols.push({
      reg,
      file,
      capture,
      kind,
      sort: capture.request?.sort,
      expected: expectedDirection(capture),
      byQuery: new Map(capture.results.map((r) => [String(r.query).toLowerCase(), r])),
    });
  }
  if (cols.length === 0) throw new Error(`Set "${name}" has no capture files`);

  const pairs = (
    PAIRS ??
    cols.flatMap((a, i) =>
      cols
        .slice(i + 1)
        .map((b, j) => ({
          a: i,
          b: i + 1 + j,
          flag: (a.kind === 'sf' && b.kind === 'sem') || (a.kind === 'sem' && b.kind === 'sf'),
        })),
    )
  ).filter((p) => p.a < cols.length && p.b < cols.length && p.a !== p.b);

  const browse = cols.every((c) => c.capture.request?.browse);
  const isPrice = cols.some((c) => c.expected);
  const queries = [];
  const seen = new Set();
  for (const c of cols)
    for (const r of c.capture.results) {
      const key = String(r.query).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        queries.push(r.query);
      }
    }

  const rows = queries.map((query) => {
    const res = cols.map((c) => c.byQuery.get(String(query).toLowerCase()));
    const hits = res.map((r) => (!r || failed(r) ? undefined : (r.hits ?? [])));
    const order = hits.map(priceOrder);
    const ov = pairs.map((p) => overlap(hits[p.a], hits[p.b]));
    const top1 = pairs.map((p) =>
      hits[p.a]?.[0] && hits[p.b]?.[0] ? sameProduct(hits[p.a][0], hits[p.b][0]) : undefined,
    );
    const flags = [];
    cols.forEach((c, i) => {
      if (failed(res[i]))
        flags.push({
          level: 'bad',
          text: `${c.reg.label}: ${String(res[i].error ?? `HTTP ${res[i].status}`).slice(0, 60)}`,
        });
    });
    const someHave = hits.some((h) => h?.length);
    const empty = cols.filter((c, i) => hits[i] && hits[i].length === 0);
    if (someHave && empty.length) {
      flags.push({
        level: empty.some((c) => c.kind === 'sf') ? 'bad' : 'warn',
        text: `No results: ${empty.map((c) => c.reg.label).join(', ')}`,
      });
    }
    cols.forEach((c, i) => {
      const fb = fallbackOf(res[i]);
      if (fb) flags.push({level: 'warn', text: `${c.reg.label} served by ${fb}`});
      if (c.expected && order[i] && order[i] !== c.expected && order[i] !== 'equal')
        flags.push({level: 'warn', text: `${c.reg.label}: prices ${order[i]}`});
      if (c.kind === 'sf' && hits[i] && typeof res[i]?.total === 'number' && hits[i].length > res[i].total) {
        flags.push({
          level: 'warn',
          text: `${c.reg.label}: ${hits[i].length} tiles for ${res[i].total} results (check the tile selector)`,
        });
      }
      if (res[i]?.redirected)
        flags.push({level: 'info', text: `${c.reg.label} redirected to ${new URL(res[i].finalUrl).pathname}`});
    });
    pairs.forEach((p, j) => {
      if (p.flag && ov[j] !== undefined && ov[j] < 0.5)
        flags.push({level: 'warn', text: `${cols[p.a].reg.label} ↔ ${cols[p.b].reg.label} differ`});
    });
    return {query, res, hits, order, ov, top1, flags};
  });

  const summary = {
    queries: rows.length,
    flagged: rows.filter((r) => r.flags.some((f) => f.level !== 'info')).length,
    pairs: pairs.map((p, j) => ({
      ...p,
      mean: mean(rows.map((r) => r.ov[j])),
      top1: rows.filter((r) => r.top1[j]).length,
      top1Of: rows.filter((r) => r.top1[j] !== undefined).length,
    })),
    cols: cols.map((c, i) => {
      const order = {};
      for (const r of rows) if (r.order[i]) order[r.order[i]] = (order[r.order[i]] ?? 0) + 1;
      return {
        zero: rows.filter((r) => r.hits[i] && r.hits[i].length === 0).length,
        failed: rows.filter((r) => failed(r.res[i])).length,
        missing: rows.filter((r) => !r.res[i]).length,
        fallbacks: rows.filter((r) => fallbackOf(r.res[i])).length,
        served: rows.reduce((acc, r) => {
          const e = r.res[i]?.effectiveSearchMode;
          if (e) acc[e] = (acc[e] ?? 0) + 1;
          return acc;
        }, {}),
        sorted: c.expected ? (order[c.expected] ?? 0) : undefined,
        unsorted: c.expected
          ? Object.entries(order)
              .filter(([o]) => o !== c.expected && o !== 'equal')
              .reduce((a, [, n]) => a + n, 0)
          : undefined,
        order,
      };
    }),
  };
  return {name, cols, pairs, rows, summary, analyses, browse, isPrice};
}

const sets = args.set.map(buildSet);

// --- HTML helpers -----------------------------------------------------------

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const pct = (x) => (x === undefined ? '–' : `${Math.round(x * 100)}%`);
const money = (p) => (typeof p === 'number' ? p.toFixed(2) : '');
const dot = (col) => `<span class="dot ${col.reg.id}" title="${esc(col.reg.label)}"></span>`;
// Compact label for headers and cards: "Storefront · ACS on" -> "SF ACS on", "API · Native" -> "Native".
const short = (label) =>
  esc(
    label
      .replace(/^API · /, '')
      .replace(/^Storefront\b\s*·?\s*/, 'SF ')
      .trim(),
  );
const pairName = (set, p) => `${short(set.cols[p.a].reg.label)} ↔ ${short(set.cols[p.b].reg.label)}`;
const pairTitle = (set, p) => esc(`${set.cols[p.a].reg.label} vs ${set.cols[p.b].reg.label}`);

function ovBadge(x) {
  if (x === undefined) return '<span class="ov na">–</span>';
  const cls = x >= 0.7 ? 'hi' : x >= 0.4 ? 'mid' : 'lo';
  return `<span class="ov ${cls}">${pct(x)}</span>`;
}

function orderBadge(o, expected) {
  if (!o) return '';
  const cls = o === 'equal' ? 'na' : expected ? (o === expected ? 'ok' : 'warn') : 'na';
  const label = {ascending: '↑ ascending', descending: '↓ descending', equal: '= equal', unordered: '≠ unordered'}[o];
  return `<span class="pill ${cls}">${label}</span>`;
}

const card = (label, value, sub = '', tone = '') =>
  `<div class="card ${tone}"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;

// --- Per-set rendering ------------------------------------------------------

function productColumn(set, row, i) {
  const c = set.cols[i];
  const r = row.res[i];
  const hits = row.hits[i];
  const others = set.cols
    .map((_, j) => j)
    .filter((j) => j !== i)
    .map((j) => row.hits[j] ?? []);
  const fb = fallbackOf(r);
  const head = `<div class="col-head ${c.reg.id}"><b>${esc(c.reg.label)}</b>
    <span class="muted">${r && !failed(r) ? `${r.total ?? '–'} total` : ''}</span>
    ${fb ? `<span class="pill warn">served by ${esc(fb)}</span>` : r?.effectiveSearchMode && c.kind !== 'sf' ? `<span class="pill na">${esc(r.effectiveSearchMode)}</span>` : ''}
    ${c.expected ? orderBadge(row.order[i], c.expected) : ''}</div>`;
  if (!r) return `<div class="col">${head}<p class="empty">Not in this capture</p></div>`;
  if (failed(r)) return `<div class="col">${head}<p class="empty bad">${esc(r.error ?? `HTTP ${r.status}`)}</p></div>`;
  if (r.redirected && !hits.length)
    return `<div class="col">${head}<p class="empty">Redirected to <code>${esc(new URL(r.finalUrl).pathname)}</code></p></div>`;
  if (!hits.length) return `<div class="col">${head}<p class="empty">No products</p></div>`;
  const items = hits
    .slice(0, SHOW)
    .map((h, n) => {
      const inAll = others.length > 0 && others.every((o) => o.slice(0, K).some((x) => sameProduct(h, x)));
      const inSome = others.some((o) => o.slice(0, K).some((x) => sameProduct(h, x)));
      const twin =
        !inSome &&
        h.productName &&
        others.some((o) => o.slice(0, K).some((x) => norm(x.productName) === norm(h.productName)));
      const cls = inAll ? 'all' : inSome ? 'some' : twin ? 'twin' : '';
      const title = inAll
        ? 'In the top results of every other column'
        : inSome
          ? 'In the top results of another column'
          : twin
            ? 'Same name in another column, different product ID'
            : 'Only in this column';
      const nm = esc(h.productName ?? h.productId);
      const link = h.url ? `<a href="${esc(h.url)}" target="_blank" rel="noopener">${nm}</a>` : nm;
      return `<li class="${cls}" title="${title}"><span class="rank">${n + 1}</span><span class="pname">${link}<small>${esc(h.productId)}${h.hitType ? ` · ${esc(h.hitType)}` : ''}</small></span><span class="price">${money(h.price)}</span></li>`;
    })
    .join('');
  return `<div class="col">${head}<ol>${items}</ol></div>`;
}

function optionsAndFacets(set) {
  const sortsOf = (c) => {
    const labels = {};
    const ids = [];
    for (const r of c.capture.results) {
      Object.assign(labels, r.sortingOptionLabels ?? {});
      for (const id of r.sortingOptions ?? []) if (!ids.includes(id)) ids.push(id);
    }
    return ids.map((id) => ({id, label: labels[id]}));
  };
  const facetsOf = (c) => {
    const m = new Map();
    for (const r of c.capture.results)
      for (const f of r.refinements ?? []) {
        const e = m.get(f.attributeId) ?? {id: f.attributeId, label: f.label, queries: 0, values: 0};
        e.queries++;
        e.values = Math.max(e.values, f.values?.length ?? 0);
        m.set(f.attributeId, e);
      }
    return [...m.values()];
  };
  const data = set.cols.map((c) => ({c, sorts: sortsOf(c), facets: facetsOf(c)}));
  if (data.every((d) => !d.sorts.length && !d.facets.length)) return '';
  const sortLabels = (d) => new Set(d.sorts.map((s) => norm(s.label ?? s.id)));
  const rowsHtml = data
    .map((d) => {
      const otherSortLabels = data.filter((x) => x !== d).map(sortLabels);
      const otherFacets = data.filter((x) => x !== d).map((x) => new Set(x.facets.map((f) => f.id)));
      const sorts = d.sorts
        .map((s) => {
          const only = otherSortLabels.length && otherSortLabels.every((set) => !set.has(norm(s.label ?? s.id)));
          const sent = s.id === d.c.sort;
          return `<span class="chip${only ? ' only' : ''}${sent ? ' sent' : ''}" title="${only ? 'No other column offers this label' : ''}${sent ? ' Sort sent in this tab' : ''}"><code>${esc(s.id)}</code> ${esc(s.label ?? '')}</span>`;
        })
        .join(' ');
      const facets = d.facets
        .map((f) => {
          const only = otherFacets.length && otherFacets.every((set) => !set.has(f.id));
          return `<span class="chip${only ? ' only' : ''}" title="Returned for ${f.queries} queries, up to ${f.values} values"><code>${esc(f.id)}</code> ${esc(f.label ?? '')} <small>${f.queries}q</small></span>`;
        })
        .join(' ');
      return `<tr><td class="nowrap">${dot(d.c)}${esc(d.c.reg.label)}</td><td>${sorts || '<span class="muted">none</span>'}</td><td>${facets || '<span class="muted">none</span>'}</td></tr>`;
    })
    .join('');
  return `<details class="panel"><summary>Sort options and facets returned</summary>
    <p class="muted small">Highlighted chips are offered by this column only (sorts compared by label, facets by attribute ID). A bold outline marks the sort sent in this tab. <small>Nq</small> is the number of queries that returned the facet.</p>
    <table class="plain"><thead><tr><th>Column</th><th>Sort options</th><th>Facets</th></tr></thead><tbody>${rowsHtml}</tbody></table></details>`;
}

function findingsPanel(set, index) {
  if (!set.analyses.length) return '';
  const rowIndex = new Map(set.rows.map((r, i) => [String(r.query).toLowerCase(), i]));
  const sev = {warning: 'warn', notice: 'info', info: 'na', error: 'bad'};
  const items = set.analyses
    .flatMap((a) => [
      ...(a.warnings ?? []).map(
        (w) =>
          `<li><span class="pill warn">warning</span> ${esc(typeof w === 'string' ? w : (w.message ?? JSON.stringify(w)))}</li>`,
      ),
      ...a.findings.map((f) => {
        const chips = (f.queries ?? [])
          .map((q) => {
            const i = rowIndex.get(String(q).toLowerCase());
            return i === undefined
              ? `<span class="chip">${esc(q)}</span>`
              : `<a class="chip qlink" href="#s${index}q${i}">${esc(q)}</a>`;
          })
          .join(' ');
        const causes = f.likelyCauses?.length
          ? `<ul class="causes">${f.likelyCauses.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
          : '';
        return `<li><span class="pill ${sev[f.severity] ?? 'na'}">${esc(f.severity ?? 'info')}</span> <code>${esc(f.code)}</code> ${esc(f.message)}${causes}${chips ? `<div class="chips">${chips}</div>` : ''}</li>`;
      }),
    ])
    .join('');
  const count = set.analyses.reduce((n, a) => n + a.findings.length, 0);
  return `<details class="panel" open><summary>Analysis findings (${count}) <span class="muted small">from ${esc(set.analyses.map((a) => a.file).join(', '))}</span></summary><ul class="findings">${items}</ul></details>`;
}

function setSection(set, index, hidden) {
  const s = set.summary;
  const cards = [
    card('Queries', s.queries, `${s.flagged} need a look`, s.flagged ? 'warn' : ''),
    ...s.pairs.map((p) =>
      card(
        `${dot(set.cols[p.a])}${dot(set.cols[p.b])}${pairName(set, p)}`,
        pct(p.mean),
        `overlap@${K} · top hit same ${p.top1}/${p.top1Of}`,
      ),
    ),
    card(
      'Zero results',
      set.cols.map((c, i) => `<span class="nowrap">${dot(c)}${s.cols[i].zero}</span>`).join(' '),
      set.cols.map((c) => short(c.reg.label)).join(' · '),
      s.cols.some((c) => c.zero > 1) ? 'warn' : '',
    ),
    s.cols.some((c) => c.fallbacks)
      ? card(
          'Engine fallbacks',
          set.cols
            .map((c, i) => (c.kind === 'sf' ? '' : `<span class="nowrap">${dot(c)}${s.cols[i].fallbacks}</span>`))
            .join(' '),
          'requested mode not used; see Served by',
          'warn',
        )
      : '',
    set.isPrice
      ? card(
          'Price order applied',
          set.cols
            .map((c, i) => (c.expected ? `<span class="nowrap">${dot(c)}${s.cols[i].sorted}</span>` : ''))
            .join(' '),
          set.cols
            .filter((c) => c.expected)
            .map((c) => `${short(c.reg.label)} ${s.cols[set.cols.indexOf(c)].unsorted} not sorted`)
            .join(' · '),
          s.cols.some((c) => c.unsorted) ? 'warn' : '',
        )
      : '',
  ].join('');

  const sent = set.cols
    .map((c) => {
      const req = c.capture.request ?? {};
      const served = Object.entries(set.summary.cols[set.cols.indexOf(c)].served)
        .map(([m, n]) => `${esc(m)} ${n}`)
        .join(', ');
      return `<span>${dot(c)}${esc(c.reg.label)}: sort <code>${esc(c.sort ?? 'default')}</code>${req.limit ? ` · limit ${req.limit}` : ''}${req.refine?.length ? ` · refine <code>${esc([].concat(req.refine).join(' '))}</code>` : ''}${served ? ` · served by ${served}` : ''} · <span class="muted">${esc(c.file)}</span></span>`;
    })
    .join('');

  const tableRows = set.rows
    .map((row, i) => {
      const totals = set.cols
        .map((c, j) => {
          const r = row.res[j];
          const fb = fallbackOf(r);
          const v = !r
            ? '–'
            : failed(r)
              ? '<span class="bad">err</span>'
              : r.redirected && !row.hits[j].length
                ? '<span class="pill info">redirect</span>'
                : (r.total ?? '–');
          return `<td class="num">${v}${fb ? ` <span class="pill warn" title="Served by ${esc(fb)}">${esc(fb)}</span>` : ''}</td>`;
        })
        .join('');
      const ovCells = set.pairs.map((_, j) => `<td>${ovBadge(row.ov[j])}</td>`).join('');
      const orders = set.isPrice
        ? `<td class="orders">${set.cols.map((c, j) => (c.expected ? `${dot(c)}${orderBadge(row.order[j], c.expected) || '<span class="muted">–</span>'}` : '')).join(' ')}</td>`
        : '';
      const flags = row.flags.map((f) => `<span class="pill ${f.level}">${esc(f.text)}</span>`).join(' ');
      const level = row.flags.some((f) => f.level === 'bad')
        ? 'bad'
        : row.flags.some((f) => f.level === 'warn')
          ? 'warn'
          : '';
      const detail = `<tr class="detail" hidden><td colspan="99"><div class="cols">${set.cols.map((_, j) => productColumn(set, row, j)).join('')}</div></td></tr>`;
      return `<tr class="q ${level}" data-q="${esc(String(row.query).toLowerCase())}" data-flag="${level}" tabindex="0" aria-expanded="false" id="s${index}q${i}">
        <td class="query"><span class="chev">▸</span>${esc(row.query)}</td>${totals}${ovCells}${orders}<td class="flags">${flags}</td></tr>${detail}`;
    })
    .join('');

  const totalHeads = set.cols
    .map((c) => `<th class="num nowrap" title="${esc(c.reg.label)}">${dot(c)}${short(c.reg.label)}</th>`)
    .join('');
  const ovHeads = set.pairs
    .map(
      (p) =>
        `<th class="nowrap" title="${pairTitle(set, p)}">${dot(set.cols[p.a])}${dot(set.cols[p.b])}<br>${pairName(set, p)}</th>`,
    )
    .join('');

  return `<section class="set" id="set${index}" ${hidden ? 'hidden' : ''}>
    <div class="cards">${cards}</div>
    <div class="sortnote">${sent}</div>
    ${findingsPanel(set, index)}
    ${optionsAndFacets(set)}
    <div class="toolbar">
      <input type="search" placeholder="Filter ${set.browse ? 'categories' : 'queries'}…" aria-label="Filter">
      <label><input type="checkbox" class="only-flagged"> Only rows that need a look</label>
      <button type="button" class="expand-all">Expand all</button>
    </div>
    <div class="scroll"><table>
      <thead>
        <tr><th rowspan="2">${set.browse ? 'Category' : 'Query'}</th><th colspan="${set.cols.length}" class="grp">Total results</th>${set.pairs.length ? `<th colspan="${set.pairs.length}" class="grp">Overlap@${K}</th>` : ''}${set.isPrice ? '<th rowspan="2">Price order</th>' : ''}<th rowspan="2">Notes</th></tr>
        <tr>${totalHeads}${ovHeads}</tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table></div>
  </section>`;
}

// --- Overview ---------------------------------------------------------------

function overview() {
  const rows = sets
    .map((set, i) => {
      const s = set.summary;
      const ov = s.pairs
        .map((p) => `<span class="nowrap" title="${pairTitle(set, p)}">${pairName(set, p)} ${ovBadge(p.mean)}</span>`)
        .join('<br>');
      const zero = set.cols.map((c, j) => `<span class="nowrap">${dot(c)}${s.cols[j].zero}</span>`).join(' ');
      const failedCells = set.cols
        .map((c, j) =>
          s.cols[j].failed ? `<span class="nowrap">${dot(c)}<span class="bad">${s.cols[j].failed}</span></span>` : '',
        )
        .join(' ');
      const fb = set.cols
        .map((c, j) =>
          s.cols[j].fallbacks
            ? `<span class="nowrap">${dot(c)}<span class="pill warn">${s.cols[j].fallbacks}/${s.queries}</span></span>`
            : '',
        )
        .join(' ');
      const price = set.isPrice
        ? set.cols
            .map((c, j) =>
              c.expected
                ? `<span class="nowrap">${dot(c)}<span class="pill ${s.cols[j].unsorted ? 'warn' : 'ok'}">${s.cols[j].sorted}/${s.cols[j].sorted + s.cols[j].unsorted}</span></span>`
                : '',
            )
            .join(' ')
        : '<span class="muted">–</span>';
      const findings = set.analyses.flatMap((a) => a.findings);
      const warn = findings.filter((f) => f.severity === 'warning').length;
      return `<tr class="ovrow" data-set="${i + 1}" tabindex="0"><td class="query">${esc(set.name)}</td><td class="num">${s.queries}</td><td>${ov}</td><td>${zero}</td><td>${failedCells || '<span class="muted">0</span>'}</td><td>${fb || '<span class="muted">0</span>'}</td><td>${price}</td><td>${findings.length ? `${findings.length}${warn ? ` <span class="pill warn">${warn} warning${warn > 1 ? 's' : ''}</span>` : ''}` : '<span class="muted">–</span>'}</td><td class="num">${s.flagged ? `<span class="pill warn">${s.flagged}</span>` : '0'}</td></tr>`;
    })
    .join('');
  return `<section class="set" id="set0">
    <p class="muted">One row per tab. Click a row to open it. Price order counts the queries whose shown prices follow the requested direction, out of those with at least two priced products.</p>
    <div class="scroll"><table>
      <thead><tr><th>Tab</th><th class="num">Rows</th><th>Mean overlap@${K}</th><th>Zero results</th><th>Failed</th><th>Engine fallbacks</th><th>Price order applied</th><th>Findings</th><th class="num">Need a look</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </section>`;
}

// --- Page -------------------------------------------------------------------

const allCaptures = sets.flatMap((s) => s.cols.map((c) => c.capture));
const apiReq = allCaptures.find((c) => c.request?.source !== 'storefront')?.request;
const storefronts = [
  ...new Set(allCaptures.filter((c) => c.request?.source === 'storefront').map((c) => c.request.baseUrl)),
];
const captured = allCaptures
  .map((c) => c.capturedAt)
  .filter(Boolean)
  .sort();
const stamp = (t) => esc(t?.slice(0, 16).replace('T', ' '));
const withOverview = sets.length > 1;
const tabs = [...(withOverview ? ['Overview'] : []), ...sets.map((s) => s.name)];
const columnCss = [...registry.values()].map((c) => `.${c.id}{--c:${c.color}}`).join('');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(args.title)}</title>
<style>
:root{--bg:#f6f7f9;--panel:#fff;--ink:#1d2330;--muted:#667085;--line:#e4e7ec;--accent:#0b5cab;
--ok:#067647;--ok-bg:#ecfdf3;--warn:#b54708;--warn-bg:#fffaeb;--bad:#b42318;--bad-bg:#fef3f2;--info:#175cd3;--info-bg:#eff8ff;
--all:#dcfae6;--some:#e0eaff;--twin:#fef0c7}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--panel:#171b23;--ink:#e6e9ef;--muted:#98a2b3;--line:#2a303c;--accent:#6aa9ff;
--ok-bg:#0b2a1c;--warn-bg:#2e2108;--bad-bg:#2f1210;--info-bg:#0f2240;--all:#12382a;--some:#1a2950;--twin:#3a2e0c;--ok:#47cd89;--warn:#fdb022;--bad:#f97066;--info:#84caff}}
${columnCss}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}
header{padding:28px 32px 8px}h1{margin:0 0 4px;font-size:22px}header p{margin:0;color:var(--muted);max-width:980px}
.meta{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:12px;color:var(--muted);font-size:13px}.meta b{color:var(--ink);font-weight:600}
main{padding:0 32px 48px}
.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:20px 0 18px;flex-wrap:wrap}
.tabs button{border:0;background:none;color:var(--muted);padding:10px 14px;font:inherit;font-weight:600;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.tabs button[aria-selected=true]{color:var(--accent);border-color:var(--accent)}
.legend{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:12px;color:var(--muted);margin:0 0 12px}
.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:5px;border:1px solid var(--line)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-bottom:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card .label{color:var(--muted);font-size:12px;font-weight:600;letter-spacing:.02em}
.card .value{font-size:24px;font-weight:700;margin:4px 0 2px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.card .sub{color:var(--muted);font-size:12px}.card.warn{border-color:var(--warn);background:linear-gradient(0deg,var(--warn-bg),var(--panel))}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;background:var(--c)}
.sortnote{display:flex;flex-direction:column;gap:3px;color:var(--muted);font-size:12px;margin-bottom:12px}
code{font-size:12px;background:var(--bg);padding:1px 5px;border-radius:4px;border:1px solid var(--line)}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 16px;margin-bottom:12px}
.panel summary{cursor:pointer;font-weight:600}.small{font-size:12px}
.findings{list-style:none;margin:8px 0 4px;padding:0}.findings>li{padding:8px 0;border-top:1px solid var(--line)}
.causes{margin:4px 0 0 18px;color:var(--muted);font-size:12.5px;padding:0}.chips{margin-top:6px;display:flex;flex-wrap:wrap;gap:4px}
.chip{display:inline-block;padding:2px 8px;border-radius:999px;border:1px solid var(--line);font-size:12px;color:var(--ink);text-decoration:none;background:var(--panel);margin:2px 0}
.chip.only{background:var(--twin)}.chip.sent{border:2px solid var(--accent)}a.chip:hover{border-color:var(--accent)}.chip small{color:var(--muted)}
.toolbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:14px 0 10px}
.toolbar input[type=search]{flex:0 1 280px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);font:inherit}
.toolbar label{color:var(--muted);font-size:13px}.toolbar button{padding:7px 12px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);font:inherit;cursor:pointer}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:separate;border-spacing:0;background:var(--panel);border:1px solid var(--line);border-radius:12px}
th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:middle}
th{font-size:12px;color:var(--muted);font-weight:600;background:var(--panel)}th.grp{text-align:center;border-bottom:1px dashed var(--line)}
table.plain{border:0}table.plain td{vertical-align:top}
.num{text-align:right;font-variant-numeric:tabular-nums}.nowrap{white-space:nowrap}
tr.q,tr.ovrow{cursor:pointer}tr.q:hover,tr.ovrow:hover{background:var(--bg)}tr.q:focus-visible,tr.ovrow:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
tr.q.bad td.query{box-shadow:inset 3px 0 var(--bad)}tr.q.warn td.query{box-shadow:inset 3px 0 var(--warn)}tr.q.target td{background:var(--info-bg)}
td.query{font-weight:600;white-space:nowrap}.chev{display:inline-block;width:16px;color:var(--muted);transition:transform .15s}tr.q[aria-expanded=true] .chev{transform:rotate(90deg)}
.ov{display:inline-block;min-width:48px;text-align:center;padding:2px 8px;border-radius:999px;font-weight:600;font-size:12px;font-variant-numeric:tabular-nums}
.ov.hi{background:var(--ok-bg);color:var(--ok)}.ov.mid{background:var(--warn-bg);color:var(--warn)}.ov.lo{background:var(--bad-bg);color:var(--bad)}.ov.na{color:var(--muted)}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:600;margin:1px 0;white-space:nowrap}
.pill.ok{background:var(--ok-bg);color:var(--ok)}.pill.warn{background:var(--warn-bg);color:var(--warn)}.pill.bad{background:var(--bad-bg);color:var(--bad)}.pill.info{background:var(--info-bg);color:var(--info)}.pill.na{color:var(--muted);border:1px solid var(--line)}
.bad{color:var(--bad)}.muted{color:var(--muted)}
td.flags{min-width:200px;max-width:340px}td.flags .pill{white-space:normal}
tr.detail td{background:var(--bg);padding:14px}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.col{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.col-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--line);border-top:3px solid var(--c)}
.col ol{list-style:none;margin:0;padding:4px 0}.col li{display:grid;grid-template-columns:26px 1fr auto;gap:8px;padding:6px 12px;align-items:start}
.col li.all{background:var(--all)}.col li.some{background:var(--some)}.col li.twin{background:var(--twin)}
.rank{color:var(--muted);font-variant-numeric:tabular-nums;text-align:right}.pname a{color:inherit;text-decoration:none}.pname a:hover{text-decoration:underline}
.pname small{display:block;color:var(--muted);font-size:11px;font-family:ui-monospace,Menlo,monospace}.price{font-variant-numeric:tabular-nums;color:var(--muted)}
.empty{padding:16px 12px;margin:0;color:var(--muted)}
.banner{margin:18px 0 0;padding:12px 16px;border:1px solid var(--warn);background:var(--warn-bg);color:var(--ink);border-radius:10px;font-weight:500}
footer{color:var(--muted);font-size:12px;padding:0 32px 32px;max-width:1100px}
</style>
</head>
<body>
<header>
  <h1>${esc(args.title)}</h1>
  <p>${esc(args.subtitle ?? 'Query by query comparison of the captured search results. It reports differences only, with no pass or fail verdict.')}</p>
  <div class="meta">
    ${storefronts.map((u) => `<span>Storefront <b>${esc(u)}</b></span>`).join('')}
    ${apiReq ? `<span>Site <b>${esc(apiReq.siteId)}</b></span><span>Org <b>${esc(apiReq.organizationId)}</b></span>` : ''}
    ${captured.length ? `<span>Captured <b>${stamp(captured[0])}</b>${stamp(captured.at(-1)) !== stamp(captured[0]) ? ` – <b>${stamp(captured.at(-1))}</b>` : ''} UTC</span>` : ''}
    <span>Top <b>${K}</b> compared</span>
  </div>
</header>
<main>
  ${args.banner ? `<div class="banner" role="note">${esc(args.banner)}</div>` : ''}
  <nav class="tabs" role="tablist">${tabs.map((t, i) => `<button role="tab" aria-selected="${i === 0}" data-set="${i}">${esc(t)}</button>`).join('')}</nav>
  <div class="legend">${[...registry.values()].map((c) => `<span><span class="dot ${c.id}"></span><b>${esc(c.label)}</b> – ${esc(c.hint)}</span>`).join('')}</div>
  <div class="legend">
    <span><i style="background:var(--all)"></i>In every other column's top ${K}</span>
    <span><i style="background:var(--some)"></i>In another column's top ${K}</span>
    <span><i style="background:var(--twin)"></i>Same name elsewhere, different product ID</span>
    <span><i></i>Only in this column</span>
    <span>Click a row to see the ranked products side by side.</span>
  </div>
  ${withOverview ? overview() : ''}
  ${sets.map((s, i) => setSection(s, withOverview ? i + 1 : i, withOverview || i > 0)).join('')}
</main>
<footer>Generated ${stamp(new Date().toISOString())} UTC from ${esc([...new Set(sets.flatMap((s) => [...s.cols.map((c) => c.file), ...s.analyses.map((a) => a.file)]))].join(', '))}.
Overlap@${K} is the share of the top ${K} products two columns both return, computed up to the shorter list; products match on product ID or represented product ID.
Prices are the values each source returned for the tile (master and set tiles show their lowest price).</footer>
<script>
const tabsEl=document.querySelectorAll('.tabs button');
function showTab(n){tabsEl.forEach(x=>x.setAttribute('aria-selected',x.dataset.set===String(n)));document.querySelectorAll('section.set').forEach(s=>s.hidden=s.id!=='set'+n)}
tabsEl.forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.set)));
document.querySelectorAll('tr.ovrow').forEach(tr=>{const go=()=>showTab(tr.dataset.set);tr.addEventListener('click',go);tr.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();go()}})});
function toggle(tr,open){const d=tr.nextElementSibling;open=open??d.hidden;d.hidden=!open;tr.setAttribute('aria-expanded',open)}
document.querySelectorAll('tr.q').forEach(tr=>{tr.addEventListener('click',e=>{if(!e.target.closest('a'))toggle(tr)});tr.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle(tr)}})});
document.querySelectorAll('a.qlink').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();const tr=document.querySelector(a.getAttribute('href'));if(!tr)return;tr.hidden=false;toggle(tr,true);document.querySelectorAll('tr.q.target').forEach(x=>x.classList.remove('target'));tr.classList.add('target');tr.scrollIntoView({behavior:'smooth',block:'center'})}));
document.querySelectorAll('section.set').forEach(sec=>{
  const input=sec.querySelector('.toolbar input[type=search]'),flag=sec.querySelector('.only-flagged'),btn=sec.querySelector('.expand-all');
  if(!input)return;
  const apply=()=>{const q=input.value.trim().toLowerCase();sec.querySelectorAll('tr.q').forEach(tr=>{const show=(!q||tr.dataset.q.includes(q))&&(!flag.checked||tr.dataset.flag);tr.hidden=!show;if(!show)toggle(tr,false)})};
  input.addEventListener('input',apply);flag.addEventListener('change',apply);
  btn.addEventListener('click',()=>{const open=btn.textContent==='Expand all';sec.querySelectorAll('tr.q:not([hidden])').forEach(tr=>toggle(tr,open));btn.textContent=open?'Collapse all':'Expand all'});
});
</script>
</body>
</html>
`;

writeFileSync(args.output, html);
console.log(
  `Wrote ${args.output} (${sets.length} tab(s)${withOverview ? ' plus an overview' : ''}, ${[...registry.values()].map((c) => c.label).join(', ')})`,
);
