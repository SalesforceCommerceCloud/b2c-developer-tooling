/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {runPricebookChecks} from '../../../src/operations/agentic-search-readiness/inventory-checks.js';
import {
  createCatalog,
  createDataset,
  createPricebook,
  createProduct,
  createSite,
  type CheckResult,
  type Pricebook,
  type PricebookEntry,
} from '../../../src/operations/agentic-search-readiness/model.js';

const NOW = new Date(Date.UTC(2026, 10, 17));

/** A price entry as exported, with the attributes the loader always supplies. */
function entry(fields: Record<string, string | undefined>): PricebookEntry {
  return {source: '', online_from: '', online_to: '', price_kind: 'amount', quantity: '', product_id: '', ...fields};
}

/** A pricebook whose entries are given in their short form. */
function book(
  pricebookId: string,
  source: string,
  options: Partial<Omit<Pricebook, 'entries'>> & {entries?: Array<Record<string, string | undefined>>} = {},
): Pricebook {
  return createPricebook({pricebookId, source, ...options, entries: (options.entries ?? []).map(entry)});
}

function coverage(
  books: Pricebook[],
  options: {
    startedAt?: Date;
    catalogs?: ReturnType<typeof createCatalog>[];
    sites?: ReturnType<typeof createSite>[];
  } = {},
): CheckResult {
  const dataset = createDataset({pricebooks: books, catalogs: options.catalogs ?? [], sites: options.sites ?? []});
  return runPricebookChecks(dataset, {startedAt: options.startedAt ?? NOW}).find(
    (check) => check.errorCode === 'price_base_qty_one_missing',
  )!;
}

