/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createParsingResult,
  type CheckResult,
  type Dataset,
  type Product,
  type SearchDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {
  analyzeSourceScope,
  buildSourceScope,
  sourceScopeContentIds,
} from '../../../src/operations/agentic-search-readiness/source-scope.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildProduct, img, type ProductInit} from './catalog-test-helper.js';

function product(productId: string, init: ProductInit = {}): Product {
  return buildProduct(productId, 'catalog.xml', 'main', init);
}

function data(...products: Product[]): Dataset {
  return createDataset({catalogs: [createCatalog({catalogId: 'main', source: 'catalog.xml', products})]});
}

function checks(dataset: Dataset, options: {siteId?: string; catalogIds?: string[]} = {}): Record<string, CheckResult> {
  const {siteId = '', catalogIds = []} = options;
  let prepared = dataset;
  if (siteId || catalogIds.length > 0) {
    prepared = prepareDataset(createParsingResult({dataset}), {siteId, catalogIds});
  }
  return Object.fromEntries(runCatalogChecks(prepared).map((check) => [check.errorCode, check]));
}

function categoryDataset(): Dataset {
  const dataset = data(product('shoe'), product('cream', {customAttributes: {color: {default: ['blue']}}}));
  const catalog = dataset.catalogs[0];
  catalog.categoryIds = ['root', 'shoes', 'boots', 'beauty'];
  catalog.categoryParents = new Map([
    ['root', ''],
    ['shoes', 'root'],
    ['boots', 'shoes'],
    ['beauty', 'root'],
  ]);
  catalog.assignments = [
    ['shoe', 'boots'],
    ['cream', 'beauty'],
  ];
  return dataset;
}

