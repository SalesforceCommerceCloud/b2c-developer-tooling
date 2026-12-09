#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Captures what a B2C Commerce storefront search results page shows for a list of queries,
// with Playwright, and writes it in the `b2c search capture` JSON format (request.source
// "storefront") so the same report and `b2c search diff` can read it.
//
// Playwright is resolved from the current working folder (npm install playwright there).
// Storefront Basic auth credentials come from SFCC_STOREFRONT_USER and
// SFCC_STOREFRONT_PASSWORD only; they are never accepted as flags and never written out.
//
// Usage:
//   node capture-storefront.mjs --base-url https://www.example.com --queries-file queries.txt \
//     [--sort best-match] [--limit 24] [--label storefront] [--output storefront.json]
//     [--sorts relevance=best-match,price-asc=price-asc] [--concurrency 4]

import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';

const DEFAULTS = {
  searchPath: '/search',
  queryParam: 'q',
  sortParam: 'srule',
  sizeParam: 'sz',
  // SFRA renders <div class="product" data-pid="..."> around each tile; PWA Kit and custom
  // storefronts differ, so every selector can be overridden.
  tileSelector:
    '.product-grid [data-pid].product, .product-grid .product-tile[data-pid], .search-results [data-pid].product',
  // Tiles inside these are not search results: recommendation slots on empty or thin result
  // pages, and other search tabs (content or recipe results) that reuse the product grid markup.
  excludeSelector:
    '.recommendations, [id^="cq_recomm"], .einstein-carousel, [id$="-search-results"]:not(#product-search-results)',
  nameSelector: '.pdp-link a, .product-name, .tile-body .link, [itemprop="name"]',
  priceSelector: '.price .sales .value, .price .value, .product-price, [itemprop="price"]',
  listPriceSelector: '.price .strike-through .value, .price del .value, .price .list .value',
  badgeSelector: '.badge, .product-badge, [class*="badge"]:not([class*="badges"])',
  swatchSelector: '.swatches .swatch, .color-swatches .swatch-circle, .swatch-circle, [data-attr-value]',
  // The SFRA refinement bar is rendered with the page, also when it sits in a closed filter
  // drawer. Its values link to Search-ShowAjax with prefnN/prefvN, pmin/pmax, or cgid.
  refinementSelector: '.refinement-bar, .refinements, .search-refinements, #refinements',
  totalSelector: '.search-result-count, .result-count, .results-count, [data-search-result-count]',
  noResultsSelector: '.no-results, .search-no-results, .search-tips',
  sortSelector:
    'select[name="sort-order"] option, .sort-order option, select.custom-select[aria-label*="Sort" i] option',
};

const HELP = `Capture storefront search results with Playwright.

Required:
  --base-url <url>         Storefront origin, for example https://www.example.com
  --queries-file <file>    One query per line; # starts a comment

Optional:
  --sort <id>              Sort rule ID sent as the sort parameter (default: none)
  --sorts <name=id,...>    Also capture these sort orders in the same run, each to
                           <output>-<name>.json, for example relevance=best-match,price-asc=price-asc.
                           They load the HTML only (no images, scripts, or trackers), and are
                           skipped for queries with no results in the default order
  --sort-queries-file <f>  Capture the --sorts orders only for the queries in this file (a
                           sample); the other queries are left out of the sort files
  --full-sort-pages        Load the sort orders as full pages, like the default order
  --base-capture <file>    Capture only the --sorts orders, and take the default order from this
                           earlier capture of the same queries (it is not captured or written again)
  --skip-third-party       On full pages, skip scripts and calls to other hosts (analytics, reviews,
                           tag managers, chat); images, styles, and the Shopper API stay
  --concurrency <n>        Queries captured at the same time, each in its own tab (default 4)
  --limit <n>              Products requested per page (default 24)
  --output <file>          Output JSON (default storefront.json)
  --label <text>           Capture label (default storefront)
  --search-path <path>     Search page path (default ${DEFAULTS.searchPath})
  --query-param <name>     Query parameter (default ${DEFAULTS.queryParam})
  --sort-param <name>      Sort parameter (default ${DEFAULTS.sortParam})
  --size-param <name>      Page size parameter (default ${DEFAULTS.sizeParam})
  --exclude-selector <css> Containers whose tiles are not results (default: recommendation
                           slots and non-product search tabs)
  --tile-selector, --name-selector, --price-selector, --total-selector,
  --no-results-selector, --sort-selector   CSS overrides for custom storefronts
  --list-price-selector, --badge-selector, --swatch-selector
                           CSS overrides for the tile details (list price, badges, swatches)
  --refinement-selector <css>
                           Container of the filters (facets); values are read from the links
                           and data-href attributes inside it (prefn/prefv, pmin/pmax, cgid)
  --screenshots <dir>      Save a full-page screenshot per query
  --network-log <file>     Record every request the browser makes per query (method, host,
                           path, type, status; no headers) and flag Shopper API (SCAPI) and
                           Cimulate calls. The storefront's own search calls (the search page,
                           Search-*) keep their parameter values and body; other requests keep
                           the parameter names only
  --timeout <ms>           Navigation timeout (default 45000)
  --headed                 Show the browser

Each result records searchParams (what the server applied, read from the page's "more results"
and sort links) and, when the search was served as a category or redirected, categorySearch
(cgid, breadcrumb, and the signs found).

Environment:
  SFCC_STOREFRONT_USER, SFCC_STOREFRONT_PASSWORD   Storefront Basic auth (optional)`;

