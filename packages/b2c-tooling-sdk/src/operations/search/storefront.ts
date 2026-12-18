/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Storefront search capture: what a B2C Commerce storefront search results page shows for a
 * list of queries, read with a Playwright browser.
 *
 * The captures use the `b2c search capture` JSON layout with `request.source` set to
 * `storefront`, so the storefront report and `b2c search diff` read them like API captures.
 *
 * Playwright is not a dependency of the SDK: {@link loadPlaywright} resolves it from a folder
 * the user installed it in, and {@link captureStorefront} takes the browser type it returns.
 *
 * @module operations/search/storefront
 */
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {
  DEFAULT_STOREFRONT_SELECTORS,
  readResultsPageExpression,
  type StorefrontHit,
  type StorefrontPageRead,
  type StorefrontRefinement,
  type StorefrontSelectors,
} from './storefront-page.js';

/** Default search page path. */
export const DEFAULT_STOREFRONT_SEARCH_PATH = '/search';
/** Default products requested per page. */
export const DEFAULT_STOREFRONT_LIMIT = 24;
/** Default queries captured at the same time. */
export const DEFAULT_STOREFRONT_CONCURRENCY = 4;
/** Default navigation timeout in milliseconds. */
export const DEFAULT_STOREFRONT_TIMEOUT_MS = 45_000;

/** The command that installs Playwright and its browser in a folder. */
export const PLAYWRIGHT_INSTALL_COMMAND =
  'npm init -y >/dev/null && npm install playwright && npx playwright install chromium';

// --- The parts of Playwright the capture uses ------------------------------------------------

/** A browser request (Playwright `Request`). */
export interface StorefrontBrowserRequest {
  failure(): null | {errorText: string};
  method(): string;
  postData(): null | string;
  resourceType(): string;
  response(): Promise<null | {status(): number}>;
  url(): string;
}

/** A routed request (Playwright `Route`). */
export interface StorefrontBrowserRoute {
  abort(): Promise<void>;
  continue(): Promise<void>;
  request(): StorefrontBrowserRequest;
}

/** A browser tab (Playwright `Page`). */
export interface StorefrontBrowserPage {
  evaluate<T>(expression: string): Promise<T>;
  goto(url: string, options: {timeout: number; waitUntil: 'domcontentloaded'}): Promise<null | {status(): number}>;
  on(event: 'requestfailed' | 'requestfinished', listener: (request: StorefrontBrowserRequest) => unknown): unknown;
  route(url: string, handler: (route: StorefrontBrowserRoute) => unknown): Promise<void>;
  screenshot(options: {fullPage: boolean; path: string}): Promise<unknown>;
  url(): string;
  waitForLoadState(state: 'load' | 'networkidle', options: {timeout: number}): Promise<void>;
  waitForSelector(selector: string, options: {timeout: number}): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
}

/** A browser context (Playwright `BrowserContext`). */
export interface StorefrontBrowserContext {
  newPage(): Promise<StorefrontBrowserPage>;
}

/** A browser (Playwright `Browser`). */
export interface StorefrontBrowser {
  close(): Promise<void>;
  newContext(options: {
    httpCredentials?: {origin: string; password: string; username: string};
    locale: string;
    viewport: {height: number; width: number};
  }): Promise<StorefrontBrowserContext>;
}

/** A browser type (Playwright `chromium`). */
export interface StorefrontBrowserType {
  launch(options: {headless: boolean}): Promise<StorefrontBrowser>;
}

/** Thrown by {@link loadPlaywright} when Playwright is not installed in the folder. */
export class PlaywrightNotFoundError extends Error {
  constructor(readonly folder: string) {
    super(`Playwright is not installed in ${folder}. Run there:\n  ${PLAYWRIGHT_INSTALL_COMMAND}`);
    this.name = 'PlaywrightNotFoundError';
  }
}

