/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  GUIDANCE_ADDITIONS,
  runActivationChecks,
} from '../../../src/operations/agentic-search-readiness/activation-checks.js';
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createParsingResult,
  createPricebook,
  createProduct,
  createSite,
  type CheckResult,
  type Pricebook,
  type Product,
} from '../../../src/operations/agentic-search-readiness/model.js';

const AT = new Date(Date.UTC(2026, 10, 17, 12));

type Windows = Record<string, string>;

/** A product with a catalog, online flag and activation windows keyed by site. */
function product(
  options: {
    productId?: string;
    online?: Windows;
    start?: Windows;
    end?: Windows;
    variants?: string[];
    variationGroups?: string[];
    clearedFields?: string[];
  } = {},
): Product {
  return createProduct({
    productId: options.productId ?? 'P',
    source: 'catalog.xml',
    catalogId: 'store',
    online: new Map(Object.entries(options.online ?? {default: 'true'})),
    onlineFrom: new Map(Object.entries(options.start ?? {})),
    onlineTo: new Map(Object.entries(options.end ?? {})),
    variants: options.variants ?? [],
    variationGroups: options.variationGroups ?? [],
    clearedFields: new Set(options.clearedFields ?? []),
  });
}

function book(pricebookId: string, source: string, options: Partial<Pricebook> = {}): Pricebook {
  return createPricebook({pricebookId, source, ...options});
}

function assess(
  products: Product[] = [],
  options: {books?: Pricebook[]; pricebookIds?: string[]; startedAt?: Date; siteId?: string} = {},
): Record<string, CheckResult> {
  const data = createDataset({
    catalogs: [createCatalog({catalogId: 'store', source: 'catalog.xml', products})],
    pricebooks: options.books ?? [],
    sites: [
      createSite({
        siteId: 'US',
        source: 'sites/US/preferences.xml',
        catalogId: 'store',
        pricebookIds: options.pricebookIds ?? [],
      }),
    ],
  });
  const prepared = prepareDataset(createParsingResult({dataset: data}), {
    siteId: options.siteId ?? 'US',
    catalogIds: ['store'],
  });
  return Object.fromEntries(
    runActivationChecks(prepared, {startedAt: options.startedAt ?? AT}).map((check) => [check.errorCode, check]),
  );
}

