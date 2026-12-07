/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {
  DEFAULT_K_VALUES,
  diffSearchCaptures,
  isBrowseCapture,
  isFailed,
  priceOrderOf,
  requestedSearchMode,
  sourceOf,
  summarizeSide,
} from './diff.js';
import {
  SEARCH_CAPTURE_SCHEMA_VERSION,
  type SearchCapture,
  type SearchCaptureEntry,
  type SearchCaptureSource,
  type SearchDiff,
  type SearchDiffSummary,
} from './types.js';

/**
 * The part a capture plays in {@link analyzeSearchSources}: a Shopper Search API capture taken with
 * the `lexical` search mode (the native B2C Commerce search) or the `semantic` search mode (Agentic
 * Commerce Search).
 */
export type SearchSourceRole = 'scapiLexical' | 'scapiSemantic';

/** The captures to analyze, by role. Both are required. */
export type SearchSources = Partial<Record<SearchSourceRole, SearchCapture>>;

/**
 * A comparison {@link analyzeSearchSources} makes between two sources.
 *
 * - `scapi-lexical-vs-semantic`: `scapiLexical` against `scapiSemantic`
 */
export type SearchSourcePairId = 'scapi-lexical-vs-semantic';

/** How much attention a finding needs. Findings carry no pass or fail verdict. */
export type SearchFindingSeverity = 'info' | 'notice' | 'warning';

/** The roles, in the order the analysis reports them. */
export const SEARCH_SOURCE_ROLES: readonly SearchSourceRole[] = ['scapiLexical', 'scapiSemantic'];

/** The comparisons, in the order the analysis reports them. */
export const SEARCH_SOURCE_PAIR_IDS: readonly SearchSourcePairId[] = ['scapi-lexical-vs-semantic'];

const CODE = {
  engineChange: 'engine-change',
  priceSortNotApplied: 'price-sort-not-applied',
  modeFallbacks: 'mode-fallbacks',
  identicalResultLists: 'identical-result-lists',
  zeroResults: 'zero-results',
  failedQueries: 'failed-queries',
} as const;

/** The codes a {@link SearchFinding} can carry. They are stable: scripts can match on them. */
export const SEARCH_FINDING_CODES: readonly string[] = Object.values(CODE);

/** Default number of examples (a query with product IDs) kept per finding. */
export const DEFAULT_ANALYSIS_MAX_EXAMPLES = 5;

/** Default number of affected queries listed per finding. */
export const DEFAULT_ANALYSIS_MAX_QUERIES = 10;

/**
 * The thresholds that decide which findings {@link analyzeSearchSources} reports and how
 * severe they are. Shares are fractions of the queries, from 0 to 1.
 */
export interface SearchAnalysisThresholds {
  /**
   * Share of a source's successful queries that return no products, at which `zero-results` is a
   * `warning` instead of a `notice`. Default 0.1.
   */
  warningShare: number;
  /**
   * Share of a source's queries with results that return a result list another query also returns,
   * at which `identical-result-lists` is a `warning` instead of a `notice`. Default 0.2.
   */
  sharedListShare: number;
}

/** The default {@link SearchAnalysisThresholds}. */
export const DEFAULT_SEARCH_ANALYSIS_THRESHOLDS: Readonly<SearchAnalysisThresholds> = Object.freeze({
  warningShare: 0.1,
  sharedListShare: 0.2,
});

/** Options for {@link analyzeSearchSources}. */
export interface AnalyzeSearchSourcesOptions {
  /** Depths at which to report overlap. Defaults to 1, 3, 5 and 10. */
  kValues?: number[];
  /** Most examples (a query with product IDs) to keep per finding. Defaults to 5; 0 keeps none. */
  maxExamples?: number;
  /** Most affected queries to list per finding, most affected first. Defaults to 10. */
  maxQueries?: number;
  /** Overrides for the finding thresholds. See {@link DEFAULT_SEARCH_ANALYSIS_THRESHOLDS}. */
  thresholds?: Partial<SearchAnalysisThresholds>;
}

/** What the analysis knows about one source. */
export interface SearchSourceSummary {
  label: string;
  /** When the capture started (ISO 8601). */
  capturedAt: string;
  /** Where the capture's results come from. */
  source: SearchCaptureSource;
  /** Queries in the capture. */
  queries: number;
  /** Count of the successful queries by the search mode that served them (`unreported` when the response did not say). */
  effectiveSearchModes: Record<string, number>;
}

