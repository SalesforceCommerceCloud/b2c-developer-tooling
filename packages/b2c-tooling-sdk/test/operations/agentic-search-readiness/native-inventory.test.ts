/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  runInventoryChecks,
  runPricebookChecks,
} from '../../../src/operations/agentic-search-readiness/inventory-checks.js';
import {
  createDataset,
  createInventory,
  createPricebook,
  createSite,
  type CheckResult,
  type Dataset,
  type Inventory,
  type Pricebook,
  type PricebookEntry,
} from '../../../src/operations/agentic-search-readiness/model.js';

const NOW = new Date(Date.UTC(2026, 10, 17));
const PRICE_BOOKS_EXPORT_NEEDED =
  "Download the relevant books and their parents using Business Manager's Price Books Export.";

/** A stock list whose records are given in their short form. */
function inventory(
  listId: string,
  source: string,
  defaultInstock = '',
  records: Array<Record<string, string>> = [],
): Inventory {
  return createInventory({
    listId,
    source,
    defaultInstock,
    records: records.map((record) => ({source: '', ...record}) as Inventory['records'][number]),
  });
}

/** A pricebook whose entries are given in their short form. */
function book(
  pricebookId: string,
  source: string,
  currency: string,
  parentId = '',
  entries: Array<Record<string, string>> = [],
): Pricebook {
  const full = entries.map(
    (entry): PricebookEntry => ({
      source: '',
      online_from: '',
      online_to: '',
      price_kind: 'amount',
      quantity: '',
      product_id: '',
      ...entry,
    }),
  );
  return createPricebook({pricebookId, source, currency, parentId, entries: full});
}

function byId(results: CheckResult[]): Record<string, CheckResult> {
  return Object.fromEntries(results.map((result) => [result.errorCode, result]));
}

function priceChecks(data: Dataset): Record<string, CheckResult> {
  return byId(runPricebookChecks(data, {startedAt: NOW}));
}

