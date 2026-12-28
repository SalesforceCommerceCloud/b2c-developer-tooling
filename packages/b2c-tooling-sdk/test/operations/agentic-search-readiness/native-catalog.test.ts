/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import net from 'node:net';
import {expect} from 'chai';
import {
  ancestorValues,
  checkContentField,
  runCatalogChecks,
} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {PRODUCT_NAME_MISSING} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {
  createCatalog,
  createDataset,
  createSite,
  type Dataset,
  type Product,
  type ProductImage,
  type Site,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {buildSourceScope} from '../../../src/operations/agentic-search-readiness/source-scope.js';
import {buildProduct, checksById, descriptions, img, type ProductInit} from './catalog-test-helper.js';

function product(productId = 'p', init: ProductInit = {}): Product {
  return buildProduct(productId, 'catalog.xml', 'catalog', init);
}

function dataset(products: Product[], extra: Partial<Dataset> = {}): Dataset {
  return createDataset({catalogs: [createCatalog({catalogId: 'catalog', source: 'catalog.xml', products})], ...extra});
}

const KINDS = ['short', 'long'] as const;

describe('search-readiness native catalog checks', () => {
  it('uses the definition description for failed catalog checks', () => {
    const invalid = dataset([
      product(''),
      product('duplicate'),
      product('duplicate'),
      product(' spaced '),
      product('emoji\u{1F600}'),
      product('control\x7f'),
      product('linked', {
        variants: ['linked', 'linked', 'absent'],
        bundledProducts: ['absent'],
        setProducts: ['absent'],
        online: {default: 'invalid'},
        searchable: {default: 'invalid'},
        images: [img({path: 'javascript:bad'})],
      }),
    ]);
    invalid.catalogs[0].categoryIds = ['root', 'root'];
    invalid.catalogs[0].assignments = [
      ['linked', 'absent'],
      ['absent', 'root'],
    ];
    const cycle = dataset([product('a', {variants: ['b']}), product('b', {variants: ['a']})]);
    const failedIds = new Set<string>();
    for (const data of [invalid, cycle, dataset([product('missing')])]) {
      for (const check of Object.values(checksById(data))) {
        if (check.status !== 'failed') continue;
        failedIds.add(check.errorCode);
        expect(check.description, check.errorCode).to.equal(check.definition.description);
        expect(check.toJson().description, check.errorCode).to.equal(check.definition.description);
      }
    }
    expect([...failedIds].sort()).to.deep.equal(
      [
        'missing_id',
        'id_duplicate',
        'invalid_id_format',
        'id_emoji',
        'id_control_char',
        'flag_online_invalid_bool',
        'flag_searchable_invalid_bool',
        'link_self_reference',
        'link_duplicate_reference',
        'variation_graph_cycle',
        'variant_definition_missing',
        'link_component_missing',
        'category_duplicate',
        'category_unknown',
        'category_product_unknown',
        'category_missing_unknown',
        'product_name_missing',
        'content_short_description_coverage',
        'content_long_description_coverage',
        'missing_image_url',
        'image_path_invalid',
      ].sort(),
    );
  });

  it('uses the definition description for failed content checks', () => {
    const result = checksById(dataset([product('missing')]));
    for (const key of [
      'product_name_missing',
      'content_short_description_coverage',
      'content_long_description_coverage',
    ]) {
      const check = result[key];
      expect(check.status, key).to.equal('failed');
      expect(check.description, key).to.equal(check.definition.description);
      expect(check.toJson().description, key).to.equal(check.definition.description);
    }
  });

  it('reports category assignment for family cases', () => {
    const cases: Array<[string, Product[], string[], string[]]> = [
      ['standalone missing', [product('p')], [], ['p']],
      ['standalone assigned', [product('p')], ['p'], []],
      ['master assigned', [product('m', {variants: ['v']}), product('v')], ['m'], []],
      ['variant assigned', [product('m', {variants: ['v']}), product('v')], ['v'], []],
      ['family missing', [product('m', {variants: ['v']}), product('v')], [], ['m']],
      ['offline', [product('p', {online: {default: 'false'}})], [], []],
      ['online', [product('p', {online: {default: 'true'}})], [], ['p']],
      [
        'conflicting flags',
        [product('p', {online: {default: 'false'}}), product('p', {online: {default: 'true'}})],
        [],
        ['p'],
      ],
    ];
    for (const [name, products, assigned, missing] of cases) {
      const data = dataset(products);
      data.catalogs[0].assignments = assigned.map((productId) => [productId, 'undefined-category']);
      const result = checksById(data)['category_missing_unknown'];
      expect(result.status, name).to.equal(missing.length > 0 ? 'failed' : 'passed');
      expect(missing.length > 0 ? result.findings[0].examples : result.findings, name).to.deep.equal(missing);
      expect(result.missingInputs, name).to.deep.equal([]);
      if (name === 'offline') expect(result.affectedScope!.assessedCount).to.equal(0);
    }
  });

  it('reports category assignment for variation group cases', () => {
    const products = [
      product('m', {variationGroups: ['red', 'blue']}),
      product('red', {variants: ['r', 'shared']}),
      product('blue', {variants: ['b', 'shared']}),
      product('r'),
      product('b'),
      product('shared'),
    ];
    const cases: Array<[string[], string[]]> = [
      [[], ['blue', 'red']],
      [['m'], []],
      [['red'], ['blue']],
      [['r'], ['blue']],
      [['shared'], []],
    ];
    for (const [assigned, missing] of cases) {
      const data = dataset(products);
      data.catalogs[0].assignments = assigned.map((productId) => [productId, 'root']);
      const result = checksById(data)['category_missing_unknown'];
      expect(result.status, assigned.join()).to.equal(missing.length > 0 ? 'failed' : 'passed');
      expect(missing.length > 0 ? result.findings[0].examples : result.findings, assigned.join()).to.deep.equal(
        missing,
      );
    }
  });

  it('checks category assignment in every catalog without storefront membership', () => {
    const siteSets: Site[][] = [
      [],
      [createSite({siteId: 'S', source: 'site.xml', catalogId: 'missing'})],
      [
        createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'}),
        createSite({siteId: 'T', source: 'other.xml'}),
      ],
    ];
    for (const sites of siteSets) {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products: [product('assigned'), product('missing')],
          }),
          createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['assigned', 'root']]}),
        ],
        sites,
      });
      const result = checksById(data)['category_missing_unknown'];
      expect(result.status).to.equal('failed');
      expect(result.findings[0].examples).to.deep.equal(['missing']);
      expect(result.missingInputs).to.deep.equal([]);
    }
  });

  it('keeps direct variants separate from groups for category assignment', () => {
    const products = [
      product('m', {variants: ['direct', 'grouped'], variationGroups: ['g']}),
      product('g', {variants: ['grouped']}),
      product('direct'),
      product('grouped'),
    ];
    const cases: Array<[string[], string[]]> = [
      [['g'], ['m']],
      [['direct'], ['g']],
      [['grouped'], ['m']],
      [['m'], []],
    ];
    for (const [assigned, missing] of cases) {
      const data = dataset(products);
      data.catalogs[0].assignments = assigned.map((productId) => [productId, 'root']);
      const result = checksById(data)['category_missing_unknown'];
      expect(result.status, assigned.join()).to.equal(missing.length > 0 ? 'failed' : 'passed');
      expect(missing.length > 0 ? result.findings[0].examples : result.findings, assigned.join()).to.deep.equal(
        missing,
      );
    }
  });

  it('reports absent and blank names after inheritance in the content helper', () => {
    const scope = buildSourceScope(
      dataset([
        product('master', {variants: ['child'], names: {default: 'Name'}}),
        product('child'),
        product('blank', {names: {default: ' '}}),
        product('missing'),
        product('offline', {online: {default: 'false'}}),
      ]),
    );
    const result = checkContentField(scope, PRODUCT_NAME_MISSING, 'display-name', {
      siteId: 'site',
      missingInputs: [],
      blocking: [],
      applicable: true,
    });
    expect(result.status).to.equal('failed');
    expect(result.findings[0].examples).to.deep.equal(['blank', 'missing']);
    expect(result.missingInputs).to.deep.equal([]);
  });

  it('reports an unclassified source product without a name', () => {
    const data = dataset([product('unclassified')]);
    data.catalogs[0].assignments = [['omitted', 'unknown']];
    const result = checksById(data);
    expect(result['product_name_missing'].status).to.equal('failed');
    expect(result['product_name_missing'].findings[0].examples).to.deep.equal(['unclassified']);
    expect(result['missing_id'].status).to.equal('passed');
  });

  it('has a stable unique registry and does not treat a missing catalog as green', () => {
    const result = runCatalogChecks(createDataset());
    expect(result).to.have.length(28);
    expect(new Set(result.map((r) => r.errorCode)).size).to.equal(28);
    expect(new Set(result.map((r) => r.status))).to.deep.equal(new Set(['not_assessed']));
    for (const r of result) expect(r.toJson().error_code).to.equal(r.errorCode);
    expect(new Set(runCatalogChecks(dataset([])).map((r) => r.status))).to.deep.equal(new Set(['not_assessed']));
  });

  it('preserves all diagnostics for catalog and selection blockers', () => {
    const data = createDataset({
      catalogs: [createCatalog({catalogId: 'a', source: 'a.xml'}), createCatalog({catalogId: 'b', source: 'b.xml'})],
      sites: [createSite({siteId: 'A', source: 'site-a.xml'}), createSite({siteId: 'B', source: 'site-b.xml'})],
    });
    const result = checksById(data);
    const catalogGap = 'No product definitions found in the supplied catalogs.';
    const selectionGaps = [
      'Export the site catalog and base catalogs from Business Manager.',
      'Select one site from the site-export archive',
    ];
    for (const check of Object.values(result)) {
      expect(check.status, check.errorCode).to.equal('not_assessed');
      expect(check.findings, check.errorCode).to.deep.equal([]);
      expect(check.missingInputs, check.errorCode).to.include(catalogGap);
      expect(check.description, check.errorCode).to.include(catalogGap);
    }
    for (const key of ['product_name_missing', 'variation_graph_cycle']) {
      for (const gap of selectionGaps) expect(result[key].missingInputs, key).to.include(gap);
      for (const gap of result[key].missingInputs) expect(result[key].description, key).to.include(gap);
    }
  });

  it('lets the selection blocker override offline content inapplicability', () => {
    const data = dataset([product('p', {online: {default: 'false'}})], {
      sites: [createSite({siteId: 'A', source: 'a.xml'}), createSite({siteId: 'B', source: 'b.xml'})],
    });
    const result = checksById(data);
    for (const key of [
      'product_name_missing',
      'content_short_description_coverage',
      'content_long_description_coverage',
      'missing_image_url',
    ]) {
      const check = result[key];
      expect(check.status, key).to.equal('not_assessed');
      expect(check.findings, key).to.deep.equal([]);
      expect(check.missingInputs, key).to.include('Select one site from the site-export archive');
      for (const gap of check.missingInputs) expect(check.description, key).to.include(gap);
    }
  });

  it('still assesses intrinsic source defects when the bundle is ambiguous', () => {
    const data = dataset(
      [
        product(' p ', {
          variants: [' p ', ' p '],
          online: {default: 'maybe'},
          searchable: {default: 'maybe'},
          images: [img({path: 'javascript:bad'})],
          shortDescriptions: {default: 'TBD'},
        }),
      ],
      {sites: [createSite({siteId: 'A', source: 'a.xml'}), createSite({siteId: 'B', source: 'b.xml'})]},
    );
    data.catalogs.push(createCatalog({catalogId: 'other', source: 'other.xml'}));
    data.catalogs[0].categoryIds = ['root', 'root'];
    const result = checksById(data);
    for (const key of [
      'invalid_id_format',
      'flag_online_invalid_bool',
      'flag_searchable_invalid_bool',
      'link_self_reference',
      'link_duplicate_reference',
      'category_duplicate',
      'image_path_invalid',
    ]) {
      expect(result[key].status, key).to.equal('failed');
      expect(result[key].findings.length, key).to.be.greaterThan(0);
    }
    expect(result['content_placeholder'].status).to.equal('review');
    expect(result['variation_graph_cycle'].status).to.equal('not_assessed');
  });

  it('keeps applicability precedence when content scope inputs are missing', () => {
    for (const [online, expected] of [
      ['false', 'not_applicable'],
      ['true', 'not_assessed'],
    ]) {
      const data = dataset([product('p', {online: {default: online}})]);
      data.catalogs.push(createCatalog({catalogId: 'catalog', source: 'part-2.xml'}));
      const result = checksById(data);
      for (const key of [
        'product_name_missing',
        'content_short_description_coverage',
        'content_long_description_coverage',
        'missing_image_url',
      ]) {
        expect(result[key].status, `${online} ${key}`).to.equal(expected);
        expect(result[key].findings, `${online} ${key}`).to.deep.equal([]);
        expect(result[key].missingInputs, `${online} ${key}`).to.include(
          'Confirm which catalogs belong to this site when supplying exports from multiple catalogs.',
        );
      }
    }
  });

  it('does not expose affected product IDs for a selection-blocked cycle', () => {
    const data = dataset([product('a', {variants: ['b']}), product('b', {variants: ['a']})], {
      sites: [createSite({siteId: 'A', source: 'a.xml'}), createSite({siteId: 'B', source: 'b.xml'})],
    });
    const check = checksById(data)['variation_graph_cycle'];
    expect(check.status).to.equal('not_assessed');
    expect(check.findings).to.deep.equal([]);
    expect(check.affectedEntities).to.deep.equal([]);
  });

  it('accepts Unicode identifiers', () => {
    const result = checksById(dataset([product('色-é')]));
    expect(result['missing_id'].status).to.equal('passed');
    expect(result['invalid_id_format'].status).to.equal('passed');
  });

  it('does not assert the failure condition in passed summaries', () => {
    const data = dataset([product('p', {customAttributes: {color: {default: ['blue']}}})]);
    const result = checksById(data);
    expect(result['invalid_id_format'].status).to.equal('passed');
    expect(result['invalid_id_format'].description.startsWith('No issue found by this check')).to.equal(true);
    expect(result['invalid_id_format'].findings).to.deep.equal([]);
    const failed = checksById(dataset([product(' p ')]))['invalid_id_format'];
    expect(failed.status).to.equal('failed');
    expect(failed.description).to.include('contain leading or trailing whitespace');
  });

  it('counts empty, whitespace and duplicate identifiers', () => {
    const result = checksById(dataset([product(''), product(' p '), product('p'), product('p')]));
    expect(result['missing_id'].findings[0].count).to.equal(1);
    expect(result['invalid_id_format'].findings[0].count).to.equal(1);
    expect(result['id_duplicate'].findings[0].count).to.equal(1);
  });

  it('does not treat the same ID in different catalogs as a duplicate', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'master',
          source: 'm.xml',
          products: [product('p', {names: {default: 'Name'}, catalogId: 'master'})],
        }),
        createCatalog({
          catalogId: 'storefront',
          source: 's.xml',
          products: [buildProduct('p', 's.xml', 'storefront')],
        }),
      ],
    });
    const result = checksById(data, {catalogIds: ['master', 'storefront']});
    expect(result['id_duplicate'].status).to.equal('passed');
    expect(result['product_name_missing'].status).to.equal('passed');
  });

  it('does not treat omitted flags as false or invalid', () => {
    const result = checksById(dataset([product('p')]));
    expect(result['flag_online_invalid_bool'].status).to.equal('passed');
    expect(result['flag_searchable_invalid_bool'].status).to.equal('passed');
  });

  it('validates explicit flags without assuming online and searchable', () => {
    const result = checksById(dataset([product('p', {online: {default: 'maybe'}, searchable: {default: 'false'}})]));
    expect(result['flag_online_invalid_bool'].status).to.equal('failed');
    expect(result['flag_searchable_invalid_bool'].status).to.equal('passed');
  });

  it('reports self reference, cycle and missing references separately', () => {
    const result = checksById(
      dataset([product('a', {variants: ['a', 'b']}), product('b', {variants: ['a', 'missing']})]),
    );
    expect(result['link_self_reference'].status).to.equal('failed');
    expect(result['variation_graph_cycle'].status).to.equal('failed');
    expect(result['variant_definition_missing'].status).to.equal('failed');
    expect(result['variant_definition_missing'].findings[0].examples).to.deep.equal(['catalog/b: variant missing']);
  });

  it('reports a missing variant without component completeness', () => {
    const result = checksById(dataset([product('a', {variants: ['omitted'], setProducts: ['other']})]));
    expect(result['variant_definition_missing'].status).to.equal('failed');
    expect(result['variant_definition_missing'].findings[0].examples).to.deep.equal(['catalog/a: variant omitted']);
    expect(result['variant_definition_missing'].missingInputs).to.deep.equal([]);
    expect(result['link_component_missing'].status).to.equal('failed');
    expect(result['link_component_missing'].findings[0].examples).to.deep.equal(['catalog/a: set member other']);
    expect(result['link_component_missing'].missingInputs).to.deep.equal([]);
  });

  it('checks missing components across supplied catalogs', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'catalog',
          source: 'catalog.xml',
          products: [
            product('bundle', {bundledProducts: ['present', 'missing-bundle']}),
            product('set', {setProducts: ['present', 'missing-set']}),
          ],
        }),
        createCatalog({catalogId: 'base', source: 'base.xml', products: [buildProduct('present', 'base.xml', 'base')]}),
      ],
    });
    const result = checksById(data, {catalogIds: ['catalog', 'base']})['link_component_missing'];
    expect(result.status).to.equal('failed');
    expect(result.findings[0].examples).to.deep.equal([
      'catalog/bundle: bundle component missing-bundle',
      'catalog/set: set member missing-set',
    ]);
    expect(result.missingInputs).to.deep.equal([]);
  });

  it('passes present components without catalog completeness', () => {
    const result = checksById(
      dataset([
        product('bundle', {bundledProducts: ['component']}),
        product('set', {setProducts: ['component']}),
        product('component'),
      ]),
    );
    expect(result['link_component_missing'].status).to.equal('passed');
    expect(result['link_component_missing'].missingInputs).to.deep.equal([]);
  });

  it('does not declare multiple groups for one variant invalid', () => {
    const data = dataset([
      product('m', {variationGroups: ['g1', 'g2']}),
      product('g1', {variants: ['v']}),
      product('g2', {variants: ['v']}),
      product('v'),
    ]);
    const result = checksById(data);
    expect(result['link_duplicate_reference'].status).to.equal('passed');
    expect(result['variation_graph_cycle'].status).to.equal('passed');
    expect(result['variant_definition_missing'].status).to.equal('passed');
    expect(result['variant_definition_missing'].missingInputs).to.deep.equal([]);
  });

  it('reports a missing variation group definition', () => {
    const check = checksById(dataset([product('base', {variationGroups: ['missing-group']})]))[
      'variant_definition_missing'
    ];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal(['catalog/base: variation group missing-group']);
    expect(check.missingInputs).to.deep.equal([]);
  });

  it('detects a repeated reference without inferring bundle quantities', () => {
    const result = checksById(
      dataset([product('m', {variants: ['v', 'v'], bundledProducts: ['x', 'x']}), product('v'), product('x')]),
    );
    expect(result['link_duplicate_reference'].findings[0].count).to.equal(1);
  });

  it('finds cycles in a long graph without recursion', () => {
    const products = Array.from({length: 1500}, (_, i) => product(String(i), {variants: [String(i + 1)]}));
    products.push(product('1500', {variants: ['1498']}));
    const result = checksById(dataset(products));
    expect(result['variation_graph_cycle'].status).to.equal('failed');
    expect(result['variation_graph_cycle'].findings).to.deep.equal([
      {examples: ['1498 > 1499 > 1500 > 1498'], count: 1},
    ]);
    expect(result['variation_graph_cycle'].affectedScope!.affectedCount).to.equal(3);
  });

  it('shows closed cycle chains without incoming products or relationship types', () => {
    const products = [
      product('entry', {variants: ['a']}),
      product('a', {setProducts: ['b']}),
      product('b', {bundledProducts: ['c']}),
      product('c', {variationGroups: ['a']}),
      product('x', {variants: ['y']}),
      product('y', {variants: ['x']}),
      product('self', {variants: ['self']}),
    ];
    for (const ordered of [products, [...products].reverse()]) {
      const check = checksById(dataset(ordered))['variation_graph_cycle'];
      expect(check.findings).to.deep.equal([{examples: ['a > b > c > a', 'x > y > x'], count: 2}]);
      expect(check.affectedScope!.affectedCount).to.equal(5);
      expect(check.affectedEntities.map((entity) => entity.productId).sort()).to.deep.equal(['a', 'b', 'c', 'x', 'y']);
    }
  });

  it('does not invent cycles from cross-catalog relationship conflicts', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'a',
          source: 'a.xml',
          products: [buildProduct('p', 'a.xml', 'a', {variants: ['q']}), buildProduct('q', 'a.xml', 'a')],
        }),
        createCatalog({
          catalogId: 'b',
          source: 'b.xml',
          products: [
            buildProduct('p', 'b.xml', 'b', {variants: ['r']}),
            buildProduct('q', 'b.xml', 'b', {variants: ['p']}),
          ],
        }),
      ],
    });
    expect(checksById(data)['variation_graph_cycle'].status).to.equal('not_assessed');
  });

  it('accepts a name in any exported locale', () => {
    for (const locale of ['default', 'en_US', 'fr-fr']) {
      const check = checksById(dataset([product('p', {names: {[locale]: 'Product'}})]))['product_name_missing'];
      expect(check.status, locale).to.equal('passed');
      expect(check.missingInputs, locale).to.deep.equal([]);
      expect(check.findings, locale).to.deep.equal([]);
    }
  });

  it('reports absent names with assessed source counts', () => {
    const data = dataset([
      product('absent'),
      product('also-absent'),
      product('named', {names: {'en-us': '', 'fr-fr': 'Product'}}),
      product('offline', {online: {default: 'false'}}),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('failed');
    expect(check.missingInputs).to.deep.equal([]);
    expect(check.findings[0].examples).to.deep.equal(['absent', 'also-absent']);
    expect(new Set(check.affectedEntities.map((row) => row.productId))).to.deep.equal(
      new Set(['absent', 'also-absent']),
    );
    expect(check.affectedScope!.assessedCount).to.equal(3);
    expect(check.affectedScope!.affectedCount).to.equal(2);
  });

  it('fails an explicit empty or whitespace name', () => {
    for (const value of ['', ' \t\n']) {
      const check = checksById(dataset([product('blank', {names: {default: value}})]))['product_name_missing'];
      expect(check.status).to.equal('failed');
      expect(check.missingInputs).to.deep.equal([]);
      expect(check.findings[0].examples).to.deep.equal(['blank']);
      expect(check.affectedScope!.affectedCount).to.equal(1);
    }
  });

  it('reports absent and explicit blank names', () => {
    const check = checksById(dataset([product('absent'), product('blank', {names: {'en-us': ''}})]))[
      'product_name_missing'
    ];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal(['absent', 'blank']);
    expect(check.missingInputs).to.deep.equal([]);
  });

  it('traverses multiple ancestor levels for absent and blank names', () => {
    const data = dataset([
      product('master', {variationGroups: ['group'], names: {'fr-fr': 'Product'}}),
      product('group', {variants: ['absent', 'blank'], names: {default: ' '}}),
      product('absent'),
      product('blank', {names: {default: ''}}),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('passed');
    expect(check.missingInputs).to.deep.equal([]);
    expect(check.findings).to.deep.equal([]);
  });

  it('lets a variation group use the master name in any locale', () => {
    const data = dataset([
      product('master', {variationGroups: ['group'], names: {'fr-fr': 'Product'}}),
      product('group', {variants: ['variant']}),
      product('variant'),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('passed');
    expect(check.missingInputs).to.deep.equal([]);
  });

  it('does not require variants to have their own master content', () => {
    const data = dataset([product('master', {variants: ['variant'], names: {default: 'Name'}}), product('variant')]);
    expect(checksById(data)['product_name_missing'].status).to.equal('passed');
  });

  it('resolves a name per product through the master ancestor', () => {
    const data = dataset([
      product('master', {variants: ['variant'], names: {default: 'Master name'}}),
      product('variant', {names: {default: ''}}),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('passed');
    expect(check.affectedScope!.unit).to.equal('source_product_definitions');
    expect(check.affectedScope!.assessedCount).to.equal(2);
  });

  it('resolves a name through the variation group ancestor', () => {
    const data = dataset([
      product('master', {variationGroups: ['group']}),
      product('group', {variants: ['variant'], names: {default: 'Group name'}}),
      product('variant'),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal(['master']);
    expect(check.missingInputs).to.deep.equal([]);
    expect(check.affectedScope!.assessedCount).to.equal(3);
  });

  it('does not let a named child satisfy a blank master or sibling', () => {
    const data = dataset([
      product('master', {variants: ['named', 'unnamed'], names: {default: ''}}),
      product('named', {names: {default: 'Child name'}}),
      product('unnamed'),
    ]);
    const check = checksById(data)['product_name_missing'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples).to.deep.equal(['master', 'unnamed']);
    expect(check.missingInputs).to.deep.equal([]);
  });

  it('terminates on cyclic name ancestry', () => {
    const first = product('a', {names: {default: ''}});
    const second = product('b');
    const values = ancestorValues(
      first,
      new Map([
        ['a', [first]],
        ['b', [second]],
      ]),
      new Map([
        [first, [second]],
        [second, [first]],
      ]),
      'display-name',
    );
    expect(values).to.deep.equal(['']);
  });

  it('accepts a non-empty description in any exported locale', () => {
    for (const kind of KINDS) {
      for (const locale of ['default', 'en_US', 'fr-fr']) {
        const data = dataset([product('p', descriptions(kind, {other: '', [locale]: 'Details'}))]);
        const check = checksById(data)[`content_${kind}_description_coverage`];
        expect(check.status, `${kind} ${locale}`).to.equal('passed');
        expect(check.missingInputs, `${kind} ${locale}`).to.deep.equal([]);
        expect(check.findings, `${kind} ${locale}`).to.deep.equal([]);
      }
    }
  });

  it('reports absent descriptions with source counts', () => {
    for (const kind of KINDS) {
      const check = checksById(dataset([product('absent'), product('also-absent')]))[
        `content_${kind}_description_coverage`
      ];
      expect(check.status, kind).to.equal('failed');
      expect(check.missingInputs, kind).to.deep.equal([]);
      expect(check.findings[0].examples, kind).to.deep.equal(['absent', 'also-absent']);
      expect(new Set(check.affectedEntities.map((row) => row.productId)), kind).to.deep.equal(
        new Set(['absent', 'also-absent']),
      );
      expect(check.affectedScope!.assessedCount, kind).to.equal(2);
      expect(check.affectedScope!.affectedCount, kind).to.equal(2);
    }
  });

  it('fails an explicit empty or whitespace description', () => {
    for (const kind of KINDS) {
      for (const value of ['', ' \t\n']) {
        const data = dataset([product('blank', descriptions(kind, {default: value}))]);
        const check = checksById(data)[`content_${kind}_description_coverage`];
        expect(check.status, kind).to.equal('failed');
        expect(check.missingInputs, kind).to.deep.equal([]);
        expect(check.findings[0].examples, kind).to.deep.equal(['blank']);
        expect(check.affectedScope!.unit, kind).to.equal('source_product_definitions');
        expect(check.affectedScope!.affectedCount, kind).to.equal(1);
        expect(check.affectedEntities[0].attributeId, kind).to.equal(`${kind}-description`);
      }
    }
  });

  it('reports absent and explicit blank descriptions', () => {
    for (const kind of KINDS) {
      const data = dataset([
        product('absent'),
        product('blank', descriptions(kind, {default: ''})),
        product('offline', {online: {default: 'false'}}),
      ]);
      const check = checksById(data)[`content_${kind}_description_coverage`];
      expect(check.status, kind).to.equal('failed');
      expect(check.findings[0].examples, kind).to.deep.equal(['absent', 'blank']);
      expect(check.missingInputs, kind).to.deep.equal([]);
      expect(check.affectedScope!.assessedCount, kind).to.equal(2);
    }
  });

  it('resolves descriptions through base and variation group ancestors', () => {
    for (const kind of KINDS) {
      for (const owner of ['base', 'group']) {
        const data = dataset([
          product('base', {variationGroups: ['group']}),
          product('group', {variants: ['variant']}),
          product('variant', descriptions(kind, {default: ''})),
        ]);
        const target = data.catalogs[0].products[owner === 'base' ? 0 : 1];
        const map = new Map([['fr-fr', 'Details']]);
        if (kind === 'short') target.shortDescriptions = map;
        else target.longDescriptions = map;
        const check = checksById(data)[`content_${kind}_description_coverage`];
        const label = `${kind} ${owner}`;
        expect(check.status, label).to.equal(owner === 'base' ? 'passed' : 'failed');
        expect(check.missingInputs, label).to.deep.equal([]);
        expect(check.findings.length > 0 ? check.findings[0].examples : [], label).to.deep.equal(
          owner === 'base' ? [] : ['base'],
        );
        expect(check.affectedScope!.assessedCount, label).to.equal(3);
      }
    }
  });

  it('does not let a child description satisfy a blank base or sibling', () => {
    for (const kind of KINDS) {
      const data = dataset([
        product('base', {variants: ['described', 'undescribed'], ...descriptions(kind, {default: ''})}),
        product('described', descriptions(kind, {default: 'Details'})),
        product('undescribed'),
      ]);
      const check = checksById(data)[`content_${kind}_description_coverage`];
      expect(check.status, kind).to.equal('failed');
      expect(check.findings[0].examples, kind).to.deep.equal(['base', 'undescribed']);
      expect(check.missingInputs, kind).to.deep.equal([]);
    }
  });

  it('reports absent content for a partial source', () => {
    const result = checksById(dataset([product('variant-only')]));
    for (const key of [
      'product_name_missing',
      'content_short_description_coverage',
      'content_long_description_coverage',
    ]) {
      expect(result[key].status, key).to.equal('failed');
      expect(result[key].findings[0].examples, key).to.deep.equal(['variant-only']);
    }
    expect(result['missing_id'].status).to.equal('passed');
  });

  it('reports a master without a name even with an omitted child', () => {
    const result = checksById(dataset([product('master', {variants: ['omitted-child']})]));
    expect(result['product_name_missing'].status).to.equal('failed');
    expect(result['product_name_missing'].findings[0].examples).to.deep.equal(['master']);
    expect(result['missing_image_url'].status).to.equal('failed');
  });

  it('keeps present partial source fields observable', () => {
    const data = dataset([
      product('unknown-type', {names: {default: 'Name'}, images: [img({view_type: 'large', path: 'p.jpg'})]}),
    ]);
    const result = checksById(data);
    expect(result['product_name_missing'].status).to.equal('passed');
    expect(result['missing_image_url'].status).to.equal('passed');
    expect(result['image_path_invalid'].status).to.equal('passed');
  });

  it('preserves offline site inapplicability without a content policy', () => {
    const data = dataset([product('p', {productType: 'standalone', online: {A: 'false', B: 'true'}})]);
    for (const siteId of ['A', 'B']) {
      const result = checksById(data, {siteId});
      expect(result['product_name_missing'].status, siteId).to.equal(siteId === 'A' ? 'not_applicable' : 'failed');
    }
  });

  it('reports an absent name without a content policy', () => {
    const result = checksById(dataset([product('p')]));
    expect(result['product_name_missing'].status).to.equal('failed');
    expect(result['product_name_missing'].findings[0].examples).to.deep.equal(['p']);
  });

  it('preserves offline storefront inapplicability for content and images', () => {
    for (const masterOnline of [{} as Record<string, string>, {default: 'true'}]) {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'master',
            source: 'm.xml',
            products: [buildProduct('p', 'm.xml', 'master', {online: masterOnline})],
          }),
          createCatalog({
            catalogId: 'store',
            source: 's.xml',
            products: [buildProduct('p', 's.xml', 'store', {online: {S: 'false'}})],
          }),
        ],
        sites: [createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'})],
      });
      const result = checksById(data, {siteId: 'S', catalogIds: ['master', 'store']});
      for (const key of ['product_name_missing', 'missing_image_url']) {
        expect(result[key].status, key).to.equal('not_applicable');
        expect(result[key].findings, key).to.deep.equal([]);
      }
      expect(result['category_missing_unknown'].findings).to.deep.equal([]);
    }
  });

  it('does not produce content actions for conflicting online definitions', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'master',
          source: 'm.xml',
          products: [buildProduct('p', 'm.xml', 'master', {online: {S: 'true'}})],
        }),
        createCatalog({
          catalogId: 'store',
          source: 's.xml',
          products: [buildProduct('p', 's.xml', 'store', {online: {S: 'false'}})],
        }),
      ],
      sites: [createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'})],
    });
    const result = checksById(data, {siteId: 'S', catalogIds: ['master', 'store']});
    for (const key of [
      'product_name_missing',
      'content_short_description_coverage',
      'content_long_description_coverage',
      'missing_image_url',
    ]) {
      expect(result[key].status, key).to.equal('not_assessed');
      expect(result[key].findings, key).to.deep.equal([]);
      expect(
        result[key].missingInputs.some((v) => v.includes('conflicting source definitions')),
        key,
      ).to.equal(true);
    }
  });

  it('does not treat exact description repetition as a quality verdict', () => {
    const data = dataset([
      product('p', {
        names: {'en-us': 'Product'},
        shortDescriptions: {'en-us': 'Product'},
        longDescriptions: {'en-us': 'Useful product details'},
      }),
    ]);
    const result = checksById(data);
    expect(result['content_short_description_coverage'].status).to.equal('passed');
    expect(result['content_long_description_coverage'].status).to.equal('passed');
    expect(result['description_equals_name'].findings[0].count).to.equal(1);
    expect(result['description_equals_name'].description).to.equal(
      result['description_equals_name'].definition.description,
    );
  });

  it('accepts any image view and leaves path validation separate', () => {
    const cases: Array<[Array<Partial<ProductImage>>, string]> = [
      [[], 'failed'],
      [[{view_type: 'large', path: 'products/p.jpg'}], 'passed'],
      [[{view_type: 'swatch', path: 'swatch.jpg'}], 'passed'],
      [[{path: ''}], 'passed'],
      [[{path: 'javascript:broken'}], 'passed'],
      [[{}], 'passed'],
    ];
    for (const [images, expected] of cases) {
      const label = JSON.stringify(images);
      const result = checksById(dataset([product('p', {images: images.map((i) => img(i))})]))['missing_image_url'];
      expect(result.status, label).to.equal(expected);
      expect(result.missingInputs, label).to.deep.equal([]);
      expect(result.findings.length > 0 ? result.findings[0].examples : [], label).to.deep.equal(
        expected === 'failed' ? ['p'] : [],
      );
      expect(result.affectedScope!.assessedCount, label).to.equal(1);
      expect(result.affectedScope!.affectedCount, label).to.equal(expected === 'failed' ? 1 : 0);
    }
  });

  it('allows variant and group image inheritance from the base', () => {
    for (const grouped of [false, true]) {
      for (const hasImage of [false, true]) {
        const base = product('base', {
          images: hasImage ? [img({view_type: 'small', path: 'base.jpg'})] : [],
          ...(grouped ? {variationGroups: ['group']} : {variants: ['variant']}),
        });
        const products = [base, product('variant')];
        if (grouped) products.push(product('group', {variants: ['variant']}));
        const result = checksById(dataset(products))['missing_image_url'];
        const label = `grouped=${grouped} hasImage=${hasImage}`;
        expect(result.status, label).to.equal(hasImage ? 'passed' : 'failed');
        expect(result.findings.length > 0 ? result.findings[0].examples : [], label).to.deep.equal(
          hasImage ? [] : [grouped ? 'group' : 'base'],
        );
      }
    }
  });

  it('detects malformed URLs without any network access', () => {
    const data = dataset([
      product('p', {
        images: [
          img({path: 'javascript:bad'}),
          img({path: 'https://bad host/p.jpg'}),
          img({path: 'https://good.example/p.jpg'}),
        ],
      }),
    ]);
    const original = net.Socket.prototype.connect;
    net.Socket.prototype.connect = (() => {
      throw new Error('network use is forbidden');
    }) as typeof net.Socket.prototype.connect;
    try {
      expect(checksById(data)['image_path_invalid'].findings[0].count).to.equal(2);
    } finally {
      net.Socket.prototype.connect = original;
    }
  });

  it('preserves malformed image locales in examples and affected entities', () => {
    const result = checksById(
      dataset([
        product('p', {
          images: [
            img({view_type: 'large', locale: 'en-us', path: 'javascript:bad'}),
            img({view_type: 'large', locale: 'fr-fr', path: 'javascript:bad'}),
            img({view_type: 'small', path: 'javascript:other'}),
          ],
        }),
        product('valid', {images: [img({path: 'valid.jpg'})]}),
      ]),
    )['image_path_invalid'];

    expect(result.status).to.equal('failed');
    expect(result.findings).to.deep.equal([
      {
        examples: [
          "catalog/p: view=large, locale=en-us, path='javascript:bad'",
          "catalog/p: view=large, locale=fr-fr, path='javascript:bad'",
          "catalog/p: view=small, locale=(unspecified), path='javascript:other'",
        ],
        count: 3,
      },
    ]);
    expect(result.affectedScope!.assessedCount).to.equal(2);
    expect(result.affectedScope!.affectedCount).to.equal(1);
    expect(result.affectedScope!.locales).to.deep.equal(['en-us', 'fr-fr']);
    expect(
      result.affectedEntities.map(({productId, attributeId, locale, source}) => ({
        productId,
        attributeId,
        locale,
        source,
      })),
    ).to.deep.equal([
      {productId: 'p', attributeId: 'images', locale: '', source: 'catalog.xml'},
      {productId: 'p', attributeId: 'images', locale: 'en-us', source: 'catalog.xml'},
      {productId: 'p', attributeId: 'images', locale: 'fr-fr', source: 'catalog.xml'},
    ]);
  });

  it('treats source sort values as observations, not target configuration', () => {
    const result = checksById(dataset([product('p', {customAttributes: {color: {default: ['blue']}}})]));
    expect(result['sort_attr_missing'].status).to.equal('not_assessed');
  });

  it('reports a missing category without catalog completeness', () => {
    const data = dataset([product('p')]);
    data.catalogs[0].categoryIds = ['root', 'root'];
    data.catalogs[0].assignments = [
      ['p', 'unknown'],
      ['absent', 'root'],
    ];
    const result = checksById(data);
    expect(result['category_duplicate'].status).to.equal('failed');
    expect(result['category_unknown'].status).to.equal('failed');
    expect(result['category_product_unknown'].status).to.equal('failed');
    expect(result['category_unknown'].findings[0].examples).to.deep.equal(['catalog/p -> unknown']);
    expect(result['category_unknown'].missingInputs).to.deep.equal([]);
    expect(result['category_product_unknown'].findings[0].examples).to.deep.equal(['catalog/absent -> root']);
    expect(result['category_product_unknown'].missingInputs).to.deep.equal([]);
  });

  it('resolves a category product reference across supplied catalogs', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({catalogId: 'store', source: 'store.xml', categoryIds: ['root'], assignments: [['p', 'root']]}),
        createCatalog({catalogId: 'base', source: 'base.xml', products: [buildProduct('p', 'base.xml', 'base')]}),
      ],
    });
    const result = checksById(data, {catalogIds: ['store', 'base']})['category_product_unknown'];
    expect(result.status).to.equal('passed');
    expect(result.missingInputs).to.deep.equal([]);
  });

  it('reports a missing category product across supplied catalogs', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'store',
          source: 'store.xml',
          categoryIds: ['root'],
          assignments: [
            ['p', 'root'],
            ['absent', 'root'],
          ],
        }),
        createCatalog({catalogId: 'base', source: 'base.xml', products: [buildProduct('p', 'base.xml', 'base')]}),
      ],
    });
    const result = checksById(data, {catalogIds: ['store', 'base']})['category_product_unknown'];
    expect(result.status).to.equal('failed');
    expect(result.findings[0].examples).to.deep.equal(['store/absent -> root']);
    expect(result.missingInputs).to.deep.equal([]);
  });

  it('does not resolve an assignment from a category defined in another catalog', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'catalog',
          source: 'catalog.xml',
          products: [product('p')],
          assignments: [['p', 'other-category']],
        }),
        createCatalog({catalogId: 'other', source: 'other.xml', categoryIds: ['other-category']}),
      ],
    });
    const result = checksById(data, {catalogIds: ['catalog', 'other']})['category_unknown'];
    expect(result.status).to.equal('failed');
    expect(result.findings[0].examples).to.deep.equal(['catalog/p -> other-category']);
  });

  it('passes a present category without catalog completeness', () => {
    const data = dataset([product('p')]);
    data.catalogs[0].categoryIds = ['root'];
    data.catalogs[0].assignments = [['p', 'root']];
    const result = checksById(data)['category_unknown'];
    expect(result.status).to.equal('passed');
    expect(result.missingInputs).to.deep.equal([]);
  });

  it('checks category assignment without a requirement declaration', () => {
    const data = dataset([product('p')]);
    expect(checksById(data)['category_missing_unknown'].status).to.equal('failed');
    data.catalogs[0].categoryIds = ['root'];
    data.catalogs[0].assignments = [['p', 'root']];
    const result = checksById(data);
    expect(result['category_missing_unknown'].status).to.equal('passed');
    expect(result['category_missing_unknown'].findings).to.deep.equal([]);
  });

  it('does not require a storefront binding for category assignment', () => {
    const sites = [
      createSite({siteId: 'S', source: 'preferences.xml', unresolvedSettings: ['catalog_id']}),
      createSite({siteId: 'S', source: 'preferences.xml', catalogId: 'different-storefront'}),
    ];
    for (const site of sites) {
      const result = checksById(dataset([product('p')], {sites: [site]}), {siteId: 'S'});
      expect(result['category_missing_unknown'].status).to.equal('failed');
      expect(result['category_missing_unknown'].findings[0].examples).to.deep.equal(['p']);
    }
  });

  it('requires a selected scope for multi-site content', () => {
    const data = dataset([product('p', {productType: 'standalone'})], {
      sites: [createSite({siteId: 'A', source: 'a.xml'}), createSite({siteId: 'B', source: 'b.xml'})],
    });
    expect(checksById(data)['product_name_missing'].status).to.equal('not_assessed');
    expect(checksById(data, {siteId: 'A'})['product_name_missing'].status).to.equal('failed');
  });

  it('uses all supplied catalog content by default', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'A',
          source: 'a.xml',
          products: [buildProduct('p', 'a.xml', 'A', {productType: 'standalone'})],
        }),
        createCatalog({
          catalogId: 'B',
          source: 'b.xml',
          products: [buildProduct('p', 'b.xml', 'B', {names: {default: "Other site's name"}})],
        }),
      ],
      sites: [
        createSite({siteId: 'S1', source: 's1.xml', catalogId: 'A'}),
        createSite({siteId: 'S2', source: 's2.xml', catalogId: 'B'}),
      ],
    });
    expect(checksById(data, {siteId: 'S1'})['product_name_missing'].status).to.equal('passed');
    expect(checksById(data, {siteId: 'S1', catalogIds: ['A']})['product_name_missing'].status).to.equal('failed');
  });

  it('bounds examples but keeps counts complete', () => {
    const data = dataset(Array.from({length: 73}, (_, i) => product(` p${i} `)));
    const result = checksById(data)['invalid_id_format'];
    expect(result.findings[0].count).to.equal(73);
    expect(result.findings[0].examples).to.have.length(10);
  });
});