const {values: args} = parseArgs({
  options: {
    'base-url': {type: 'string'},
    'queries-file': {type: 'string'},
    sort: {type: 'string'},
    sorts: {type: 'string'},
    'sort-queries-file': {type: 'string'},
    concurrency: {type: 'string', default: '4'},
    'full-sort-pages': {type: 'boolean', default: false},
    'base-capture': {type: 'string'},
    'skip-third-party': {type: 'boolean', default: false},
    limit: {type: 'string', default: '24'},
    output: {type: 'string', default: 'storefront.json'},
    label: {type: 'string', default: 'storefront'},
    'search-path': {type: 'string', default: DEFAULTS.searchPath},
    'query-param': {type: 'string', default: DEFAULTS.queryParam},
    'sort-param': {type: 'string', default: DEFAULTS.sortParam},
    'size-param': {type: 'string', default: DEFAULTS.sizeParam},
    'tile-selector': {type: 'string', default: DEFAULTS.tileSelector},
    'exclude-selector': {type: 'string', default: DEFAULTS.excludeSelector},
    'name-selector': {type: 'string', default: DEFAULTS.nameSelector},
    'price-selector': {type: 'string', default: DEFAULTS.priceSelector},
    'total-selector': {type: 'string', default: DEFAULTS.totalSelector},
    'no-results-selector': {
      type: 'string',
      default: DEFAULTS.noResultsSelector,
    },
    'sort-selector': {type: 'string', default: DEFAULTS.sortSelector},
    'list-price-selector': {
      type: 'string',
      default: DEFAULTS.listPriceSelector,
    },
    'badge-selector': {type: 'string', default: DEFAULTS.badgeSelector},
    'swatch-selector': {type: 'string', default: DEFAULTS.swatchSelector},
    'refinement-selector': {
      type: 'string',
      default: DEFAULTS.refinementSelector,
    },
    screenshots: {type: 'string'},
    'network-log': {type: 'string'},
    timeout: {type: 'string', default: '45000'},
    headed: {type: 'boolean', default: false},
    help: {type: 'boolean', short: 'h', default: false},
  },
});

if (args.help) {
  console.log(HELP);
  process.exit(0);
}
if (!args['base-url'] || !args['queries-file']) {
  console.error('ERROR: --base-url and --queries-file are required.\n');
  console.error(HELP);
  process.exit(2);
}

function loadPlaywright() {
  const require = createRequire(join(process.cwd(), 'package.json'));
  try {
    return require('playwright');
  } catch {
    console.error(
      'ERROR: Playwright is not installed in this folder. Run:\n' +
        '  npm init -y >/dev/null && npm install playwright && npx playwright install chromium',
    );
    process.exit(2);
  }
}

