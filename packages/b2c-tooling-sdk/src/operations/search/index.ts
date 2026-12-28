/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Product search capture and comparison through the Shopper Search API.
 *
 * Captures the product search results for a list of queries and compares two
 * captures: for example before and after a search configuration change, or the
 * `lexical` and `semantic` search modes of a site with Agentic Commerce Search on.
 *
 * - {@link captureProductSearch} runs the queries (or browses categories) and
 *   records ranked hits, totals, refinements, sorting options and the search mode
 *   that served each request.
 * - {@link checkSearchModes} asks whether Agentic Commerce Search is serving a site,
 *   and {@link waitForSearchMode} repeats the check until it reaches a state.
 * - {@link diffSearchCaptures} compares two captures query by query, without a
 *   pass or fail verdict.
 * - {@link analyzeSearchSources} compares a lexical and a semantic capture and
 *   lists findings with likely causes.
 *
 * The storefront test (the storefront search page, the network log, and the HTML
 * report) is in the `@beta` module `operations/search/storefront`.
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
export {captureProductSearch, DEFAULT_CAPTURE_LIMIT, MAX_CAPTURE_LIMIT, MAX_REFINEMENTS} from './capture.js';
export type {CaptureProductSearchOptions} from './capture.js';
export {checkSearchModes, MAX_STATUS_QUERIES} from './status.js';
export type {
  AgenticCommerceSearchState,
  CheckSearchModesOptions,
  RequestedSearchMode,
  SearchModeProbe,
  SearchModeStatus,
  SemanticRequestOutcome,
  SiteDefaultSearchMode,
} from './status.js';
export {waitForSearchMode, DEFAULT_SEARCH_WAIT_POLL_SECONDS, DEFAULT_SEARCH_WAIT_TIMEOUT_SECONDS} from './wait.js';
export type {WaitForSearchModeOptions, WaitForSearchModePoll, WaitForSearchModeResult} from './wait.js';
export {diffSearchCaptures} from './diff.js';
export type {DiffSearchCapturesOptions} from './diff.js';
export {analyzeSearchSources, SEARCH_SOURCE_ROLES} from './analyze.js';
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
