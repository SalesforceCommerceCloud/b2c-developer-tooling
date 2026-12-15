/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {buildStorefrontReport} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

const hit = (productId: string, productName: string, price: number) => ({productId, productName, price});

function capture(source: 'scapi' | 'storefront', results: unknown[], extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    capturedAt: '2026-12-01T10:00:00.000Z',
    request: {source, limit: 24, ...(source === 'scapi' && {siteId: 'TestSite'}), ...extra},
    results,
  };
}

describe('operations/search/storefront-report', () => {
  let dir: string;
  const write = (name: string, value: unknown) =>
    fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sf-report-'));
  });

  afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
  });

  it('builds a phase 1 report and marks the missing columns as not captured yet', () => {
    write(
      'storefront-acs-on.json',
      capture('storefront', [
        {query: 'red dress', total: 2, hits: [hit('1', 'Red Dress', 50), hit('2', 'Long Dress', 80)]},
        {query: 'xqzv', total: 0, hits: []},
      ]),
    );
    write(
      'scapi-semantic-24.json',
      capture('scapi', [
        {query: 'red dress', total: 2, hits: [hit('1', 'Red Dress', 50), hit('3', 'Other Dress', 20)]},
        {query: 'xqzv', total: 0, hits: []},
      ]),
    );
    const r = buildStorefrontReport(dir, {now: new Date('2026-12-02T08:30:00Z')});
    expect(r.searches).to.equal(2);
    expect(r.orders).to.equal(1);
    expect(r.missing).to.deep.equal(['Storefront · ACS off', 'SCAPI · Native']);
    expect(r.files).to.deep.equal(['storefront-acs-on.json', 'scapi-semantic-24.json']);
    expect(r.html).to.match(/^<!doctype html>/i);
    expect(r.html).to.include('<title>TestSite storefront search: Agentic Commerce Search on vs off</title>');
    expect(r.html).to.include('Not captured yet');
    expect(r.html).to.include('red dress');
    expect(r.html).to.include('Generated 2026-12-02 08:30 UTC from storefront-acs-on.json, scapi-semantic-24.json.');
    const problems = r.problems.high + r.problems.medium + r.problems.info;
    expect(r.html).to.include(`<span class="pnum">${problems}</span>`);
  });

  it('leaves the SCAPI columns out with noApi, and takes the title and the API suffix', () => {
    write('storefront-acs-on.json', capture('storefront', [{query: 'dress', total: 1, hits: [hit('1', 'Dress', 5)]}]));
    write('storefront-acs-off.json', capture('storefront', [{query: 'dress', total: 1, hits: [hit('1', 'Dress', 5)]}]));
    write('scapi-semantic-48.json', capture('scapi', [{query: 'dress', total: 1, hits: [hit('1', 'Dress', 5)]}]));
    const storefrontOnly = buildStorefrontReport(dir, {noApi: true, title: 'My report', apiSuffix: '-48'});
    expect(storefrontOnly.missing).to.deep.equal([]);
    expect(storefrontOnly.files).to.deep.equal(['storefront-acs-on.json', 'storefront-acs-off.json']);
    expect(storefrontOnly.html).to.include('<title>My report</title>');
    expect(storefrontOnly.html).not.to.include('SCAPI · ACS</th>');
    const withApi = buildStorefrontReport(dir, {apiSuffix: '-48'});
    expect(withApi.files).to.include('scapi-semantic-48.json');
    expect(withApi.missing).to.deep.equal(['SCAPI · Native']);
  });

  it("shows SCAPI · ACS with the storefront's parameters where the matched capture has the search", () => {
    write(
      'storefront-acs-on.json',
      capture('storefront', [
        {query: 'jam', total: 3, hits: [hit('1', 'Jam', 5)]},
        {query: 'tea', total: 2, hits: [hit('2', 'Tea', 4)]},
      ]),
    );
    write(
      'scapi-semantic-24.json',
      capture('scapi', [
        {query: 'jam', total: 7, hits: [hit('1', 'Jam', 5)]},
        {query: 'tea', total: 9, hits: [hit('2', 'Tea', 4)]},
      ]),
    );
    write(
      'scapi-semantic-matched.json',
      capture('scapi', [{query: 'jam', total: 3, hits: [hit('1', 'Jam', 5)]}], {refine: ['c_isRecipe=false']}),
    );
    const {html} = buildStorefrontReport(dir);
    expect(html).to.include('3 results <span class="small muted"');
    expect(html).to.include('9 results</div>');
    expect(html).not.to.include('7 results');
    expect(html).to.include('for 1 search, marked “storefront parameters”');

    write('scapi-lexical-24.json', capture('scapi', [{query: 'tea', total: 5, hits: [hit('2', 'Tea', 4)]}]));
    write(
      'scapi-lexical-matched.json',
      capture('scapi', [{query: 'tea', total: 2, hits: [hit('2', 'Tea', 4)]}], {refine: ['c_isRecipe=false']}),
    );
    const withNative = buildStorefrontReport(dir).html;
    expect(withNative).not.to.include('5 results');
    expect(withNative).to.include('<b>SCAPI · Native</b> shows the capture sent with the storefront');
  });

  it('takes the engine from the page URL and hints at a SCAPI fallback on hover', () => {
    const page = (path: string) => (query: string) => ({
      query,
      total: 1,
      hits: [hit('1', 'Jam', 5)],
      finalUrl: `https://shop.example.com${path}${encodeURIComponent(query)}`,
    });
    write(
      'storefront-acs-on.json',
      capture('storefront', [...['jam', 'red jam'].map(page('/search?q=')), page('/search?cgid=teas&q=')('tea')]),
    );
    write('storefront-acs-off.json', capture('storefront', ['jam', 'red jam', 'tea'].map(page('/search?q='))));
    write(
      'scapi-semantic-24.json',
      capture('scapi', [
        {query: 'jam', total: 1, hits: [hit('1', 'Jam', 5)], effectiveSearchMode: 'lexical'},
        {query: 'red jam', total: 1, hits: [hit('1', 'Jam', 5)], effectiveSearchMode: 'semantic'},
        {query: 'tea', total: 1, hits: [hit('1', 'Jam', 5)], effectiveSearchMode: 'semantic'},
      ]),
    );
    const {html} = buildStorefrontReport(dir);
    expect(html.match(/<span class="eng acs">Semantic<\/span>/g)).to.have.length(2);
    expect(html).to.include('<span class="eng native">Lexical</span>');
    expect(html).to.include('The page URL has category ID teas (cgid)');
    expect(html.match(/Hint: SCAPI · ACS fell back to native search/g)).to.have.length(1);
    expect(html).not.to.include('with ACS off</span>');
  });

  it('rejects a folder without captures and a file that is not a capture', () => {
    expect(() => buildStorefrontReport(dir)).to.throw('No storefront-acs-*.json or scapi-*-24*.json captures in');
    write('storefront-acs-on.json', {kind: 'other'});
    expect(() => buildStorefrontReport(dir)).to.throw('storefront-acs-on.json is not a search capture');
    write('storefront-acs-on.json', capture('storefront', []));
    write('search-log-acs-on.json', {kind: 'other'});
    expect(() => buildStorefrontReport(dir)).to.throw('search-log-acs-on.json is not a search log');
  });
});