const baseUrl = new URL(args['base-url']);
const limit = Number.parseInt(args.limit, 10);
const timeout = Number.parseInt(args.timeout, 10);
const queries = readFileSync(args['queries-file'], 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

if (queries.length === 0) {
  console.error(`ERROR: ${args['queries-file']} has no queries.`);
  process.exit(2);
}

const user = process.env.SFCC_STOREFRONT_USER;
const password = process.env.SFCC_STOREFRONT_PASSWORD;
if ((user && !password) || (!user && password)) {
  console.error('ERROR: set both SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD, or neither.');
  process.exit(2);
}

function searchUrl(query, sort) {
  const url = new URL(args['search-path'], baseUrl);
  url.searchParams.set(args['query-param'], query);
  if (sort) url.searchParams.set(args['sort-param'], sort);
  if (args['size-param'] && limit > 0) url.searchParams.set(args['size-param'], String(limit));
  return url;
}

/** Runs in the page: reads tiles, total, sort options, and filters. Must be self-contained. */
function readResultsPage(sel) {
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const toNumber = (raw) => {
    if (raw == null) return undefined;
    const match = String(raw)
      .replace(/,/g, '')
      .match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : undefined;
  };

  // Keep the outermost tile when selectors match nested elements of the same tile.
  const all = [...document.querySelectorAll(sel.tile)].filter((el) => !(sel.exclude && el.closest(sel.exclude)));
  const tiles = all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
  const seen = new Set();
  const hits = [];
  for (const tile of tiles) {
    const productId = tile.getAttribute('data-pid') ?? tile.querySelector('[data-pid]')?.getAttribute('data-pid');
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    const nameEl = tile.querySelector(sel.name);
    const priceOf = (el) => toNumber(el?.getAttribute('content')) ?? toNumber(text(el));
    // A price range ("$8.95 - $24.95") renders one sales value per end.
    const prices = [...tile.querySelectorAll(sel.price)]
      .filter((el) => !el.closest('.strike-through, del, .list'))
      .map(priceOf)
      .filter((x) => x !== undefined);
    const price = prices.length ? Math.min(...prices) : undefined;
    const priceMax = prices.length > 1 ? Math.max(...prices) : undefined;
    const listPrice = priceOf(tile.querySelector(sel.listPrice));
    const priceBox = tile.querySelector('.price, .product-price');
    const link = tile.querySelector('a[href]')?.getAttribute('href') ?? undefined;
    const tileText = text(tile);
    const badges = [
      ...new Set(
        [...tile.querySelectorAll(sel.badge)]
          .map((el) => text(el))
          .filter((t) => t && t.length <= 40 && !/out of stock/i.test(t)),
      ),
    ];
    const swatches = tile.querySelectorAll(sel.swatch).length;
    hits.push({
      productId,
      ...(text(nameEl) && {productName: text(nameEl)}),
      ...(price !== undefined && {price}),
      ...(priceMax !== undefined && priceMax !== price && {priceMax}),
      ...(listPrice !== undefined && listPrice !== price && {listPrice}),
      ...(priceBox && text(priceBox) && {priceText: text(priceBox).slice(0, 80)}),
      ...(/out of stock|sold out|unavailable|notify me/i.test(tileText) && {
        available: false,
      }),
      ...(badges.length && {badges}),
      ...(swatches && {swatches}),
      ...(link && {url: new URL(link, location.href).href}),
    });
  }

  // Filters: each value links to the same search with one more refinement. The attribute and
  // value are the prefnN/prefvN pair (or pmin/pmax, cgid) that the current URL does not have.
  // The refinements already applied count as "here" too, including those the server adds without
  // a URL parameter (such as a default isRecipe=false): SFRA repeats them in every filter link,
  // where they would otherwise be read as the value of that link. They come from the page's
  // search state and its "more results" or sort link, both built from the server's search model.
  const here = new URLSearchParams(location.search);
  const hereRefs = new Set();
  const addRefs = (params) => {
    for (const [k, v] of params)
      if (/^prefn\d+$/.test(k))
        for (const one of (params.get(`prefv${k.slice(5)}`) ?? '').split('|')) hereRefs.add(`${v}=${one}`);
  };
  addRefs(here);
  const appliedUrl = document.querySelector('.page[data-querystring]')?.getAttribute('data-querystring') ?? undefined;
  if (appliedUrl) addRefs(new URLSearchParams(appliedUrl));
  const modelUrl =
    document
      .querySelector(
        '.show-more [data-url], .grid-footer [data-url], [data-url*="Search-UpdateGrid"], [data-url*="Search-ShowAjax"]',
      )
      ?.getAttribute('data-url') ??
    [...document.querySelectorAll(sel.sort)].map((o) => o.value || o.getAttribute('data-url')).find(Boolean);
  if (modelUrl) {
    try {
      addRefs(new URL(modelUrl, location.href).searchParams);
    } catch {
      // not a URL; nothing to add
    }
  }
  const refineOf = (href) => {
    let url;
    try {
      url = new URL(href, location.href);
    } catch {
      return undefined;
    }
    const p = url.searchParams;
    for (const [k, attributeId] of p) {
      if (!/^prefn\d+$/.test(k)) continue;
      const values = (p.get(`prefv${k.slice(5)}`) ?? '').split('|');
      const before = (here.get(k) === attributeId ? (here.get(`prefv${k.slice(5)}`) ?? '') : '').split('|');
      const value = values.find((v) => v && !before.includes(v));
      if (value && !hereRefs.has(`${attributeId}=${value}`)) return {attributeId, value};
    }
    if ((p.has('pmin') || p.has('pmax')) && (p.get('pmin') !== here.get('pmin') || p.get('pmax') !== here.get('pmax')))
      return {
        attributeId: 'price',
        value: `(${p.get('pmin') ?? ''}..${p.get('pmax') ?? ''})`,
      };
    if (p.get('cgid') && p.get('cgid') !== here.get('cgid')) return {attributeId: 'cgid', value: p.get('cgid')};
    return undefined;
  };
  const labelOf = (el) => {
    const titled = el.querySelector('[title]')?.getAttribute('title') ?? el.getAttribute('title');
    if (titled) return titled.replace(/^refine by [^:]*:\s*/i, '').trim();
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.sr-only, .visually-hidden, .count, .refinement-count').forEach((x) => x.remove());
    return (
      text(copy)
        .replace(/\(\s*[\d,]+\s*\)\s*$/, '')
        .trim() ||
      el.getAttribute('aria-label') ||
      ''
    );
  };
  const groupLabelOf = (el) => {
    const group = el.closest('.card.refinement, .refinement, [class*="refinement-"]');
    const head = group?.querySelector('.card-header h2, .card-header button, .card-header, h2, h3, legend, .title');
    return text(head).replace(/^(refine by|filter by)\s*/i, '') || undefined;
  };
  // Whether the site hides a filter value from shoppers: an element between the value and the
  // filter container that is not displayed (display none, hidden, visibility hidden). The container
  // itself and what is above it are left out, since a closed filter drawer hides everything.
  const hiddenBy = (el, box) => {
    for (let node = el; node && node !== box; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hidden || style.display === 'none' || style.visibility === 'hidden')
        return (
          node.tagName.toLowerCase() +
          (node.id ? `#${node.id}` : '') +
          [...node.classList].map((c) => `.${c}`).join('')
        ).slice(0, 120);
    }
    return undefined;
  };
  const groups = new Map();
  const containers = [...document.querySelectorAll(sel.refinements)];
  for (const box of containers.filter((el) => !containers.some((o) => o !== el && o.contains(el)))) {
    for (const el of box.querySelectorAll('[data-href], a[href]')) {
      const ref = refineOf(el.getAttribute('data-href') ?? el.getAttribute('href'));
      if (!ref) continue;
      // One group per filter card: a card can mix attributes (Product Type values on
      // manufacturerSKU next to a Recipe value on isRecipe); those values keep their own attributeId.
      const card = el.closest('.card.refinement, .refinement, [class*="refinement-"]');
      const key = card && box.contains(card) && card !== box ? card : ref.attributeId;
      const group = groups.get(key) ?? {
        attributeId: ref.attributeId,
        values: [],
      };
      group.label ??= groupLabelOf(el);
      groups.set(key, group);
      if (group.values.some((v) => v.value === ref.value && (v.attributeId ?? group.attributeId) === ref.attributeId))
        continue;
      const countText =
        text(el.querySelector('.count, .refinement-count')) || text(el).match(/\(\s*([\d,]+)\s*\)\s*$/)?.[1];
      const hitCount = toNumber(countText);
      const label = labelOf(el);
      const hidden = hiddenBy(el, box);
      if (hidden) group.hiddenBy ??= hidden;
      else group.shown = true;
      group.values.push({
        ...(ref.attributeId !== group.attributeId && {attributeId: ref.attributeId}),
        value: ref.value,
        ...(label && {label}),
        ...(hitCount !== undefined && {hitCount}),
      });
    }
  }

  const totalEl = document.querySelector(sel.total);
  // "Showing 24 of 68 products" holds the page size first; prefer the number after "of".
  const totalText = totalEl ? (totalEl.getAttribute('data-count') ?? text(totalEl)) : undefined;
  const ofMatch = totalText?.replace(/,/g, '').match(/\bof\s+(\d+)/i);
  const total = ofMatch ? Number(ofMatch[1]) : toNumber(totalText);

  const sortingOptions = [];
  const sortingOptionLabels = {};
  let selectedSortingOption;
  for (const option of document.querySelectorAll(sel.sort)) {
    let id = option.getAttribute('data-id');
    if (!id) {
      try {
        id = new URL(option.value, location.href).searchParams.get('srule');
      } catch {
        id = null;
      }
    }
    id ||= option.value;
    if (!id || sortingOptions.includes(id)) continue;
    sortingOptions.push(id);
    sortingOptionLabels[id] = text(option);
    // A <select> shows its first option when none is marked; only trust an explicit marker.
    if (option.hasAttribute('selected')) selectedSortingOption = id;
  }

  // SFRA builds the "more results" and sort menu URLs from the search model on the server.
  const moreUrl = document
    .querySelector(
      '.show-more [data-url], .grid-footer [data-url], [data-url*="Search-UpdateGrid"], [data-url*="Search-ShowAjax"]',
    )
    ?.getAttribute('data-url');
  const sortUrls = [...document.querySelectorAll(sel.sort)]
    .map((o) => o.value)
    .filter((v) => v && /[?&](q|cgid)=/.test(v));

  // Signs of a category page: SFRA's page wrapper names the controller and the query string it
  // was rendered for, and category pages (or searches the server scoped to a category) show a
  // breadcrumb trail.
  const pageEl = document.querySelector('.page[data-action], [data-action^="Search-"]');
  const breadcrumb = [
    ...document.querySelectorAll('.breadcrumb li, .breadcrumb .breadcrumb-item, nav[aria-label*="readcrumb" i] li'),
  ]
    .map((li) => text(li))
    .filter(Boolean);
  const category = {
    action: pageEl?.getAttribute('data-action') ?? undefined,
    querystring: pageEl?.getAttribute('data-querystring') ?? undefined,
    breadcrumb: [...new Set(breadcrumb)],
    banner: Boolean(document.querySelector('.category-banner, .category-tile-banner, .category-header')),
  };

  return {
    hits,
    total,
    category,
    moreUrl: moreUrl ?? undefined,
    sortUrls,
    refinements: [...groups.values()].map((g) => ({
      attributeId: g.attributeId,
      ...(g.label && {label: g.label}),
      // Hidden from shoppers by the site: every value sits in an element that is not displayed.
      ...(!g.shown && g.hiddenBy && {hidden: true, hiddenBy: g.hiddenBy}),
      values: g.values,
    })),
    filtersFound: containers.length > 0,
    noResults: Boolean(document.querySelector(sel.noResults)) && hits.length === 0,
    sortingOptions,
    sortingOptionLabels,
    selectedSortingOption,
    title: document.title,
  };
}

