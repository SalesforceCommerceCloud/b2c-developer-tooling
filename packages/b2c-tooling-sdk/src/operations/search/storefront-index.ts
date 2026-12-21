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
 * - {@link buildStorefrontReport} builds the HTML report of the storefront with
 *   Agentic Commerce Search on and off, next to the Shopper Search API.
 * - {@link buildSearchReport} builds the HTML report of the Shopper Search API
 *   captures, native search against Agentic Commerce Search.
 * - The steps of the storefront test between the captures, each reading and
 *   writing the files in one folder (sort plan, matched API capture,
 *   availability rule, API sorts).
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
  storefrontServedAsCategory,
  storefrontScreenshotName,
  STOREFRONT_FRESH_PARAM,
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
  buildStorefrontReport,
  ACS_SORT_IDS,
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
  planStorefrontSorts,
  runStorefrontApiCapture,
  saveStorefrontSortPlan,
  staleStorefrontSorts,
  storefrontApiApplied,
  storefrontAppliedParams,
  storefrontAttributeId,
  storefrontCaptureRequestFromArgs,
  storefrontCategorySearches,
  storefrontFailedSearches,
  storefrontPageGroups,
  storefrontQueryLists,
  storefrontSortId,
  storefrontSortMenu,
  storefrontSortQueriesFile,
  storefrontSortSets,
} from './storefront-run.js';
export type {
  StorefrontApiCapture,
  StorefrontApiCaptureRequest,
  StorefrontMatchedGroup,
  StorefrontPhase,
  StorefrontPlannedSort,
  StorefrontQueryLists,
  StorefrontSortOption,
  StorefrontSortSet,
} from './storefront-run.js';