/**
 * Loads Playwright's Chromium browser type from the `node_modules` of a folder, so the SDK
 * and the CLI do not depend on Playwright.
 *
 * @param folder - The folder Playwright is installed in, usually the working folder
 * @throws PlaywrightNotFoundError when it is not installed there
 */
export function loadPlaywright(folder: string): StorefrontBrowserType {
  const require = createRequire(join(folder, 'package.json'));
  let playwright: {chromium: StorefrontBrowserType};
  try {
    playwright = require('playwright');
  } catch {
    throw new PlaywrightNotFoundError(folder);
  }
  return playwright.chromium;
}

// --- Capture types ---------------------------------------------------------------------------

/** The parameters the storefront's server applied to a search, read from the links it built. */
export interface StorefrontSearchParams {
  /** Where they were read: the "more results" link or the first sort menu link. */
  source: 'more-results' | 'sort-menu';
  /** The controller the link calls, for example `Search-UpdateGrid`. */
  controller: string;
  params: Record<string, string>;
  /** The parameters not in the requested URL, paging left out. */
  added: Record<string, string>;
  /** The added refinements as `attribute=value`. */
  addedRefinements?: string[];
}

/** Signs that the storefront served a search as a category or redirected it. */
export interface StorefrontCategorySearch {
  cgid?: string;
  /** For example `final-url`, `page-querystring`, `more-results-url`, `redirected`, `breadcrumb`. */
  signs: string[];
  breadcrumb?: string[];
  action?: string;
}

/** One query as the storefront page showed it. */
export interface StorefrontSearchResult {
  query: string;
  url: string;
  status?: number;
  latencyMs?: number;
  finalUrl?: string;
  redirected?: true;
  total?: number;
  hits: StorefrontHit[];
  refinements?: StorefrontRefinement[];
  /** `false` when the page has no filter container. */
  filtersFound?: false;
  sortingOptions?: string[];
  sortingOptionLabels?: Record<string, string>;
  selectedSortingOption?: string;
  searchParams?: StorefrontSearchParams;
  categorySearch?: StorefrontCategorySearch;
  error?: string;
  screenshot?: string;
  networkRequests?: number;
  scapiRequests?: number;
  cimulateRequests?: number;
  /** A sort order left out because the query had no results in the default order. */
  skipped?: true;
}

/** A storefront capture file. */
export interface StorefrontCapture {
  schemaVersion: 1;
  label: string;
  capturedAt: string;
  request: {
    source: 'storefront';
    baseUrl: string;
    searchPath: string;
    limit: number;
    sort?: string;
    /** The sort order was captured for the sample queries only. */
    sortSample?: true;
  };
  results: StorefrontSearchResult[];
}

/** An extra sort order captured in the same run. */
export interface StorefrontSortOrder {
  /** Short name, used in the output file name, for example `price-asc`. */
  name: string;
  /** The sort rule ID sent as the sort parameter. */
  sort: string;
}

/** One browser request in the network log. */
export interface StorefrontNetworkRequest {
  method: string;
  host: string;
  path: string;
  /** Parameter names only, except for the storefront's own search calls. */
  params?: string[];
  type: string;
  status: number;
  firstParty: boolean;
  /** A storefront search call: the search page or a `Search-*` controller. */
  search?: true;
  /** The parameter values of a search call, secrets redacted. */
  values?: Record<string, string>;
  body?: string;
  failure?: string;
  scapi?: true;
  cimulate?: true;
}

/** The network log: the browser's requests per query. */
export interface StorefrontNetworkLog {
  schemaVersion: 1;
  capturedAt: string;
  baseUrl: string;
  sort?: string;
  note: string;
  summary: {
    searchCalls: number;
    queries: number;
    requests: number;
    scapiRequests: number;
    cimulateRequests: number;
    hosts: Record<
      string,
      {cimulate: number; firstParty: boolean; requests: number; scapi: number; types: Record<string, number>}
    >;
    firstPartyXhr: Record<string, number>;
    flagged: StorefrontNetworkRequest[];
  };
  queries: Array<{query: string; requests: StorefrontNetworkRequest[]}>;
}

