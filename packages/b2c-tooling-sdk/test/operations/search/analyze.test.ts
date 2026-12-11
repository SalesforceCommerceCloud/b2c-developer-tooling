/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {
  analyzeSearchSources,
  SEARCH_SOURCE_ROLES,
  type AnalyzeSearchSourcesOptions,
  type CapturedRefinement,
  type ScapiSearchCaptureRequest,
  type SearchCapture,
  type SearchCaptureEntry,
  type SearchFinding,
  type SearchMode,
  type SearchSourceAnalysis,
  type SearchSources,
} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  DEFAULT_ANALYSIS_MAX_EXAMPLES,
  DEFAULT_ANALYSIS_MAX_QUERIES,
  DEFAULT_SEARCH_ANALYSIS_THRESHOLDS,
  SEARCH_CAPTURE_SCHEMA_VERSION,
  SEARCH_FINDING_CODES,
  SEARCH_SOURCE_PAIR_IDS,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

const CAPTURED_AT = '2026-01-01T00:00:00.000Z';

/** `prefix1`, `prefix2`, ... */
function ids(prefix: string, count: number): string[] {
  return Array.from({length: count}, (_, index) => `${prefix}${index + 1}`);
}

function entry(query: string, hitIds: string[], overrides: Partial<SearchCaptureEntry> = {}): SearchCaptureEntry {
  return {
    query,
    status: 200,
    latencyMs: 10,
    total: hitIds.length,
    hits: hitIds.map((productId) => ({productId})),
    refinements: [],
    ...overrides,
  };
}

function failedEntry(query: string, status: number, error: string): SearchCaptureEntry {
  return {query, status, error, latencyMs: 10, hits: [], refinements: []};
}

/** An entry whose hits have the given prices, in order. */
function pricedEntry(query: string, prices: number[]): SearchCaptureEntry {
  const hitIds = prices.map((_, index) => `${query}-${index + 1}`);
  return entry(query, hitIds, {hits: prices.map((price, index) => ({productId: hitIds[index], price}))});
}

function brand(hitCount: number): CapturedRefinement {
  return {attributeId: 'brand', label: 'Brand', values: [{value: 'Acme', hitCount}]};
}

function scapi(
  label: string,
  mode: SearchMode | undefined,
  results: SearchCaptureEntry[],
  request: Partial<ScapiSearchCaptureRequest> = {},
): SearchCapture {
  return {
    schemaVersion: SEARCH_CAPTURE_SCHEMA_VERSION,
    label,
    capturedAt: CAPTURED_AT,
    request: {
      source: 'scapi',
      organizationId: 'f_ecom_abcd_123',
      siteId: 'RefArch',
      limit: 25,
      ...(mode && {searchMode: mode}),
      ...request,
    },
    results,
  };
}

const lexicalApi = (results: SearchCaptureEntry[], request?: Partial<ScapiSearchCaptureRequest>) =>
  scapi('api-lexical', 'lexical', results, request);
const semanticApi = (results: SearchCaptureEntry[], request?: Partial<ScapiSearchCaptureRequest>) =>
  scapi('api-semantic', 'semantic', results, request);
function findingsOf(analysis: SearchSourceAnalysis, code: string): SearchFinding[] {
  return analysis.findings.filter((finding) => finding.code === code);
}

