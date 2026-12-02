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
  --screenshots <dir>      Save a full-page screenshot per query
  --network-log <file>     Record every request the browser makes per query (method, host,
                           path, type, status; no headers, bodies, or parameter values) and flag
                           Shopper API (SCAPI) and Cimulate calls
  --timeout <ms>           Navigation timeout (default 45000)
  --headed                 Show the browser

Environment:
  SFCC_STOREFRONT_USER, SFCC_STOREFRONT_PASSWORD   Storefront Basic auth (optional)`;

const {values: args} = parseArgs({
  options: {
    'base-url': {type: 'string'},
    'queries-file': {type: 'string'},
    sort: {type: 'string'},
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
    'no-results-selector': {type: 'string', default: DEFAULTS.noResultsSelector},
    'sort-selector': {type: 'string', default: DEFAULTS.sortSelector},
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

function searchUrl(query) {
  const url = new URL(args['search-path'], baseUrl);
  url.searchParams.set(args['query-param'], query);
  if (args.sort) url.searchParams.set(args['sort-param'], args.sort);
  if (args['size-param'] && limit > 0) url.searchParams.set(args['size-param'], String(limit));
  return url;
}

/** Runs in the page: reads tiles, total, sort options. Must be self-contained. */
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
    const priceEl = tile.querySelector(sel.price);
    const price = toNumber(priceEl?.getAttribute('content')) ?? toNumber(text(priceEl));
    const link = tile.querySelector('a[href]')?.getAttribute('href') ?? undefined;
    hits.push({
      productId,
      ...(text(nameEl) && {productName: text(nameEl)}),
      ...(price !== undefined && {price}),
      ...(link && {url: new URL(link, location.href).href}),
    });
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

  return {
    hits,
    total,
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
  ...(user && {httpCredentials: {username: user, password, origin: baseUrl.origin}}),
  viewport: {width: 1366, height: 900},
  locale: 'en-US',
});
const page = await context.newPage();

// Network log: the browser's own requests only. Server-side calls made by the storefront
// (cartridge code calling the search engine or an API) never reach the browser.
const SCAPI_HOST = /(^|\.)api\.commercecloud\.salesforce\.com$/i;
const SCAPI_PATH = /\/(search|product|shopper)[a-z-]*\/shopper-[a-z-]+\/v\d+\/|\/shopper\/auth\/v\d+\//i;
const CIMULATE = /cimulate/i;
let netTarget = null;
const networkLog = [];
if (args['network-log']) {
  const describe = (request, status, failure) => {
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
    if (failure) item.failure = failure;
    if (SCAPI_HOST.test(url.hostname) || SCAPI_PATH.test(url.pathname)) item.scapi = true;
    if (CIMULATE.test(url.host) || CIMULATE.test(url.pathname)) item.cimulate = true;
    return item;
  };
  page.on('requestfinished', async (request) => {
    const target = netTarget;
    const response = await request.response().catch(() => null);
    const item = describe(request, response?.status() ?? 0);
    if (target && item) target.push(item);
  });
  page.on('requestfailed', (request) => {
    const item = describe(request, 0, request.failure()?.errorText ?? 'failed');
    if (netTarget && item) netTarget.push(item);
  });
}
const selectors = {
  tile: args['tile-selector'],
  exclude: args['exclude-selector'],
  name: args['name-selector'],
  price: args['price-selector'],
  total: args['total-selector'],
  noResults: args['no-results-selector'],
  sort: args['sort-selector'],
};

console.log(
  `INFO: Capturing ${queries.length} storefront search page(s) on ${baseUrl.origin}${args.sort ? ` (sort ${args.sort})` : ''}...`,
);
const results = [];
for (const query of queries) {
  const url = searchUrl(query);
  const started = Date.now();
  const entry = {query, url: url.href};
  const requests = [];
  if (args['network-log']) {
    netTarget = requests;
    networkLog.push({query, requests});
  }
  try {
    // Retry transient network errors (DNS, network change, reset) with a short backoff.
    let response;
    for (let attempt = 1; ; attempt++) {
      try {
        response = await page.goto(url.href, {waitUntil: 'domcontentloaded', timeout});
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt >= 5 || !/net::ERR_|Timeout/i.test(message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
      }
    }
    entry.status = response?.status() ?? 0;
    // Let client-rendered grids settle; a page with no grid just times out quietly.
    await page
      .waitForSelector(`${selectors.tile}, ${selectors.noResults}`, {timeout: Math.min(timeout, 15000)})
      .catch(() => {});
    await page.waitForLoadState('networkidle', {timeout: 5000}).catch(() => {});
    const read = await page.evaluate(readResultsPage, selectors);
    entry.latencyMs = Date.now() - started;
    entry.finalUrl = page.url();
    const final = new URL(entry.finalUrl);
    if (final.pathname !== url.pathname) entry.redirected = true;
    entry.total = read.total ?? (read.noResults ? 0 : read.hits.length);
    entry.hits = read.hits.slice(0, limit > 0 ? limit : undefined);
    if (read.sortingOptions.length > 0) {
      entry.sortingOptions = read.sortingOptions;
      entry.sortingOptionLabels = read.sortingOptionLabels;
    }
    if (read.selectedSortingOption) entry.selectedSortingOption = read.selectedSortingOption;
    if (entry.status === 401)
      entry.error = 'HTTP 401: storefront password missing or wrong (SFCC_STOREFRONT_USER / SFCC_STOREFRONT_PASSWORD)';
    else if (entry.status >= 400) entry.error = `HTTP ${entry.status}`;
    if (args.screenshots) {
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
  if (args['network-log']) {
    // Late responses (analytics beacons) still land in this query's list until the next goto.
    await page.waitForTimeout(1500);
    entry.networkRequests = requests.length;
    entry.scapiRequests = requests.filter((r) => r.scapi).length;
    entry.cimulateRequests = requests.filter((r) => r.cimulate).length;
  }
  results.push(entry);
  const note = entry.error
    ? `  ${entry.error}`
    : entry.redirected
      ? `  redirected to ${new URL(entry.finalUrl).pathname}`
      : '';
  console.log(
    `${query.padEnd(36)} ${String(entry.status).padEnd(4)} total=${String(entry.total ?? '-').padEnd(5)} hits=${String(entry.hits.length).padEnd(3)} top=${entry.hits[0]?.productId ?? '-'}${note}`,
  );
}

netTarget = null;
await browser.close();

if (args['network-log']) {
  const all = networkLog.flatMap((q) => q.requests);
  const hosts = {};
  for (const r of all) {
    const h = (hosts[r.host] ??= {requests: 0, types: {}, scapi: 0, cimulate: 0, firstParty: r.firstParty});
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

const capture = {
  schemaVersion: 1,
  label: args.label,
  capturedAt: new Date().toISOString(),
  request: {
    source: 'storefront',
    baseUrl: baseUrl.origin,
    searchPath: args['search-path'],
    limit,
    ...(args.sort && {sort: args.sort}),
  },
  results,
};
writeFileSync(args.output, `${JSON.stringify(capture, null, 2)}\n`);
const failed = results.filter((r) => r.error).length;
console.log(`Wrote ${args.output}${failed ? ` (${failed} of ${results.length} failed)` : ''}`);
if (failed === results.length) process.exit(1);
