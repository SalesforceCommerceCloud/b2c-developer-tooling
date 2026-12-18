/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import os from 'node:os';
import {expect} from 'chai';
import {
  buildStorefrontNetworkLog,
  captureStorefront,
  describeStorefrontRequest,
  loadPlaywright,
  parseStorefrontQueries,
  parseStorefrontSorts,
  PlaywrightNotFoundError,
  readResultsPageExpression,
  storefrontCategorySearch,
  storefrontServedAsCategory,
  storefrontScreenshotName,
  STOREFRONT_FRESH_PARAM,
  storefrontSearchParams,
  DEFAULT_STOREFRONT_SELECTORS,
  type StorefrontBrowserPage,
  type StorefrontBrowserRequest,
  type StorefrontBrowserType,
  type StorefrontPageRead,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

const BASE = 'https://www.example.com';

function read(
  overrides: Omit<Partial<StorefrontPageRead>, 'category'> & {category?: Partial<StorefrontPageRead['category']>} = {},
): StorefrontPageRead {
  const {category, ...rest} = overrides;
  return {
    hits: [],
    noResults: false,
    title: '',
    refinements: [],
    filtersFound: true,
    sortingOptions: [],
    sortingOptionLabels: {},
    sortUrls: [],
    ...rest,
    category: {breadcrumb: [], banner: false, ...category},
  };
}

function request(url: string, type = 'xhr', method = 'GET', body: null | string = null): StorefrontBrowserRequest {
  return {
    url: () => url,
    method: () => method,
    resourceType: () => type,
    postData: () => body,
    failure: () => null,
    response: async () => ({status: () => 200}),
  };
}

interface FakePage {
  goto: string[];
  light: boolean;
}

/**
 * A fake Playwright: each goto reads the page `pages(url, light)` returns, or throws it when it
 * is an Error.
 */
function fakeBrowser(pages: (url: URL, light: boolean) => Error | StorefrontPageRead) {
  const opened: FakePage[] = [];
  const contexts: unknown[] = [];
  let closed = false;
  const browserType: StorefrontBrowserType = {
    async launch() {
      return {
        async close() {
          closed = true;
        },
        async newContext(options) {
          contexts.push(options);
          return {
            async newPage() {
              const state: FakePage = {goto: [], light: false};
              opened.push(state);
              let current = '';
              const page: StorefrontBrowserPage = {
                async evaluate<T>(expression: string) {
                  expect(expression).to.include('function readResultsPage');
                  const result = pages(new URL(current), state.light);
                  if (result instanceof Error) throw result;
                  return result as T;
                },
                async goto(url) {
                  state.goto.push(url);
                  current = url;
                  const result = pages(new URL(url), state.light);
                  if (result instanceof Error && /net::|Timeout/.test(result.message)) throw result;
                  return {status: () => 200};
                },
                on() {},
                async route() {
                  state.light = true; // only light pages route, unless skipThirdParty
                },
                async screenshot() {},
                url: () => current,
                async waitForLoadState() {},
                async waitForSelector() {},
                async waitForTimeout() {},
              };
              return page;
            },
          };
        },
      };
    },
  };
  return {browserType, opened, contexts, isClosed: () => closed};
}

describe('operations/search/storefront', () => {
  describe('parseStorefrontQueries', () => {
    it('trims lines and drops blank and comment lines, keeping repeats', () => {
      expect(parseStorefrontQueries('  jam \n\n# note\njam\r\nred dress\n')).to.deep.equal(['jam', 'jam', 'red dress']);
    });
  });

  describe('parseStorefrontSorts', () => {
    it('reads name=id pairs and bare ids', () => {
      expect(parseStorefrontSorts('price-asc=price-low-to-high, best-match')).to.deep.equal([
        {name: 'price-asc', sort: 'price-low-to-high'},
        {name: 'best-match', sort: 'best-match'},
      ]);
      expect(parseStorefrontSorts(undefined)).to.deep.equal([]);
    });

    it('rejects an entry without a name or an id', () => {
      expect(() => parseStorefrontSorts('=x')).to.throw('--sorts takes name=sortId pairs, not "=x".');
    });
  });

  it('names screenshots after the query', () => {
    expect(storefrontScreenshotName("men's shoes!")).to.equal('men-s-shoes.png');
    expect(storefrontScreenshotName('***')).to.equal('query.png');
  });

  it('builds the page reader expression with the selectors', () => {
    const expression = readResultsPageExpression(DEFAULT_STOREFRONT_SELECTORS);
    expect(expression).to.match(/^\(function readResultsPage\(sel\)/);
    expect(expression).to.include(JSON.stringify(DEFAULT_STOREFRONT_SELECTORS));
    expect(expression).not.to.include('__name');
  });

  it('reports a missing Playwright with the install command', () => {
    expect(() => loadPlaywright(os.tmpdir())).to.throw(PlaywrightNotFoundError, 'npm install playwright');
  });

  describe('storefrontSearchParams', () => {
    it('lists the parameters the server added from the more results link', () => {
      const params = storefrontSearchParams(
        read({
          moreUrl:
            '/on/demandware.store/Sites-X/en_US/Search-UpdateGrid?q=jam&prefn1=brand&prefv1=Acme&pmin=1&start=24&sz=24&srule=top',
        }),
        `${BASE}/search?q=jam&sz=24`,
        BASE,
      );
      expect(params).to.deep.equal({
        source: 'more-results',
        controller: 'Search-UpdateGrid',
        params: {q: 'jam', prefn1: 'brand', prefv1: 'Acme', pmin: '1', start: '24', sz: '24', srule: 'top'},
        added: {prefn1: 'brand', prefv1: 'Acme', pmin: '1', srule: 'top'},
        addedRefinements: ['brand=Acme', 'price=(1..)'],
      });
    });

    it('leaves srule out of the sort menu link, and returns nothing without links', () => {
      const params = storefrontSearchParams(
        read({sortUrls: ['/Search-UpdateGrid?q=jam&srule=price&cgid=food']}),
        `${BASE}/search?q=jam`,
        BASE,
      );
      expect(params?.source).to.equal('sort-menu');
      expect(params?.added).to.deep.equal({cgid: 'food'});
      expect(params).not.to.have.property('addedRefinements');
      expect(storefrontSearchParams(read(), `${BASE}/search?q=jam`, BASE)).to.equal(undefined);
    });
  });

  describe('storefrontCategorySearch', () => {
    it('lists each sign of a category search', () => {
      const category = storefrontCategorySearch(
        read({
          category: {querystring: 'cgid=jams&q=jam', breadcrumb: ['Home', 'Jams'], banner: true, action: 'Search-Show'},
        }),
        `${BASE}/search?q=jam`,
        `${BASE}/jams/?cgid=jams`,
        {source: 'more-results', controller: 'Search-UpdateGrid', params: {cgid: 'jams'}, added: {cgid: 'jams'}},
        'q',
      );
      expect(category).to.deep.equal({
        cgid: 'jams',
        signs: [
          'final-url',
          'page-querystring',
          'more-results-url',
          'redirected',
          'query-dropped',
          'breadcrumb',
          'category-banner',
        ],
        breadcrumb: ['Jams'],
        action: 'Search-Show',
      });
    });

    it('returns nothing for a plain search page', () => {
      const plain = storefrontCategorySearch(
        read({category: {breadcrumb: ['Home', 'Search results']}}),
        `${BASE}/search?q=jam`,
        `${BASE}/search?q=jam`,
        undefined,
        'q',
      );
      expect(plain).to.equal(undefined);
    });

    it('leaves out a category ID found only in the links the server built: the search scope', () => {
      const scoped = storefrontCategorySearch(
        read({category: {querystring: 'cgid=home&q=jam'}}),
        `${BASE}/search?q=jam`,
        `${BASE}/search?q=jam`,
        {source: 'more-results', controller: 'Search-UpdateGrid', params: {cgid: 'home'}, added: {cgid: 'home'}},
        'q',
      );
      expect(scoped).to.equal(undefined);
      // Older captures: the same signs are not a category page.
      expect(storefrontServedAsCategory({cgid: 'home', signs: ['page-querystring', 'more-results-url']})).to.equal(
        false,
      );
      expect(storefrontServedAsCategory({cgid: 'jams', signs: ['final-url']})).to.equal(true);
      expect(storefrontServedAsCategory({cgid: 'home', signs: ['more-results-url', 'breadcrumb']})).to.equal(true);
      expect(storefrontServedAsCategory(undefined)).to.equal(false);
    });
  });

  describe('describeStorefrontRequest', () => {
    const context = {baseHost: 'www.example.com', searchPath: '/search'};

    it('keeps the values of the storefront search calls, secrets redacted', () => {
      const item = describeStorefrontRequest(
        request(
          `${BASE}/on/demandware.store/Sites-X/Search-ShowAjax?q=jam&csrf_token=abc`,
          'xhr',
          'POST',
          'x'.repeat(2001),
        ),
        200,
        undefined,
        context,
      );
      expect(item).to.include({search: true, firstParty: true, method: 'POST', status: 200});
      expect(item?.values).to.deep.equal({q: 'jam', csrf_token: '<redacted>'});
      expect(item?.body).to.have.length(2001);
    });

    it('keeps the parameter names only for other requests, and flags SCAPI and Cimulate', () => {
      const scapi = describeStorefrontRequest(
        request(
          'https://abc.api.commercecloud.salesforce.com/search/shopper-search/v1/organizations/x/product-search?q=jam',
        ),
        200,
        undefined,
        context,
      );
      expect(scapi).to.include({scapi: true, firstParty: false});
      expect(scapi?.params).to.deep.equal(['q']);
      expect(scapi).not.to.have.property('values');
      const cimulate = describeStorefrontRequest(
        request('https://api.cimulate.ai/v1/search'),
        0,
        'net::ERR_FAILED',
        context,
      );
      expect(cimulate).to.include({cimulate: true, failure: 'net::ERR_FAILED'});
      expect(describeStorefrontRequest(request('data:image/png;base64,x'), 0, undefined, context)).to.equal(null);
    });
  });

  it('summarizes the network log', () => {
    const r = (host: string, extra = {}) => ({
      method: 'GET',
      host,
      path: '/p',
      type: 'xhr',
      status: 200,
      firstParty: host === 'www.example.com',
      ...extra,
    });
    const log = buildStorefrontNetworkLog(
      [
        {
          query: 'jam',
          requests: [
            r('www.example.com', {search: true}),
            r('x.api.commercecloud.salesforce.com', {scapi: true}),
            r('x.api.commercecloud.salesforce.com', {scapi: true}),
          ],
        },
      ],
      {baseUrl: `${BASE}/path`, sort: 'top'},
    );
    expect(log).to.include({schemaVersion: 1, baseUrl: BASE, sort: 'top'});
    expect(log.summary).to.include({searchCalls: 1, queries: 1, requests: 3, scapiRequests: 2, cimulateRequests: 0});
    expect(log.summary.firstPartyXhr).to.deep.equal({'GET /p': 1});
    expect(log.summary.flagged).to.have.length(1);
    expect(log.summary.hosts['x.api.commercecloud.salesforce.com']).to.deep.equal({
      requests: 2,
      types: {xhr: 2},
      scapi: 2,
      cimulate: 0,
      firstParty: false,
    });
  });

  describe('captureStorefront', () => {
    const tile = (productId: string) => ({productId, name: productId});

    it('captures the default order and the sorts, skipping empty queries and rereading HTML without tiles', async () => {
      const fake = fakeBrowser((url, light) => {
        const q = url.searchParams.get('q');
        if (q === 'none') return read({noResults: true});
        if (q === 'client' && light) return read();
        return read({
          hits: [tile(`${q}-1`), tile(`${q}-2`)],
          total: 2,
          sortingOptions: ['top'],
          sortingOptionLabels: {top: 'Top'},
        });
      });
      const seen: string[] = [];
      const result = await captureStorefront({
        browserType: fake.browserType,
        baseUrl: BASE,
        queries: ['jam', 'none', 'client'],
        sorts: [{name: 'price-asc', sort: 'price'}],
        limit: 1,
        concurrency: 1,
        credentials: {username: 'u', password: 'p'},
        onResult: (order, entry) => seen.push(`${entry.query}${order ? ` [${order.name}]` : ''}`),
      });

      expect(fake.isClosed()).to.equal(true);
      expect(fake.contexts[0]).to.deep.include({httpCredentials: {username: 'u', password: 'p', origin: BASE}});
      expect(seen).to.deep.equal([
        'jam',
        'jam [price-asc]',
        'none',
        'none [price-asc]',
        'client',
        'client [price-asc]',
      ]);
      expect(result.captures.map((c) => c.order?.name)).to.deep.equal([undefined, 'price-asc']);

      const [base, sorted] = result.captures.map((c) => c.capture);
      expect(base.request).to.deep.equal({source: 'storefront', baseUrl: BASE, searchPath: '/search', limit: 1});
      expect(sorted.request).to.deep.include({sort: 'price'});
      expect(base.results[0]).to.deep.include({
        query: 'jam',
        url: `${BASE}/search?q=jam&sz=1`,
        status: 200,
        total: 2,
        hits: [tile('jam-1')],
        refinements: [],
        sortingOptions: ['top'],
      });
      expect(Object.keys(base.results[0]).slice(0, 3)).to.deep.equal(['query', 'url', 'status']);
      expect(base.results[1]).to.include({total: 0});
      expect(sorted.results[1]).to.include({skipped: true, url: `${BASE}/search?q=none&srule=price&sz=1`});
      // The HTML of "client" had no tiles, so it was read again as a full page.
      expect(sorted.results[2].hits).to.deep.equal([tile('client-1')]);
      const fullPage = fake.opened.find((p) => !p.light)!;
      // Each load carries a fresh random parameter; the capture keeps the URL without it.
      const loaded = fullPage.goto.map((u) => new URL(u)).find((u) => u.searchParams.get('srule') === 'price')!;
      expect(loaded.searchParams.get(STOREFRONT_FRESH_PARAM)).to.match(/^[a-z0-9]+$/);
      loaded.searchParams.delete(STOREFRONT_FRESH_PARAM);
      expect(loaded.href).to.equal(`${BASE}/search?q=client&srule=price&sz=1`);
      const fresh = fake.opened
        .flatMap((pg) => pg.goto)
        .map((u) => new URL(u).searchParams.get(STOREFRONT_FRESH_PARAM));
      expect(new Set(fresh).size).to.equal(fresh.length);
    });

    it('leaves the fresh parameter out with freshParam false', async () => {
      const fake = fakeBrowser(() => read({hits: [tile('a')], total: 1}));
      await captureStorefront({browserType: fake.browserType, baseUrl: BASE, queries: ['jam'], freshParam: false});
      expect(fake.opened[0].goto).to.deep.equal([`${BASE}/search?q=jam&sz=24`]);
    });

    it('retries network errors and records a failed page', async () => {
      let attempts = 0;
      const waits: number[] = [];
      const fake = fakeBrowser((url) => {
        if (url.searchParams.get('q') === 'flaky' && ++attempts < 3) return new Error('net::ERR_NETWORK_CHANGED at x');
        if (url.searchParams.get('q') === 'broken') return new Error('page crashed\nstack');
        return read({hits: [tile('a')]});
      });
      const result = await captureStorefront({
        browserType: fake.browserType,
        baseUrl: BASE,
        queries: ['flaky', 'broken'],
        sleep: async (ms) => {
          waits.push(ms);
        },
      });
      expect(waits).to.deep.equal([3000, 6000]);
      const [flaky, broken] = result.captures[0].capture.results;
      expect(flaky).to.include({total: 1});
      expect(broken).to.include({status: 200, total: 0, error: 'page crashed'});
      expect(broken.hits).to.deep.equal([]);
    });

    it('takes the default order from a base capture and loads only the sample sorts', async () => {
      const fake = fakeBrowser((url) => read({hits: [tile(url.searchParams.get('q')!)]}));
      const result = await captureStorefront({
        browserType: fake.browserType,
        baseUrl: BASE,
        queries: ['jam', 'tea'],
        sorts: [{name: 'top', sort: 'top'}],
        sortQueries: ['JAM'],
        baseCapture: {results: [{query: 'jam', url: '', total: 1, hits: [tile('jam')]}]},
      });
      expect(result.captures).to.have.length(1);
      expect(result.captures[0].capture.request).to.deep.include({sort: 'top', sortSample: true});
      expect(result.captures[0].capture.results.map((r) => r.query)).to.deep.equal(['jam']);
    });

    it('rejects a base capture without sorts', async () => {
      const fake = fakeBrowser(() => read());
      try {
        await captureStorefront({
          browserType: fake.browserType,
          baseUrl: BASE,
          queries: ['jam'],
          baseCapture: {results: []},
        });
        expect.fail('expected an error');
      } catch (error) {
        expect((error as Error).message).to.equal('A base capture needs extra sort orders.');
      }
    });
  });
});
