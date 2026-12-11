/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * The storefront test for Agentic Commerce Search, and the helpers the `b2c search`
 * commands share. **Beta:** used by the b2c CLI; names and shapes may change in
 * any release.
 *
 * - {@link captureStorefront} reads the storefront search results page for each
 *   query with a Playwright browser the caller loads with {@link loadPlaywright},
 *   and returns captures in the layout of `operations/search` with
 *   `request.source` `storefront`.
 * - {@link markSearchLog} and {@link readSearchLog} read the search lines the
 *   instance's server log got during the searches (debug logging on): through the
 *   Logs API when the instance has an API client, else from the debug log over
 *   WebDAV. {@link summarizeSearchLog} says per query which engine served it and
 *   what the storefront asked Agentic Commerce Search for.
 * - {@link buildStorefrontReport} builds the HTML report of the storefront with
 *   Agentic Commerce Search on and off, next to the Shopper Search API.
 * - {@link buildSearchReport} builds the HTML report of the Shopper Search API
 *   captures, native search against Agentic Commerce Search.
 * - The steps of the storefront test between the captures, each reading and
 *   writing the files in one folder (sort plan, merge, log summary, matched API
 *   capture, availability rule, API sorts).
 *
 * @beta
 * @module operations/search/storefront
 */
export {checkRefinements, normalizeQueries, parseQueryFile, CATEGORY_REFINEMENT} from './capture.js';
export {compareRankedLists, compareRefinements, priceOrderOf, DEFAULT_K_VALUES} from './diff.js';
export {
  DEFAULT_ANALYSIS_MAX_EXAMPLES,
  DEFAULT_ANALYSIS_MAX_QUERIES,
  DEFAULT_SEARCH_ANALYSIS_THRESHOLDS,
  SEARCH_FINDING_CODES,
  SEARCH_SOURCE_PAIR_IDS,
} from './analyze.js';
export {SEARCH_CAPTURE_SCHEMA_VERSION} from './types.js';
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
export {
  buildStorefrontReport,
  DEFAULT_STOREFRONT_REPORT_API_SUFFIX,
  DEFAULT_STOREFRONT_REPORT_OUTPUT,
  DEFAULT_STOREFRONT_REPORT_SAMPLE_FILE,
} from './storefront-report.js';
export type {StorefrontReportOptions, StorefrontReportResult} from './storefront-report.js';
export {buildSearchReport, DEFAULT_SEARCH_REPORT_OUTPUT} from './search-report.js';
export type {SearchReportOptions, SearchReportResult} from './search-report.js';
export {
  captureStorefrontApiSorts,
  captureStorefrontMatched,
  checkStorefrontAvailability,
  cleanStorefrontQueries,
  matchStorefrontApiSorts,
  mergeStorefrontCaptures,
  planStorefrontSorts,
  runStorefrontApiCapture,
  saveStorefrontSortPlan,
  staleStorefrontSorts,
  STOREFRONT_NO_LOG,
  storefrontApiApplied,
  storefrontAppliedParams,
  storefrontCaptureRequestFromArgs,
  storefrontCategorySearches,
  storefrontFailedSearches,
  storefrontLogSteps,
  storefrontMatchedGroups,
  storefrontQueryLists,
  storefrontSortId,
  storefrontSortMenu,
  storefrontSortQueriesFile,
  storefrontSortSets,
  summarizeStorefrontLog,
} from './storefront-run.js';
export type {
  StorefrontApiCapture,
  StorefrontApiCaptureRequest,
  StorefrontLogAvailability,
  StorefrontLogSummary,
  StorefrontMatchedGroup,
  StorefrontPhase,
  StorefrontPlannedSort,
  StorefrontQueryLists,
  StorefrontSortOption,
  StorefrontSortSet,
} from './storefront-run.js';