describe('search-readiness activation checks', () => {
  it('uses definition descriptions for failed and review results', () => {
    const results = assess(
      [
        product({productId: 'malformed', start: {default: 'bad'}}),
        product({
          productId: 'inverted',
          start: {default: '2027-01-01T00:00:00Z'},
          end: {default: '2026-01-01T00:00:00Z'},
        }),
        product({productId: 'future', start: {default: '2027-01-01T00:00:00Z'}}),
      ],
      {
        books: [
          book('malformed', 'prices.xml', {online: 'invalid', onlineFrom: 'bad'}),
          book('inverted', 'prices.xml', {onlineFrom: '2027-01-01T00:00:00Z', onlineTo: '2026-01-01T00:00:00Z'}),
        ],
      },
    );
    for (const [key, result] of Object.entries(results)) {
      expect(result.status, key).to.equal(key === 'activation_timing_excluded' ? 'review' : 'failed');
      expect(result.description, key).to.equal(result.definition.description);
      expect(result.toJson().description, key).to.equal(result.definition.description);
    }
  });

  it('returns six stable unassessed checks for an empty dataset', () => {
    const result = runActivationChecks(createDataset(), {startedAt: new Date(Date.UTC(2026, 10, 17))});
    expect(result).to.have.length(6);
    expect(new Set(result.map((check) => check.errorCode)).size).to.equal(6);
    expect(result.every((check) => check.status === 'not_assessed')).to.equal(true);
    expect(new Set(GUIDANCE_ADDITIONS.keys())).to.deep.equal(new Set(result.map((check) => check.errorCode)));
  });

  it('passes a product window that spans the confirmed assessment time', () => {
    const result = assess([
      product({start: {default: '2026-01-01T00:00:00Z'}, end: {default: '2027-01-01T00:00:00Z'}}),
    ]);
    for (const key of ['activation_date_invalid', 'activation_order_invalid', 'activation_timing_excluded']) {
      expect(result[key].status, key).to.equal('passed');
    }
  });

  it('accepts open-ended and explicitly cleared product dates', () => {
    const result = assess([
      product({
        start: {default: '2027-01-01T00:00:00Z', US: ''},
        end: {default: ''},
        clearedFields: ['online_from:US', 'online_to:default'],
      }),
    ]);
    expect(result['activation_date_invalid'].status).to.equal('passed');
    expect(result['activation_order_invalid'].status).to.equal('passed');
    expect(result['activation_timing_excluded'].status).to.equal('passed');
  });

  it('separates malformed product dates from schedule review', () => {
    const result = assess([product({start: {default: 'not a date'}})]);
    expect(result['activation_date_invalid'].status).to.equal('failed');
    expect(JSON.stringify(result['activation_date_invalid'].findings)).to.contain('P');
    expect(result['activation_timing_excluded'].status).to.equal('not_assessed');
  });

  it('validates explicit dates on a group-only master', () => {
    const master = product({productId: 'master', variationGroups: ['group'], start: {default: 'bad'}});
    const result = assess([master, product({productId: 'group'})]);
    expect(result['activation_date_invalid'].status).to.equal('failed');
    expect(JSON.stringify(result['activation_date_invalid'].findings)).to.contain('master');
  });

  it('reviews an explicit future schedule on a group-only master', () => {
    const master = product({productId: 'master', variationGroups: ['group'], start: {default: '2027-01-01T00:00:00Z'}});
    const result = assess([master, product({productId: 'group'})]);
    expect(result['activation_timing_excluded'].status).to.equal('review');
    expect(JSON.stringify(result['activation_timing_excluded'].findings)).to.contain('master');
  });

  it('treats an empty date without a nil marker as malformed and a nil clear as valid', () => {
    const invalid = assess([product({start: {default: ''}})]);
    expect(invalid['activation_date_invalid'].status).to.equal('failed');
    const cleared = assess([product({start: {default: ''}, clearedFields: ['online_from:default']})]);
    expect(cleared['activation_date_invalid'].status).to.equal('passed');
    expect(cleared['activation_timing_excluded'].status).to.equal('passed');
  });

  it('leaves a huge year unassessed instead of crashing', () => {
    const result = assess([product({start: {default: `${'9'.repeat(5000)}-01-01T00:00:00Z`}})]);
    expect(result['activation_date_invalid'].status).to.equal('not_assessed');
    expect(result['activation_timing_excluded'].status).to.equal('not_assessed');
  });

  it('does not accept a date without a time as an XSD date time', () => {
    const result = assess([product({start: {default: '2026-11-17'}})]);
    expect(result['activation_date_invalid'].status).to.equal('failed');
  });

  // Deviation: the reference runs this with a start time that has no time zone, which leaves the timing
  // check unassessed; a JavaScript Date is always aware, so only the order result is asserted.
  it('flags an inverted product window without needing the current time', () => {
    const result = assess([
      product({start: {default: '2027-01-01T00:00:00Z'}, end: {default: '2026-01-01T00:00:00Z'}}),
    ]);
    expect(result['activation_order_invalid'].status).to.equal('failed');
  });

  it('reviews future and expired online products without calling them defects', () => {
    const result = assess([
      product({productId: 'future', start: {default: '2027-01-01T00:00:00Z'}}),
      product({productId: 'expired', end: {default: '2026-01-01T00:00:00Z'}}),
    ]);
    const check = result['activation_timing_excluded'];
    expect(check.status).to.equal('review');
    expect(check.findings[0].count).to.equal(2);
    expect(check.description).to.contain('intentional');
    expect(result['activation_date_invalid'].status).to.equal('passed');
  });

  it('does not treat an intentionally offline product as a timing issue', () => {
    const result = assess([product({online: {default: 'false'}, start: {default: '2027-01-01T00:00:00Z'}})]);
    expect(result['activation_timing_excluded'].status).to.equal('not_applicable');
    expect(result['activation_timing_excluded'].findings).to.deep.equal([]);
  });

  it('compares time zone offsets as instants', () => {
    const result = assess([
      product({start: {US: '2026-11-17T17:30:00+05:30'}, end: {US: '2026-11-17T08:00:00-04:00'}}),
    ]);
    expect(result['activation_order_invalid'].status).to.equal('passed');
    expect(result['activation_timing_excluded'].status).to.equal('passed');
  });

  it('writes the exported offset of a schedule that excludes the assessment time', () => {
    const result = assess([product({start: {US: '2026-11-17T17:30:00.5+05:30'}})], {
      startedAt: new Date(Date.UTC(2026, 10, 17, 11)),
    });
    expect(result['activation_timing_excluded'].findings[0].examples).to.deep.equal([
      'P: online-from 2026-11-17T17:30:00.500000+05:30 excludes assessment time 2026-11-17T11:00:00+00:00',
    ]);
  });

  it('does not call a naive XSD date time malformed but cannot place it in time', () => {
    const result = assess([product({start: {default: '2026-01-01T00:00:00'}, end: {default: '2027-01-01T00:00:00'}})]);
    expect(result['activation_date_invalid'].status).to.equal('passed');
    expect(result['activation_order_invalid'].status).to.equal('not_assessed');
    expect(result['activation_timing_excluded'].status).to.equal('not_assessed');
  });

  it('excludes the schedule of an unrelated site when the selected site overrides it', () => {
    const result = assess([
      product({start: {default: '2027-01-01T00:00:00Z', US: '2026-01-01T00:00:00Z', CA: 'malformed'}}),
    ]);
    expect(result['activation_date_invalid'].status).to.equal('passed');
    expect(result['activation_timing_excluded'].status).to.equal('passed');
  });

  it('cannot select a site-specific window without a site', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'store',
          source: 'catalog.xml',
          products: [product({start: {US: '2027-01-01T00:00:00Z'}})],
        }),
      ],
    });
    const result = Object.fromEntries(
      runActivationChecks(data, {startedAt: AT}).map((check) => [check.errorCode, check]),
    );
    expect(result['activation_date_invalid'].status).to.equal('not_assessed');
    expect(result['activation_timing_excluded'].status).to.equal('not_assessed');
  });

  it('does not choose between conflicting same-scope windows by file order', () => {
    const result = assess([
      product({start: {default: '2027-01-01T00:00:00Z'}}),
      product({start: {default: '2026-01-01T00:00:00Z'}}),
    ]);
    expect(result['activation_timing_excluded'].status).to.equal('not_assessed');
    expect(result['activation_timing_excluded'].findings).to.deep.equal([]);
  });

  it('does not assume inherited dates are unbounded', () => {
    const master = product({productId: 'master', start: {default: '2027-01-01T00:00:00Z'}, variants: ['variant']});
    const result = assess([master, product({productId: 'variant'})]);
    const check = result['activation_timing_excluded'];
    expect(check.missingInputs.join(' ')).to.contain('inherited');
    expect(
      check.findings.flatMap((finding) => finding.examples).every((example) => !example.includes('variant:')),
    ).to.equal(true);
  });

  it('inspects every supplied pricebook without choosing a primary one', () => {
    const primary = book('sale', 'sale.xml', {parentId: 'base', online: 'true'});
    const parent = book('base', 'base.xml', {online: 'true'});
    const unrelated = book('other', 'other.xml', {online: 'bad', onlineFrom: 'bad'});
    const result = assess([], {books: [primary, parent, unrelated], pricebookIds: ['sale']});
    for (const key of ['flag', 'date']) {
      const check = result[`price_activation_${key}_invalid`];
      expect(check.status, key).to.equal('failed');
      expect(JSON.stringify(check.findings), key).to.contain('other');
    }
    expect(Object.keys(result).filter((key) => key.startsWith('price_activation_'))).to.have.length(3);
  });

  it('accepts offline pricebooks that have valid boolean flags', () => {
    const primary = book('sale', 'sale.xml', {parentId: 'base', online: 'true'});
    const parent = book('base', 'base.xml', {online: 'false'});
    const result = assess([], {books: [primary, parent], pricebookIds: ['sale']});
    expect(result['price_activation_flag_invalid'].status).to.equal('passed');
    expect(result['price_activation_flag_invalid'].affectedScope!.assessedCount).to.equal(2);
  });

  it('does not assume an unknown pricebook flag is online', () => {
    const result = assess([], {books: [book('base', 'base.xml')], pricebookIds: ['base']});
    expect(result['price_activation_flag_invalid'].status).to.equal('not_applicable');
  });

  it('flags a malformed pricebook flag, a malformed date and an inverted window', () => {
    const books = [
      book('base', 'base.xml', {parentId: 'parent', online: 'yes', onlineFrom: 'bad'}),
      book('parent', 'parent.xml', {
        online: 'true',
        onlineFrom: '2027-01-01T00:00:00Z',
        onlineTo: '2026-01-01T00:00:00Z',
      }),
    ];
    const result = assess([], {books, pricebookIds: ['base']});
    for (const key of ['flag', 'date', 'order']) {
      const check = result[`price_activation_${key}_invalid`];
      expect(check.status, key).to.equal('failed');
      expect(check.findings[0].count, key).to.equal(1);
      expect(check.affectedScope!.affectedCount, key).to.equal(1);
    }
    expect(result['price_activation_order_invalid'].missingInputs.length).to.be.greaterThan(0);
  });

  it('validates explicit pricebook activation even when the parent is missing', () => {
    const result = assess([], {
      books: [
        book('sale', 'sale.xml', {
          parentId: 'omitted',
          online: 'true',
          onlineFrom: '2026-01-01T00:00:00Z',
          onlineTo: '2027-01-01T00:00:00Z',
        }),
      ],
    });
    for (const key of ['flag', 'date', 'order']) {
      expect(result[`price_activation_${key}_invalid`].status, key).to.equal('passed');
    }
  });

  it('does not treat future and expired pricebooks as structural defects', () => {
    const primary = book('sale', 'sale.xml', {parentId: 'base', online: 'true', onlineFrom: '2027-01-01T00:00:00Z'});
    const parent = book('base', 'base.xml', {online: 'true', onlineTo: '2026-01-01T00:00:00Z'});
    const result = assess([], {books: [primary, parent], pricebookIds: ['sale']});
    expect(result['price_activation_date_invalid'].status).to.equal('passed');
    expect(result['price_activation_order_invalid'].status).to.equal('not_applicable');
  });

  it('keeps pricebook naive dates and unsupported precision as gaps', () => {
    let result = assess([], {
      books: [book('naive', 'naive.xml', {onlineFrom: '2027-01-01T00:00:00', onlineTo: '2026-01-01T00:00:00'})],
    });
    expect(result['price_activation_date_invalid'].status).to.equal('passed');
    expect(result['price_activation_order_invalid'].status).to.equal('not_assessed');
    result = assess([], {books: [book('precise', 'precise.xml', {onlineFrom: '2026-01-01T00:00:00.1234567Z'})]});
    expect(result['price_activation_date_invalid'].status).to.equal('not_assessed');
  });

  it('validates distinct pricebook snapshots without choosing precedence', () => {
    const result = assess([], {
      books: [book('same', 'one.xml', {online: 'true'}), book('same', 'two.xml', {online: 'bad'})],
    });
    const check = result['price_activation_flag_invalid'];
    expect(check.status).to.equal('failed');
    expect(check.affectedScope!.assessedCount).to.equal(2);
    expect(JSON.stringify(check.findings)).to.contain('two.xml');
  });

  it('supports XSD midnight and does not treat unusual precision as a defect', () => {
    const result = assess([product({start: {default: '2026-11-16T24:00:00Z'}})]);
    expect(result['activation_date_invalid'].status).to.equal('passed');
    expect(result['activation_timing_excluded'].status).to.equal('passed');
    const fine = assess([product({start: {default: '2026-11-16T00:00:00.1234567Z'}})]);
    expect(fine['activation_date_invalid'].status).to.equal('not_assessed');
  });
});
