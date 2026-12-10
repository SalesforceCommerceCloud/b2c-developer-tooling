/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Product search capture and comparison.
 *
 * Captures the product search results for a list of queries from the Shopper
 * Search API and compares two captures: for example before and after a search
 * configuration change, or the `lexical` and `semantic` search modes of a site
 * with Agentic Commerce Search turned on.
 *
 * - {@link captureProductSearch} runs the queries against Shopper Search and
 *   records ranked hits, totals, refinements and the search mode that served
 *   each request. Given category IDs instead of queries, it browses each
 *   category, so sorting can be checked on category pages as well as on search.
 * - {@link diffSearchCaptures} compares two captures query by query: overlap at
 *   each depth, which products differ, rank changes, refinement and hit count
 *   changes, sorting options, the order of hit prices and search-mode fallbacks.
 *   It reports differences without a pass or fail verdict.
 * - {@link analyzeSearchSources} analyzes a lexical and a semantic capture of the same
 *   queries: it compares them and lists findings: what differs, how many queries it
 *   affects and what is likely behind it.
 * - {@link checkSearchModes} asks whether Agentic Commerce Search is serving a
 *   site: it sends each of a few queries without a search mode, as `lexical` and
 *   as `semantic`, and reports the engine that served each request, the site's
 *   default engine and a verdict of `serving`, `not-serving` or `unknown`.
 * - {@link waitForSearchMode} repeats that check until Agentic Commerce Search
 *   reaches a state, for example after a user switches it off in Business Manager.
 * - {@link captureStorefront} reads the storefront search results page for each
 *   query with a Playwright browser the caller loads with {@link loadPlaywright},
 *   and returns captures in the same layout with `request.source` `storefront`.
 * - {@link markSearchLog} and {@link readSearchLog} read the search lines the
 *   instance's internal server log got during the searches (debug logging on):
 *   through the Logs API when the instance has an API client, else from the debug
 *   log over WebDAV ({@link markServerLogs}, {@link readSearchLogSinceMark}; see
 *   {@link SEARCH_LOG_WEBDAV_CAVEAT}). {@link pickSearchLogQueries} picks the few
 *   searches to log, and {@link summarizeSearchLog} says per query which engine
 *   served it and what the storefront asked Agentic Commerce Search for.
 *
 * ## Usage
 *
 * ```typescript
 * import {createShopperSearchClient, toOrganizationId} from '@salesforce/b2c-tooling-sdk';
 * import {getGuestToken} from '@salesforce/b2c-tooling-sdk/slas';
 * import {captureProductSearch, diffSearchCaptures} from '@salesforce/b2c-tooling-sdk/operations/search';
 *
 * const organizationId = toOrganizationId(tenantId);
 * const token = await getGuestToken({shortCode, organizationId, slasClientId, siteId, redirectUri});
 * const client = createShopperSearchClient({shortCode, getAccessToken: () => token.access_token});
 *
 * const queries = ['shirt', 'red dress'];
 * const lexical = await captureProductSearch(client, {organizationId, siteId, queries, searchMode: 'lexical'});
 * const semantic = await captureProductSearch(client, {organizationId, siteId, queries, searchMode: 'semantic'});
 * const diff = diffSearchCaptures(lexical, semantic);
 * console.log(diff.summary.meanOverlapAtK);
 * ```
 *
 * ## Authentication
 *
 * Shopper Search uses a SLAS shopper access token. A guest token from a public
 * or private SLAS client that has the `sfcc.shopper-product-search` scope and the
 * site as a channel is enough.
 *
 * @module operations/search
 */