describe('search-readiness inventory and pricing', () => {
  it('keeps ten finding examples and the full count', () => {
    const records = Array.from({length: 25}, (_, index) => ({product_id: `p${index}`, allocation: 'invalid'}));
    const data = createDataset({inventories: [inventory('stock', 'stock.xml', '', records)]});
    const result = byId(runInventoryChecks(data))['invalid_quantity_type'];
    expect(result.findings[0].examples).to.have.length(10);
    expect(result.findings[0].count).to.equal(25);
    expect(result.toJson().findings[0].examples).to.have.length(10);
  });

  it('uses definition descriptions for failed inventory and price results', () => {
    const data = createDataset({
      inventories: [inventory('stock', 'stock.xml', '', [{product_id: ''}])],
      pricebooks: [book('prices', 'prices.xml', 'USD', '', [{product_id: '', quantity: '1', amount: 'invalid'}])],
    });
    const results = [...runInventoryChecks(data), ...runPricebookChecks(data, {startedAt: NOW})];
    for (const key of ['inventory_missing_id', 'price_record_invalid']) {
      const result = byId(results)[key];
      expect(result.status, key).to.equal('failed');
      expect(result.description, key).to.equal(result.definition.description);
      expect(result.toJson().description, key).to.equal(result.definition.description);
    }
  });

  it('treats equivalent numeric tiers as repeated price entries', () => {
    const data = createDataset({
      pricebooks: [
        book(
          'usd',
          'p.xml',
          'USD',
          '',
          ['1', '1.0', '1E0'].map((quantity) => ({product_id: 'p', quantity, amount: '2'})),
        ),
      ],
    });
    const check = priceChecks(data)['price_duplicate_entry'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.have.length(1);
    expect(check.findings[0].examples[0]).to.contain('3 repeated entries');
    expect(check.affectedScope!.affectedCount).to.equal(3);
  });

  it('prints the first spelling of a repeated numeric tier as an exact decimal', () => {
    const data = createDataset({
      pricebooks: [
        book(
          'usd',
          'p.xml',
          'USD',
          '',
          ['1.0', '1', '1E0'].map((quantity) => ({product_id: 'p', quantity, amount: '2'})),
        ),
      ],
    });
    expect(priceChecks(data)['price_duplicate_entry'].findings[0].examples).to.deep.equal([
      'usd: p quantity=1.0 (3 repeated entries)',
    ]);
  });

  it('does not repeat distinct tiers and date intervals', () => {
    const data = createDataset({
      pricebooks: [
        book('usd', 'p.xml', 'USD', '', [
          {product_id: 'p', quantity: '1', amount: '2'},
          {product_id: 'p', quantity: '2', amount: '3'},
          {product_id: 'p', quantity: '1.0', amount: '4', online_from: '2027-01-01T00:00:00Z'},
        ]),
      ],
    });
    expect(priceChecks(data)['price_duplicate_entry'].status).to.equal('passed');
  });

  it('does not let repeated pricebook IDs make the cycle check pass', () => {
    const data = createDataset({
      pricebooks: [
        book('a', 'a.xml', 'USD', 'b'),
        book('a', 'other-a.xml', 'USD', 'b'),
        book('b', 'b.xml', 'USD', 'a'),
      ],
    });
    const check = priceChecks(data)['price_parent_cycle'];
    expect(check.status).to.equal('not_assessed');
    expect(check.missingInputs.join(' ')).to.contain('a');
  });

  it('retains a known cycle alongside other ambiguous pricebooks', () => {
    const data = createDataset({
      pricebooks: [
        book('a', 'a.xml', 'USD', 'b'),
        book('b', 'b.xml', 'USD', 'a'),
        book('other', 'one.xml', 'USD'),
        book('other', 'two.xml', 'USD'),
      ],
    });
    const check = priceChecks(data)['price_parent_cycle'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal(['a → b → a', 'b → a → b']);
    expect(check.missingInputs.join(' ')).to.contain('other');
  });

  it('does not require ATS for native allocation and zero', () => {
    const data = createDataset({
      inventories: [
        inventory('online', 'stock.xml', 'false', [
          {product_id: 'p', allocation: '0', perpetual: 'false'},
          {product_id: 'q', ats: '-1', perpetual: 'true'},
        ]),
      ],
    });
    expect(byId(runInventoryChecks(data))['invalid_quantity_type'].status).to.equal('passed');
  });

  it('keeps inventory diagnostics independent of coverage', () => {
    const data = createDataset({
      inventories: [
        inventory('online', 'stock.xml', 'invalid', [
          {product_id: 'p', allocation: 'invalid', perpetual: 'invalid'},
          {product_id: 'p'},
          {product_id: ''},
        ]),
      ],
      sites: [createSite({siteId: 'US', source: 'site.xml', inventoryListId: 'wrong'})],
      selectedSiteId: 'US',
    });
    let checks = byId(runInventoryChecks(data));
    for (const key of [
      'inventory_duplicate_records',
      'inventory_missing_id',
      'invalid_quantity_type',
      'inventory_availability_invalid_bool',
    ]) {
      expect(checks[key].status, key).to.equal('failed');
      expect(checks[key].findings.length, key).to.be.greaterThan(0);
    }
    data.sites[0].inventoryListId = 'online';
    data.inventories = [inventory('online', 'stock.xml', 'false')];
    checks = byId(runInventoryChecks(data));
    expect(checks['inventory_empty_blackout'].status).to.equal('failed');
  });

  it('does not merge ambiguous inventory snapshots', () => {
    const data = createDataset({
      inventories: [inventory('online', 'a.xml'), inventory('online', 'b.xml')],
      sites: [createSite({siteId: 'US', source: 'site.xml', inventoryListId: 'online'})],
      selectedSiteId: 'US',
    });
    expect(byId(runInventoryChecks(data))['inventory_empty_blackout'].status).to.equal('not_assessed');
  });

  it('identifies the list when the blackout assessment has a missing or invalid stock default', () => {
    for (const defaultInstock of ['', 'unknown']) {
      const data = createDataset({
        inventories: [inventory('online', 'stock.xml', defaultInstock)],
        sites: [createSite({siteId: 'US', source: 'site.xml', inventoryListId: 'online'})],
        selectedSiteId: 'US',
      });
      const checks = byId(runInventoryChecks(data));
      expect(checks['inventory_availability_invalid_bool'].status).to.equal(defaultInstock ? 'failed' : 'passed');
      const blackout = checks['inventory_empty_blackout'];
      expect(blackout.status).to.equal('not_assessed');
      expect(blackout.findings).to.deep.equal([]);
      expect(blackout.missingInputs).to.deep.equal([
        "The supplied export for inventory list online has a missing or invalid Default In Stock value. Check the setting on the list's General tab in Business Manager, then provide a fresh export of that list.",
      ]);
    }
  });

  it('checks parent references against the supplied pricebooks', () => {
    const cases: Array<[Pricebook[], string, string[]]> = [
      [[], 'not_assessed', []],
      [[book('base', 'base.xml', 'USD')], 'passed', []],
      [[book('sale', 'sale.xml', 'USD', 'base'), book('base', 'base.xml', 'USD')], 'passed', []],
      [[book('sale', 'sale.xml', 'USD', 'missing')], 'failed', ['sale: parent missing']],
      [
        [book('sale', 'sale.xml', 'USD', 'base'), book('base', 'base.xml', 'USD', 'missing')],
        'failed',
        ['base: parent missing'],
      ],
    ];
    for (const [books, status, examples] of cases) {
      const check = priceChecks(createDataset({pricebooks: books}))['price_parent_missing'];
      expect(check.status).to.equal(status);
      expect(check.priority).to.equal('WARNING');
      expect(check.findings.flatMap((finding) => finding.examples)).to.deep.equal(examples);
      expect(check.missingInputs).to.deep.equal(books.length > 0 ? [] : [PRICE_BOOKS_EXPORT_NEEDED]);
    }
  });

  it('keeps price entry coverage independent of site selection', () => {
    for (const parent of ['', 'missing']) {
      for (const siteId of ['', 'US']) {
        const label = `parent=${parent} site=${siteId}`;
        const data = createDataset({
          pricebooks: [book('sale', 'sale.xml', 'USD', parent, [{product_id: 'p', quantity: '1', amount: '2'}])],
          sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['sale']})],
          selectedSiteId: siteId,
        });
        const check = priceChecks(data)['price_base_qty_one_missing'];
        expect(check.status, label).to.equal(parent ? 'not_assessed' : 'passed');
        expect(check.findings, label).to.deep.equal([]);
        expect(check.affectedScope!.assessedCount, label).to.equal(parent ? 0 : 1);
        expect(check.affectedEntities, label).to.deep.equal([]);
        expect(check.missingInputs.length > 0, label).to.equal(Boolean(parent));
      }
    }
  });

  it('keeps pricebook diagnostics independent of coverage', () => {
    const data = createDataset({
      pricebooks: [
        book('sale', 'sale.xml', 'invalid', 'base', [
          {product_id: 'p', quantity: '0', amount: 'NaN'},
          {product_id: 'p', quantity: '0', amount: 'NaN'},
        ]),
        book('base', 'base.xml', 'USD', 'sale'),
      ],
      sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['other']})],
      selectedSiteId: 'US',
    });
    const checks = priceChecks(data);
    for (const key of [
      'price_record_invalid',
      'price_tier_qty_invalid',
      'price_currency_invalid',
      'price_duplicate_entry',
      'price_parent_cycle',
    ]) {
      expect(checks[key].status, key).to.equal('failed');
      expect(checks[key].findings.length, key).to.be.greaterThan(0);
    }
    expect(checks['price_parent_missing'].status).to.equal('passed');
    expect(checks['price_base_qty_one_missing'].status).to.equal('not_assessed');
    expect(checks['price_base_qty_one_missing'].findings).to.deep.equal([]);
    expect(checks['price_base_qty_one_missing'].missingInputs.length).to.be.greaterThan(0);
  });

  it('requires exports, not business population inputs, for price coverage', () => {
    const checks = priceChecks(createDataset());
    expect(checks['price_parent_missing'].status).to.equal('not_assessed');
    expect(checks['price_parent_missing'].missingInputs).to.deep.equal([PRICE_BOOKS_EXPORT_NEEDED]);
    expect(checks['price_base_qty_one_missing'].status).to.equal('not_assessed');
    expect(checks['price_base_qty_one_missing'].missingInputs).to.deep.equal([PRICE_BOOKS_EXPORT_NEEDED]);
  });

  it('accepts a zero price in a supplied parent chain', () => {
    const data = createDataset({
      pricebooks: [
        book('sale', 'sale.xml', 'USD', 'base'),
        book('base', 'base.xml', 'USD', '', [{product_id: 'p', quantity: '1', amount: '0'}]),
      ],
      sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['sale']})],
      selectedSiteId: 'US',
    });
    const checks = priceChecks(data);
    expect(checks['price_record_invalid'].status).to.equal('passed');
    expect(checks['price_parent_missing'].status).to.equal('passed');
    expect(checks['price_base_qty_one_missing'].status).to.equal('passed');
    expect(checks['price_base_qty_one_missing'].findings).to.deep.equal([]);
    expect(checks['price_base_qty_one_missing'].affectedScope!.assessedCount).to.equal(2);
  });

  // Deviation: the reference also runs with a start time that has no time zone, which a JavaScript Date cannot
  // express; the dated-entry cases use aware run times only.
  it('does not show a missing parent or a future start date as clean coverage', () => {
    let data = createDataset({
      pricebooks: [book('sale', 'sale.xml', 'USD', 'missing')],
      sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['sale']})],
      selectedSiteId: 'US',
    });
    let checks = priceChecks(data);
    expect(checks['price_parent_missing'].status).to.equal('failed');
    expect(checks['price_base_qty_one_missing'].status).to.equal('not_assessed');
    expect(checks['price_base_qty_one_missing'].missingInputs.join(' ')).to.contain(
      'Unambiguous complete parent pricebook chain',
    );
    data = createDataset({
      pricebooks: [
        book('sale', 'sale.xml', 'USD', '', [
          {product_id: 'p', quantity: '1', amount: '2', online_from: '2026-01-01T00:00:00Z'},
        ]),
      ],
      sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['sale']})],
      selectedSiteId: 'US',
    });
    checks = byId(runPricebookChecks(data, {startedAt: new Date(Date.UTC(2025, 10, 12))}));
    expect(checks['price_base_qty_one_missing'].status).to.equal('failed');
    checks = byId(runPricebookChecks(data, {startedAt: new Date(Date.UTC(2026, 10, 12))}));
    expect(checks['price_base_qty_one_missing'].status).to.equal('passed');
    expect(checks['price_base_qty_one_missing'].missingInputs).to.deep.equal([]);
  });

  it('does not pass non-finite prices and quantities', () => {
    const data = createDataset({
      pricebooks: [book('usd', 'p.xml', 'USD', '', [{product_id: 'p', quantity: '0', amount: 'NaN'}])],
    });
    const checks = priceChecks(data);
    expect(checks['price_record_invalid'].status).to.equal('failed');
    expect(checks['price_tier_qty_invalid'].status).to.equal('failed');
  });

  it('does not treat percentage prices and omitted native quantity as malformed', () => {
    const data = createDataset({
      pricebooks: [
        book('discount', 'p.xml', 'USD', '', [
          {product_id: 'p', price_kind: 'percentage', percentage: '10', quantity: ''},
        ]),
      ],
      sites: [createSite({siteId: 'US', source: 'site.xml', pricebookIds: ['discount']})],
      selectedSiteId: 'US',
    });
    const checks = priceChecks(data);
    expect(checks['price_record_invalid'].status).to.equal('passed');
    expect(checks['price_tier_qty_invalid'].status).to.equal('not_assessed');
    expect(checks['price_base_qty_one_missing'].status).to.equal('not_assessed');
    const missing = checks['price_base_qty_one_missing'].missingInputs.join(' ');
    expect(missing).to.contain('Percentage-based price derivation is not evaluated by this base-record check');
    expect(missing).to.contain('Confirm omitted native quantity semantics before unit-tier coverage');
  });

  it('does not assess an unknown native price representation', () => {
    const data = createDataset({
      pricebooks: [book('p', 'p.xml', 'USD', '', [{product_id: 'p', price_kind: 'unknown', quantity: '1'}])],
    });
    expect(priceChecks(data)['price_record_invalid'].status).to.equal('not_assessed');
  });

  it('leaves absent populations unassessed rather than inapplicable', () => {
    const price = priceChecks(createDataset());
    expect(price['price_base_qty_one_missing'].status).to.equal('not_assessed');
    expect(price['price_base_qty_one_missing'].missingInputs.length).to.be.greaterThan(0);
    expect(price['price_base_qty_one_missing'].findings).to.deep.equal([]);
    expect(price['price_base_qty_one_missing'].affectedScope).to.equal(null);
    expect(price['price_base_qty_one_missing'].affectedEntities).to.deep.equal([]);
  });
});
