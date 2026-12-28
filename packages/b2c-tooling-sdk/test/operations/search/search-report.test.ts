/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {buildSearchReport} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

const hit = (productId: string, productName: string, price: number) => ({productId, productName, price});

function capture(searchMode: 'lexical' | 'semantic', results: unknown[], request: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    capturedAt: '2026-12-01T10:00:00.000Z',
    request: {siteId: 'TestSite', limit: 24, searchMode, ...request},
    results,
  };
}

describe('operations/search/search-report', () => {
  let dir: string;
  const write = (name: string, value: unknown) =>
    fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-search-report-'));
  });

  afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
  });

  it('compares each pair, puts the default order first, and adds the analysis findings', () => {
    write(
      'scapi-lexical.json',
      capture('lexical', [
        {query: 'red dress', total: 2, hits: [hit('1', 'Red Dress', 50), hit('2', 'Long Dress', 80)]},
        {query: 'gift for a runner', total: 3, hits: [hit('5', 'Shoe', 90)]},
      ]),
    );
    write(
      'scapi-semantic.json',
      capture('semantic', [
        {query: 'red dress', total: 2, effectiveSearchMode: 'semantic', hits: [hit('1', 'Red Dress', 50)]},
        {query: 'gift for a runner', total: 0, effectiveSearchMode: 'semantic', hits: []},
      ]),
    );
    const sortLabels = {sortingOptions: ['price-asc'], sortingOptionLabels: {'price-asc': 'Price: Low to High'}};
    write(
      'scapi-lexical-price-asc.json',
      capture(
        'lexical',
        [{query: 'red dress', total: 2, ...sortLabels, hits: [hit('1', 'A', 10), hit('2', 'B', 20)]}],
        {
          sort: 'price-asc',
        },
      ),
    );
    write(
      'scapi-semantic-price-asc.json',
      capture(
        'semantic',
        [{query: 'red dress', total: 2, ...sortLabels, hits: [hit('1', 'A', 30), hit('2', 'B', 20)]}],
        {
          sort: 'price-asc',
        },
      ),
    );
    write('analysis.json', {findings: [{code: 'zero-results', message: 'Semantic found nothing', queries: ['gift']}]});
    write('scapi-lexical-only.json', capture('lexical', []));

    const r = buildSearchReport(dir, {now: new Date('2026-12-02T08:30:00Z')});
    expect(r.searches).to.equal(2);
    expect(r.checks).to.equal(2);
    expect(r.files).to.deep.equal([
      'scapi-lexical.json',
      'scapi-semantic.json',
      'analysis.json',
      'scapi-lexical-price-asc.json',
      'scapi-semantic-price-asc.json',
    ]);
    expect(r.html).to.match(/^<!doctype html>/i);
    expect(r.html).to.include('<title>TestSite: Agentic Commerce Search vs native search</title>');
    expect(r.html).to.include('<b>1 of the top 1</b> products are the same');
    expect(r.html).to.include('<b>ACS found nothing</b>; native search found products.');
    expect(r.html).to.include('Price order correct on 1 of 1 search');
    expect(r.html).to.include('Price order correct on 0 of 1 search');
    expect(r.html).to.include('<code>zero-results</code> Semantic found nothing');
    expect(r.html).to.include('Generated 2026-12-02 08:30 UTC from scapi-lexical.json');
  });

  it('takes the title and the exclude pattern, and escapes the text', () => {
    write('scapi-lexical.json', capture('lexical', [{query: '<b>x</b>', total: 0, hits: []}]));
    write('scapi-semantic.json', capture('semantic', [{query: '<b>x</b>', total: 0, hits: []}]));
    write('scapi-lexical-24.json', capture('lexical', [{query: 'y', total: 0, hits: []}]));
    write('scapi-semantic-24.json', capture('semantic', [{query: 'y', total: 0, hits: []}]));
    const r = buildSearchReport(dir, {exclude: '^-24', title: 'A & B'});
    expect(r.checks).to.equal(1);
    expect(r.html).to.include('<title>A &amp; B</title>');
    expect(r.html).to.include('&lt;b&gt;x&lt;/b&gt;');
    expect(r.html).to.include('Neither engine found anything.');
  });

  it('rejects a folder without a pair', () => {
    write('scapi-lexical.json', capture('lexical', []));
    write('scapi-semantic-x.json', capture('semantic', []));
    expect(() => buildSearchReport(dir)).to.throw('No scapi-lexical*.json + scapi-semantic*.json pairs in');
  });
});