/** One comparison between two sources. */
export interface SearchSourcePair {
  id: SearchSourcePairId;
  /** The lexical source, which the other is compared against. */
  baseline: SearchSourceRole;
  /** The source compared. */
  candidate: SearchSourceRole;
  /** The summary of the {@link diffSearchCaptures} comparison of the two sources. */
  summary: SearchDiffSummary;
  /** Differences in how the two sources were captured that can affect the comparison. */
  warnings: string[];
}
/** Something the analysis noticed, with the queries it affects and what is likely behind it. */
export interface SearchFinding {
  /** Stable identifier. One of {@link SEARCH_FINDING_CODES}. */
  code: string;
  severity: SearchFindingSeverity;
  /** The comparison the finding comes from. Omitted for findings about one source or across comparisons. */
  pair?: SearchSourcePairId;
  /** The source the finding is about. */
  source?: SearchSourceRole;
  /** What was found, in plain English, with the counts. */
  message: string;
  /** Hedged explanations worth checking. They are leads, not conclusions. */
  likelyCauses: string[];
  /** The affected queries, most affected first, up to `maxQueries`. */
  queries: string[];
  /**
   * Affected queries with the product IDs concerned, up to `maxExamples`. Which products depends
   * on the finding: the products only one side returns, the products ranked differently, the top
   * hit of each engine, or the head of a repeated result list.
   */
  examples?: {productIds: string[]; query: string}[];
}

/** The result of {@link analyzeSearchSources}. It carries no pass or fail verdict. */
export interface SearchSourceAnalysis {
  schemaVersion: typeof SEARCH_CAPTURE_SCHEMA_VERSION;
  /** Depths at which overlap is reported. */
  kValues: number[];
  /** The sources that were analyzed. */
  sources: Partial<Record<SearchSourceRole, SearchSourceSummary>>;
  /** The comparisons between the sources, in the order of {@link SEARCH_SOURCE_PAIR_IDS}. */
  pairs: SearchSourcePair[];
  /** What the analysis noticed, by severity (warnings first), then comparison. */
  findings: SearchFinding[];
  /** Problems with the sources themselves, and queries some sources lack. */
  warnings: string[];
}

type Engine = 'lexical' | 'semantic';

interface RoleInfo {
  engine: Engine;
  label: string;
}

const ROLE_INFO: Record<SearchSourceRole, RoleInfo> = {
  scapiLexical: {engine: 'lexical', label: 'API (lexical)'},
  scapiSemantic: {engine: 'semantic', label: 'API (semantic)'},
};

const SEVERITY_RANK: Record<SearchFindingSeverity, number> = {warning: 0, notice: 1, info: 2};

/** Most product IDs kept in one example. */
const MAX_EXAMPLE_PRODUCT_IDS = 5;

/** Most names listed in a finding's message before "and N more". */
const MAX_LISTED = 5;

/** Smallest difference that counts when comparing against a threshold, so 0.35 - 0.2 reaches 0.15. */
const EPSILON = 1e-9;

// ---------------------------------------------------------------------------
// Formatting and small helpers
// ---------------------------------------------------------------------------

function atLeast(value: number, threshold: number): boolean {
  return value >= threshold - EPSILON;
}

