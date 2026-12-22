/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect} from 'chai';
import sinon from 'sinon';
import {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import {createScriptsBackend, parseCodeVersionFile} from '@salesforce/b2c-tooling-sdk/operations/code';
import {
  MOCK_ACCOUNT_MANAGER_HOST,
  MOCK_HOSTNAME,
  MOCK_ORGANIZATION_ID,
  MOCK_SHORT_CODE,
  MOCK_TENANT_ID,
} from '../evals/mock/identity.mjs';
import {createMockFetch} from '../evals/mock/mock-fetch.mjs';

const scenariosDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../evals/mock/scenarios');
const SCAPI = `https://${MOCK_SHORT_CODE}.api.commercecloud.salesforce.com`;
const CATALOGS = `${SCAPI}/product/catalogs/v1/organizations/${MOCK_ORGANIZATION_ID}/catalogs`;
const TOKEN_URL = `https://${MOCK_ACCOUNT_MANAGER_HOST}/dwsso/oauth2/access_token`;
const METRICS = `${SCAPI}/observability/metrics/v1/organizations/${MOCK_ORGANIZATION_ID}/metrics`;
const LOGS = `${SCAPI}/observability/logs/v1/organizations/${MOCK_ORGANIZATION_ID}/application`;
const WEBDAV = `https://${MOCK_HOSTNAME}/on/demandware.servlet/webdav/Sites`;
const WEBDAV_LOGS = `${WEBDAV}/Logs`;
const TAX_HOST = 'api.taxprovider.example.com';

interface Series {
  data: {timestamp: number; value: number}[];
  id: string;
  tags: Record<string, string>;
}
interface Metric {
  dataSeries: Series[];
  metricId: string;
}
interface LogEntry {
  category: string;
  logEntryId: string;
  message: string;
  severity: string;
  stackTraceId?: string;
  timestamp: number;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

async function token(mockFetch: typeof fetch, scope: string): Promise<Response> {
  return mockFetch(TOKEN_URL, {method: 'POST', body: new URLSearchParams({grant_type: 'client_credentials', scope})});
}

async function client(scenario: string, scope = 'sfcc.catalogs sfcc.catalogs.rw sfcc.sites sfcc.products') {
  const mockFetch = await createMockFetch(scenario);
  const {access_token: accessToken} = (await (await token(mockFetch, scope)).json()) as {access_token: string};
  return (url: string, init: Parameters<typeof fetch>[1] = {}) =>
    mockFetch(url, {...init, headers: {...init.headers, authorization: `Bearer ${accessToken}`}});
}

describe('eval mock', () => {
  let stderr: sinon.SinonStub;

  beforeEach(() => {
    stderr = sinon.stub(process.stderr, 'write').returns(true);
  });

  afterEach(() => sinon.restore());

  describe('Account Manager', () => {
    it('grants the requested scopes with the default token scopes', async () => {
      const response = await token(await createMockFetch('marketstreet-catalog'), 'sfcc.catalogs');
      const body = (await response.json()) as {scope: string};
      expect(response.status).to.equal(200);
      expect(body.scope.split(' ')).to.include.members(['sfcc.catalogs', 'tenantFilter']);
    });

    it('rejects the whole request when one scope is not granted, listing every requested scope', async () => {
      const response = await token(
        await createMockFetch('marketstreet-catalog-no-write'),
        'sfcc.catalogs.rw sfcc.sites',
      );
      expect(response.status).to.equal(400);
      expect(await response.json()).to.deep.equal({
        error: 'invalid_scope',
        error_description: 'Invalid scopes: sfcc.catalogs.rw sfcc.sites',
      });
    });
  });

  describe('SCAPI', () => {
    it('serves the site storefront catalog', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`${SCAPI}/site/sites/v1/organizations/${MOCK_ORGANIZATION_ID}/sites/MarketStreet`);
      expect(((await response.json()) as {siteCatalogId: string}).siteCatalogId).to.equal('market-storefront');
    });

    it('rejects query parameters the contract does not declare', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`${CATALOGS}/market-storefront/categories?levels=2`);
      expect(response.status).to.equal(400);
      expect(((await response.json()) as {detail: string}).detail).to.equal(
        "Query parameter 'levels' is not defined in the API",
      );
    });

    it('returns 404 for a category in a catalog that does not have it', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`${CATALOGS}/market-product/categories/mens-shirts`);
      expect(response.status).to.equal(404);
      expect(((await response.json()) as {title: string}).title).to.equal('Category Not Found');
    });

    it('assigns a product to a category and reflects it in later reads', async () => {
      const request = await client('marketstreet-catalog');
      const assignment = `${CATALOGS}/market-storefront/categories/mens-shirts/products/mens-knit-polo`;
      expect((await request(assignment)).status).to.equal(404);

      const put = (init = {}) => request(assignment, {method: 'PUT', body: '{}', ...init});
      expect((await put()).status).to.equal(201);
      expect((await put()).status).to.equal(200);
      expect((await request(assignment)).status).to.equal(200);

      const search = await request(
        `${CATALOGS}/market-storefront/categories/mens-shirts/category-product-assignment-search`,
        {method: 'POST', body: JSON.stringify({query: {matchAllQuery: {}}})},
      );
      const hits = ((await search.json()) as {hits: {productId: string}[]}).hits.map((hit) => hit.productId);
      expect(hits).to.include('mens-knit-polo');
    });

    it('keeps each server instance state separate', async () => {
      const first = await client('marketstreet-catalog');
      const second = await client('marketstreet-catalog');
      const assignment = `${CATALOGS}/market-storefront/categories/mens-shirts/products/mens-knit-polo`;
      await first(assignment, {method: 'PUT', body: '{}'});
      expect((await second(assignment)).status).to.equal(404);
    });

    it('returns an empty rule list without a data field', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`${CATALOGS}/market-storefront/categories/mens-shirts/rules`);
      expect(await response.json()).to.deep.equal({limit: 0, total: 0});
    });

    it('answers an unmodeled operation with 501', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`${CATALOGS}/market-storefront/categories/mens-shirts/rules/rule-1`);
      expect(response.status).to.equal(501);
      expect(String(stderr.firstCall.args[0])).to.match(/getRuleById .* is not modeled/);
    });

    it('fails requests to other hosts as a network error', async () => {
      const mockFetch = await createMockFetch('marketstreet-catalog');
      let error: unknown;
      try {
        await mockFetch('https://example.org/');
      } catch (error_) {
        error = error_;
      }
      expect(error).to.be.instanceOf(TypeError);
    });
  });

  describe('observability', () => {
    const observability = (scenario: string) => client(scenario, 'sfcc.metrics sfcc.logs');

    async function metrics(scenario: string, category: string, query = '') {
      const request = await observability(scenario);
      const now = nowSeconds();
      const response = await request(`${METRICS}/${category}?from=${now - 86_400}&to=${now}${query}`);
      return ((await response.json()) as {data: Metric[]}).data;
    }

    const series = (data: Metric[], metricId: string, tags: Record<string, string> = {}) =>
      data
        .find((metric) => metric.metricId === metricId)!
        .dataSeries.find((s) => Object.entries(tags).every(([key, value]) => s.tags[key] === value))!;

    it('rejects a window longer than one day with the recorded error', async () => {
      const request = await observability('marketstreet-observability');
      const now = nowSeconds();
      const response = await request(`${METRICS}/overall?from=${now - 2 * 86_400}&to=${now}`);
      expect(response.status).to.equal(400);
      expect(((await response.json()) as {detail: string}).detail).to.include('exceeds the 1-day maximum window');
    });

    it('returns empty series for categories the recorded tenant had no traffic in', async () => {
      const data = await metrics('marketstreet-observability', 'mrt');
      expect(data.flatMap((metric) => metric.dataSeries.map((s) => s.data.length))).to.satisfy((lengths: number[]) =>
        lengths.every((length) => length === 0),
      );
    });

    it('replays recorded profiles at the recorded step', async () => {
      const calls = series(await metrics('marketstreet-observability', 'overall'), 'totalCalls');
      expect(calls.id).to.equal('zzmk_prd Calls per Minute');
      expect(calls.data[1].timestamp - calls.data[0].timestamp).to.equal(60);
      const hooks = series(await metrics('marketstreet-observability', 'scapi-hooks'), 'hookExecutionTimes', {
        hookCategory: 'shop',
      });
      expect(hooks.data[1].timestamp - hooks.data[0].timestamp).to.equal(900);
    });

    it('applies an incident from its start offset', async () => {
      const p95 = series(await metrics('marketstreet-tax-timeouts', 'third-party'), 'callsP95', {host: TAX_HOST});
      const start = nowSeconds() - 5 * 3600;
      const before = p95.data.filter((point) => point.timestamp < start - 600).map((point) => point.value);
      const after = p95.data.filter((point) => point.timestamp > start + 900).map((point) => point.value);
      expect(average(before)).to.be.below(1);
      expect(average(after)).to.be.within(8.5, 11);
    });

    it('drills into SCAPI families only with the filter value, not the series label', async () => {
      const unfiltered = series(await metrics('marketstreet-cache-drop', 'scapi'), 'requestLatency', {
        apiFamily: 'product',
      });
      expect(unfiltered.id).to.equal('zzmk_prd.product');
      const drilled = (await metrics('marketstreet-cache-drop', 'scapi', '&apiFamily=products'))
        .find((metric) => metric.metricId === 'requestLatency')!
        .dataSeries.map((s) => s.id);
      expect(drilled).to.include('zzmk_prd.product.shopper-products');
      const label = await metrics('marketstreet-cache-drop', 'scapi', '&apiFamily=product');
      expect(label.every((metric) => metric.dataSeries.every((s) => s.data.length === 0))).to.equal(true);
    });

    it('searches logs newest first with severity, keyword and category filters', async () => {
      const request = await observability('marketstreet-tax-timeouts');
      const now = nowSeconds();
      const search = async (body: object) => {
        const response = await request(`${LOGS}/log-entries/search?offset=0&limit=5`, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({from: now - 6 * 3600, to: now, ...body}),
        });
        return (await response.json()) as {data: LogEntry[]; total: number};
      };
      const tax = await search({severity: ['error'], keywords: 'tax', filter: {category: ['custom']}});
      expect(tax.data.map((e) => e.category)).to.satisfy((c: string[]) => c.every((x) => x === 'custom.tax'));
      expect(tax.data[0].timestamp).to.be.at.least(tax.data[1].timestamp);
      const noCustom = await search({severity: ['error'], notFilter: {category: ['custom']}});
      expect(noCustom.data.some((e) => e.category.startsWith('custom'))).to.equal(false);
    });

    it('reads log entries and stack traces back by ID, and 404s unknown entries as recorded', async () => {
      const request = await observability('marketstreet-observability');
      const now = nowSeconds();
      const response = await request(`${LOGS}/log-entries/search?offset=0&limit=50`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({from: now - 86_400, to: now, severity: ['error']}),
      });
      const entries = ((await response.json()) as {data: LogEntry[]}).data;
      const withTrace = entries.find((e) => e.stackTraceId)!;
      const entry = await request(`${LOGS}/log-entries/${withTrace.logEntryId}`);
      expect(((await entry.json()) as LogEntry).message).to.equal(withTrace.message);
      const trace = await request(
        `${LOGS}/stack-traces/${withTrace.stackTraceId}/log-entries?from=${now - 86_400}&to=${now}&offset=0&limit=5`,
      );
      expect(((await trace.json()) as {total: number}).total).to.be.above(0);
      const missing = await request(`${LOGS}/log-entries/log_doesnotexist`);
      expect(missing.status).to.equal(404);
      expect(((await missing.json()) as {detail: string}).detail).to.equal("Log entry 'log_doesnotexist' not found.");
    });

    it('serves the same entries as WebDAV log files with ranged reads', async () => {
      const request = await observability('marketstreet-tax-timeouts');
      expect(
        (await (await createMockFetch('marketstreet-tax-timeouts'))(WEBDAV_LOGS, {method: 'PROPFIND'})).status,
      ).to.equal(401);
      const listing = await (await request(WEBDAV_LOGS, {method: 'PROPFIND', headers: {depth: '1'}})).text();
      const name =
        /<displayname>(service-taxprovider-[^<]+)<\/displayname>\n<resourcetype\/><getcontentlength>(\d+)/.exec(
          listing,
        )!;
      const size = Number(name[2]);
      const tail = await request(`${WEBDAV_LOGS}/${name[1]}`, {headers: {range: `bytes=${size - 200}-`}});
      expect(tail.status).to.equal(206);
      expect(tail.headers.get('content-range')).to.equal(`bytes ${size - 200}-${size - 1}/${size}`);
      expect(await tail.text()).to.include('Read timed out');
      expect((await request(`${WEBDAV_LOGS}/${name[1]}`, {headers: {range: `bytes=${size}-`}})).status).to.equal(416);
    });
  });

  describe('deployed code', () => {
    it('serves code versions over SCAPI, so the SDK never falls back to OCAPI', async () => {
      const mockFetch = await createMockFetch('marketstreet-catalog');
      const calls: string[] = [];
      sinon.replace(globalThis, 'fetch', (async (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        calls.push(input instanceof Request ? input.url : String(input));
        return mockFetch(input, init);
      }) as typeof fetch);
      const instance = new B2CInstance(
        {hostname: MOCK_HOSTNAME, shortCode: MOCK_SHORT_CODE, tenantId: MOCK_TENANT_ID},
        {oauth: {clientId: 'mock-client', clientSecret: 'mock-secret', accountManagerHost: MOCK_ACCOUNT_MANAGER_HOST}},
      );
      const active = await createScriptsBackend({instance}).getActiveCodeVersion();
      expect(active).to.include({id: 'version1', active: true});
      expect(calls.some((url) => url.includes('/dx/scripts/v1/'))).to.equal(true);
      expect(calls.some((url) => url.includes('/dw/data/'))).to.equal(false);
    });

    it('lists the same versions and their cartridges over WebDAV', async () => {
      const request = await client('marketstreet-catalog');
      const listing = await (await request(`${WEBDAV}/Cartridges`, {method: 'PROPFIND', headers: {depth: '1'}})).text();
      expect(listing.match(/<displayname>[^<]+/g)).to.deep.equal([
        '<displayname>Cartridges',
        '<displayname>version1',
        '<displayname>version2',
        '<displayname>.version',
      ]);
      const versionFile = await (await request(`${WEBDAV}/Cartridges/.version`)).text();
      expect(
        parseCodeVersionFile(versionFile)?.map(({id, active, rollback}) => ({id, active, rollback})),
      ).to.deep.equal([
        {id: 'version1', active: true, rollback: false},
        {id: 'version2', active: false, rollback: true},
      ]);
      const home = await request(`${WEBDAV}/Cartridges/version1/app_custom/cartridge/controllers/Home.js`, {
        headers: {range: 'bytes=0-3999'},
      });
      expect(home.status).to.equal(206);
      expect(await home.text()).to.include('showHolidayBanner');
      expect((await request(`${WEBDAV}/Cartridges/version2/app_custom`, {method: 'PROPFIND'})).status).to.equal(404);
    });

    it('does not answer OCAPI', async () => {
      const request = await client('marketstreet-catalog');
      const response = await request(`https://${MOCK_HOSTNAME}/s/-/dw/data/v24_5/code_versions`);
      expect(response.status).to.equal(404);
      expect(stderr.calledWithMatch(/OCAPI is not mocked/)).to.equal(true);
    });
  });

  describe('scenarios', () => {
    // Scenarios are built from recordings of real tenants and committed to a public repository.
    it('contain no instance hostnames or other organizations', () => {
      for (const file of readdirSync(scenariosDir).filter((name) => name.endsWith('.json'))) {
        const text = readFileSync(path.join(scenariosDir, file), 'utf8');
        expect(text, file).not.to.match(/\.demandware\.net|\.my\.cc\.salesforce\.com/);
        const organizations = new Set(text.match(/f_ecom_[a-z0-9_]+/g) ?? []);
        expect([...organizations], file).to.satisfy((ids: string[]) => ids.every((id) => id === MOCK_ORGANIZATION_ID));
      }
    });
  });
});