describe('search-readiness source scope', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  it('includes family members and fallback masters in the content ids', () => {
    const dataset = data(
      product('m', {variationGroups: ['g1', 'g2']}),
      product('g1', {variants: ['v']}),
      product('g2', {variants: ['v']}),
      product('v'),
      product('offline', {online: {default: 'false'}}),
    );
    expect(sourceScopeContentIds(buildSourceScope(dataset))).to.deep.equal(new Set(['m', 'g1', 'g2', 'v']));
  });

  it('has empty content ids without products', () => {
    expect(sourceScopeContentIds(buildSourceScope(data()))).to.deep.equal(new Set());
  });

  it('does not turn an inventory-only input into a customer sorting action', async () => {
    const file = path.join(root, 'inventory.xml');
    fs.writeFileSync(
      file,
      '<inventory><inventory-list><header list-id="online"><default-instock>false</default-instock></header>' +
        '<records><record product-id="p"><allocation>0</allocation></record></records></inventory-list></inventory>',
    );
    const parsed = await loadInputs([file]);
    expect(parsed.inputErrors).to.deep.equal([]);
    const result = checks(parsed.dataset);
    expect(result['sort_attr_missing'].status).to.equal('not_assessed');
    expect(result['sort_attr_missing'].findings).to.deep.equal([]);
    expect(result['sort_attr_missing'].missingInputs).to.include('No catalogs available to validate.');
  });

  it('cannot establish missing product field values from a category-only catalog', () => {
    const dataset = data();
    dataset.catalogs[0].categoryIds = ['shoes'];
    const result = checks(dataset);
    expect(result['sort_attr_missing'].status).to.equal('not_assessed');
    expect(result['sort_attr_missing'].findings).to.deep.equal([]);
    expect(result['sort_attr_missing'].missingInputs).to.include(
      'No product definitions found in the supplied catalogs.',
    );
  });

  it('does not let a group name satisfy an unnamed source master', () => {
    const dataset = data(
      product('m', {variationGroups: ['g'], variants: ['v']}),
      product('g', {
        variants: ['v'],
        names: {default: 'Group name'},
        images: [img({view_type: 'large', path: 'g.jpg'})],
      }),
      product('v'),
    );
    const result = checks(dataset);
    expect(result['product_name_missing'].status).to.equal('failed');
    expect(result['product_name_missing'].findings[0].examples).to.deep.equal(['m']);
    expect(result['missing_image_url'].status).to.equal('passed');
    const scope = buildSourceScope(dataset);
    expect(scope.anchors).to.deep.equal(['g']);
    expect(scope.members.get('g')).to.deep.equal(new Set(['g', 'v']));
  });

  it('lets a group use supplied master content as a source fallback', () => {
    const dataset = data(
      product('m', {variationGroups: ['g'], names: {default: 'Master'}}),
      product('g', {variants: ['v']}),
      product('v'),
    );
    expect(checks(dataset)['product_name_missing'].status).to.equal('passed');
    const measurement = analyzeSourceScope(dataset);
    const name = measurement.field_coverage.find((row) => row.field === 'display-name')!;
    expect(name.nonempty).to.equal(1);
    expect(measurement.basis).to.include('not proof');
  });

  it('does not replace a group own name with the master when comparing the description', () => {
    const dataset = data(
      product('m', {variationGroups: ['g'], names: {default: 'Master'}, shortDescriptions: {default: 'Master'}}),
      product('g', {variants: ['v'], names: {default: 'Group'}}),
      product('v'),
    );
    expect(checks(dataset)['description_equals_name'].status).to.equal('review');
  });

  it('keeps the master anchor for mixed group and uncovered variants', () => {
    const dataset = data(
      product('m', {variants: ['v1', 'v2'], variationGroups: ['g'], names: {default: 'Master'}}),
      product('g', {variants: ['v1'], names: {default: 'Group'}}),
      product('v1', {customAttributes: {material: {default: ['wool']}}}),
      product('v2'),
      product('standalone', {names: {default: 'Other'}}),
    );
    const scope = buildSourceScope(dataset);
    expect(scope.anchors).to.deep.equal(['g', 'm', 'standalone']);
    expect(scope.members.get('m')).to.deep.equal(new Set(['m', 'v2']));
    const result = analyzeSourceScope(dataset);
    expect(result.family_count).to.equal(3);
    expect(result.field_coverage.every((row) => row.nonempty <= row.total)).to.equal(true);
    const material = result.field_coverage.find((row) => row.field === 'custom:material')!;
    expect(material.nonempty).to.equal(1);
  });

  it('does not let a master shell dilute group family coverage', () => {
    const dataset = data(
      product('m', {variationGroups: ['a', 'b']}),
      product('a', {variants: ['v1'], names: {default: 'A'}}),
      product('b', {variants: ['v2'], names: {default: 'B'}}),
      product('v1'),
      product('v2'),
    );
    const result = analyzeSourceScope(dataset);
    expect(result.family_count).to.equal(2);
    const row = result.field_coverage.find((entry) => entry.field === 'display-name')!;
    expect([row.nonempty, row.total, row.percentage]).to.deep.equal([2, 2, 100]);
  });

  it('can take group category evidence from the master assignment', () => {
    const dataset = data(
      product('m', {variationGroups: ['g'], customAttributes: {color: {default: ['blue']}}}),
      product('g', {variants: ['v'], names: {default: 'Group'}}),
      product('v'),
    );
    dataset.catalogs[0].categoryIds = ['shoes'];
    dataset.catalogs[0].assignments = [['m', 'shoes']];
    expect(checks(dataset)['category_missing_unknown'].status).to.equal('passed');
  });

  it('needs activation confirmation for a group with an offline master before a content action', () => {
    const dataset = data(
      product('m', {variationGroups: ['g'], online: {default: 'false'}}),
      product('g', {variants: ['v']}),
      product('v'),
    );
    const result = checks(dataset);
    expect(result['product_name_missing'].status).to.equal('not_assessed');
    expect(result['product_name_missing'].findings).to.deep.equal([]);
  });

  it('does not pass content for a group with conflicting master fallbacks', () => {
    const dataset = data(
      product('m1', {variationGroups: ['g'], names: {default: 'First'}}),
      product('m2', {variationGroups: ['g'], names: {default: 'Second'}}),
      product('g', {variants: ['v']}),
      product('v'),
    );
    expect(checks(dataset)['product_name_missing'].status).to.equal('not_assessed');
  });

  it('uses category subtree values for a scoped sort', () => {
    const dataset = categoryDataset();
    dataset.catalogs[0].products[0].customAttributes = new Map([['rank', new Map([['default', ['1']]])]]);
    const result = checks(dataset);
    expect(result['sort_attr_missing'].status).to.equal('not_assessed');
    const measurement = analyzeSourceScope(dataset);
    const shoes = measurement.category_coverage.find((row) => row.category_id === 'shoes')!;
    expect(shoes.family_count).to.equal(1);
  });

  it('measures a declared but never populated attribute as zero', () => {
    const dataset = data(product('p'));
    dataset.catalogs[0].attributeDefinitions = new Map([
      ['material', {localizable_flag: 'false'} as unknown as SearchDefinition],
    ]);
    const result = analyzeSourceScope(dataset);
    const material = result.field_coverage.find((row) => row.field === 'custom:material')!;
    expect([material.nonempty, material.total]).to.deep.equal([0, 1]);
  });

  it('does not merge conflicting explicit cross-catalog values into a pass', () => {
    const dataset = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'a',
          source: 'a.xml',
          products: [
            buildProduct('p', 'a.xml', 'a', {names: {default: 'A'}, customAttributes: {color: {default: ['red']}}}),
          ],
        }),
        createCatalog({
          catalogId: 'b',
          source: 'b.xml',
          products: [
            buildProduct('p', 'b.xml', 'b', {names: {default: 'B'}, customAttributes: {color: {default: ['blue']}}}),
          ],
        }),
      ],
    });
    const result = checks(dataset, {catalogIds: ['a', 'b']});
    expect(result['product_name_missing'].status).to.equal('not_assessed');
    expect(result['product_name_missing'].findings).to.deep.equal([]);
  });

  it('creates no customer actions for a union family from conflicting relationships', () => {
    const dataset = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'a',
          source: 'a.xml',
          products: [
            buildProduct('m', 'a.xml', 'a', {variants: ['v1'], variationGroups: ['g']}),
            buildProduct('g', 'a.xml', 'a', {variants: ['v1'], names: {default: 'Group'}}),
            buildProduct('v1', 'a.xml', 'a'),
          ],
        }),
        createCatalog({
          catalogId: 'b',
          source: 'b.xml',
          products: [buildProduct('m', 'b.xml', 'b', {variants: ['v2']}), buildProduct('v2', 'b.xml', 'b')],
        }),
      ],
    });
    const result = checks(dataset, {catalogIds: ['a', 'b']});
    for (const key of [
      'variation_graph_cycle',
      'product_name_missing',
      'content_short_description_coverage',
      'content_long_description_coverage',
      'missing_image_url',
      'sort_attr_missing',
    ]) {
      expect(result[key].status, key).to.equal('not_assessed');
      expect(result[key].findings, key).to.deep.equal([]);
      expect(
        result[key].missingInputs.some((gap) => gap.includes('relationship definitions')),
        key,
      ).to.equal(true);
    }
    const prepared = prepareDataset(createParsingResult({dataset}), {siteId: '', catalogIds: ['a', 'b']});
    const measurement = analyzeSourceScope(prepared);
    expect(measurement.missing_inputs.some((gap) => gap.includes('relationship definitions'))).to.equal(true);
  });

  it('does not treat partial enrichment in another catalog as a conflict', () => {
    const dataset = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'a',
          source: 'a.xml',
          products: [buildProduct('p', 'a.xml', 'a', {names: {default: 'A'}})],
        }),
        createCatalog({
          catalogId: 'b',
          source: 'b.xml',
          products: [buildProduct('p', 'b.xml', 'b', {customAttributes: {color: {default: ['red']}}})],
        }),
      ],
    });
    expect(checks(dataset, {catalogIds: ['a', 'b']})['product_name_missing'].status).to.equal('passed');
  });

  it('retains category parents, attribute definitions and repeated field conflicts from the native reader', async () => {
    const file = path.join(root, 'catalog.xml');
    fs.writeFileSync(
      file,
      `<catalog catalog-id="main"><category category-id="boots"><parent>shoes</parent></category>
        <custom-attribute-definitions><attribute-definition attribute-id="color"><type>string</type><localizable-flag>true</localizable-flag></attribute-definition></custom-attribute-definitions>
        <product product-id="p"><display-name>A</display-name><display-name>B</display-name></product></catalog>`,
    );
    const parsed = await loadInputs([file]);
    expect(parsed.inputErrors).to.deep.equal([]);
    expect(parsed.dataset.catalogs[0].categoryParents).to.deep.equal(new Map([['boots', 'shoes']]));
    expect(parsed.dataset.catalogs[0].attributeDefinitions.get('color')!.localizable_flag).to.equal('true');
    expect(checks(parsed.dataset)['product_name_missing'].status).to.equal('not_assessed');
  });
});