/** Options for {@link captureStorefront}. */
export interface CaptureStorefrontOptions {
  /** The browser type, from {@link loadPlaywright}. */
  browserType: StorefrontBrowserType;
  /** Storefront origin, for example `https://www.example.com`. */
  baseUrl: string;
  queries: string[];
  /** Search page path (default `/search`; SFRA with a site path: `/s/<SiteID>/search`). */
  searchPath?: string;
  /** Query parameter (default `q`). */
  queryParam?: string;
  /** Sort parameter (default `srule`). */
  sortParam?: string;
  /** Page size parameter (default `sz`); empty sends none. */
  sizeParam?: string;
  /** Products requested per page (default 24). */
  limit?: number;
  /** Sort rule ID for the default order. */
  sort?: string;
  /** Extra sort orders, each to its own capture. */
  sorts?: StorefrontSortOrder[];
  /** Capture the extra sort orders for these queries only (compared without case). */
  sortQueries?: string[];
  /** Load the extra sort orders as full pages instead of the HTML only. */
  fullSortPages?: boolean;
  /** Take the default order from this earlier capture and capture only the extra sort orders. */
  baseCapture?: Pick<StorefrontCapture, 'results'>;
  /** On full pages, skip scripts and calls to other hosts; images, styles and SCAPI stay. */
  skipThirdParty?: boolean;
  /** Queries captured at the same time, each in its own tab (default 4). */
  concurrency?: number;
  /** Save a full-page screenshot per query in this folder. */
  screenshotsDir?: string;
  /** Record the browser's requests per query. */
  networkLog?: boolean;
  /**
   * A parameter with a new random value on every page load, so each load gets a freshly built
   * page, also for the ACS off phase and for the same queries run again (default
   * `STOREFRONT_FRESH_PARAM`; `false` leaves it out). It is not written to the capture.
   */
  freshParam?: false | string;
  /** Navigation timeout in milliseconds (default 45000). */
  timeoutMs?: number;
  /** Show the browser. */
  headed?: boolean;
  /** Storefront Basic auth. Never written to a capture. */
  credentials?: {password: string; username: string};
  /** Selector overrides for custom storefronts. */
  selectors?: Partial<StorefrontSelectors>;
  /** Capture label (default `storefront`). */
  label?: string;
  /** Called after each page, in the order pages finish. */
  onResult?: (order: StorefrontSortOrder | undefined, result: StorefrontSearchResult) => void;
  /** Replaces the wait between navigation retries (tests). */
  sleep?: (ms: number) => Promise<void>;
}

/** What {@link captureStorefront} returns. */
export interface CaptureStorefrontResult {
  /**
   * One capture per order: the default order first (left out with `baseCapture`), then each
   * extra sort order with its {@link StorefrontSortOrder}.
   */
  captures: Array<{capture: StorefrontCapture; order?: StorefrontSortOrder}>;
  /** With `networkLog`. */
  networkLog?: StorefrontNetworkLog;
}

// --- Helpers ---------------------------------------------------------------------------------

/**
 * Reads a query list: one query per line, trimmed; blank lines and lines starting with `#`
 * are left out. Repeated queries are kept.
 */
export function parseStorefrontQueries(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

/**
 * Reads `name=sortId` pairs separated by commas; a bare `id` is both name and ID.
 * @throws Error for an entry without a name or an ID
 */
export function parseStorefrontSorts(value: string | undefined): StorefrontSortOrder[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [name, sort] = s.includes('=') ? s.split('=') : [s, s];
      if (!name || !sort) throw new Error(`--sorts takes name=sortId pairs, not "${s}".`);
      return {name, sort};
    });
}

/** The file name of a screenshot for a query. */
export function storefrontScreenshotName(query: string): string {
  return `${query.replaceAll(/[^a-z0-9]+/gi, '-').replaceAll(/^-|-$/g, '') || 'query'}.png`;
}