const {chromium} = loadPlaywright();
const browser = await chromium.launch({headless: !args.headed});
const context = await browser.newContext({
  ...(user && {
    httpCredentials: {username: user, password, origin: baseUrl.origin},
  }),
  viewport: {width: 1366, height: 900},
  locale: 'en-US',
});

// The orders to capture: the default order (or --sort) to --output, and each --sorts entry to
// <output>-<name>.json, all from one browser session.
const outputBase = args.output.replace(/\.json$/i, '');
const orders = [
  {name: undefined, sort: args.sort, output: args.output, full: true},
  ...(args.sorts ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [name, sort] = s.includes('=') ? s.split('=') : [s, s];
      if (!name || !sort) {
        console.error(`ERROR: --sorts takes name=sortId pairs, not "${s}".`);
        process.exit(2);
      }
      return {
        name,
        sort,
        output: `${outputBase}-${name}.json`,
        full: Boolean(args['full-sort-pages']),
      };
    }),
];
const concurrency = Math.max(1, Number.parseInt(args.concurrency, 10) || 4);
// The sort sample: when given, only these queries are captured in the --sorts orders.
const sortSample = args['sort-queries-file']
  ? new Set(
      readFileSync(args['sort-queries-file'], 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l && !l.startsWith('#')),
    )
  : undefined;

