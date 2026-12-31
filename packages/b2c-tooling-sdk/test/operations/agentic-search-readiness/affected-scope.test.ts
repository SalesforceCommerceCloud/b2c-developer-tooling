/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {
  runInventoryChecks,
  runPricebookChecks,
} from '../../../src/operations/agentic-search-readiness/inventory-checks.js';
import {
  CheckResult,
  createCatalog,
  createDataset,
  createFinding,
  createInventory,
  createPricebook,
  type CheckDefinition,
  type InventoryRecord,
  type PricebookEntry,
  type Product,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {ScopeMetrics} from '../../../src/operations/agentic-search-readiness/scope-metrics.js';
import {buildProduct, type ProductInit} from './catalog-test-helper.js';

function product(productId: string, init: ProductInit = {}): Product {
  return buildProduct(productId, 'catalog.xml', 'master', {productType: 'standard', ...init});
}

const DEFINITION: CheckDefinition = {
  group: 'product_information',
  title: 'test',
  description: 'test',
  recommendation: 'test',
  errorCode: 'test_code',
  steps: ['step'],
  reviewPolicy: {importance: 'Low', potentialImpact: 'impact', actionKind: 'check_in_bm'},
  blocking: false,
};

describe('search-readiness affected scope', () => {
  it('rounds affected percentages to two decimal places with ties up', () => {
    const metrics = new ScopeMetrics();
    for (let index = 0; index < 800; index++) metrics.inspect(`p${index}`);
    metrics.flag('p0');
    expect(metrics.summary(1).percentage).to.equal(0.13);
  });

  it('does not report an unknown exclusion population as zero', () => {
    const metrics = new ScopeMetrics();
    metrics.flag('p1');
    expect(metrics.summary(1).excludedCount).to.equal(null);
    const known = new ScopeMetrics({excluded: new Set(['p2'])});
    known.flag('p1');
    expect(known.summary(1).excludedCount).to.equal(1);
  });

  it('publishes source counts for missing names without claiming locale coverage', () => {
    const products = Array.from({length: 25}, (_, index) => product(`p${String(index).padStart(2, '0')}`));
    const data = createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]});
    const check = runCatalogChecks(data).find((result) => result.errorCode === 'product_name_missing')!;
    expect(check.status).to.equal('failed');
    expect(check.findings[0].count).to.equal(25);
    expect(check.affectedEntities).to.have.length(25);
    const scope = check.toJson().affected_scope;
    expect(scope.affected_count).to.equal(25);
    expect(scope.assessed_count).to.equal(25);
    expect(scope.unit).to.equal('source_product_definitions');
    expect(scope.locales).to.deep.equal([]);
  });

  it('deduplicates description cells by product and keeps a meaningful denominator', () => {
    const products = [
      product('p', {
        names: {default: 'Hat', fr: 'Chapeau'},
        shortDescriptions: {default: 'Hat', fr: 'Chapeau'},
      }),
      product('q', {names: {default: 'Shoe'}, shortDescriptions: {default: 'Leather shoe'}}),
      product('not-compared', {shortDescriptions: {default: 'No same-locale name'}}),
    ];
    const checks = runCatalogChecks(
      createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]}),
    );
    const check = checks.find((result) => result.errorCode === 'description_equals_name')!;
    const scope = check.toJson().affected_scope;
    expect(check.status).to.equal('review');
    expect(scope.affected_count).to.equal(1);
    expect(scope.occurrence_count).to.equal(2);
    expect(scope.assessed_count).to.equal(2);
    expect(scope.percentage).to.equal(50);
    expect(scope.affected_attribute_ids).to.deep.equal(['short-description']);
  });

  it('counts duplicate inventory product IDs once regardless of repeated records', () => {
    const records: InventoryRecord[] = [
      {product_id: 'p', source: 'inventory.xml'},
      {product_id: 'p', source: 'inventory.xml'},
      {product_id: 'q', source: 'inventory.xml', allocation: '0'},
      {product_id: 'uninspected', source: 'inventory.xml'},
    ];
    const data = createDataset({inventories: [createInventory({listId: 'online', source: 'inventory.xml', records})]});
    const check = runInventoryChecks(data).find((result) => result.errorCode === 'inventory_duplicate_records')!;
    const scope = check.toJson().affected_scope;
    expect(scope.unit).to.equal('inventory_product_ids');
    expect(scope.occurrence_count).to.equal(1);
    expect(scope.affected_count).to.equal(1);
    expect(scope.assessed_count).to.equal(3);
  });

  it('counts duplicate price entries as entries, not products', () => {
    const entry: PricebookEntry = {
      product_id: 'p',
      source: 'prices.xml',
      online_from: '',
      online_to: '',
      price_kind: '',
      quantity: '1',
      amount: '10',
    };
    const data = createDataset({
      pricebooks: [
        createPricebook({
          pricebookId: 'base',
          source: 'prices.xml',
          currency: 'USD',
          entries: [{...entry}, {...entry}],
        }),
      ],
    });
    const check = runPricebookChecks(data, {startedAt: new Date(Date.UTC(2026, 10, 17))}).find(
      (result) => result.errorCode === 'price_duplicate_entry',
    )!;
    const scope = check.toJson().affected_scope;
    expect(scope.unit).to.equal('price_entries');
    expect(scope.affected_count).to.equal(2);
    expect(scope.assessed_count).to.equal(2);
    expect(scope.occurrence_count).to.equal(1);
  });

  it('does not publish candidate impact as confirmed for a not-assessed result', () => {
    const metrics = new ScopeMetrics();
    metrics.flag('p');
    const check = new CheckResult({
      definition: DEFINITION,
      status: 'failed',
      description: 'test',
      findings: [createFinding([], 1)],
      affectedScope: metrics.summary(1),
    });
    const result = check.with({status: 'not_assessed', findings: []}).toJson().affected_scope;
    expect(result.affected_count).to.equal(null);
    expect(result.assessed_count).to.equal(null);
    expect(result.percentage).to.equal(null);
    expect(result.occurrence_count).to.equal(0);
  });

  it('preserves assessed scope and requests missing information for a partial result', () => {
    const metrics = new ScopeMetrics();
    metrics.inspect('p');
    const check = new CheckResult({
      definition: DEFINITION,
      status: 'partial',
      description: 'Some comparisons remain unverified.',
      missingInputs: ['Export the remaining products.'],
      affectedScope: metrics.summary(0),
    });
    const result = check.toJson();
    expect(result.status).to.equal('partial');
    expect(result.affected_scope.assessed_count).to.equal(1);
    expect(result.affected_scope.affected_count).to.equal(0);
    expect(result.missing_inputs).to.deep.equal(['Export the remaining products.']);
    expect(result.customer_advice.action_kind).to.equal('provide_information');
    expect(result.customer_advice.importance).to.equal(null);
    expect(result.priority).to.equal('WARNING');
    expect(check.with({description: 'Updated description'}).status).to.equal('partial');
  });

  it('never turns legacy unstructured counts into product counts', () => {
    const result = new CheckResult({
      definition: DEFINITION,
      status: 'failed',
      description: 'test',
      findings: [createFinding([], 7)],
    }).toJson().affected_scope;
    expect(result.unit).to.equal('occurrences');
    expect(result.occurrence_count).to.equal(7);
    expect(result.affected_count).to.equal(null);
    expect(result.percentage).to.equal(null);
  });

  it('does not emit zero percent coverage for a zero applicable population', () => {
    const scope = new ScopeMetrics().summary(0);
    expect(scope.assessedCount).to.equal(0);
    expect(scope.percentage).to.equal(null);
  });
});
