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
  createSite,
  type CheckResult,
  type Dataset,
  type Product,
  type ProductCustomAttribute,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildProduct, searchDefinition, type ProductInit} from './catalog-test-helper.js';
import {buildZip} from './zip-test-helper.js';

function product(productId: string, init: ProductInit = {}): Product {
  // Without explicit records, the records follow the attribute values for the default site.
  const result = buildProduct(productId, 'catalog.xml', 'store', init);
  if (!init.customAttributeRecords) {
    result.customAttributeRecords = [...result.customAttributes].flatMap(([attributeId, localized]) =>
      [...localized].map(([locale, values]) => ({attributeId, locale, siteId: 'default', values})),
    );
  }
  return result;
}

function dataset(products: Product[], paths: string[] = ['product.custom.rank']): Dataset {
  return createDataset({
    catalogs: [
      createCatalog({
        catalogId: 'store',
        source: 'catalog.xml',
        products,
        categoryIds: ['root', 'shoes', 'boots'],
        categoryParents: new Map([
          ['shoes', 'root'],
          ['boots', 'shoes'],
        ]),
        assignments: products.map((p) => [p.productId, 'shoes']),
      }),
    ],
    sites: [createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'})],
    searchDefinitions: [
      searchDefinition({
        kind: 'sorting-rule',
        rule_id: 'New',
        scope: 'site',
        site_id: 'S',
        source: 'sort.xml',
        instructions: paths.map((attributePath) => ({kind: 'attribute', attribute_path: attributePath})),
      }),
      searchDefinition({
        kind: 'sorting-rule-assignment',
        category_id: 'shoes',
        rule_id: 'New',
        scope: 'site',
        site_id: 'S',
        source: 'sort.xml',
      }),
    ],
  });
}

function check(data: Dataset): CheckResult {
  return runCatalogChecks(data).find((result) => result.validationId === 'SRC-SORT-VALUES')!;
}

function productIds(result: CheckResult): Set<string> {
  return new Set(result.affectedEntities.map((row) => row.productId));
}

function lastDefinition(data: Dataset) {
  return data.searchDefinitions.at(-1)!;
}

describe('search-readiness sorting value checks', () => {
  it('uses the definition description for the review', () => {
    const result = check(dataset([product('missing')]));
    expect(result.status).to.equal('review');
    expect(result.description).to.equal(result.definition.description);
    expect(result.toJson().description).to.equal(result.definition.description);
  });

  it('uses all catalog categories and assignments by default', () => {
    for (const binding of ['', 'store']) {
      const data = dataset([product('first')]);
      data.sites[0].catalogId = binding;
      data.catalogs.push(
        createCatalog({
          catalogId: 'extra',
          source: 'extra.xml',
          products: [buildProduct('second', 'extra.xml', 'extra')],
          categoryIds: ['hats'],
          assignments: [['second', 'hats']],
        }),
      );
      data.searchDefinitions.push({...lastDefinition(data), category_id: 'hats'});
      const prepared = prepareDataset(createParsingResult({dataset: data}), {siteId: 'S', catalogIds: []});
      const result = check(prepared);
      expect(result.status, binding).to.equal('review');
      expect(productIds(result), binding).to.deep.equal(new Set(['first', 'second']));
      expect(
        result.missingInputs.some((gap) => gap.includes('storefront catalog')),
        binding,
      ).to.equal(false);
    }
  });

  it('excludes other catalog categories and values with an explicit catalog override', () => {
    const data = dataset([product('p', {customAttributes: {rank: {default: ['1']}}})]);
    data.catalogs.push(
      createCatalog({
        catalogId: 'extra',
        source: 'extra.xml',
        products: [buildProduct('p', 'extra.xml', 'extra')],
        categoryIds: ['hats'],
        assignments: [['p', 'hats']],
      }),
    );
    data.searchDefinitions.push({...lastDefinition(data), category_id: 'hats'});
    const prepared = prepareDataset(createParsingResult({dataset: data}), {siteId: 'S', catalogIds: ['extra']});
    const result = check(prepared);
    expect(result.status).to.equal('review');
    expect(result.affectedScope!.assessedCount).to.equal(1);
    expect(result.missingInputs.some((gap) => gap.includes('shoes'))).to.equal(true);
    expect(result.findings[0].examples.every((example) => example.includes('hats'))).to.equal(true);
  });

  it('reviews missing and blank values per product with unique counts', () => {
    const data = dataset(
      [
        product('missing'),
        product('blank', {customAttributes: {rank: {default: [' ']}}}),
        product('zero', {customAttributes: {rank: {default: ['0']}}}),
      ],
      ['product.custom.rank', 'product.custom.flag'],
    );
    const result = check(data);
    expect(result.status).to.equal('review');
    expect(result.affectedScope!.assessedCount).to.equal(3);
    expect(result.affectedScope!.affectedCount).to.equal(3);
    expect(result.affectedScope!.occurrenceCount).to.equal(5);
    expect(result.findings[0].count).to.equal(5);
    expect(productIds(result)).to.deep.equal(new Set(['missing', 'blank', 'zero']));
    expect(
      result.findings[0].examples.every(
        (example) => example.includes('shoes') && example.includes('New') && example.includes('sort.xml'),
      ),
    ).to.equal(true);
  });

  it('applies only direct assignments without category or product expansion', () => {
    const data = dataset([
      product('direct'),
      product('descendant'),
      product('unrelated'),
      product('master', {variants: ['variant']}),
      product('variant'),
    ]);
    data.catalogs[0].assignments = [
      ['direct', 'shoes'],
      ['descendant', 'boots'],
      ['master', 'root'],
    ];
    const result = check(data);
    expect(result.status).to.equal('review');
    expect(result.affectedScope!.assessedCount).to.equal(1);
    expect(productIds(result)).to.deep.equal(new Set(['direct']));
  });

  it('uses own values then the nearest ancestor without sibling fallback', () => {
    const data = dataset([
      product('master', {variationGroups: ['group'], customAttributes: {rank: {default: ['8']}}}),
      product('group', {variants: ['inherited', 'blank', 'own']}),
      product('inherited'),
      product('blank', {customAttributes: {rank: {default: [' ']}}}),
      product('own', {customAttributes: {rank: {default: ['false']}}}),
      product('empty-master', {variants: ['sibling', 'missing']}),
      product('sibling', {customAttributes: {rank: {default: ['1']}}}),
      product('missing'),
    ]);
    data.catalogs[0].assignments = ['inherited', 'blank', 'own', 'missing'].map((p) => [p, 'shoes']);
    const result = check(data);
    expect(result.status).to.equal('review');
    expect(productIds(result)).to.deep.equal(new Set(['blank', 'missing']));
    expect(result.affectedScope!.assessedCount).to.equal(4);
  });

  it('supports the name path but discloses unknown and computed paths', () => {
    const data = dataset(
      [product('p', {names: {'en-us': 'Name'}})],
      ['product.name', 'product.brand', 'product.activeData.viewsWeek'],
    );
    const result = check(data);
    expect(result.status).to.equal('passed');
    expect(result.findings).to.deep.equal([]);
    expect(result.missingInputs.some((gap) => gap.includes('product.brand'))).to.equal(true);
    expect(result.missingInputs.some((gap) => gap.includes('product.activeData.viewsWeek'))).to.equal(true);
  });

  it('groups repeated coverage gaps without changing product findings', () => {
    const baseline = check(dataset([product('p')]));
    const data = dataset(
      [product('p')],
      ['product.custom.rank', 'product.brand', 'product.activeData.viewsWeek', 'product.brand'],
    );
    const assignment = lastDefinition(data);
    for (const categoryId of ['z-missing', 'a-missing', 'z-missing']) {
      data.searchDefinitions.push({...assignment, category_id: categoryId});
    }
    for (const ruleId of ['Z-unused', 'A-unused', 'Z-unused']) {
      data.searchDefinitions.push(
        searchDefinition({kind: 'sorting-option', rule_id: ruleId, site_id: 'S', scope: 'site', source: 'sort.xml'}),
      );
    }
    const result = check(data);
    expect(result.missingInputs).to.deep.equal([
      "Sorting options have no explicit category assignment; their product populations are not assessed: 'A-unused', 'Z-unused'.",
      "Categories are not defined in the selected source catalogs: 'a-missing', 'z-missing'.",
      "Sorting fields are outside supported catalog product-value coverage: 'product.activeData.viewsWeek', 'product.brand'.",
    ]);
    expect(result.status).to.equal(baseline.status);
    expect(result.findings).to.deep.equal(baseline.findings);
    expect(result.affectedEntities).to.deep.equal(baseline.affectedEntities);
    expect(result.affectedScope!.assessedCount).to.equal(baseline.affectedScope!.assessedCount);
    expect(result.affectedScope!.affectedCount).to.equal(baseline.affectedScope!.affectedCount);
    expect(result.affectedScope!.occurrenceCount).to.equal(baseline.affectedScope!.occurrenceCount);
  });

  it('treats built-in only rules as inapplicable and unknown paths only as unassessed', () => {
    const data = dataset([product('p')]);
    data.searchDefinitions[0].instructions = [
      {kind: 'category-position', attribute_path: '', dynamic_attribute_id: '', attribute_context: ''},
      {kind: 'price', attribute_path: '', dynamic_attribute_id: '', attribute_context: ''},
    ];
    expect(check(data).status).to.equal('not_applicable');
    data.searchDefinitions[0].instructions = [
      {kind: 'attribute', attribute_path: 'product.brand', dynamic_attribute_id: '', attribute_context: ''},
    ];
    expect(check(data).status).to.equal('not_assessed');
  });

  it('leaves a missing rule, category, product or assignment unassessed', () => {
    for (const missing of ['rule', 'category', 'product', 'assignment']) {
      const data = dataset([product('p')]);
      if (missing === 'rule') data.searchDefinitions.shift();
      else if (missing === 'category') data.catalogs[0].categoryIds = [];
      else if (missing === 'product') data.catalogs[0].assignments = [['omitted', 'shoes']];
      else data.searchDefinitions.pop();
      const result = check(data);
      expect(result.status, missing).to.equal('not_assessed');
      expect(result.findings, missing).to.deep.equal([]);
      expect(result.missingInputs.length, missing).to.be.greaterThan(0);
    }
  });

  it('leaves conflicting product values unassessed without hiding other reviews', () => {
    const data = dataset([
      product('conflict', {customAttributes: {rank: {default: ['1']}}}),
      product('conflict', {customAttributes: {rank: {default: ['2']}}}),
      product('missing'),
    ]);
    const result = check(data);
    expect(result.status).to.equal('review');
    expect(productIds(result)).to.deep.equal(new Set(['missing']));
    expect(result.affectedScope!.assessedCount).to.equal(1);
    expect(result.missingInputs.some((gap) => gap.includes('conflict'))).to.equal(true);
  });

  it('does not inflate product field occurrences with duplicate assignments', () => {
    const data = dataset([product('p')]);
    data.catalogs[0].assignments = [...data.catalogs[0].assignments, ...data.catalogs[0].assignments];
    data.searchDefinitions.push({...lastDefinition(data)});
    expect(check(data).affectedScope!.occurrenceCount).to.equal(1);
  });

  it('does not satisfy the selected site with other site values', () => {
    const records: ProductCustomAttribute[] = [
      {attributeId: 'rank', locale: 'default', siteId: 'Other', values: ['9']},
    ];
    const data = dataset([product('p', {customAttributes: {rank: {default: ['9']}}, customAttributeRecords: records})]);
    expect(check(data).status).to.equal('review');
  });

  it('uses the custom value rather than the product name for a built-in alias', () => {
    const data = dataset([product('p', {names: {default: 'Name'}})], ['product.custom.display-name']);
    expect(check(data).status).to.equal('review');
  });

  it('does not let an unrelated relationship conflict hide a review', () => {
    const data = dataset([product('p'), product('other', {variants: ['a']}), product('other', {variants: ['b']})]);
    data.catalogs[0].assignments = [['p', 'shoes']];
    expect(check(data).status).to.equal('review');
  });

  it('treats an assignment omitted from another snapshot as ambiguous', () => {
    const data = dataset([product('p')]);
    data.searchDefinitions.push({...data.searchDefinitions[0], source: 'other-sort.xml'});
    const result = check(data);
    expect(result.status).to.equal('not_assessed');
    expect(result.findings).to.deep.equal([]);
  });

  it('leaves missing dynamic or conflicting assignments unassessed', () => {
    const data = dataset([product('p')]);
    data.searchDefinitions[0].instructions = [
      {kind: 'dynamic-attribute', attribute_path: '', dynamic_attribute_id: 'Missing', attribute_context: ''},
    ];
    expect(check(data).status).to.equal('not_assessed');
    data.searchDefinitions.push({...lastDefinition(data), rule_id: 'Other'});
    expect(check(data).status).to.equal('not_assessed');
  });

  it('does not treat different locales as conflicting values', () => {
    const data = dataset([product('p', {customAttributes: {rank: {'en-us': ['1'], 'fr-fr': ['2']}}})]);
    expect(check(data).status).to.equal('passed');
  });

  it('does not use a conflicting more distant master for the nearest group value', () => {
    const data = dataset([
      product('master', {variationGroups: ['group'], customAttributes: {rank: {default: ['1']}}}),
      product('master', {customAttributes: {rank: {default: ['2']}}}),
      product('group', {variants: ['child'], customAttributes: {rank: {default: ['3']}}}),
      product('child'),
    ]);
    data.catalogs[0].assignments = [['child', 'shoes']];
    expect(check(data).status).to.equal('passed');
  });

  it('lets the selected site override take precedence over the default', () => {
    const records: ProductCustomAttribute[] = [
      {attributeId: 'rank', locale: 'default', siteId: 'default', values: ['1']},
      {attributeId: 'rank', locale: 'default', siteId: 'S', values: ['2']},
    ];
    const data = dataset([
      product('p', {customAttributes: {rank: {default: ['1', '2']}}, customAttributeRecords: records}),
    ]);
    expect(check(data).status).to.equal('passed');
  });

  it('adds no product requirements for other site and unassigned rules', () => {
    const data = dataset([product('p', {customAttributes: {rank: {default: ['1']}}})]);
    data.searchDefinitions.push(
      searchDefinition({
        kind: 'sorting-rule',
        rule_id: 'Unused',
        site_id: 'S',
        scope: 'site',
        source: 'sort.xml',
        instructions: [{kind: 'attribute', attribute_path: 'product.custom.absent'}],
      }),
      searchDefinition({
        kind: 'sorting-rule-assignment',
        rule_id: 'Unused',
        category_id: 'shoes',
        site_id: 'Other',
        scope: 'site',
        source: 'other.xml',
      }),
      searchDefinition({kind: 'sorting-option', rule_id: 'Unused', site_id: 'S', scope: 'site', source: 'sort.xml'}),
    );
    const result = check(data);
    expect(result.status).to.equal('passed');
    expect(result.missingInputs.some((gap) => gap.includes('Unused'))).to.equal(true);
  });

  it('resolves a global dynamic field from native XML and preserves its default', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
    try {
      const catalog = path.join(root, 'catalog.xml');
      fs.writeFileSync(
        catalog,
        '<catalog catalog-id="store"><category category-id="shoes"/>' +
          '<product product-id="p"/><category-assignment product-id="p" category-id="shoes"/></catalog>',
      );
      const siteXml = '<site site-id="S"><catalog>store</catalog></site>';
      const siteSort = `<sort><sorting-rule rule-id="New"><sorting-attributes>
              <dynamic-attribute dynamic-attribute-id="Weighted" attribute-context="global"/>
              </sorting-attributes></sorting-rule>
              <sorting-rule-assignment category-id="shoes" rule-id="New" rule-context="site"/></sort>`;
      const globalSort = `<sort><dynamic-attribute dynamic-attribute-id="Weighted"><weighted-attribute>
              <attribute-path>product.custom.rank</attribute-path><weight>100</weight>
              <default-value>minimum</default-value><direction>ascending</direction>
              </weighted-attribute></dynamic-attribute></sort>`;
      const archive = path.join(root, 'site.zip');
      fs.writeFileSync(
        archive,
        buildZip([
          {name: 'site/sites/S/site.xml', data: siteXml},
          {name: 'site/sites/S/sort.xml', data: siteSort},
          {name: 'site/sort.xml', data: globalSort},
        ]),
      );
      const parsed = await loadInputs([catalog, archive]);
      expect(parsed.inputErrors).to.deep.equal([]);
      const result = check(parsed.dataset);
      expect(result.status, result.missingInputs.join('; ')).to.equal('review');
      expect(result.findings[0].examples[0]).to.include('minimum');
      expect(result.findings[0].examples[0]).to.include('Weighted');
    } finally {
      fs.rmSync(root, {recursive: true, force: true});
    }
  });
});