const SCAPI_HOST = /(^|\.)api\.commercecloud\.salesforce\.com$/i;
const SCAPI_PATH = /\/(search|product|shopper)[a-z-]*\/shopper-[a-z-]+\/v\d+\/|\/shopper\/auth\/v\d+\//i;
const CIMULATE = /cimulate/i;
const SECRET_PARAM = /secret|password|token|code_verifier|^code$|dwsid|session|csrf/i;
const PAGING = new Set(['start', 'sz']);

const escapeRe = (x: string) => x.replaceAll(/[.*+?^$()|[\]{}\\]/g, String.raw`\$&`);

/**
 * Describes a browser request for the network log. The storefront's own search calls (the
 * search page, `Search-UpdateGrid`, `Search-ShowAjax`) keep their parameter values, secrets
 * redacted, and body; other requests keep the parameter names only.
 */
export function describeStorefrontRequest(
  request: StorefrontBrowserRequest,
  status: number,
  failure: string | undefined,
  context: {baseHost: string; searchPath: string},
): null | StorefrontNetworkRequest {
  let url: URL;
  try {
    url = new URL(request.url());
  } catch {
    return null;
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return null;
  const item: StorefrontNetworkRequest = {
    method: request.method(),
    host: url.host,
    path: url.pathname,
    ...(url.search && {params: [...new Set(url.searchParams.keys())]}),
    type: request.resourceType(),
    status,
    firstParty: url.host === context.baseHost,
  };
  const searchCall = new RegExp(`(^|/)(Search-[A-Za-z]+|${escapeRe(context.searchPath.replace(/^\//, ''))})$`);
  if (item.firstParty && searchCall.test(url.pathname)) {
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

/**
 * The parameters the storefront's server applied to the search. SFRA builds the "more results"
 * and sort menu URLs from its search model, so they carry what the server used, including
 * refinements the code adds by default that the shopper's URL does not have. `added` lists the
 * parameters not in the requested URL (paging left out; `srule` only from "more results", since
 * each sort menu entry carries its own).
 */
export function storefrontSearchParams(
  read: Pick<StorefrontPageRead, 'moreUrl' | 'sortUrls'>,
  requested: string,
  baseUrl: string,
): StorefrontSearchParams | undefined {
  const src = read.moreUrl
    ? {source: 'more-results' as const, url: read.moreUrl}
    : read.sortUrls[0]
      ? {source: 'sort-menu' as const, url: read.sortUrls[0]}
      : undefined;
  if (!src) return undefined;
  let url: URL;
  try {
    url = new URL(src.url, baseUrl);
  } catch {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [k, v] of url.searchParams)
    if (!(src.source === 'sort-menu' && k === 'srule') && k !== STOREFRONT_FRESH_PARAM) params[k] = v;
  const asked = new URL(requested).searchParams;
  const added = Object.fromEntries(Object.entries(params).filter(([k]) => !asked.has(k) && !PAGING.has(k)));
  const refinements = Object.keys(added)
    .filter((k) => /^prefn\d+$/.test(k))
    .map((k) => `${added[k]}=${params[`prefv${k.slice(5)}`] ?? ''}`);
  if (added.pmin || added.pmax) refinements.push(`price=(${params.pmin ?? ''}..${params.pmax ?? ''})`);
  return {
    source: src.source,
    controller: url.pathname.split('/').pop()!,
    params,
    added,
    ...(refinements.length > 0 && {addedRefinements: refinements}),
  };
}

/**
 * Whether the storefront served the search as a category: a category ID (cgid) in the final
 * URL, in the query string the page was rendered for, or in the links the server built from its
 * search model; a search redirect to another page; or a category breadcrumb or banner on the
 * page. Each sign is listed, so a reader can tell a redirect from a scoped search.
 */
export function storefrontCategorySearch(
  read: Pick<StorefrontPageRead, 'category'>,
  requested: string,
  finalUrl: string,
  searchParams: StorefrontSearchParams | undefined,
  queryParam: string,
): StorefrontCategorySearch | undefined {
  const signs: string[] = [];
  let cgid: string | undefined;
  const take = (id: null | string | undefined, sign: string) => {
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
  if (final.searchParams.get(queryParam) === null && asked.searchParams.has(queryParam)) signs.push('query-dropped');
  // The first breadcrumb item is usually Home, and some sites show a "Search results" item; any
  // other trail on a search page means a category scope.
  const trail = (read.category?.breadcrumb ?? []).filter((x) => !/^home$|search/i.test(x));
  if (trail.length > 0) signs.push('breadcrumb');
  if (read.category?.banner) signs.push('category-banner');
  if (signs.length === 0) return undefined;
  const found = {
    ...(cgid && {cgid}),
    signs,
    ...(trail.length > 0 && {breadcrumb: trail}),
    ...(read.category?.action && {action: read.category.action}),
  };
  return storefrontServedAsCategory(found) ? found : undefined;
}

/**
 * Whether a search was served as a category page. A category ID found only in the links the
 * server built for the page (more results, the sort menu, the page's query string), while the
 * page stays the search page with the phrase, is the category every search runs in (some sites
 * search inside their root category), not a category page: it is left out. Works on older
 * captures too.
 */
export function storefrontServedAsCategory(c: StorefrontCategorySearch | undefined): boolean {
  if (!c) return false;
  const linkOnly = (s: string) => s === 'page-querystring' || /^(more-results|sort-menu)-url$/.test(s);
  return !c.signs.every(linkOnly);
}

/** Builds the network log from the requests recorded per query. */
export function buildStorefrontNetworkLog(
  queries: StorefrontNetworkLog['queries'],
  options: {baseUrl: string; sort?: string},
): StorefrontNetworkLog {
  const all = queries.flatMap((q) => q.requests);
  const hosts: StorefrontNetworkLog['summary']['hosts'] = {};
  for (const r of all) {
    const h = (hosts[r.host] ??= {requests: 0, types: {}, scapi: 0, cimulate: 0, firstParty: r.firstParty});
    h.requests++;
    h.types[r.type] = (h.types[r.type] ?? 0) + 1;
    if (r.scapi) h.scapi++;
    if (r.cimulate) h.cimulate++;
  }
  // First-party XHR/fetch calls are the storefront's own AJAX (controllers), listed by path.
  const firstPartyXhr: Record<string, number> = {};
  for (const r of all.filter((x) => x.firstParty && (x.type === 'xhr' || x.type === 'fetch'))) {
    firstPartyXhr[`${r.method} ${r.path}`] = (firstPartyXhr[`${r.method} ${r.path}`] ?? 0) + 1;
  }
  const flagged = [
    ...new Map(all.filter((r) => r.scapi || r.cimulate).map((r) => [`${r.method} ${r.host}${r.path}`, r])).values(),
  ];
  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    baseUrl: new URL(options.baseUrl).origin,
    ...(options.sort && {sort: options.sort}),
    note: 'Browser requests only. Server-side calls from the storefront code are not visible here.',
    summary: {
      searchCalls: all.filter((r) => r.search).length,
      queries: queries.length,
      requests: all.length,
      scapiRequests: all.filter((r) => r.scapi).length,
      cimulateRequests: all.filter((r) => r.cimulate).length,
      hosts,
      firstPartyXhr,
      flagged,
    },
    queries,
  };
}

// --- Capture ---------------------------------------------------------------------------------

/** A tab and the request list its network listener fills. */
interface Tab {
  net: {target: null | StorefrontNetworkRequest[]};
  page: StorefrontBrowserPage;
}

/** The parameter {@link captureStorefront} adds to each page load with a new random value. */
export const STOREFRONT_FRESH_PARAM = 'sfr';

/**
 * Captures the storefront search page for each query with a Playwright browser.
 *
 * Each query loads once as a full page in the default order (or `sort`): tiles, total,
 * filters, sort menu, the parameters the server applied and the signs of a category search,
 * with an optional screenshot and network log. Each extra sort order then loads the HTML only
 * (no images, scripts or trackers; `fullSortPages` loads full pages), and is read again as a full
 * page when the HTML has no tiles while the default order had some. A query with no results in
 * the default order is not loaded again for the sorts. Pages are loaded `concurrency` at a
 * time, each worker in its own tabs. Navigation is retried on network errors (up to 5 tries)
 * and once on a timeout.
 *
 * A failed page is recorded with its `error` and the capture goes on.
 *
 * @param options - The storefront, the queries and how to load them
 * @returns The captures, one per order, and the network log
 *
 * @example
 * ```typescript
 * const browserType = loadPlaywright(process.cwd());
 * const {captures} = await captureStorefront({
 *   browserType,
 *   baseUrl: 'https://www.example.com',
 *   queries: ['red dress', 'shirt'],
 *   sorts: [{name: 'price-asc', sort: 'price-low-to-high'}],
 * });
 * ```
 */
export async function captureStorefront(options: CaptureStorefrontOptions): Promise<CaptureStorefrontResult> {
  const {queries} = options;
  const baseUrl = new URL(options.baseUrl);
  const searchPath = options.searchPath ?? DEFAULT_STOREFRONT_SEARCH_PATH;
  const queryParam = options.queryParam ?? 'q';
  const sortParam = options.sortParam ?? 'srule';
  const sizeParam = options.sizeParam ?? 'sz';
  const limit = options.limit ?? DEFAULT_STOREFRONT_LIMIT;
  const timeout = options.timeoutMs ?? DEFAULT_STOREFRONT_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency || DEFAULT_STOREFRONT_CONCURRENCY);
  const selectors: StorefrontSelectors = {...DEFAULT_STOREFRONT_SELECTORS, ...options.selectors};
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  if (queries.length === 0) throw new Error('No queries to capture.');

  // The orders to capture: the default order (or `sort`), then each extra sort order, all from
  // one browser session.
  const orders: Array<{full: boolean; order?: StorefrontSortOrder; sort?: string}> = [
    {sort: options.sort, full: true},
    ...(options.sorts ?? []).map((order) => ({order, sort: order.sort, full: Boolean(options.fullSortPages)})),
  ];
  // The sort sample: when given, only these queries are captured in the extra sort orders.
  const sortSample = options.sortQueries ? new Set(options.sortQueries.map((q) => q.trim().toLowerCase())) : undefined;
  // `baseCapture`: the default order comes from an earlier capture; only the sorts are loaded.
  const baseFrom = options.baseCapture
    ? new Map(options.baseCapture.results.map((r) => [String(r.query).toLowerCase(), r]))
    : undefined;
  if (baseFrom && orders.length < 2) throw new Error('A base capture needs extra sort orders.');

  const freshParam = options.freshParam === undefined ? STOREFRONT_FRESH_PARAM : options.freshParam;
  // The URL loaded: the search URL with the fresh parameter. The capture keeps the URL without it.
  const loadUrl = (url: URL) => {
    if (!freshParam) return url.href;
    const u = new URL(url.href);
    u.searchParams.set(freshParam, Math.random().toString(36).slice(2, 10));
    return u.href;
  };
  const withoutFresh = (href: string) => {
    if (!freshParam) return href;
    const u = new URL(href);
    u.searchParams.delete(freshParam);
    return u.href;
  };
  const searchUrl = (query: string, sort: string | undefined) => {
    const url = new URL(searchPath, baseUrl);
    url.searchParams.set(queryParam, query);
    if (sort) url.searchParams.set(sortParam, sort);
    if (sizeParam && limit > 0) url.searchParams.set(sizeParam, String(limit));
    return url;
  };

  const browser = await options.browserType.launch({headless: !options.headed});
  try {
    const context = await browser.newContext({
      ...(options.credentials && {
        httpCredentials: {
          username: options.credentials.username,
          password: options.credentials.password,
          origin: baseUrl.origin,
        },
      }),
      viewport: {width: 1366, height: 900},
      locale: 'en-US',
    });

    const networkLog: StorefrontNetworkLog['queries'] = [];
    const requestContext = {baseHost: baseUrl.host, searchPath};

    // A full page loads like a shopper's browser. A light page loads the HTML document only (no
    // images, styles, scripts, or trackers): SFRA renders tiles, prices, and filters on the
    // server, so it reads the same, in a fraction of the time.
    const skipped = new WeakSet<StorefrontBrowserRequest>();
    const openPage = async (light: boolean): Promise<Tab> => {
      const page = await context.newPage();
      const tab: Tab = {page, net: {target: null}};
      if (light) {
        await page.route('**/*', (route) =>
          route.request().resourceType() === 'document' ? route.continue() : route.abort(),
        );
      } else if (options.skipThirdParty) {
        await page.route('**/*', (route) => {
          const r = route.request();
          const host = URL.canParse(r.url()) ? new URL(r.url()).host : '';
          const own = host === baseUrl.host || SCAPI_HOST.test(host) || CIMULATE.test(host);
          const media = ['document', 'font', 'image', 'media', 'stylesheet'].includes(r.resourceType());
          if (own || media) return route.continue();
          skipped.add(r);
          return route.abort();
        });
      }
      if (!light && options.networkLog) {
        page.on('requestfinished', async (request) => {
          const target = tab.net.target;
          const response = await request.response().catch(() => null);
          const item = describeStorefrontRequest(request, response?.status() ?? 0, undefined, requestContext);
          if (target && item) target.push(item);
        });
        page.on('requestfailed', (request) => {
          if (skipped.has(request)) return; // left out on purpose (skipThirdParty)
          const item = describeStorefrontRequest(request, 0, request.failure()?.errorText ?? 'failed', requestContext);
          if (tab.net.target && item) tab.net.target.push(item);
        });
      }
      return tab;
    };

    const capturePage = async (
      tab: Tab,
      query: string,
      sort: string | undefined,
      {light, network, screenshot}: {light: boolean; network?: boolean; screenshot?: boolean},
    ): Promise<StorefrontSearchResult> => {
      const {page} = tab;
      const url = searchUrl(query, sort);
      const started = Date.now();
      // `hits` is set below on both paths; it is left out here to keep the key order of the files.
      const entry = {query, url: url.href} as StorefrontSearchResult;
      const requests: StorefrontNetworkRequest[] = [];
      if (network) tab.net.target = requests;
      try {
        // Retry transient network errors (DNS, network change, reset) with a short backoff.
        let response: null | {status(): number} = null;
        for (let attempt = 1; ; attempt++) {
          try {
            response = await page.goto(loadUrl(url), {waitUntil: 'domcontentloaded', timeout});
            break;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // Network errors are retried up to five times; a page that timed out once more only,
            // since a slow search rarely gets faster and each try waits the whole timeout.
            const timedOut = /Timeout/i.test(message);
            if (attempt >= (timedOut ? 2 : 5) || !(timedOut || /net::ERR_/i.test(message))) throw error;
            await sleep(3000 * attempt);
          }
        }
        entry.status = response?.status() ?? 0;
        if (!light) {
          // Client-rendered grids need a moment; server-rendered tiles are there already. Wait for
          // the network to settle only when no tile is found yet, and for images before a screenshot.
          const found = await page
            .waitForSelector(`${selectors.tile}, ${selectors.noResults}`, {timeout: Math.min(timeout, 15_000)})
            .then(() => true)
            .catch(() => false);
          if (!found) await page.waitForLoadState('networkidle', {timeout: 5000}).catch(() => {});
          if (screenshot) await page.waitForLoadState('load', {timeout: 10_000}).catch(() => {});
        }
        const read = await page.evaluate<StorefrontPageRead>(readResultsPageExpression(selectors));
        entry.latencyMs = Date.now() - started;
        entry.finalUrl = withoutFresh(page.url());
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
        const applied = storefrontSearchParams(read, url.href, baseUrl.href);
        if (applied) entry.searchParams = applied;
        const category = storefrontCategorySearch(read, url.href, entry.finalUrl, applied, queryParam);
        if (category) entry.categorySearch = category;
        if (entry.status === 401)
          entry.error =
            'HTTP 401: storefront password missing or wrong (SFCC_STOREFRONT_USER / SFCC_STOREFRONT_PASSWORD)';
        else if (entry.status >= 400) entry.error = `HTTP ${entry.status}`;
        if (screenshot && options.screenshotsDir) {
          const file = join(options.screenshotsDir, storefrontScreenshotName(query));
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
        tab.net.target = null;
        networkLog.push({query, requests});
        entry.networkRequests = requests.length;
        entry.scapiRequests = requests.filter((r) => r.scapi).length;
        entry.cimulateRequests = requests.filter((r) => r.cimulate).length;
      }
      return entry;
    };

    const results: StorefrontSearchResult[][] = orders.map(() => Array.from({length: queries.length}));
    let next = 0;
    const worker = async () => {
      const fullTab = await openPage(false);
      const lightTab = orders.some((o) => !o.full) ? await openPage(true) : undefined;
      while (next < queries.length) {
        const i = next++;
        const query = queries[i];
        const sorted = !sortSample || sortSample.has(query.toLowerCase());
        if (baseFrom && !sorted) continue;
        const base =
          baseFrom?.get(query.toLowerCase()) ??
          (await capturePage(fullTab, query, orders[0].sort, {
            light: false,
            screenshot: Boolean(options.screenshotsDir) && !baseFrom,
            network: Boolean(options.networkLog) && !baseFrom,
          }));
        if (!baseFrom) {
          results[0][i] = base;
          options.onResult?.(undefined, base);
        }
        const empty = !base.error && base.total === 0 && base.hits.length === 0;
        for (let o = 1; sorted && o < orders.length; o++) {
          const order = orders[o];
          let entry: StorefrontSearchResult;
          if (empty) {
            // Nothing to sort: keep the default-order reading (redirects included) for this order.
            entry = {...base, url: searchUrl(query, order.sort).href, skipped: true};
            delete entry.screenshot;
          } else {
            entry = await capturePage(order.full ? fullTab : lightTab!, query, order.sort, {light: !order.full});
            // Tiles rendered by the browser are missing from the HTML: read this one as a full page.
            if (!order.full && !entry.error && entry.hits.length === 0 && base.hits.length > 0)
              entry = await capturePage(fullTab, query, order.sort, {light: false});
          }
          results[o][i] = entry;
          options.onResult?.(order.order, entry);
        }
      }
    };
    await Promise.all(Array.from({length: Math.min(concurrency, queries.length)}, worker));

    const captures: CaptureStorefrontResult['captures'] = [];
    for (const [o, order] of orders.entries()) {
      if (o === 0 && baseFrom) continue; // the default order is the base capture
      captures.push({
        ...(order.order && {order: order.order}),
        capture: {
          schemaVersion: 1,
          label: options.label ?? 'storefront',
          capturedAt: new Date().toISOString(),
          request: {
            source: 'storefront',
            baseUrl: baseUrl.origin,
            searchPath,
            limit,
            ...(order.sort && {sort: order.sort}),
            ...(o > 0 && sortSample && {sortSample: true as const}),
          },
          results: results[o].filter(Boolean),
        },
      });
    }
    return {
      captures,
      ...(options.networkLog && {
        networkLog: buildStorefrontNetworkLog(networkLog, {baseUrl: baseUrl.origin, sort: options.sort}),
      }),
    };
  } finally {
    await browser.close();
  }
}