function fixed(value: number): string {
  return value.toFixed(2);
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function quote(text: string): string {
  return `"${text}"`;
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function listLimited(items: string[], max = MAX_LISTED): string {
  return items.length <= max ? items.join(', ') : `${items.slice(0, max).join(', ')} and ${items.length - max} more`;
}

function deepestDepth(meanOverlapAtK: Record<string, number>): number | undefined {
  const depths = Object.keys(meanOverlapAtK).map(Number);
  return depths.length > 0 ? Math.max(...depths) : undefined;
}

function byQuery(capture: SearchCapture): Map<string, SearchCaptureEntry> {
  return new Map(capture.results.map((entry) => [entry.query, entry]));
}

function idsOf(entry: SearchCaptureEntry): string[] {
  return entry.hits.map((hit) => hit.productId);
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

interface Limits {
  maxExamples: number;
  maxQueries: number;
}

interface Settings {
  kValues: number[];
  limits: Limits;
  thresholds: SearchAnalysisThresholds;
}

function resolveOptions(options: AnalyzeSearchSourcesOptions): Settings {
  const kValues = [...new Set(options.kValues ?? DEFAULT_K_VALUES)]
    .filter((k) => Number.isInteger(k) && k > 0)
    .sort((a, b) => a - b);
  if (kValues.length === 0) {
    throw new Error('kValues must contain at least one positive integer');
  }

  const maxExamples = options.maxExamples ?? DEFAULT_ANALYSIS_MAX_EXAMPLES;
  const maxQueries = options.maxQueries ?? DEFAULT_ANALYSIS_MAX_QUERIES;
  for (const [name, value] of [
    ['maxExamples', maxExamples],
    ['maxQueries', maxQueries],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  }

  const thresholds: SearchAnalysisThresholds = {...DEFAULT_SEARCH_ANALYSIS_THRESHOLDS, ...options.thresholds};
  for (const [name, value] of Object.entries(thresholds)) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`Threshold ${name} must be a non-negative number`);
  }

  return {kValues, limits: {maxExamples, maxQueries}, thresholds};
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

type ProvidedSource = [SearchSourceRole, SearchCapture];

/** Checks the roles and the captures. Returns the provided sources in role order; adds warnings for suspect search modes. */
function validateSources(sources: SearchSources, warnings: string[]): ProvidedSource[] {
  if (sources === null || typeof sources !== 'object') {
    throw new Error(`sources must be an object keyed by role (${SEARCH_SOURCE_ROLES.join(', ')})`);
  }
  for (const [key, value] of Object.entries(sources)) {
    if (value !== undefined && !SEARCH_SOURCE_ROLES.includes(key as SearchSourceRole)) {
      throw new Error(`Unknown search source role "${key}"; use ${SEARCH_SOURCE_ROLES.join(', ')}`);
    }
  }

  const provided: ProvidedSource[] = [];
  for (const role of SEARCH_SOURCE_ROLES) {
    const capture = sources[role];
    if (capture !== undefined) provided.push([role, capture]);
  }
  if (provided.length < SEARCH_SOURCE_ROLES.length) {
    throw new Error(
      `Both search sources are required (got ${provided.length}); give ${SEARCH_SOURCE_ROLES.join(' and ')}`,
    );
  }

  for (const [role, capture] of provided) {
    if (capture?.schemaVersion !== SEARCH_CAPTURE_SCHEMA_VERSION || !Array.isArray(capture.results)) {
      throw new Error(
        `The ${role} source is not a search capture with schemaVersion ${SEARCH_CAPTURE_SCHEMA_VERSION} (got ${String(capture?.schemaVersion)})`,
      );
    }
    if (typeof capture.request !== 'object' || capture.request === null) {
      throw new Error(`The ${role} source has no request settings`);
    }
    const {engine} = ROLE_INFO[role];
    const actual = (capture.request as {source?: string}).source ?? 'scapi';
    if (actual !== 'scapi') {
      throw new Error(`The ${role} source must be a Shopper Search capture, but its request source is "${actual}"`);
    }
    const requested = requestedSearchMode(capture.request);
    if (requested === undefined) {
      warnings.push(
        `The ${role} source did not request a search mode, so the site default engine served it and it may not be a ${engine} capture`,
      );
    } else if (requested !== engine) {
      warnings.push(`The ${role} source requested the ${requested} search mode, not ${engine}`);
    }
  }

  const browse = provided.filter(([, capture]) => isBrowseCapture(capture.request)).map(([role]) => role);
  if (browse.length > 0 && browse.length < provided.length) {
    const search = provided.filter(([role]) => !browse.includes(role)).map(([role]) => role);
    throw new Error(
      `The sources mix category browse (${browse.join(', ')}) and keyword search (${search.join(', ')}) captures; analyze browse and search captures separately`,
    );
  }
  return provided;
}

function missingQueryWarnings(provided: ProvidedSource[]): string[] {
  const all = unique(provided.flatMap(([, capture]) => capture.results.map((entry) => entry.query)));
  const warnings: string[] = [];
  for (const [role, capture] of provided) {
    const have = new Set(capture.results.map((entry) => entry.query));
    const missing = all.filter((query) => !have.has(query));
    if (missing.length > 0) {
      warnings.push(
        `The ${role} source has no result for ${plural(missing.length, 'query', 'queries')} that other sources have: ${listLimited(missing.map((query) => quote(query)))}`,
      );
    }
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Pair
// ---------------------------------------------------------------------------

interface PairContext {
  id: SearchSourcePairId;
  baselineRole: SearchSourceRole;
  candidateRole: SearchSourceRole;
  diff: SearchDiff;
  candidate: SearchCapture;
  baselineEntries: Map<string, SearchCaptureEntry>;
  candidateEntries: Map<string, SearchCaptureEntry>;
}

function compareSources(baseline: SearchCapture, candidate: SearchCapture, kValues: number[]): PairContext {
  return {
    id: 'scapi-lexical-vs-semantic',
    baselineRole: 'scapiLexical',
    candidateRole: 'scapiSemantic',
    diff: diffSearchCaptures(baseline, candidate, {kValues}),
    candidate,
    baselineEntries: byQuery(baseline),
    candidateEntries: byQuery(candidate),
  };
}

function toPair(context: PairContext): SearchSourcePair {
  const {diff} = context;
  return {
    id: context.id,
    baseline: context.baselineRole,
    candidate: context.candidateRole,
    summary: diff.summary,
    warnings: [
      ...diff.warnings,
      ...(diff.summary.compared === 0
        ? ['No query could be compared: none appears in both captures with both requests succeeding']
        : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

interface Affected {
  query: string;
  /** Larger means more affected. */
  impact: number;
  productIds?: string[];
}

interface FindingDraft {
  code: string;
  severity: SearchFindingSeverity;
  pair?: SearchSourcePairId;
  source?: SearchSourceRole;
  message: string;
  likelyCauses: string[];
}

function buildFinding(draft: FindingDraft, affected: Affected[], limits: Limits): SearchFinding {
  // The sort is stable: queries with the same impact keep their capture order.
  const ranked = [...affected].sort((a, b) => b.impact - a.impact);
  const examples = ranked
    .flatMap((item) =>
      item.productIds && item.productIds.length > 0
        ? [{query: item.query, productIds: item.productIds.slice(0, MAX_EXAMPLE_PRODUCT_IDS)}]
        : [],
    )
    .slice(0, limits.maxExamples);
  return {
    code: draft.code,
    severity: draft.severity,
    ...(draft.pair && {pair: draft.pair}),
    ...(draft.source && {source: draft.source}),
    message: draft.message,
    likelyCauses: draft.likelyCauses,
    queries: ranked.slice(0, limits.maxQueries).map((item) => item.query),
    ...(examples.length > 0 && {examples}),
  };
}

/** A difference is a warning when it reaches `threshold` of the compared queries, a notice below that. */
function severityByShare(affected: number, compared: number, threshold: number): SearchFindingSeverity {
  return compared > 0 && atLeast(affected / compared, threshold) ? 'warning' : 'notice';
}

// --- Lexical against semantic ----------------------------------------------

/** Facet attributes the candidate never returned in the compared queries although the baseline did. */
function facetsNeverReturnedByCandidate(summary: SearchDiffSummary): string[] {
  return summary.refinementAttributes
    .filter((attribute) => attribute.both === 0 && attribute.candidateOnly === 0 && attribute.baselineOnly > 0)
    .map((attribute) => attribute.attributeId);
}

/**
 * True when the API recorded that every compared semantic request was served by lexical search,
 * as when semantic search is not serving or does not serve category browse. Storefront captures
 * record no served engine, so this is false for them.
 */
function allServedByLexical(context: PairContext): boolean {
  const served = context.diff.queries
    .filter((item) => item.results)
    .map((item) => context.candidateEntries.get(item.query)?.effectiveSearchMode);
  return served.length > 0 && served.every((mode) => mode === 'lexical');
}

function engineChangeFindings(context: PairContext, limits: Limits): SearchFinding[] {
  const {diff} = context;
  const {summary} = diff;
  if (summary.compared === 0) return [];

  const k = deepestDepth(summary.meanOverlapAtK);
  const lostFacets = facetsNeverReturnedByCandidate(summary);
  const lostSorting = summary.baseline.sortingOptions.filter((id) => !summary.candidate.sortingOptions.includes(id));
  const gainedSorting = summary.candidate.sortingOptions.filter((id) => !summary.baseline.sortingOptions.includes(id));

  const meanOverlap = k === undefined ? undefined : summary.meanOverlapAtK[String(k)];
  // Queries empty on both sides have no top hit, so they are left out like they are from the overlap.
  const withHits = summary.compared - summary.bothEmpty;
  const identical = meanOverlap !== undefined && atLeast(meanOverlap, 1) && summary.top1Agreements === withHits;
  const sentences = [
    `Lexical and semantic search compared${meanOverlap === undefined ? '' : `: the mean overlap at ${k} is ${fixed(meanOverlap)}`}, and the top hit is the same in ${summary.top1Agreements} of ${plural(withHits, 'compared query', 'compared queries')}${summary.bothEmpty > 0 ? ` with results; ${plural(summary.bothEmpty, 'query', 'queries')} returned nothing on both sides` : ''}.`,
    ...(lostFacets.length > 0
      ? [
          `Semantic results never include the ${lostFacets.length === 1 ? 'filter' : 'filters'} ${listLimited(lostFacets)}.`,
        ]
      : []),
    ...(lostSorting.length > 0 ? [`Sorting options only lexical search offers: ${listLimited(lostSorting)}.`] : []),
    ...(gainedSorting.length > 0
      ? [`Sorting options only semantic search offers: ${listLimited(gainedSorting)}.`]
      : []),
  ];
  const mainCause = allServedByLexical(context)
    ? 'Every semantic request was served by lexical search, so this compares lexical search with itself: any difference comes from the request settings, such as the sort or refinements, or from when each capture was taken, not from the engine.'
    : identical
      ? 'Both requests return the same products, so one engine likely served both; check the search modes that served each request.'
      : 'Semantic search likely matches on meaning rather than on words, so descriptive, misspelled or conversational queries return different products.';

  const affected: Affected[] = [];
  for (const item of diff.queries) {
    const {results} = item;
    // A query empty on both sides did not change with the engine.
    if (!results || results.membership.containment === 'both_empty') continue;
    const depths = Object.keys(results.overlap.atK).map(Number);
    const deepest = depths.length > 0 ? results.overlap.atK[String(Math.max(...depths))] : 0;
    const lexicalTop = context.baselineEntries.get(item.query)?.hits[0]?.productId;
    const semanticTop = context.candidateEntries.get(item.query)?.hits[0]?.productId;
    affected.push({
      query: item.query,
      // Less overlap means more change; the number of products that differ breaks ties.
      impact: 1 - deepest + (results.membership.baselineOnlyCount + results.membership.candidateOnlyCount) / 1e6,
      ...(lexicalTop !== undefined &&
        semanticTop !== undefined &&
        lexicalTop !== semanticTop && {productIds: [lexicalTop, semanticTop]}),
    });
  }

  return [
    buildFinding(
      {
        code: CODE.engineChange,
        severity: 'info',
        pair: context.id,
        message: `${sentences.join(' ')} The examples show the top hit of lexical search, then of semantic search.`,
        likelyCauses: [
          mainCause,
          ...(lostFacets.length > 0
            ? ['Filters semantic results never include may not be supported or configured for semantic search.']
            : []),
          ...(lostSorting.length > 0
            ? ['Sorting options only lexical search offers may not be supported for semantic search.']
            : []),
        ],
      },
      affected,
      limits,
    ),
  ];
}

// --- One source ------------------------------------------------------------

interface SourceContext {
  role: SearchSourceRole;
  capture: SearchCapture;
  thresholds: SearchAnalysisThresholds;
  limits: Limits;
  /** The pair this source belongs to when both engines of its channel were given. */
  enginePair?: SearchSourcePairId;
  /** How many of the other sources returned results for a query. */
  othersWithResults: (query: string) => number;
}

function describeFailure(entry: SearchCaptureEntry): string {
  const text = entry.error ?? 'no error message';
  const shortened = text.length > 120 ? `${text.slice(0, 117)}...` : text;
  return entry.status === 0 ? shortened : `HTTP ${entry.status}: ${shortened}`;
}

function failedQueriesFindings(ctx: SourceContext): SearchFinding[] {
  const failed = ctx.capture.results.filter((entry) => isFailed(entry));
  if (failed.length === 0) return [];

  const statuses = new Set(failed.map((entry) => entry.status));
  const hasStatus = (predicate: (status: number) => boolean) => [...statuses].some((status) => predicate(status));
  const likelyCauses = [
    ...(hasStatus((status) => status === 401 || status === 403)
      ? [
          'The shopper token may lack the sfcc.shopper-product-search scope, or the site may not be a channel of the SLAS client.',
        ]
      : []),
    ...(hasStatus((status) => status === 400)
      ? ['The request may be rejected for a query, refinement or sort ID; check the error messages in the capture.']
      : []),
    ...(hasStatus((status) => status === 429)
      ? ['The requests may have been rate limited; capture again with fewer queries.']
      : []),
    ...(hasStatus((status) => status >= 500) || statuses.has(0)
      ? ['The service may have had a temporary error or a timeout; capture again.']
      : []),
    'Check the error messages stored with the failed queries in the capture.',
  ];
  return [
    buildFinding(
      {
        code: CODE.failedQueries,
        severity: 'warning',
        source: ctx.role,
        message: `${sentenceCase(ROLE_INFO[ctx.role].label)}: ${failed.length} of ${plural(ctx.capture.results.length, 'query', 'queries')} failed. The first error is ${describeFailure(failed[0])}.`,
        likelyCauses,
      },
      failed.map((entry) => ({query: entry.query, impact: 1})),
      ctx.limits,
    ),
  ];
}

function modeFallbackFindings(ctx: SourceContext): SearchFinding[] {
  const requested = requestedSearchMode(ctx.capture.request);
  if (requested === undefined) return [];
  const served = ctx.capture.results.filter(
    (entry) => !isFailed(entry) && entry.effectiveSearchMode !== undefined && entry.effectiveSearchMode !== requested,
  );
  if (served.length === 0) return [];

  const succeeded = ctx.capture.results.filter((entry) => !isFailed(entry)).length;
  const modes = unique(served.map((entry) => entry.effectiveSearchMode as string));
  const allFellBack = served.length === succeeded;
  return [
    buildFinding(
      {
        code: CODE.modeFallbacks,
        severity: 'warning',
        source: ctx.role,
        message: `${sentenceCase(ROLE_INFO[ctx.role].label)}: ${served.length} of ${plural(succeeded, 'successful query', 'successful queries')} asked for ${requested} search but ${served.length === 1 ? 'was' : 'were'} served by ${modes.join(' and ')} search.`,
        likelyCauses: [
          ...(allFellBack
            ? [
                `Every query fell back, so ${requested} search is likely not serving this site yet; check how it is set up for the site.`,
              ]
            : []),
          requested === 'semantic'
            ? 'Agentic Commerce Search may not be fully set up for the site yet, for example while its product index is still being built.'
            : 'The platform may serve a different engine than the one requested while the site is being switched.',
          'The platform may fall back for queries the requested engine could not serve, or while it is temporarily unavailable.',
        ],
      },
      served.map((entry) => ({query: entry.query, impact: 1})),
      ctx.limits,
    ),
  ];
}

/** The price order a sort ID names, such as `price-low-to-high` or `price-desc`, if it names one. */
function expectedPriceOrder(sort: string): 'ascending' | 'descending' | undefined {
  const id = sort.toLowerCase();
  if (/low\W*to\W*high|\basc/.test(id)) return 'ascending';
  if (/high\W*to\W*low|\bdesc/.test(id)) return 'descending';
  return undefined;
}

function priceSortFindings(ctx: SourceContext): SearchFinding[] {
  const sort = ctx.capture.request.sort;
  if (sort === undefined || !/price/i.test(sort)) return [];

  const expected = expectedPriceOrder(sort);
  const reversed = expected === 'ascending' ? 'descending' : expected === 'descending' ? 'ascending' : undefined;
  const priced = ctx.capture.results.filter((entry) => !isFailed(entry) && priceOrderOf(entry.hits) !== undefined);
  const misordered = priced.filter((entry) => {
    const order = priceOrderOf(entry.hits);
    return order === 'unordered' || (reversed !== undefined && order === reversed);
  });
  if (misordered.length === 0) return [];

  const anyReversed = reversed !== undefined && misordered.some((entry) => priceOrderOf(entry.hits) === reversed);
  const {engine} = ROLE_INFO[ctx.role];
  // A semantic request that fell back was sorted by the native sorting rule, not by semantic search.
  const semanticSorted = engine === 'semantic' && !misordered.every((entry) => entry.effectiveSearchMode === 'lexical');
  return [
    buildFinding(
      {
        code: CODE.priceSortNotApplied,
        severity: 'warning',
        ...(ctx.enginePair && {pair: ctx.enginePair}),
        source: ctx.role,
        message: `${sentenceCase(ROLE_INFO[ctx.role].label)} requested the ${quote(sort)} sort, but the hit prices are not in ${expected ?? 'price'} order in ${misordered.length} of ${plural(priced.length, 'query', 'queries')} with prices.`,
        likelyCauses: [
          semanticSorted
            ? 'Semantic search may ignore the sort and rank by relevance only.'
            : `${engine === 'semantic' ? 'Lexical search served these requests. ' : ''}The sorting rule may not be a price sort in the site configuration, may rank other attributes such as the category position before price, or the search may not apply it.`,
          ...(anyReversed
            ? [`The sorting rule behind ${quote(sort)} may sort prices in the other direction than its name says.`]
            : []),
          'The sort ID may not be one the site offers for this search; compare it with the sorting options in the capture.',
        ],
      },
      misordered.map((entry) => ({query: entry.query, impact: priceMovements(entry, expected)})),
      ctx.limits,
    ),
  ];
}

/**
 * How many times the hit prices move against the expected direction or, without one, against the
 * dominant direction: the more, the less ordered the hits.
 */
function priceMovements(entry: SearchCaptureEntry, expected?: 'ascending' | 'descending'): number {
  const prices = entry.hits
    .map((hit) => hit.price)
    .filter((price): price is number => typeof price === 'number' && Number.isFinite(price));
  let rises = 0;
  let falls = 0;
  for (let index = 1; index < prices.length; index++) {
    if (prices[index] > prices[index - 1]) rises++;
    else if (prices[index] < prices[index - 1]) falls++;
  }
  if (expected === 'ascending') return falls;
  if (expected === 'descending') return rises;
  return Math.min(rises, falls);
}

function identicalListFindings(ctx: SourceContext): SearchFinding[] {
  const withHits = ctx.capture.results.filter((entry) => !isFailed(entry) && entry.hits.length > 0);
  const groups = new Map<string, SearchCaptureEntry[]>();
  for (const entry of withHits) {
    const key = JSON.stringify(idsOf(entry));
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const shared = [...groups.values()].filter((group) => group.length > 1);
  if (shared.length === 0) return [];

  const sharing = shared.reduce((sum, group) => sum + group.length, 0);
  const largest = Math.max(...shared.map((group) => group.length));
  const affected = shared.flatMap((group) =>
    group.map((entry, index) => ({
      query: entry.query,
      impact: group.length,
      ...(index === 0 && {productIds: idsOf(entry)}),
    })),
  );
  return [
    buildFinding(
      {
        code: CODE.identicalResultLists,
        severity: atLeast(sharing / withHits.length, ctx.thresholds.sharedListShare) ? 'warning' : 'notice',
        source: ctx.role,
        message: `${sentenceCase(ROLE_INFO[ctx.role].label)}: ${plural(sharing, 'query', 'queries')} of ${withHits.length} with results return a result list another query also returns; the largest group is ${largest} queries with exactly the same list (${plural(groups.size, 'distinct list')} across ${withHits.length} queries).`,
        likelyCauses: [
          'The engine may return a default list for queries it cannot interpret.',
          'Queries that differ only in spelling or plural form can legitimately match the same products.',
        ],
      },
      affected,
      ctx.limits,
    ),
  ];
}

function zeroResultFindings(ctx: SourceContext): SearchFinding[] {
  const succeeded = ctx.capture.results.filter((entry) => !isFailed(entry));
  const empty = succeeded.filter((entry) => entry.hits.length === 0);
  if (empty.length === 0) return [];

  const found = empty.filter((entry) => ctx.othersWithResults(entry.query) > 0).length;
  const details = [
    ...(found > 0 ? [`${found} of them ${found === 1 ? 'has' : 'have'} results in another source`] : []),
  ];
  return [
    buildFinding(
      {
        code: CODE.zeroResults,
        severity: severityByShare(empty.length, succeeded.length, ctx.thresholds.warningShare),
        source: ctx.role,
        message: `${sentenceCase(ROLE_INFO[ctx.role].label)}: ${empty.length} of ${plural(succeeded.length, 'successful query', 'successful queries')} returned no products${details.length > 0 ? ` (${details.join(', ')})` : ''}.`,
        likelyCauses: [
          'The engine may have found no match for the query.',
          'The locale, currency or refinements of the capture may exclude every product.',
        ],
      },
      empty.map((entry) => ({query: entry.query, impact: ctx.othersWithResults(entry.query)})),
      ctx.limits,
    ),
  ];
}

function sourceFindings(ctx: SourceContext): SearchFinding[] {
  return [
    ...failedQueriesFindings(ctx),
    ...modeFallbackFindings(ctx),
    ...priceSortFindings(ctx),
    ...identicalListFindings(ctx),
    ...zeroResultFindings(ctx),
  ];
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

function findingOrder(finding: SearchFinding): number[] {
  const pairRank = finding.pair ? SEARCH_SOURCE_PAIR_IDS.indexOf(finding.pair) : -1;
  const sourceRank = finding.source ? SEARCH_SOURCE_ROLES.indexOf(finding.source) : -1;
  return [SEVERITY_RANK[finding.severity], pairRank, sourceRank];
}

/** Orders findings by severity, then those about one source or across comparisons before those of a comparison, in comparison order. */
function sortFindings(findings: SearchFinding[]): SearchFinding[] {
  return findings
    .map((finding, index) => ({finding, index, order: findingOrder(finding)}))
    .sort((a, b) => {
      for (const [position, rank] of a.order.entries()) {
        if (rank !== b.order[position]) return rank - b.order[position];
      }
      return a.index - b.index;
    })
    .map(({finding}) => finding);
}

/**
 * Analyzes two Shopper Search captures of the same queries: one taken with lexical (native) search
 * and one with semantic search (Agentic Commerce Search). Use it to see what turning on Agentic
 * Commerce Search changes.
 *
 * It compares the two captures with {@link diffSearchCaptures}, then lists findings: what differs,
 * how many queries it affects, and what is likely behind it. It also checks each capture on its
 * own for failed queries, requests served by another search mode, price sorts that did not order
 * the products, result lists shared by several queries, and queries without results. Findings come
 * from fixed thresholds, so the same captures always give the same findings. They are leads to
 * check; there is no pass or fail verdict.
 *
 * @param sources - The captures, by role. Both are required.
 * @param options - Depths, how many examples to keep, and the thresholds
 * @returns The sources, the comparison and the findings
 * @throws Error when a source is missing, a capture is not valid, or a capture is not a Shopper
 *   Search capture
 *
 * @example
 * ```typescript
 * const analysis = analyzeSearchSources({scapiLexical, scapiSemantic});
 * for (const finding of analysis.findings) {
 *   console.log(`${finding.severity} ${finding.code}: ${finding.message}`);
 * }
 * ```
 */
export function analyzeSearchSources(
  sources: SearchSources,
  options: AnalyzeSearchSourcesOptions = {},
): SearchSourceAnalysis {
  const {kValues, limits, thresholds} = resolveOptions(options);
  const warnings: string[] = [];
  const provided = validateSources(sources, warnings);
  warnings.push(...missingQueryWarnings(provided));
  const captures = new Map(provided);

  const context = compareSources(
    captures.get('scapiLexical') as SearchCapture,
    captures.get('scapiSemantic') as SearchCapture,
    kValues,
  );

  // Findings about the sources.
  const findings: SearchFinding[] = [];
  const summaries: SearchSourceAnalysis['sources'] = {};
  const entriesByRole = new Map(provided.map(([role, capture]) => [role, byQuery(capture)]));
  for (const [role, capture] of provided) {
    const stats = summarizeSide(capture, capture.results);
    summaries[role] = {
      label: capture.label,
      capturedAt: capture.capturedAt,
      source: sourceOf(capture.request),
      queries: capture.results.length,
      effectiveSearchModes: stats.effectiveSearchModes,
    };
    const hasResults = (other: SearchSourceRole, query: string) => {
      const entry = entriesByRole.get(other)?.get(query);
      return entry !== undefined && !isFailed(entry) && entry.hits.length > 0;
    };
    findings.push(
      ...sourceFindings({
        role,
        capture,
        thresholds,
        limits,
        enginePair: context.id,
        othersWithResults: (query) => provided.filter(([other]) => other !== role && hasResults(other, query)).length,
      }),
    );
  }

  // Findings about the comparison.
  findings.push(...engineChangeFindings(context, limits));

  return {
    schemaVersion: SEARCH_CAPTURE_SCHEMA_VERSION,
    kValues,
    sources: summaries,
    pairs: [toPair(context)],
    findings: sortFindings(findings),
    warnings,
  };
}
