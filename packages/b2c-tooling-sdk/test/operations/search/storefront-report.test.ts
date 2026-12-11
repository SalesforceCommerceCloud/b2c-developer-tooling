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

  it('rejects a folder without captures and a file that is not a capture', () => {
    expect(() => buildStorefrontReport(dir)).to.throw('No storefront-acs-*.json or scapi-*-24*.json captures in');
    write('storefront-acs-on.json', {kind: 'other'});
    expect(() => buildStorefrontReport(dir)).to.throw('storefront-acs-on.json is not a search capture');
    write('storefront-acs-on.json', capture('storefront', []));
    write('search-log-acs-on.json', {kind: 'other'});
    expect(() => buildStorefrontReport(dir)).to.throw('search-log-acs-on.json is not a search log');
  });
});
