/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- fixtures stand in for capture JSON */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {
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
  storefrontSortSets,
  type StorefrontApiCaptureRequest,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

const menu = (ids: Record<string, string>) => ({
  results: [{query: 'q', sortingOptions: Object.keys(ids), sortingOptionLabels: ids}],
});

const fakeCapture = (requests: StorefrontApiCaptureRequest[], total = 5) =>
  async function capture(r: StorefrontApiCaptureRequest) {
    requests.push(r);
    return {
      schemaVersion: 1,
      capturedAt: '2026-12-01T10:00:00.000Z',
      request: {refine: r.refine},
      results: r.queries.map((query) => ({query, total, hits: []})),
    } as any;
  };

describe('operations/search/storefront-run', () => {
  let dir: string;
  const write = (name: string, value: unknown) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sf-run-'));
  });

  afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
  });

  describe('queries', () => {
    it('cleans the query list', () => {
      expect(cleanStorefrontQueries([' jam ', '', '# comment', 'jam', 'red dress'])).to.deep.equal([
        'jam',
        'red dress',
      ]);
    });

    it('picks the default sort and status queries', () => {
      const lists = storefrontQueryLists(['jam', 'red dress', 'gift for a cook', 'candle', 'warm hiking jacket']);
      expect(lists.acsSortQueries).to.deep.equal(['gift for a cook', 'warm hiking jacket']);
      expect(lists.nativeSortQueries).to.deep.equal(['jam', 'candle']);
      expect(lists.statusQueries).to.deep.equal(['red dress', 'gift for a cook']);
      expect(lists.sampleQueries).to.equal(undefined);
    });

    it('rejects given queries not in the list', () => {
      expect(() => storefrontQueryLists(['jam'], {acsSortQueries: ['soap']})).to.throw(
        '--acs-sort-query queries not in the query list: soap',
      );
      expect(() => storefrontQueryLists(['jam'], {sampleQueries: ['soap']})).to.throw(
        'Sample queries not in the query list: soap',
      );
    });
  });

  describe('sorts', () => {
    const probe = menu({'best-match': 'Most Relevant', 'price-asc': 'Price (low to high)', 'new-in': 'New'});

    it('plans every storefront sort with ACS on and matches the API IDs', () => {
      const {sorts, warning} = planStorefrontSorts('on', probe, ['gift for a cook']);
      expect(warning).to.equal(undefined);
      expect(sorts.map((s) => s.name)).to.deep.equal(['sort-best-match', 'sort-price-asc', 'sort-new-in']);
      const warnings = matchStorefrontApiSorts(sorts, menu({'best-match': 'x', 'price-low': 'Price (Low to High)'}));
      expect(sorts.map((s) => s.scapiId)).to.deep.equal(['best-match', 'price-low', undefined]);
      expect(warnings).to.deep.equal(['SCAPI · ACS offers no "New" sort (new-in); skipped.']);
    });

    it('plans the native price low to high sort with ACS off', () => {
      const {sorts} = planStorefrontSorts('off', menu({PriceLowtoHigh: 'Price Low To High'}), ['jam']);
      expect(sorts).to.deep.equal([{name: 'native-price-asc', id: 'PriceLowtoHigh', label: 'Price Low To High'}]);
      expect(planStorefrontSorts('off', menu({x: 'Top'}), ['jam']).warning).to.match(/no price low to high/);
      expect(planStorefrontSorts('on', probe, []).warning).to.equal('no --acs-sort-query; sorts skipped.');
    });

    it('finds the ACS sort IDs still on the page', () => {
      expect(staleStorefrontSorts({sortingOptions: ['price-asc', 'top']}, probe)).to.deep.equal(['price-asc']);
    });

    it('keeps the other phase in the sort plan', () => {
      saveStorefrontSortPlan(dir, 'off', ['jam'], [{name: 'native-price-asc', id: 'P'}]);
      saveStorefrontSortPlan(dir, 'on', ['gift'], [{name: 'sort-a', id: 'a', label: 'A', scapiId: 'a'}]);
      expect(read('sort-plan.json')).to.deep.equal({
        off: {queries: ['jam'], name: 'native-price-asc', id: 'P'},
        on: {queries: ['gift'], options: [{name: 'sort-a', id: 'a', label: 'A', scapiId: 'a'}]},
      });
    });
  });

  describe('API captures', () => {
    it('reads capture options', () => {
      expect(
        storefrontCaptureRequestFromArgs(['--limit', '24', '--sort', 's', '--refine', 'a=1', '--refine', 'b=2']),
      ).to.deep.equal({limit: 24, sort: 's', refine: ['a=1', 'b=2']});
    });

    it('reports a capture where every request failed, and still writes it', async () => {
      const file = path.join(dir, 'out.json');
      const r = await runStorefrontApiCapture(
        async () => ({results: [{query: 'a', status: 400, error: 'Bad sort'}]}) as any,
        {queries: ['a'], searchMode: 'semantic', label: 'x'},
        file,
      );
      expect(r).to.deep.equal({
        ok: false,
        outcome: 'exit 1: All 1 search request(s) failed. First error (HTTP 400): Bad sort',
      });
      expect(fs.existsSync(file)).to.equal(true);
      const thrown = await runStorefrontApiCapture(
        async () => {
          throw new Error('Missing site ID');
        },
        {queries: ['a'], searchMode: 'semantic', label: 'x'},
        path.join(dir, 'none.json'),
      );
      expect(thrown.outcome).to.equal('exit 1: Missing site ID');
      expect(fs.existsSync(path.join(dir, 'none.json'))).to.equal(false);
    });
  });

  describe('storefront parameters', () => {
    it('names storefront attributes as the API does', () => {
      expect(storefrontAttributeId('category_id')).to.equal('cgid');
      expect(storefrontAttributeId('brand')).to.equal('brand');
      expect(storefrontAttributeId('color_displayvalue')).to.equal('c_color');
      expect(storefrontAttributeId('size', ['size'])).to.equal('size');
    });

    it('groups the searches by the parameters the storefront pages applied', () => {
      fs.writeFileSync(
        path.join(dir, 'storefront-acs-on.json'),
        JSON.stringify({
          results: [
            {query: 'a', searchParams: {added: {srule: 'best-match'}, addedRefinements: ['isSample=false']}},
            {query: 'b', searchParams: {added: {srule: 'best-match'}, addedRefinements: ['isSample=false']}},
            {query: 'c', searchParams: {added: {}, addedRefinements: ['cgid=jams']}},
            {query: 'd'},
            {query: 'e', redirected: '/x'},
          ],
        }),
      );
      fs.writeFileSync(
        path.join(dir, 'scapi-semantic-24.json'),
        JSON.stringify({results: [{query: 'a', refinements: [{attributeId: 'brand'}]}]}),
      );
      const groups = storefrontPageGroups(dir, 'on', {limit: 24, queries: ['a', 'b', 'c', 'd', 'e']});
      expect(groups.map((g) => [g.args, g.queries])).to.deep.equal([
        [
          ['--limit', '24', '--refine', 'c_isSample=false', '--sort', 'best-match'],
          ['a', 'b', 'd'],
        ],
        [['--limit', '24', '--refine', 'cgid=jams'], ['c']],
      ]);
      expect(groups[0].notes.at(-1)).to.equal('1 searches whose page showed no such URL use these parameters too');
    });

    it('finds no page groups when the pages applied nothing beyond the search URL', () => {
      fs.writeFileSync(
        path.join(dir, 'storefront-acs-off.json'),
        JSON.stringify({results: [{query: 'a', searchParams: {added: {}, addedRefinements: []}}]}),
      );
      expect(storefrontPageGroups(dir, 'off', {limit: 24, queries: ['a']})).to.deep.equal([]);
    });

    it('captures the matched groups with the storefront options', async () => {
      const requests: StorefrontApiCaptureRequest[] = [];
      const {lines} = await captureStorefrontMatched(
        dir,
        [{args: ['--limit', '12', '--locale', 'en_US'], notes: ['n'], queries: ['a']}],
        fakeCapture(requests),
      );
      expect(lines).to.deep.equal([
        '  1 queries: b2c search capture --search-mode semantic --limit 12 --locale en_US',
        '    note: n',
        '    scapi-semantic-matched.json: done',
      ]);
      expect(requests[0]).to.include({limit: 12, locale: 'en_US', label: 'API · storefront parameters'});
    });

    it('sorts each set with its own options and only the sort replaced', async () => {
      const requests: StorefrontApiCaptureRequest[] = [];
      const sets = storefrontSortSets(
        ['a', 'b'],
        [{args: ['--sort', 'best', '--currency', 'USD'], notes: [], queries: ['a']}],
      );
      expect(sets).to.deep.equal([
        {args: ['--currency', 'USD'], queries: ['a']},
        {args: undefined, queries: ['b']},
      ]);
      const {written} = await captureStorefrontApiSorts(dir, {
        capture: fakeCapture(requests),
        limit: 24,
        sets,
        sorts: [
          {name: 'sort-p', id: 'p', scapiId: 'price-asc'},
          {name: 'sort-x', id: 'x'},
        ],
      });
      expect(written).to.deep.equal(['scapi-semantic-24-sort-p.json']);
      expect(requests.map((r) => [r.queries, r.currency, r.limit, r.sort])).to.deep.equal([
        [['a'], 'USD', 24, 'price-asc'],
        [['b'], undefined, 24, 'price-asc'],
      ]);
      expect(read('scapi-semantic-24-sort-p.json').results.map((r: any) => r.query)).to.deep.equal(['a', 'b']);
      expect(fs.existsSync(path.join(dir, 'scapi-semantic-24-sort-p-1.json'))).to.equal(false);
    });
  });

  describe('availability', () => {
    it('compares the API totals with the storefront totals', async () => {
      write('storefront-acs-on.json', {
        results: [
          {query: 'a', total: 3, searchParams: {addedRefinements: ['isSample=false']}},
          {query: 'b', total: 5},
        ],
      });
      write('scapi-semantic-24.json', {results: [{refinements: [{attributeId: 'c_isSample'}]}]});
      const requests: StorefrontApiCaptureRequest[] = [];
      const capture = async (r: StorefrontApiCaptureRequest) => {
        requests.push(r);
        const orderable = r.refine?.includes('orderable_only=true');
        return {results: r.queries.map((query) => ({query, total: orderable ? 3 : 5}))} as any;
      };
      const {orderableOnly, lines} = await checkStorefrontAvailability(dir, {limit: 24, capture});
      expect(requests[0]).to.deep.include({limit: 1, refine: ['c_isSample=false'], label: 'API · all products'});
      expect(orderableOnly).to.equal(undefined); // one match each, same gap
      expect(lines[1]).to.equal(
        '  Storefront total matched: without orderable_only on 1 of 2, with it on 1 of 2 (0 queries have the same total either way).',
      );
      expect(read('availability-check.json').matches).to.deep.equal({without: 1, with: 1, unaffected: 0, of: 2});
    });
  });

  describe('notes', () => {
    it('lists the failed searches per file', () => {
      write('a.json', {results: [{query: 'x', error: 'boom'}, {query: 'y'}]});
      expect(storefrontFailedSearches(dir, ['a.json', 'b.json'])).to.deep.equal({
        failures: 1,
        lines: [`  ${'a.json'.padEnd(40)} 1 failed: x`, `  ${'b.json'.padEnd(40)} not written`],
      });
    });

    it('lists what the storefront and the API applied', () => {
      write('storefront-acs-on.json', {
        results: [
          {
            query: 'jam',
            searchParams: {added: {srule: 'best', pmin: '1'}, addedRefinements: ['isSample=false']},
            categorySearch: {cgid: 'jams', signs: ['cgid']},
          },
        ],
      });
      write('scapi-semantic-24.json', {results: [{query: 'jam', selectedRefinements: {c_x: '1'}}]});
      const applied = storefrontAppliedParams(dir, 'on');
      expect(applied[1]).to.equal(`  ${'refine isSample=false'.padEnd(44)} 1 of 1 searches`);
      expect(applied[2]).to.equal(`  ${'param srule=best'.padEnd(44)} 1 of 1 searches`);
      expect(storefrontAppliedParams(dir, 'on', true)).to.have.length(3);
      expect(storefrontCategorySearches(dir, 'on')[0]).to.equal(`  ${'jam'.padEnd(32)} category jams · signs: cgid`);
      expect(storefrontApiApplied(dir, 24)).to.deep.equal(['  API with ACS:', `  ${'jam'.padEnd(32)} applied c_x=1`]);
    });
  });
});