export {
  captureProductSearch,
  checkRefinements,
  normalizeQueries,
  parseQueryFile,
  CATEGORY_REFINEMENT,
  DEFAULT_CAPTURE_LIMIT,
  MAX_CAPTURE_LIMIT,
  MAX_REFINEMENTS,
} from './capture.js';
export type {CaptureProductSearchOptions} from './capture.js';
export {checkSearchModes, MAX_STATUS_QUERIES} from './status.js';
export {
  buildStorefrontNetworkLog,
  captureStorefront,
  describeStorefrontRequest,
  loadPlaywright,
  parseStorefrontQueries,
  parseStorefrontSorts,
  PlaywrightNotFoundError,
  PLAYWRIGHT_INSTALL_COMMAND,
  storefrontCategorySearch,
  storefrontScreenshotName,
  storefrontSearchParams,
  DEFAULT_STOREFRONT_CONCURRENCY,
  DEFAULT_STOREFRONT_LIMIT,
  DEFAULT_STOREFRONT_SEARCH_PATH,
  DEFAULT_STOREFRONT_TIMEOUT_MS,
} from './storefront.js';
export type {
  CaptureStorefrontOptions,
  CaptureStorefrontResult,
  StorefrontBrowser,
  StorefrontBrowserContext,
  StorefrontBrowserPage,
  StorefrontBrowserRequest,
  StorefrontBrowserRoute,
  StorefrontBrowserType,
  StorefrontCapture,
  StorefrontCategorySearch,
  StorefrontNetworkLog,
  StorefrontNetworkRequest,
  StorefrontSearchParams,
  StorefrontSearchResult,
  StorefrontSortOrder,
} from './storefront.js';
export {DEFAULT_STOREFRONT_SELECTORS, READ_RESULTS_PAGE_SOURCE, readResultsPageExpression} from './storefront-page.js';
export type {
  StorefrontHit,
  StorefrontPageRead,
  StorefrontRefinement,
  StorefrontRefinementValue,
  StorefrontSelectors,
} from './storefront-page.js';
export {
  captureArgsFromSearchLogPayload,
  createSearchLogParser,
  listServerLogs,
  markServerLogs,
  parseSearchLogFiles,
  readSearchLogSinceMark,
  searchLogAttributeId,
  searchLogAvailability,
  searchLogPayloadDiff,
  summarizeSearchLog,
  DEFAULT_SEARCH_LOG_IDLE_MS,
  DEFAULT_SEARCH_LOG_MAX_MB,
  DEFAULT_SEARCH_LOG_MAX_SECONDS,
  markSearchLog,
  pickSearchLogQueries,
  readSearchLog,
  readSearchLogFromLogsApi,
  SEARCH_LOG_NO_LOGS_API,
  SEARCH_LOG_WEBDAV_CAVEAT,
} from './storefront-log.js';
export type {
  PickSearchLogQueriesOptions,
  ReadSearchLogFromLogsApiOptions,
  ReadSearchLogOptions,
  SearchLogClients,
  SearchLogLastResult,
  SearchLogMarkResult,
  SearchLogQueryPick,
  SearchLogSource,
  SearchLogSourceReadResult,
  SearchLog,
  SearchLogCall,
  SearchLogEvent,
  SearchLogFileRead,
  SearchLogParser,
  SearchLogPayload,
  SearchLogQuerySummary,
  SearchLogReadResult,
  SearchLogSearch,
  ServerLogFile,
  ServerLogMark,
} from './storefront-log.js';
export {waitForSearchMode, DEFAULT_SEARCH_WAIT_POLL_SECONDS, DEFAULT_SEARCH_WAIT_TIMEOUT_SECONDS} from './wait.js';
export type {WaitForSearchModeOptions, WaitForSearchModePoll, WaitForSearchModeResult} from './wait.js';
export type {
  AgenticCommerceSearchState,
  CheckSearchModesOptions,
  RequestedSearchMode,
  SearchModeProbe,
  SearchModeStatus,
  SemanticRequestOutcome,
  SiteDefaultSearchMode,
} from './status.js';
export {diffSearchCaptures, compareRankedLists, compareRefinements, priceOrderOf, DEFAULT_K_VALUES} from './diff.js';
export type {DiffSearchCapturesOptions} from './diff.js';
export {
  analyzeSearchSources,
  DEFAULT_ANALYSIS_MAX_EXAMPLES,
  DEFAULT_ANALYSIS_MAX_QUERIES,
  DEFAULT_SEARCH_ANALYSIS_THRESHOLDS,
  SEARCH_FINDING_CODES,
  SEARCH_SOURCE_PAIR_IDS,
  SEARCH_SOURCE_ROLES,
} from './analyze.js';
export type {
  AnalyzeSearchSourcesOptions,
  SearchAnalysisThresholds,
  SearchFinding,
  SearchFindingSeverity,
  SearchSourceAnalysis,
  SearchSourcePair,
  SearchSourcePairId,
  SearchSourceRole,
  SearchSources,
  SearchSourceSummary,
} from './analyze.js';
export {SEARCH_CAPTURE_SCHEMA_VERSION} from './types.js';
export type {
  CapturedAppliedProcessor,
  CapturedHit,
  CapturedProcessedQuery,
  CapturedRefinement,
  CapturedRefinementValue,
  Containment,
  MembershipComparison,
  OrderComparison,
  OverlapComparison,
  PriceOrder,
  RankedListComparison,
  RankMove,
  RefinementAttributeSummary,
  RefinementChange,
  RefinementComparison,
  RefinementCountChange,
  ScapiSearchCaptureRequest,
  SearchCapture,
  SearchCaptureEntry,
  SearchCaptureRequest,
  SearchCaptureSource,
  SearchDiff,
  SearchDiffEntry,
  SearchDiffSide,
  SearchDiffSideSummary,
  SearchDiffSummary,
  SearchMode,
  SortingComparison,
} from './types.js';