// Network log: the browser's own requests only. Server-side calls made by the storefront
// (cartridge code calling the search engine or an API) never reach the browser.
const SCAPI_HOST = /(^|\.)api\.commercecloud\.salesforce\.com$/i;
const SCAPI_PATH = /\/(search|product|shopper)[a-z-]*\/shopper-[a-z-]+\/v\d+\/|\/shopper\/auth\/v\d+\//i;
const CIMULATE = /cimulate/i;
const escapeRe = (x) => x.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
const SEARCH_CALL = new RegExp(`(^|/)(Search-[A-Za-z]+|${escapeRe(args['search-path'].replace(/^\//, ''))})$`);
const SECRET_PARAM = /secret|password|token|code_verifier|^code$|dwsid|session|csrf/i;
const networkLog = [];
function describeRequest(request, status, failure) {
  let url;
  try {
    url = new URL(request.url());
  } catch {
    return null;
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return null;
  const item = {
    method: request.method(),
    host: url.host,
    path: url.pathname,
    ...(url.search && {params: [...new Set(url.searchParams.keys())]}),
    type: request.resourceType(),
    status,
    firstParty: url.host === baseUrl.host,
  };
  // The storefront's own search calls (the search page, Search-UpdateGrid, Search-ShowAjax)
  // keep their parameter values; other requests keep the names only.
  if (item.firstParty && SEARCH_CALL.test(url.pathname)) {
    item.search = true;
    item.values = Object.fromEntries(
      [...url.searchParams].map(([k, v]) => [k, SECRET_PARAM.test(k) ? '<redacted>' : v]),
    );
    const body = request.postData();
    if (body) item.body = body.length > 2000 ? `${body.slice(0, 2000)}…` : body;
  }
  if (failure) item.failure = failure;
  if (SCAPI_HOST.test(url.hostname) || SCAPI_PATH.test(url.pathname)) item.scapi = true;
  if (CIMULATE.test(url.host) || CIMULATE.test(url.pathname)) item.cimulate = true;
  return item;
}

// The parameters the storefront's server applied to the search. SFRA builds the "more results"
// and sort menu URLs from its search model, so they carry what the server used, including
// refinements the code adds by default that the shopper's URL does not have. `added` lists the
// parameters not in the requested URL (paging left out; srule only from "more results", since
// each sort menu entry carries its own).
const PAGING = new Set(['start', 'sz']);
function searchParamsOf(read, requested) {
  const src = read.moreUrl
    ? {source: 'more-results', url: read.moreUrl}
    : read.sortUrls[0]
      ? {source: 'sort-menu', url: read.sortUrls[0]}
      : undefined;
  if (!src) return undefined;
  let url;
  try {
    url = new URL(src.url, baseUrl);
  } catch {
    return undefined;
  }
  const params = {};
  for (const [k, v] of url.searchParams) if (!(src.source === 'sort-menu' && k === 'srule')) params[k] = v;
  const asked = new URL(requested).searchParams;
  const added = Object.fromEntries(Object.entries(params).filter(([k]) => !asked.has(k) && !PAGING.has(k)));
  const refinements = Object.keys(added)
    .filter((k) => /^prefn\d+$/.test(k))
    .map((k) => `${added[k]}=${params[`prefv${k.slice(5)}`] ?? ''}`);
  if (added.pmin || added.pmax) refinements.push(`price=(${params.pmin ?? ''}..${params.pmax ?? ''})`);
  return {
    source: src.source,
    controller: url.pathname.split('/').pop(),
    params,
    added,
    ...(refinements.length && {addedRefinements: refinements}),
  };
}

// Whether the storefront served the search as a category: a category ID (cgid) in the final URL,
// in the query string the page was rendered for, or in the links the server built from its
// search model; a search redirect to another page; or a category breadcrumb or banner on the
// page. Each sign is listed, so a reader can tell a redirect from a scoped search.
function categoryOf(read, requested, finalUrl, searchParams) {
  const signs = [];
  let cgid;
  const take = (id, sign) => {
    if (!id) return;
    cgid ??= id;
    signs.push(sign);
  };
  const asked = new URL(requested);
  const final = new URL(finalUrl);
  if (!asked.searchParams.has('cgid')) {
    take(final.searchParams.get('cgid'), 'final-url');
    const qs = read.category?.querystring;
    if (qs) take(new URLSearchParams(qs).get('cgid'), 'page-querystring');
    take(searchParams?.added?.cgid, `${searchParams?.source}-url`);
  }
  if (final.pathname !== asked.pathname) signs.push('redirected');
  if (final.searchParams.get(args['query-param']) === null && asked.searchParams.has(args['query-param']))
    signs.push('query-dropped');
  // The first breadcrumb item is usually Home, and some sites show a "Search results" item; any
  // other trail on a search page means a category scope.
  const trail = (read.category?.breadcrumb ?? []).filter((x) => !/^home$|search/i.test(x));
  if (trail.length) signs.push('breadcrumb');
  if (read.category?.banner) signs.push('category-banner');
  if (!signs.length) return undefined;
  return {
    ...(cgid && {cgid}),
    signs,
    ...(trail.length && {breadcrumb: trail}),
    ...(read.category?.action && {action: read.category.action}),
  };
}

const selectors = {
  tile: args['tile-selector'],
  exclude: args['exclude-selector'],
  name: args['name-selector'],
  price: args['price-selector'],
  total: args['total-selector'],
  noResults: args['no-results-selector'],
  sort: args['sort-selector'],
  listPrice: args['list-price-selector'],
  badge: args['badge-selector'],
  swatch: args['swatch-selector'],
  refinements: args['refinement-selector'],
};

// A full page loads like a shopper's browser. A light page loads the HTML document only (no
// images, styles, scripts, or trackers): SFRA renders tiles, prices, and filters on the
// server, so it reads the same, in a fraction of the time.
const skipped = new WeakSet();
async function openPage(light) {
  const page = await context.newPage();
  page.netTarget = null;
  if (light) {
    await page.route('**/*', (route) =>
      route.request().resourceType() === 'document' ? route.continue() : route.abort(),
    );
  } else {
    if (args['skip-third-party'])
      await page.route('**/*', (route) => {
        const r = route.request();
        const host = URL.canParse(r.url()) ? new URL(r.url()).host : '';
        const own = host === baseUrl.host || SCAPI_HOST.test(host) || CIMULATE.test(host);
        const media = ['document', 'image', 'stylesheet', 'font', 'media'].includes(r.resourceType());
        if (own || media) return route.continue();
        skipped.add(r);
        return route.abort();
      });
  }
  if (!light && args['network-log']) {
    page.on('requestfinished', async (request) => {
      const target = page.netTarget;
      const response = await request.response().catch(() => null);
      const item = describeRequest(request, response?.status() ?? 0);
      if (target && item) target.push(item);
    });
    page.on('requestfailed', (request) => {
      if (skipped.has(request)) return; // left out on purpose (--skip-third-party)
      const item = describeRequest(request, 0, request.failure()?.errorText ?? 'failed');
      if (page.netTarget && item) page.netTarget.push(item);
    });
  }
  return page;
}

async function capturePage(page, query, sort, {light, screenshot, network}) {
  const url = searchUrl(query, sort);
  const started = Date.now();
  const entry = {query, url: url.href};
  const requests = [];
  if (network) page.netTarget = requests;
  try {
    // Retry transient network errors (DNS, network change, reset) with a short backoff.
    let response;
    for (let attempt = 1; ; attempt++) {
      try {
        response = await page.goto(url.href, {
          waitUntil: 'domcontentloaded',
          timeout,
        });
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Network errors are retried up to five times; a page that timed out once more only,
        // since a slow search rarely gets faster and each try waits the whole --timeout.
        const timedOut = /Timeout/i.test(message);
        if (attempt >= (timedOut ? 2 : 5) || !(timedOut || /net::ERR_/i.test(message))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
      }
    }
    entry.status = response?.status() ?? 0;
    if (!light) {
      // Client-rendered grids need a moment; server-rendered tiles are there already. Wait for
      // the network to settle only when no tile is found yet, and for images before a screenshot.
      const found = await page
        .waitForSelector(`${selectors.tile}, ${selectors.noResults}`, {
          timeout: Math.min(timeout, 15000),
        })
        .then(() => true)
        .catch(() => false);
      if (!found) await page.waitForLoadState('networkidle', {timeout: 5000}).catch(() => {});
      if (screenshot) await page.waitForLoadState('load', {timeout: 10000}).catch(() => {});
    }
    const read = await page.evaluate(readResultsPage, selectors);
    entry.latencyMs = Date.now() - started;
    entry.finalUrl = page.url();
    const final = new URL(entry.finalUrl);
    if (final.pathname !== url.pathname) entry.redirected = true;
    entry.total = read.total ?? (read.noResults ? 0 : read.hits.length);
    entry.hits = read.hits.slice(0, limit > 0 ? limit : undefined);
    // Always an array, so the report can tell "no filters on the page" from an older capture.
    entry.refinements = read.refinements;
    if (!read.filtersFound) entry.filtersFound = false;
    if (read.sortingOptions.length > 0) {
      entry.sortingOptions = read.sortingOptions;
      entry.sortingOptionLabels = read.sortingOptionLabels;
    }
    if (read.selectedSortingOption) entry.selectedSortingOption = read.selectedSortingOption;
    const applied = searchParamsOf(read, url.href);
    if (applied) entry.searchParams = applied;
    const category = categoryOf(read, url.href, entry.finalUrl, applied);
    if (category) entry.categorySearch = category;
    if (entry.status === 401)
      entry.error = 'HTTP 401: storefront password missing or wrong (SFCC_STOREFRONT_USER / SFCC_STOREFRONT_PASSWORD)';
    else if (entry.status >= 400) entry.error = `HTTP ${entry.status}`;
    if (screenshot) {
      const file = join(args.screenshots, `${query.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'query'}.png`);
      await page.screenshot({path: file, fullPage: true}).catch(() => {});
      entry.screenshot = file;
    }
  } catch (error) {
    entry.status ??= 0;
    entry.latencyMs = Date.now() - started;
    entry.total = 0;
    entry.hits = [];
    entry.error = error instanceof Error ? error.message.split('\n')[0] : String(error);
  }
  if (network) {
    // Late responses (analytics beacons) still land in this query's list until the next goto.
    await page.waitForTimeout(1500);
    page.netTarget = null;
    networkLog.push({query, requests});
    entry.networkRequests = requests.length;
    entry.scapiRequests = requests.filter((r) => r.scapi).length;
    entry.cimulateRequests = requests.filter((r) => r.cimulate).length;
  }
  return entry;
}

const logLine = (order, entry) => {
  const note = entry.error
    ? `  ${entry.error}`
    : entry.skipped
      ? '  skipped: no results in the default order'
      : entry.redirected
        ? `  redirected to ${new URL(entry.finalUrl).pathname}`
        : '';
  console.log(
    `${(order.name ? `${entry.query} [${order.name}]` : entry.query).padEnd(48)} ${String(entry.status).padEnd(4)} total=${String(entry.total ?? '-').padEnd(5)} hits=${String(entry.hits.length).padEnd(3)} filters=${String(entry.refinements?.length ?? '-').padEnd(3)} top=${entry.hits[0]?.productId ?? '-'}${note}`,
  );
};

console.log(
  `INFO: Capturing ${queries.length} storefront search page(s) on ${baseUrl.origin}${args.sort ? ` (sort ${args.sort})` : ''}` +
    `${
      orders.length > 1
        ? `, plus ${orders.length - 1} sort order(s) (${orders
            .slice(1)
            .map((o) => o.sort)
            .join(', ')})`
        : ''
    }` +
    `${sortSample && orders.length > 1 ? ` for ${[...sortSample].filter((q) => queries.some((x) => x.toLowerCase() === q)).length} sample queries` : ''}` +
    `, ${Math.min(concurrency, queries.length)} at a time...`,
);
const results = orders.map(() => new Array(queries.length));
// --base-capture: the default order comes from an earlier capture; only the sorts are loaded.
const baseFrom = args['base-capture']
  ? new Map(
      (JSON.parse(readFileSync(args['base-capture'], 'utf8')).results ?? []).map((r) => [
        String(r.query).toLowerCase(),
        r,
      ]),
    )
  : undefined;
if (baseFrom && orders.length < 2) {
  console.error('ERROR: --base-capture needs --sorts.');
  process.exit(2);
}
let next = 0;
async function worker() {
  const fullPage = await openPage(false);
  const lightPage = orders.some((o) => !o.full) ? await openPage(true) : undefined;
  while (next < queries.length) {
    const i = next++;
    const query = queries[i];
    const sorted = !sortSample || sortSample.has(query.toLowerCase());
    if (baseFrom && !sorted) continue;
    const base =
      baseFrom?.get(query.toLowerCase()) ??
      (await capturePage(fullPage, query, orders[0].sort, {
        light: false,
        screenshot: Boolean(args.screenshots) && !baseFrom,
        network: Boolean(args['network-log']) && !baseFrom,
      }));
    if (!baseFrom) {
      results[0][i] = base;
      logLine(orders[0], base);
    }
    const empty = !base.error && base.total === 0 && base.hits.length === 0;
    for (let o = 1; sorted && o < orders.length; o++) {
      const order = orders[o];
      let entry;
      if (empty) {
        // Nothing to sort: keep the default-order reading (redirects included) for this order.
        entry = {
          ...base,
          url: searchUrl(query, order.sort).href,
          skipped: true,
        };
        delete entry.screenshot;
      } else {
        entry = await capturePage(order.full ? fullPage : lightPage, query, order.sort, {light: !order.full});
        // Tiles rendered by the browser are missing from the HTML: read this one as a full page.
        if (!order.full && !entry.error && entry.hits.length === 0 && base.hits.length > 0)
          entry = await capturePage(fullPage, query, order.sort, {
            light: false,
          });
      }
      results[o][i] = entry;
      logLine(order, entry);
    }
  }
}
await Promise.all(Array.from({length: Math.min(concurrency, queries.length)}, worker));
await browser.close();

if (args['network-log']) {
  const all = networkLog.flatMap((q) => q.requests);
  const hosts = {};
  for (const r of all) {
    const h = (hosts[r.host] ??= {
      requests: 0,
      types: {},
      scapi: 0,
      cimulate: 0,
      firstParty: r.firstParty,
    });
    h.requests++;
    h.types[r.type] = (h.types[r.type] ?? 0) + 1;
    if (r.scapi) h.scapi++;
    if (r.cimulate) h.cimulate++;
  }
  // First-party XHR/fetch calls are the storefront's own AJAX (controllers), listed by path.
  const firstPartyXhr = {};
  for (const r of all.filter((x) => x.firstParty && (x.type === 'xhr' || x.type === 'fetch'))) {
    firstPartyXhr[`${r.method} ${r.path}`] = (firstPartyXhr[`${r.method} ${r.path}`] ?? 0) + 1;
  }
  const flagged = [
    ...new Map(all.filter((r) => r.scapi || r.cimulate).map((r) => [`${r.method} ${r.host}${r.path}`, r])).values(),
  ];
  const log = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    baseUrl: baseUrl.origin,
    ...(args.sort && {sort: args.sort}),
    note: 'Browser requests only. Server-side calls from the storefront code are not visible here.',
    summary: {
      searchCalls: all.filter((r) => r.search).length,
      queries: networkLog.length,
      requests: all.length,
      scapiRequests: all.filter((r) => r.scapi).length,
      cimulateRequests: all.filter((r) => r.cimulate).length,
      hosts,
      firstPartyXhr,
      flagged,
    },
    queries: networkLog,
  };
  writeFileSync(args['network-log'], `${JSON.stringify(log, null, 2)}\n`);
  console.log(
    `Wrote ${args['network-log']}: ${all.length} browser requests, ${log.summary.scapiRequests} to the Shopper API, ${log.summary.cimulateRequests} to Cimulate, ${Object.keys(hosts).length} hosts`,
  );
}

let failedAll = 0;
let totalAll = 0;
orders.forEach((order, o) => {
  if (o === 0 && baseFrom) return; // the default order is the --base-capture file
  const capture = {
    schemaVersion: 1,
    label: args.label,
    capturedAt: new Date().toISOString(),
    request: {
      source: 'storefront',
      baseUrl: baseUrl.origin,
      searchPath: args['search-path'],
      limit,
      ...(order.sort && {sort: order.sort}),
      ...(o > 0 && sortSample && {sortSample: true}),
    },
    results: results[o].filter(Boolean),
  };
  writeFileSync(order.output, `${JSON.stringify(capture, null, 2)}\n`);
  const done = capture.results;
  const failed = done.filter((r) => r.error).length;
  failedAll += failed;
  totalAll += done.length;
  console.log(
    `Wrote ${order.output}${o > 0 && sortSample ? ` (${done.length} sample queries)` : ''}${failed ? ` (${failed} of ${done.length} failed)` : ''}`,
  );
});
if (failedAll === totalAll) process.exit(1);