/** The one finding with the code. */
function only(analysis: SearchSourceAnalysis, code: string): SearchFinding {
  const found = findingsOf(analysis, code);
  expect(found, `findings with code ${code}`).to.have.lengthOf(1);
  return found[0];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const QUERIES = ['shirt', 'red dress'];

/** Two captures of the same queries with the same results: the engines agree. */
function agreeingSources(): Required<SearchSources> {
  const results = () => QUERIES.map((query) => entry(query, ids(`${query}-`, 3)));
  return {
    scapiLexical: lexicalApi(results()),
    scapiSemantic: semanticApi(results().map((item) => ({...item, effectiveSearchMode: 'semantic' as const}))),
  };
}

describe('operations/search analyze', () => {
  describe('exports', () => {
    it('lists the roles and the pair', () => {
      expect(SEARCH_SOURCE_ROLES).to.deep.equal(['scapiLexical', 'scapiSemantic']);
      expect(SEARCH_SOURCE_PAIR_IDS).to.deep.equal(['scapi-lexical-vs-semantic']);
    });

    it('documents the finding codes', () => {
      expect([...SEARCH_FINDING_CODES].sort()).to.deep.equal(
        [
          'engine-change',
          'failed-queries',
          'identical-result-lists',
          'mode-fallbacks',
          'price-sort-not-applied',
          'zero-results',
        ].sort(),
      );
    });

    it('documents the default thresholds and limits', () => {
      expect(DEFAULT_SEARCH_ANALYSIS_THRESHOLDS).to.deep.equal({warningShare: 0.1, sharedListShare: 0.2});
      expect(Object.isFrozen(DEFAULT_SEARCH_ANALYSIS_THRESHOLDS)).to.equal(true);
      expect(DEFAULT_ANALYSIS_MAX_EXAMPLES).to.equal(5);
      expect(DEFAULT_ANALYSIS_MAX_QUERIES).to.equal(10);
    });
  });

  describe('validation', () => {
    it('requires both sources', () => {
      expect(() => analyzeSearchSources({})).to.throw('Both search sources are required (got 0)');
      expect(() => analyzeSearchSources({scapiLexical: lexicalApi([])})).to.throw(
        'Both search sources are required (got 1)',
      );
    });

    it('does not count a role that is set to undefined', () => {
      expect(() => analyzeSearchSources({scapiLexical: lexicalApi([]), scapiSemantic: undefined})).to.throw(
        'Both search sources are required (got 1)',
      );
    });

    it('rejects a role it does not know, including the removed storefront roles', () => {
      const other = {scapiLexical: lexicalApi([]), scapiSemantic: semanticApi([]), other: lexicalApi([])};
      expect(() => analyzeSearchSources(other as unknown as SearchSources)).to.throw(
        'Unknown search source role "other"',
      );
      const storefront = {scapiLexical: lexicalApi([]), storefrontLexical: lexicalApi([])};
      expect(() => analyzeSearchSources(storefront as unknown as SearchSources)).to.throw(
        'Unknown search source role "storefrontLexical"',
      );
    });

    it('rejects sources that are not an object', () => {
      expect(() => analyzeSearchSources(null as unknown as SearchSources)).to.throw('sources must be an object');
    });

    it('rejects a capture that did not come from Shopper Search', () => {
      const old = lexicalApi([]);
      const fromPage = {...old, request: {...old.request, source: 'storefront'}} as unknown as SearchCapture;
      expect(() => analyzeSearchSources({scapiLexical: fromPage, scapiSemantic: semanticApi([])})).to.throw(
        'The scapiLexical source must be a Shopper Search capture, but its request source is "storefront"',
      );
    });

    it('names the role when a source is not a capture', () => {
      const wrongVersion = {...semanticApi([]), schemaVersion: 2} as unknown as SearchCapture;
      expect(() => analyzeSearchSources({scapiLexical: lexicalApi([]), scapiSemantic: wrongVersion})).to.throw(
        'The scapiSemantic source is not a search capture with schemaVersion 1 (got 2)',
      );

      const noResults = {...lexicalApi([]), results: undefined} as unknown as SearchCapture;
      expect(() => analyzeSearchSources({scapiLexical: noResults, scapiSemantic: semanticApi([])})).to.throw(
        'The scapiLexical source is not a search capture',
      );
    });

    it('names the role when a capture has no request settings', () => {
      const noRequest = {...lexicalApi([]), request: undefined} as unknown as SearchCapture;
      expect(() => analyzeSearchSources({scapiLexical: noRequest, scapiSemantic: semanticApi([])})).to.throw(
        'The scapiLexical source has no request settings',
      );
    });

    it('rejects a mix of category browse and keyword search captures', () => {
      const browse = {browse: true as const};
      expect(() =>
        analyzeSearchSources({
          scapiLexical: lexicalApi([entry('womens', ['a'])], browse),
          scapiSemantic: semanticApi([entry('womens', ['a'])]),
        }),
      ).to.throw(
        'The sources mix category browse (scapiLexical) and keyword search (scapiSemantic) captures; analyze browse and search captures separately',
      );

      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([entry('womens', ['a', 'b'])], browse),
        scapiSemantic: semanticApi([entry('womens', ['b', 'a'])], browse),
      });
      expect(analysis.pairs.map((pair) => pair.id)).to.deep.equal(['scapi-lexical-vs-semantic']);
    });

    it('treats a capture whose request has no source as a Shopper Search capture', () => {
      const old = lexicalApi([entry('shoes', ['a'])]);
      const {source: _source, ...request} = old.request as ScapiSearchCaptureRequest;
      const analysis = analyzeSearchSources({
        scapiLexical: {...old, request},
        scapiSemantic: semanticApi([entry('shoes', ['a'])]),
      });

      expect(analysis.sources.scapiLexical?.source).to.equal('scapi');
    });

    it('warns, without failing, when a role did not request its search mode', () => {
      const analysis = analyzeSearchSources({
        scapiLexical: scapi('default', undefined, [entry('shoes', ['a'])]),
        scapiSemantic: scapi('lexical-again', 'lexical', [entry('shoes', ['a'])]),
      });

      expect(analysis.warnings).to.include(
        'The scapiLexical source did not request a search mode, so the site default engine served it and it may not be a lexical capture',
      );
      expect(analysis.warnings).to.include('The scapiSemantic source requested the lexical search mode, not semantic');
    });

    it('has no warnings when every role matches its capture and the queries agree', () => {
      expect(analyzeSearchSources(agreeingSources()).warnings).to.deep.equal([]);
    });

    it('warns about queries only one capture has', () => {
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([entry('shoes', ['a']), entry('boots', ['b'])]),
        scapiSemantic: semanticApi([entry('shoes', ['a'])]),
      });
      expect(analysis.warnings.join(' ')).to.include('The scapiSemantic source has no result for 1 query');
    });

    it('rejects invalid options', () => {
      const sources = agreeingSources();
      expect(() => analyzeSearchSources(sources, {kValues: []})).to.throw(
        'kValues must contain at least one positive integer',
      );
      expect(() => analyzeSearchSources(sources, {maxExamples: -1})).to.throw(
        'maxExamples must be a non-negative integer',
      );
      expect(() => analyzeSearchSources(sources, {maxQueries: 1.5})).to.throw(
        'maxQueries must be a non-negative integer',
      );
      expect(() => analyzeSearchSources(sources, {thresholds: {warningShare: Number.NaN}})).to.throw(
        'Threshold warningShare must be a non-negative number',
      );
    });
  });

  describe('sources and pairs', () => {
    it('summarizes each source and compares the two in one pair', () => {
      const analysis = analyzeSearchSources(agreeingSources());

      expect(analysis.schemaVersion).to.equal(SEARCH_CAPTURE_SCHEMA_VERSION);
      expect(analysis.sources).to.deep.equal({
        scapiLexical: {
          label: 'api-lexical',
          capturedAt: CAPTURED_AT,
          source: 'scapi',
          queries: 2,
          effectiveSearchModes: {unreported: 2},
        },
        scapiSemantic: {
          label: 'api-semantic',
          capturedAt: CAPTURED_AT,
          source: 'scapi',
          queries: 2,
          effectiveSearchModes: {semantic: 2},
        },
      });
      expect(analysis.pairs.map((pair) => [pair.id, pair.baseline, pair.candidate])).to.deep.equal([
        ['scapi-lexical-vs-semantic', 'scapiLexical', 'scapiSemantic'],
      ]);
      expect(analysis.pairs[0].summary.compared).to.equal(2);
    });
  });

  describe('findings: lexical against semantic', () => {
    const lexicalEntries = () => [
      entry('shirt', ['a', 'b', 'c', 'd'], {
        refinements: [brand(4)],
        sortingOptions: ['best-matches', 'price-low-to-high'],
      }),
      entry('dress', ['e', 'f', 'g', 'h'], {
        refinements: [brand(2)],
        sortingOptions: ['best-matches', 'price-low-to-high'],
      }),
    ];
    const semanticEntries = () => [
      entry('shirt', ['a', 'b', 'c', 'y'], {
        effectiveSearchMode: 'semantic',
        sortingOptions: ['best-matches', 'relevance'],
      }),
      entry('dress', ['z', 'f', 'w', 'v'], {
        effectiveSearchMode: 'semantic',
        sortingOptions: ['best-matches', 'relevance'],
      }),
    ];

    it('describes what changes when the API switches to semantic search', () => {
      const analysis = analyzeSearchSources(
        {scapiLexical: lexicalApi(lexicalEntries()), scapiSemantic: semanticApi(semanticEntries())},
        {kValues: [4]},
      );

      const found = only(analysis, 'engine-change');
      expect(found.severity).to.equal('info');
      expect(found.pair).to.equal('scapi-lexical-vs-semantic');
      expect(found.message).to.equal(
        'Lexical and semantic search compared: the mean overlap at 4 is 0.50, and the top hit is the same in 1 of 2 compared queries. ' +
          'Semantic results never include the filter brand. ' +
          'Sorting options only lexical search offers: price-low-to-high. ' +
          'Sorting options only semantic search offers: relevance. ' +
          'The examples show the top hit of lexical search, then of semantic search.',
      );
      expect(found.queries).to.deep.equal(['dress', 'shirt']);
      expect(found.examples).to.deep.equal([{query: 'dress', productIds: ['e', 'z']}]);
      expect(found.likelyCauses.join(' ')).to.include('likely matches on meaning');
    });

    it('names several filters semantic results never include', () => {
      const size: CapturedRefinement = {attributeId: 'size', values: [{value: 'M', hitCount: 1}]};
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([entry('shirt', ['a'], {refinements: [brand(1), size]})]),
        scapiSemantic: semanticApi([entry('shirt', ['a'])]),
      });

      expect(only(analysis, 'engine-change').message).to.include(
        'Semantic results never include the filters brand, size.',
      );
    });

    it('does not say a filter is never returned when semantic results have it for some queries', () => {
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([
          entry('shirt', ['a'], {refinements: [brand(1)]}),
          entry('dress', ['b'], {refinements: [brand(1)]}),
        ]),
        scapiSemantic: semanticApi([entry('shirt', ['a'], {refinements: [brand(1)]}), entry('dress', ['b'])]),
      });

      expect(only(analysis, 'engine-change').message).to.not.include('never include');
    });

    it('leaves out the example products when the top hits agree', () => {
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([entry('shirt', ['a', 'b'])]),
        scapiSemantic: semanticApi([entry('shirt', ['a', 'c'])]),
      });

      expect(only(analysis, 'engine-change').examples).to.equal(undefined);
    });

    it('leaves queries empty on both sides out of the top-hit count and the affected queries', () => {
      const same = () => [entry('shirt', ['a', 'b']), entry('dress', ['c', 'd']), entry('zzzz', [])];
      const analysis = analyzeSearchSources({scapiLexical: lexicalApi(same()), scapiSemantic: semanticApi(same())});

      const found = only(analysis, 'engine-change');
      expect(found.message).to.include(
        'the top hit is the same in 2 of 2 compared queries with results; 1 query returned nothing on both sides.',
      );
      expect(found.likelyCauses[0]).to.include('one engine likely served both');
      expect(found.queries).to.not.include('zzzz');
    });

    it('does not credit semantic search for differences when every semantic request fell back to lexical', () => {
      const lexical = (query: string, hitIds: string[]) => entry(query, hitIds, {effectiveSearchMode: 'lexical'});
      const fellBack = analyzeSearchSources({
        scapiLexical: lexicalApi([lexical('womens', ['a', 'b']), lexical('mens', ['c', 'd'])], {sort: 'price-low'}),
        scapiSemantic: semanticApi([lexical('womens', ['b', 'x']), lexical('mens', ['y', 'c'])], {sort: 'price-asc'}),
      });
      const partly = analyzeSearchSources({
        scapiLexical: lexicalApi([lexical('womens', ['a', 'b']), lexical('mens', ['c', 'd'])]),
        scapiSemantic: semanticApi([
          lexical('womens', ['b', 'x']),
          entry('mens', ['y', 'c'], {effectiveSearchMode: 'semantic'}),
        ]),
      });

      const cause = only(fellBack, 'engine-change').likelyCauses[0];
      expect(cause).to.include(
        'Every semantic request was served by lexical search, so this compares lexical search with itself',
      );
      expect(cause).to.not.include('matches on meaning');
      expect(only(partly, 'engine-change').likelyCauses[0]).to.include('matches on meaning');
    });

    describe('price-sort-not-applied', () => {
      const unordered = () => [pricedEntry('shoes', [10, 30, 20, 40]), pricedEntry('boots', [10, 20, 30])];

      it('reports a price sort that left the prices out of order', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(unordered()),
          scapiSemantic: semanticApi(unordered(), {sort: 'price-low-to-high'}),
        });

        const found = only(analysis, 'price-sort-not-applied');
        expect(found.severity).to.equal('warning');
        expect(found.source).to.equal('scapiSemantic');
        expect(found.pair).to.equal('scapi-lexical-vs-semantic');
        expect(found.queries).to.deep.equal(['shoes']);
        expect(found.message).to.equal(
          'API (semantic) requested the "price-low-to-high" sort, but the hit prices are not in ascending order in 1 of 2 queries with prices.',
        );
        expect(found.likelyCauses.join(' ')).to.include('Semantic search may ignore the sort');
      });

      it('reports a lexical capture too', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(unordered(), {sort: 'price-high-to-low'}),
          scapiSemantic: semanticApi(unordered()),
        });

        const found = only(analysis, 'price-sort-not-applied');
        expect(found.source).to.equal('scapiLexical');
        expect(found.likelyCauses.join(' ')).to.include('may not be a price sort');
      });

      it('blames the native sorting rule when the semantic requests fell back to lexical', () => {
        const fellBack = () => unordered().map((item) => ({...item, effectiveSearchMode: 'lexical' as const}));
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(unordered()),
          scapiSemantic: semanticApi(fellBack(), {sort: 'price-low-to-high'}),
        });

        const causes = only(analysis, 'price-sort-not-applied').likelyCauses.join(' ');
        expect(causes).to.include('Lexical search served these requests.');
        expect(causes).to.include('category position');
        expect(causes).to.not.include('Semantic search may ignore the sort');
      });

      it('does not report prices that are in the order the sort names', () => {
        const ordered = () => [pricedEntry('shoes', [10, 20, 30]), pricedEntry('boots', [10, 10, 20])];
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(ordered()),
          scapiSemantic: semanticApi(ordered(), {sort: 'price-low-to-high'}),
        });

        expect(findingsOf(analysis, 'price-sort-not-applied')).to.deep.equal([]);
      });

      it('reports prices in the opposite order to the one the sort names', () => {
        const reversed = analyzeSearchSources({
          scapiLexical: lexicalApi([pricedEntry('shoes', [10, 20, 30]), pricedEntry('boots', [30, 20, 10])], {
            sort: 'price-high-to-low',
          }),
          scapiSemantic: semanticApi([pricedEntry('shoes', [10, 20, 30])]),
        });

        const found = only(reversed, 'price-sort-not-applied');
        expect(found.queries).to.deep.equal(['shoes']);
        expect(found.message).to.include('not in descending order in 1 of 2 queries');
        expect(found.likelyCauses.join(' ')).to.include('in the other direction than its name says');
      });

      it('accepts either direction when the sort ID does not name one', () => {
        const ordered = () => [pricedEntry('shoes', [10, 20, 30]), pricedEntry('boots', [30, 20, 10])];
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(ordered()),
          scapiSemantic: semanticApi(ordered(), {sort: 'price'}),
        });

        expect(findingsOf(analysis, 'price-sort-not-applied')).to.deep.equal([]);
      });

      it('does not report a sort that is not a price sort', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(unordered()),
          scapiSemantic: semanticApi(unordered(), {sort: 'best-matches'}),
        });

        expect(findingsOf(analysis, 'price-sort-not-applied')).to.deep.equal([]);
      });

      it('does not report a capture that asked for no sort', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi(unordered()),
          scapiSemantic: semanticApi(unordered()),
        });

        expect(findingsOf(analysis, 'price-sort-not-applied')).to.deep.equal([]);
      });

      it('does not judge hits that have fewer than two prices', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a', 'b'])]),
          scapiSemantic: semanticApi([pricedEntry('shoes', [10])], {sort: 'price-low-to-high'}),
        });

        expect(findingsOf(analysis, 'price-sort-not-applied')).to.deep.equal([]);
      });

      it('orders the queries by how far the prices are from ordered', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([]),
          scapiSemantic: semanticApi(
            [pricedEntry('mild', [10, 30, 20, 40]), pricedEntry('wild', [30, 10, 40, 20, 50, 5])],
            {sort: 'price-low-to-high'},
          ),
        });

        expect(only(analysis, 'price-sort-not-applied').queries).to.deep.equal(['wild', 'mild']);
      });
    });
  });

  describe('findings about one source', () => {
    describe('mode-fallbacks', () => {
      it('reports queries served by another search mode than requested', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a']), entry('boots', ['b'])]),
          scapiSemantic: semanticApi([
            entry('shoes', ['a'], {effectiveSearchMode: 'lexical'}),
            entry('boots', ['b'], {effectiveSearchMode: 'lexical'}),
          ]),
        });

        const found = only(analysis, 'mode-fallbacks');
        expect(found.severity).to.equal('warning');
        expect(found.source).to.equal('scapiSemantic');
        expect(found.pair).to.equal(undefined);
        expect(found.queries).to.deep.equal(['shoes', 'boots']);
        expect(found.message).to.equal(
          'API (semantic): 2 of 2 successful queries asked for semantic search but were served by lexical search.',
        );
        expect(found.likelyCauses[0]).to.include('Every query fell back');
      });

      it('does not say every query fell back when only some did', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a'])]),
          scapiSemantic: semanticApi([
            entry('shoes', ['a'], {effectiveSearchMode: 'lexical'}),
            entry('boots', ['b'], {effectiveSearchMode: 'semantic'}),
          ]),
        });

        const found = only(analysis, 'mode-fallbacks');
        expect(found.message).to.equal(
          'API (semantic): 1 of 2 successful queries asked for semantic search but was served by lexical search.',
        );
        expect(found.queries).to.deep.equal(['shoes']);
        expect(found.likelyCauses.join(' ')).to.not.include('Every query fell back');
      });

      it('reports a lexical request served by semantic search', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a'], {effectiveSearchMode: 'semantic'})]),
          scapiSemantic: semanticApi([entry('shoes', ['a'])]),
        });

        const found = only(analysis, 'mode-fallbacks');
        expect(found.source).to.equal('scapiLexical');
        expect(found.message).to.include('asked for lexical search but was served by semantic search');
      });
    });

    describe('identical-result-lists', () => {
      const same = ['a', 'b', 'c'];

      it('is a warning when 20% of the queries with results share a list, a notice below', () => {
        const analyze = (count: number, options?: AnalyzeSearchSourcesOptions) =>
          analyzeSearchSources(
            {
              scapiLexical: lexicalApi([
                entry('q1', same),
                entry('q2', same),
                ...ids('r', count - 2).map((query) => entry(query, [query])),
              ]),
              scapiSemantic: semanticApi([entry('q1', ['x'])]),
            },
            options,
          );

        expect(only(analyze(10), 'identical-result-lists').severity).to.equal('warning');
        expect(only(analyze(11), 'identical-result-lists').severity).to.equal('notice');
        expect(only(analyze(11, {thresholds: {sharedListShare: 0.15}}), 'identical-result-lists').severity).to.equal(
          'warning',
        );
        expect(only(analyze(10, {thresholds: {sharedListShare: 0.25}}), 'identical-result-lists').severity).to.equal(
          'notice',
        );
      });

      it('does not report queries whose lists differ, that returned nothing or that failed', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([
            entry('q1', ['a']),
            entry('q2', ['b']),
            entry('q3', [], {total: 0}),
            entry('q4', [], {total: 0}),
            failedEntry('q5', 500, 'boom'),
            failedEntry('q6', 500, 'boom'),
          ]),
          scapiSemantic: semanticApi([entry('q1', ['a'])]),
        });

        expect(findingsOf(analysis, 'identical-result-lists')).to.deep.equal([]);
      });
    });

    describe('zero-results', () => {
      it('words a query nobody found results for', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a']), entry('nothing', [], {total: 0})]),
          scapiSemantic: semanticApi([entry('shoes', ['a']), entry('nothing', [], {total: 0})]),
        });

        const found = findingsOf(analysis, 'zero-results');
        expect(found).to.have.lengthOf(2);
        expect(found[0].message).to.equal('API (lexical): 1 of 2 successful queries returned no products.');
        expect(found[0].likelyCauses.join(' ')).to.include('locale, currency or refinements');
      });

      it('is a warning from 10% of the queries and a notice below', () => {
        const analyze = (count: number, options?: AnalyzeSearchSourcesOptions) =>
          analyzeSearchSources(
            {
              scapiLexical: lexicalApi([
                entry('empty', [], {total: 0}),
                ...ids('q', count - 1).map((query) => entry(query, [query])),
              ]),
              scapiSemantic: semanticApi([entry('q1', ['q1'])]),
            },
            options,
          );

        expect(only(analyze(10), 'zero-results').severity).to.equal('warning');
        expect(only(analyze(11), 'zero-results').severity).to.equal('notice');
        expect(only(analyze(11, {thresholds: {warningShare: 0.05}}), 'zero-results').severity).to.equal('warning');
      });

      it('does not count a failed query', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a']), failedEntry('boots', 500, 'boom')]),
          scapiSemantic: semanticApi([entry('shoes', ['a']), entry('boots', ['b'])]),
        });

        expect(findingsOf(analysis, 'zero-results')).to.deep.equal([]);
      });
    });

    describe('failed-queries', () => {
      const analyzeFailure = (failure: SearchCaptureEntry) =>
        analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a']), failure]),
          scapiSemantic: semanticApi([entry('shoes', ['a']), entry(failure.query, ['b'])]),
        });

      it('reports queries that failed and the first error', () => {
        const analysis = analyzeFailure(failedEntry('boots', 500, 'Internal Server Error'));

        const found = only(analysis, 'failed-queries');
        expect(found.severity).to.equal('warning');
        expect(found.source).to.equal('scapiLexical');
        expect(found.queries).to.deep.equal(['boots']);
        expect(found.message).to.equal(
          'API (lexical): 1 of 2 queries failed. The first error is HTTP 500: Internal Server Error.',
        );
        expect(found.likelyCauses.join(' ')).to.include('temporary error or a timeout');
      });

      it('does not compare the query that failed', () => {
        const analysis = analyzeFailure(failedEntry('boots', 500, 'boom'));

        expect(analysis.pairs[0].summary.queries).to.equal(2);
        expect(analysis.pairs[0].summary.compared).to.equal(1);
      });

      it('points at the token scope for an API source that was refused', () => {
        const found = only(analyzeFailure(failedEntry('boots', 403, 'Forbidden')), 'failed-queries');

        expect(found.likelyCauses.join(' ')).to.include('sfcc.shopper-product-search');
      });

      it('names rate limiting and rejected requests', () => {
        expect(
          only(analyzeFailure(failedEntry('boots', 429, 'Too Many Requests')), 'failed-queries').likelyCauses.join(' '),
        ).to.include('rate limited');
        expect(
          only(analyzeFailure(failedEntry('boots', 400, 'Bad Request')), 'failed-queries').likelyCauses.join(' '),
        ).to.include('rejected');
      });

      it('words a request that did not complete without a status', () => {
        const found = only(analyzeFailure(failedEntry('boots', 0, 'connect ECONNREFUSED')), 'failed-queries');

        expect(found.message).to.equal(
          'API (lexical): 1 of 2 queries failed. The first error is connect ECONNREFUSED.',
        );
        expect(found.likelyCauses.join(' ')).to.include('timeout');
      });

      it('shortens a long error', () => {
        const found = only(analyzeFailure(failedEntry('boots', 500, 'x'.repeat(300))), 'failed-queries');

        expect(found.message).to.include(`${'x'.repeat(117)}...`);
        expect(found.message).to.not.include('x'.repeat(118));
      });

      it('treats a response with an error and a 2xx status as failed', () => {
        const analysis = analyzeFailure({...failedEntry('boots', 200, 'bad body')});

        expect(only(analysis, 'failed-queries').message).to.include('The first error is HTTP 200: bad body.');
      });
    });

    describe('identical-result-lists and zero-results across queries', () => {
      it('reports queries that return the same list', () => {
        const same = ['a', 'b', 'c'];
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('q1', same), entry('q2', same), entry('q3', ['x']), entry('q4', ['y'])]),
          scapiSemantic: semanticApi([entry('q1', ['m']), entry('q2', ['n']), entry('q3', ['x']), entry('q4', ['y'])]),
        });

        const found = only(analysis, 'identical-result-lists');
        expect(found.source).to.equal('scapiLexical');
        expect(found.queries).to.include.members(['q1', 'q2']);
      });

      it('reports queries that returned no products', () => {
        const analysis = analyzeSearchSources({
          scapiLexical: lexicalApi([entry('shoes', ['a']), entry('boots', [])]),
          scapiSemantic: semanticApi([entry('shoes', ['a']), entry('boots', ['b'])]),
        });

        const found = only(analysis, 'zero-results');
        expect(found.source).to.equal('scapiLexical');
        expect(found.queries).to.deep.equal(['boots']);
      });
    });
  });

  describe('ordering', () => {
    it('lists warnings, then notices, then info', () => {
      const lexical = ['shirt', 'dress', 'jeans'].map((query) => entry(query, ids(`${query}-`, 10)));
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([...lexical, failedEntry('boots', 500, 'boom')]),
        scapiSemantic: semanticApi(
          lexical.map((item) => ({...item, hits: item.hits.slice(0, 4), effectiveSearchMode: 'semantic' as const})),
        ),
      });
      const rank = {warning: 0, notice: 1, info: 2};
      const ranks = analysis.findings.map((finding) => rank[finding.severity]);

      expect(ranks).to.deep.equal([...ranks].sort((a, b) => a - b));
      expect(new Set(analysis.findings.map((finding) => finding.severity))).to.include.keys('warning', 'info');
      for (const finding of analysis.findings) {
        expect(SEARCH_FINDING_CODES).to.include(finding.code);
        expect(finding.message).to.be.a('string').and.not.equal('');
        expect(finding.likelyCauses).to.be.an('array').that.is.not.empty;
      }
    });
  });

  describe('limits on queries and examples', () => {
    const analyze = (count: number, options?: AnalyzeSearchSourcesOptions) => {
      const queries = ids('q', count);
      return analyzeSearchSources(
        {
          scapiLexical: lexicalApi(
            queries.map((query, index) => entry(query, ['common', ...ids(`${query}-x`, index + 1)])),
          ),
          scapiSemantic: semanticApi(queries.map((query) => entry(query, ['other']))),
        },
        options,
      );
    };

    it('keeps at most five examples and ten queries by default', () => {
      const found = only(analyze(12), 'engine-change');
      expect(found.examples).to.have.lengthOf(5);
      expect(found.queries).to.have.lengthOf(10);
    });

    it('honors maxExamples and maxQueries', () => {
      const found = only(analyze(8, {maxExamples: 2, maxQueries: 3}), 'engine-change');
      expect(found.examples).to.have.lengthOf(2);
      expect(found.queries).to.have.lengthOf(3);
      expect(only(analyze(8, {maxExamples: 0, maxQueries: 0}), 'engine-change').examples ?? []).to.deep.equal([]);
    });
  });

  describe('result', () => {
    it('is the same for the same captures', () => {
      expect(analyzeSearchSources(agreeingSources())).to.deep.equal(analyzeSearchSources(agreeingSources()));
    });

    it('does not change the captures given', () => {
      const sources = deepFreeze(agreeingSources());
      const before = structuredClone(sources);

      analyzeSearchSources(sources);

      expect(sources).to.deep.equal(before);
    });

    it('survives a JSON round trip', () => {
      const analysis = analyzeSearchSources({
        scapiLexical: lexicalApi([entry('shoes', ['a', 'b']), failedEntry('boots', 500, 'boom')]),
        scapiSemantic: semanticApi([entry('shoes', ['b', 'a']), entry('boots', ['c'])]),
      });

      expect(analysis.findings.length).to.be.greaterThan(0);
      expect(JSON.parse(JSON.stringify(analysis))).to.deep.equal(analysis);
    });

    it('reports only the engine comparison when everything agrees', () => {
      const analysis = analyzeSearchSources(agreeingSources());

      expect(analysis.findings.map((finding) => finding.code)).to.deep.equal(['engine-change']);
      expect(analysis.findings[0].severity).to.equal('info');
    });
  });
});