describe('search-readiness price entry coverage', () => {
  it('uses exported chain products as the population, not catalog or site assignment', () => {
    const books = [
      book('usd', 'usd.xml', {
        currency: 'USD',
        entries: [
          {product_id: 'priced', quantity: '1', amount: '0'},
          {product_id: 'tier-only', quantity: '2', amount: '5'},
        ],
      }),
    ];
    const check = coverage(books, {
      catalogs: [
        createCatalog({
          catalogId: 'catalog',
          source: 'catalog.xml',
          products: [createProduct({productId: 'catalog-only', source: 'catalog.xml'})],
        }),
      ],
      sites: [createSite({siteId: 'site', source: 'site.xml', pricebookIds: ['unrelated', 'other']})],
    });
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal([
      'usd/tier-only: no current quantity-one numeric amount in the supplied chain',
    ]);
    expect(check.missingInputs).to.deep.equal([]);
    expect(check.affectedScope!.unit).to.equal('price_product_ids');
    expect(check.affectedScope!.assessedCount).to.equal(2);
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.affectedScope!.percentage).to.equal(50);
    expect(check.affectedEntities.map((entity) => [entity.productId, entity.source])).to.deep.equal([
      ['tier-only', 'usd.xml'],
    ]);
  });

  it('inherits per book chain, not across unrelated books', () => {
    const check = coverage([
      book('sale', 'sale.xml', {
        currency: 'USD',
        parentId: 'base',
        entries: [{product_id: 'p', quantity: '2', amount: '2'}],
      }),
      book('base', 'base.xml', {
        currency: 'USD',
        entries: [
          {product_id: 'p', quantity: '1.0', amount: '0'},
          {product_id: 'inherited', quantity: '1E0', amount: '3'},
        ],
      }),
      book('other', 'other.xml', {currency: 'EUR', entries: [{product_id: 'p', quantity: '3', amount: '4'}]}),
    ]);
    expect(check.status).to.equal('failed');
    expect(check.findings[0].count).to.equal(1);
    expect(check.findings[0].examples[0].startsWith('other/p:')).to.equal(true);
    expect(check.affectedScope!.assessedCount).to.equal(5);
  });

  it('judges current windows by run time and accepts zero and inclusive bounds', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{amount: '0'}, 'passed'],
      [{online_from: '2026-11-17T00:00:00Z'}, 'passed'],
      [{online_to: '2026-11-17T00:00:00Z'}, 'passed'],
      [{online_from: '2026-11-18T00:00:00Z'}, 'failed'],
      [{online_to: '2026-11-16T00:00:00Z'}, 'failed'],
      [{online_from: '2026-11-17T01:00:00+01:00'}, 'passed'],
      [{amount: 'NaN'}, 'failed'],
      [{amount: 'Infinity'}, 'failed'],
      [{amount: 'invalid'}, 'failed'],
    ];
    for (const [overrides, status] of cases) {
      const check = coverage([
        book('book', 'book.xml', {entries: [{product_id: 'p', quantity: '1', amount: '2', ...overrides}]}),
      ]);
      expect(check.status, JSON.stringify(overrides)).to.equal(status);
      expect(check.missingInputs).to.deep.equal([]);
      expect(check.affectedScope!.assessedCount).to.equal(1);
    }
  });

  it('treats unsupported entry semantics as gaps, not missing amounts', () => {
    const cases: Array<Record<string, string>> = [
      {price_kind: 'percentage', percentage: '10'},
      {price_kind: 'unknown'},
      {quantity: ''},
      {quantity: 'invalid'},
      {quantity: '0'},
      {quantity: '-1'},
      {quantity: 'NaN'},
      {quantity: 'Infinity'},
      {online_from: 'invalid'},
      {online_to: '2026-11-17T00:00:00'},
      {online_from: '2026-11-18T00:00:00Z', online_to: '2026-11-16T00:00:00Z'},
      {online_from: '2026-11-17 00:00:00+00:00'},
      {online_from: '2026-11-17T00:00:00+15:00'},
      {online_from: '2026-11-17T00:00:00.1234567Z'},
    ];
    for (const overrides of cases) {
      const label = JSON.stringify(overrides);
      const check = coverage([
        book('book', 'book.xml', {entries: [{product_id: 'p', quantity: '1', amount: '2', ...overrides}]}),
      ]);
      expect(check.status, label).to.equal('not_assessed');
      expect(check.findings, label).to.deep.equal([]);
      expect(check.missingInputs.length, label).to.be.greaterThan(0);
      const mixed = coverage([
        book('book', 'book.xml', {
          entries: [
            {product_id: 'p', quantity: '1', amount: '2', ...overrides},
            {product_id: 'known-missing', quantity: '2', amount: '2'},
          ],
        }),
      ]);
      expect(mixed.status, label).to.equal('failed');
      expect(mixed.findings[0].count, label).to.equal(1);
      expect(mixed.affectedScope!.assessedCount, label).to.equal(1);
      expect(mixed.affectedEntities[0].productId, label).to.equal('known-missing');
    }
  });

  it('does not prove missing amounts through missing, ambiguous or cyclic ancestors', () => {
    const chains: Pricebook[][] = [
      [book('sale', 'sale.xml', {parentId: 'missing'})],
      [book('sale', 'sale.xml', {parentId: 'base'}), book('base', 'base.xml'), book('base', 'duplicate.xml')],
      [book('sale', 'sale.xml', {parentId: 'base'}), book('base', 'base.xml', {parentId: 'sale'})],
      [book('sale', 'sale.xml'), book('sale', 'duplicate.xml')],
    ];
    for (const books of chains) {
      books[0].entries = [entry({product_id: 'p', quantity: '2', amount: '5'})];
      const check = coverage(books);
      expect(check.status).to.equal('not_assessed');
      expect(check.findings).to.deep.equal([]);
      expect(check.missingInputs.length).to.be.greaterThan(0);
    }
  });

  it('treats duplicate entry keys as ambiguous even when numeric tiers differ in spelling', () => {
    const check = coverage([
      book('book', 'book.xml', {
        entries: [
          {product_id: 'p', quantity: '2', amount: '2'},
          {product_id: 'p', quantity: '2.0', amount: '3'},
        ],
      }),
    ]);
    expect(check.status).to.equal('not_assessed');
    expect(check.findings).to.deep.equal([]);
    expect(check.missingInputs.length).to.be.greaterThan(0);
  });

  it('keeps known findings alongside unrelated chain and product gaps', () => {
    const check = coverage([
      book('known', 'known.xml', {
        entries: [
          {product_id: 'missing', quantity: '2', amount: '2'},
          {product_id: 'unknown', quantity: '', amount: '2'},
          {product_id: 'valid', quantity: '1', amount: '2'},
        ],
      }),
      book('incomplete', 'incomplete.xml', {
        parentId: 'omitted',
        entries: [{product_id: 'unproven', quantity: '2', amount: '2'}],
      }),
    ]);
    expect(check.status).to.equal('failed');
    expect(check.findings[0].count).to.equal(1);
    expect(check.affectedScope!.assessedCount).to.equal(2);
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.missingInputs.length).to.be.greaterThan(0);
    expect(check.affectedScope!.scopeNotes).to.deep.equal(check.missingInputs);
  });

  it('does not report a known pass with gaps as a clean pass', () => {
    const check = coverage([
      book('book', 'book.xml', {
        entries: [
          {product_id: 'valid', quantity: '1', amount: '0'},
          {product_id: 'unknown', quantity: '', amount: '2'},
        ],
      }),
    ]);
    expect(check.status).to.equal('not_assessed');
    expect(check.findings).to.deep.equal([]);
    expect(check.missingInputs.length).to.be.greaterThan(0);
  });

  it('ignores activation flags and book windows for entry presence', () => {
    const check = coverage([
      book('book', 'book.xml', {
        online: 'false',
        onlineFrom: '2027-01-01T00:00:00Z',
        onlineTo: 'invalid',
        entries: [{product_id: 'p', quantity: '1', amount: '0'}],
      }),
    ]);
    expect(check.status).to.equal('passed');
    expect(check.missingInputs).to.deep.equal([]);
  });

  it('passes an empty export population but leaves absent exports unassessed', () => {
    let check = coverage([book('empty', 'empty.xml')]);
    expect(check.status).to.equal('passed');
    expect(check.affectedScope!.assessedCount).to.equal(0);
    check = coverage([]);
    expect(check.status).to.equal('not_assessed');
    expect(check.missingInputs).to.deep.equal([
      "Download the relevant books and their parents using Business Manager's Price Books Export.",
    ]);
  });

  // Deviation: the reference also covers a run start without a time zone, which a JavaScript Date cannot
  // express; only the dated-entry assessment against an aware run time is covered here.
  it('assesses dated entries against the run time and leaves undated entries independent of it', () => {
    const books = [
      book('book', 'book.xml', {
        entries: [{product_id: 'p', quantity: '1', amount: '0', online_from: '2026-01-01T00:00:00Z'}],
      }),
    ];
    expect(coverage(books, {startedAt: new Date(Date.UTC(2025, 10, 17))}).status).to.equal('failed');
    expect(coverage(books).status).to.equal('passed');
    books[0].entries[0].online_from = '';
    expect(coverage(books, {startedAt: new Date(Date.UTC(2025, 10, 17))}).status).to.equal('passed');
  });
});
