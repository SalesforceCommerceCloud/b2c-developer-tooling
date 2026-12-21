/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {attributeDefinition} from './attribute-fixtures.js';
import {
  prepareAttributePresenceContext,
  prepareAttributeRelationships,
  requiredCheck,
  resolveAttributePresence,
  resolveMandatoryAttributes,
  runAttributeChecks,
  type AttributeDefinition,
  type PresenceInputs,
} from '../../../src/operations/agentic-search-readiness/attribute-checks.js';
import {selectCustomAttributesBySite} from '../../../src/operations/agentic-search-readiness/attribute-values.js';
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createProduct,
  createSite,
  type AttributeGroup,
  type CheckResult,
  type Dataset,
  type Product,
  type ProductCustomAttribute,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {buildSourceScope} from '../../../src/operations/agentic-search-readiness/source-scope.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const defn = attributeDefinition;
const rec = (attributeId: string, locale: string, siteId: string, values: string[]): ProductCustomAttribute => ({
  attributeId,
  locale,
  siteId,
  values,
});
const prod = (productId: string, source: string, catalogId: string, extra: Partial<Product> = {}): Product =>
  createProduct({productId, source, catalogId, ...extra});
const flags = (values: Record<string, string>): Map<string, string> => new Map(Object.entries(values));
const details = (...ids: string[]): AttributeGroup => ({
  groupId: 'details',
  source: 'metadata.xml',
  attributes: ids.map((attributeId) => ({attributeId, system: false})),
});
const byId = (checks: CheckResult[]): Record<string, CheckResult> =>
  Object.fromEntries(checks.map((check) => [check.errorCode, check]));
const entityIds = (check: CheckResult): Set<string> =>
  new Set(check.affectedEntities.map((entity) => entity.productId));
const mandatoryMaterial = (): ReturnType<typeof defn> =>
  defn({attribute_id: 'material', type: 'string', mandatory_flag: 'true'});
const knownDefinitions = (dataset: Dataset): Map<string, AttributeDefinition> =>
  new Map(dataset.productAttributeDefinitions.map((row) => [row.attribute_id as string, row]));

// XML builders for the exported metadata and catalog files.
function definition(field = 'material', extra = ''): string {
  return (
    `<attribute-definition attribute-id="${field}"><type>string</type>` +
    `<mandatory-flag>true</mandatory-flag>${extra}</attribute-definition>`
  );
}
function group(field = 'material', groupId = 'details'): string {
  return `<attribute-group group-id="${groupId}"><attribute attribute-id="${field}"/></attribute-group>`;
}
function product(pid: string, body = ''): string {
  return `<product product-id="${pid}">${body}</product>`;
}
function value(text: string, field = 'material', attributes = ''): string {
  return `<custom-attributes><custom-attribute attribute-id="${field}" ${attributes}>${text}</custom-attribute></custom-attributes>`;
}

/** Writes metadata and catalog XML to a temporary directory, loads them and runs the attribute checks. */
async function assess(
  products: string,
  options: {definitions?: string; groups?: string; categories?: string; extra?: string; siteId?: string} = {},
): Promise<[Dataset, Record<string, CheckResult>]> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  try {
    const metadata = path.join(directory, 'metadata.xml');
    fs.writeFileSync(
      metadata,
      '<metadata><type-extension type-id="Product"><custom-attribute-definitions>' +
        (options.definitions ?? definition()) +
        '</custom-attribute-definitions><group-definitions>' +
        (options.groups ?? group()) +
        '</group-definitions></type-extension>' +
        (options.extra ?? '') +
        '</metadata>',
    );
    const catalog = path.join(directory, 'catalog.xml');
    fs.writeFileSync(catalog, `<catalog catalog-id="master">${options.categories ?? ''}${products}</catalog>`);
    const data = await loadInputs([metadata, catalog]);
    expect(data.inputErrors).to.have.length(0);
    const dataset = prepareDataset(data, {siteId: options.siteId ?? '', catalogIds: []});
    return [dataset, byId(await runAttributeChecks(dataset))];
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

/** The mandatory attributes that apply to the first product of the first catalog. */
function mandatoryFor(data: Dataset): ReturnType<typeof resolveMandatoryAttributes> {
  const scope = buildSourceScope(data);
  return resolveMandatoryAttributes(
    data.catalogs[0].products[0],
    data,
    scope,
    knownDefinitions(data),
    prepareAttributeRelationships(scope),
    new Map(),
  );
}

const CONFLICT_GAP = (productId: string): string =>
  `Cannot assess attribute material for product ${productId} because exported values conflict for the selected site and locale. ` +
  'Supply matching exports from the same environment and download window.';
const MISSING_METADATA =
  'Export product custom attribute definitions in the Business Manager by selecting ' +
  '"Global Data" in the "Data Units to Export". Missing definitions for the following attributes: ';
const MISSING_SITE_METADATA = "The site metadata doesn't contain definitions for these product custom attributes: ";

describe('operations/agentic-search-readiness/attribute-requirements', () => {
  describe('AttributeRequirementsTest', () => {
    it('rejects mismatched attribute IDs in the presence context before site selection', () => {
      for (const siteId of ['default', 'OtherStore']) {
        expect(() =>
          prepareAttributePresenceContext('shirt', 'material', 'MainStore', [
            rec('material', 'default', 'default', ['cotton']),
            rec('color', 'default', siteId, ['red']),
          ]),
        ).to.throw(Error, "Expected only custom attributes with attribute_id='material'");
      }
    });

    it('accepts empty attributes in the presence context', () => {
      const context = prepareAttributePresenceContext('shirt', 'material', 'MainStore', []);
      expect(context.attributes).to.deep.equal([]);
      expect(context.blocked).to.equal(false);
      expect(context.gaps).to.have.length(0);
      expect(context.groupGaps).to.have.length(0);
    });

    it('excludes only explicitly offline products from required attributes', async () => {
      const cases: Array<[Record<string, string>, boolean]> = [
        [{default: 'true'}, false],
        [{default: 'false'}, true],
        [{default: '0'}, true],
        [{}, false],
        [{default: 'false', US: 'true'}, false],
        [{default: 'true', US: 'false'}, true],
      ];
      for (const [online, excluded] of cases) {
        const data = createDataset({
          catalogs: [
            createCatalog({
              catalogId: 'base',
              source: 'base.xml',
              products: [
                prod('missing', 'base.xml', 'base', {online: flags(online)}),
                prod('present', 'base.xml', 'base', {
                  online: flags(online),
                  customAttributeRecords: [rec('material', 'default', 'default', ['cotton'])],
                }),
              ],
            }),
            createCatalog({
              catalogId: 'store',
              source: 'store.xml',
              products: [
                prod('visible', 'store.xml', 'store', {
                  customAttributeRecords: [rec('material', 'default', 'default', ['silk'])],
                }),
              ],
              assignments: [
                ['missing', 'category'],
                ['present', 'category'],
              ],
            }),
          ],
          sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
          productAttributeDefinitions: [mandatoryMaterial()],
          productAttributeGroups: [details('material')],
        });
        const check = byId(await runAttributeChecks(data))['attribute_required_missing'];
        expect(check.status).to.equal(excluded ? 'passed' : 'review');
        expect(entityIds(check)).to.deep.equal(excluded ? new Set() : new Set(['missing']));
        expect(check.affectedScope!.assessedCount).to.equal(excluded ? 1 : 3);
        expect(check.missingInputs).to.have.length(0);
      }
    });

    it('lets an online variant inherit a required value from offline sources', async () => {
      for (const source of ['base', 'group']) {
        const material = rec('material', 'default', 'default', ['cotton']);
        const base = prod('base', 'catalog.xml', 'master', {
          online: flags({default: 'false'}),
          variants: ['variant'],
          variationGroups: source === 'group' ? ['group'] : [],
          customAttributeRecords: source === 'base' ? [material] : [],
        });
        const products = [base, prod('variant', 'catalog.xml', 'master', {online: flags({default: 'true'})})];
        if (source === 'group') {
          products.push(
            prod('group', 'catalog.xml', 'master', {
              online: flags({default: 'false'}),
              variants: ['variant'],
              customAttributeRecords: [material],
            }),
          );
        }
        const data = createDataset({
          catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
          productAttributeDefinitions: [mandatoryMaterial()],
          productAttributeGroups: [details('material')],
        });
        const check = byId(await runAttributeChecks(data))['attribute_required_missing'];
        expect(check.status, source).to.equal('passed');
        expect(check.affectedScope!.assessedCount).to.equal(1);
        expect(check.findings).to.have.length(0);
        expect(check.missingInputs).to.have.length(0);
      }
    });

    it('does not let a dictionary-only value satisfy a mandatory attribute', async () => {
      const row = prod('p', 'catalog.xml', 'master', {
        customAttributes: new Map([['material', new Map([['default', ['stale']]])]]),
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products: [row]})],
        productAttributeDefinitions: [mandatoryMaterial()],
        productAttributeGroups: [details('material')],
      });
      const checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_required_missing'].status).to.equal('review');
      expect(checks['attribute_required_missing'].findings.length).to.be.greaterThan(0);
    });

    it('keeps explicit groups separate from base owners in prepared relationships', () => {
      const products = [
        prod('base', 'catalog.xml', 'master', {variants: ['direct', 'member'], variationGroups: ['g']}),
        prod('g', 'catalog.xml', 'master', {variants: ['member', 'group-only']}),
        prod('direct', 'catalog.xml', 'master'),
        prod('member', 'catalog.xml', 'master'),
        prod('group-only', 'catalog.xml', 'master'),
      ];
      const scope = buildSourceScope(
        createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]}),
      );
      const relationships = prepareAttributeRelationships(scope);
      expect(relationships.parents).to.deep.equal(
        new Map([
          ['direct', new Set(['base'])],
          ['member', new Set(['base'])],
          ['g', new Set(['base'])],
          ['group-only', new Set(['base'])],
        ]),
      );
      expect(relationships.variationGroupIds).to.deep.equal(new Set(['g']));
      expect(relationships.groupsForChild).to.deep.equal(
        new Map([
          ['member', new Set(['g'])],
          ['group-only', new Set(['g'])],
        ]),
      );
      expect(relationships.baseGroups).to.deep.equal(
        new Map([
          ['base', new Set(['g'])],
          ['direct', new Set()],
          ['member', new Set()],
          ['group-only', new Set()],
        ]),
      );
      expect(relationships.badRelationships.size).to.equal(0);
      expect(relationships.cyclic.size).to.equal(0);
    });

    it('propagates conflicts and unresolved cycles only to descendants in prepared relationships', () => {
      const products = [
        prod('conflict', 'catalog.xml', 'master', {variants: ['child']}),
        prod('conflict', 'catalog.xml', 'master', {variants: ['other']}),
        prod('child', 'catalog.xml', 'master', {variants: ['descendant']}),
        prod('one', 'catalog.xml', 'master', {variants: ['two']}),
        prod('two', 'catalog.xml', 'master', {variants: ['one', 'dependent']}),
        ...['other', 'descendant', 'dependent', 'independent'].map((id) => prod(id, 'catalog.xml', 'master')),
      ];
      const scope = buildSourceScope(
        createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]}),
      );
      const relationships = prepareAttributeRelationships(scope);
      expect(relationships.badRelationships).to.deep.equal(new Set(['conflict', 'child', 'other', 'descendant']));
      expect(relationships.cyclic).to.deep.equal(new Set(['one', 'two', 'dependent']));
    });

    it('passes preselected contexts to required inheritance', () => {
      const products = [
        prod('base', 'catalog.xml', 'master', {variants: ['direct', 'grouped', 'inherited'], variationGroups: ['g']}),
        prod('g', 'catalog.xml', 'master', {variants: ['grouped']}),
        prod('direct', 'catalog.xml', 'master'),
        prod('grouped', 'catalog.xml', 'master'),
        prod('inherited', 'catalog.xml', 'master'),
        prod('conflict', 'catalog.xml', 'master'),
      ];
      const rows: Array<[Product, string, string]> = [
        [products[0], 'base-default', 'base-US'],
        [products[1], 'group-default', 'group-US'],
        [products[2], 'direct-default', 'direct-US'],
        [products[3], '', '   '],
        [products[4], '', ''],
        [products[5], 'default', 'one'],
      ];
      for (const [row, defaultValue, override] of rows) {
        row.customAttributeRecords = [
          rec('material', 'default', 'default', [defaultValue]),
          rec('material', 'default', 'US', [override]),
          rec('material', 'fr', 'default', ['fr-default']),
          rec('material', 'fr', 'US', ['']),
        ];
      }
      products[5].customAttributeRecords.push(rec('material', 'default', 'US', ['two']));
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
        selectedSiteId: 'US',
        productAttributeGroups: [details('material')],
      });
      const known = new Map([['material', defn({mandatory_flag: 'true', type: 'string'})]]);

      const resolve = (productId: string, attributeId: string, inputs: PresenceInputs): [boolean, string[]] => {
        const contexts = inputs.contextsByProductAndAttr;
        for (const [current, expected] of [
          ['base', 'base-US'],
          ['g', 'group-US'],
          ['direct', 'direct-US'],
          ['grouped', ''],
          ['inherited', ''],
        ]) {
          const context = contexts.get(current)!.get(attributeId)!;
          expect(context.attributes.map((attr) => [attr.locale, attr.values])).to.deep.equal([
            ['default', [expected]],
            ['fr', ['fr-default']],
          ]);
          expect(context.gaps).to.have.length(0);
          expect(context.groupGaps).to.have.length(0);
        }
        expect(contexts.get('conflict')!.get(attributeId)!.groupGaps).to.deep.equal([CONFLICT_GAP('conflict')]);
        // Deviation: resolution cannot reach the site selection through a patched module, because it receives
        // only the contexts; the selection count below shows that nothing selects late.
        return resolveAttributePresence(productId, attributeId, inputs);
      };
      let selections = 0;
      const check = requiredCheck(data, buildSourceScope(data), known, [], new Set(), [], {
        resolveAttributePresence: resolve,
        selectCustomAttributes(...args) {
          selections++;
          return selectCustomAttributesBySite(...args);
        },
      });
      expect(selections).to.equal(6); // Once per product, independent of traversal visits.
      expect(check.status).to.equal('not_assessed');
      expect(check.affectedScope!.assessedCount).to.equal(5);
      expect(check.missingInputs).to.deep.equal([CONFLICT_GAP('conflict')]);
    });

    it('skips groups without a group ID', async () => {
      const attributes = '<attribute attribute-id="material"/>';
      const [data] = await assess(product('p'), {
        groups: `<attribute-group>${attributes}</attribute-group><attribute-group group-id="">${attributes}</attribute-group>`,
      });
      const [mandatory, gaps, unknown] = mandatoryFor(data);
      expect([mandatory, gaps, unknown]).to.deep.equal([new Set(), [], new Set()]);
    });

    it('treats absent and blank values as source review observations', async () => {
      for (const body of ['', value(''), value('   ')]) {
        const [, checks] = await assess(product('p', body));
        const check = checks['attribute_required_missing'];
        expect(check.status).to.equal('review');
        expect(check.findings[0].count).to.equal(1);
        expect(check.findings[0].examples[0]).to.include(
          'No value found in the supplied product records and resolved source fallbacks',
        );
        expect(check.missingInputs).to.have.length(0);
        expect(check.affectedScope!.assessedCount).to.equal(1);
        expect(check.affectedScope!.affectedCount).to.equal(1);
        expect(check.affectedEntities[0].productId).to.equal('p');
        expect(check.affectedEntities[0].attributeId).to.equal('material');
      }
    });

    it('assesses an applicable empty mandatory field', async () => {
      const [data, checks] = await assess(product('p'));
      expect(data.productAttributeGroups[0].groupId).to.equal('details');
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.findings.length).to.be.greaterThan(0);
    });

    it('does not apply a mandatory flag without a group to every product', async () => {
      const [, checks] = await assess(product('p'), {groups: ''});
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
      expect(checks['attribute_required_missing'].findings).to.have.length(0);
    });

    it('applies a global group when there is no classification', async () => {
      const [, checks] = await assess(product('p', value('cotton')));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('lets a category group replace a global group of the same ID', async () => {
      const categories = `<category category-id="clothes"><attribute-groups>${group('other')}</attribute-groups></category>`;
      const [data, checks] = await assess(product('p', '<classification-category>clothes</classification-category>'), {
        categories,
        definitions:
          definition() + '<attribute-definition attribute-id="other"><type>string</type></attribute-definition>',
      });
      expect(checks['attribute_required_missing'].status).to.equal('passed');
      expect(mandatoryFor(data)).to.deep.equal([new Set(), [], new Set()]);
    });

    it('lets a child group replace an ancestor group instead of merging', async () => {
      const categories =
        `<category category-id="rootcat"><attribute-groups>${group()}</attribute-groups></category>` +
        '<category category-id="leaf"><parent>rootcat</parent><attribute-groups><attribute-group group-id="details"/></attribute-groups></category>';
      const [data, checks] = await assess(product('p', '<classification-category>leaf</classification-category>'), {
        groups: '',
        categories,
      });
      expect(checks['attribute_required_missing'].status).to.equal('passed');
      expect(mandatoryFor(data)).to.deep.equal([new Set(), [], new Set()]);
    });

    it('does not treat the storefront primary category as a classification', async () => {
      const categories =
        `<category category-id="store"><attribute-groups>${group('other')}</attribute-groups></category>` +
        '<category-assignment product-id="p" category-id="store"><primary-flag>true</primary-flag></category-assignment>';
      const [data, checks] = await assess(product('p'), {categories});
      expect(data.catalogs[0].products[0].classificationCategoryId).to.equal('');
      expect(checks['attribute_required_missing'].status).to.equal('review');
      expect(mandatoryFor(data)).to.deep.equal([new Set(['material']), [], new Set()]);
    });

    it('makes a missing classification catalog an explicit gap', async () => {
      const [, checks] = await assess(
        product('p', '<classification-category catalog-id="other">leaf</classification-category>'),
      );
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed');
      expect(check.missingInputs).to.deep.equal([
        'Export catalog "other" from Business Manager and include it in the data set. Products reference this missing catalog: p',
      ]);
    });

    it('unions values and applicable groups across classifications for missing definitions', async () => {
      const cases: Array<[string, string]> = [
        ['', MISSING_METADATA],
        [definition(), MISSING_SITE_METADATA],
      ];
      for (const [definitions, prefix] of cases) {
        const categories =
          `<category category-id="first"><attribute-groups>${group('z-group')}${group('shared', 'shared')}</attribute-groups></category>` +
          `<category category-id="second"><attribute-groups>${group('a-group')}${group('shared', 'shared')}</attribute-groups></category>`;
        const products =
          product(
            'one',
            '<classification-category>first</classification-category>' +
              value('x', 'value-only') +
              value('x', 'shared'),
          ) +
          product('two', '<classification-category>second</classification-category>') +
          product('global');
        const [, checks] = await assess(products, {
          definitions,
          groups: group('global-only') + group('material', 'known'),
          categories,
        });
        const required = checks['attribute_required_missing'];
        const expected = !definitions
          ? 'a-group, global-only, material, shared, value-only, z-group.'
          : 'a-group, global-only, shared, value-only, z-group.';
        expect(required.missingInputs).to.deep.equal([prefix + expected]);
        expect(required.status).to.equal(definitions ? 'review' : 'not_assessed');
        if (definitions) expect(entityIds(required)).to.deep.equal(new Set(['one', 'two', 'global']));
        for (const errorCode of [
          'attribute_type_mismatch',
          'attribute_value_not_allowed',
          'attribute_value_out_of_bounds',
          'attribute_value_pattern_mismatch',
        ]) {
          expect(checks[errorCode].missingInputs).to.deep.equal([`${prefix}shared, value-only.`]);
        }
      }
    });

    it('does not let group-only unknown definitions affect value checks', async () => {
      const [, checks] = await assess(product('p'), {groups: group() + group('unknown', 'other')});
      expect(checks['attribute_required_missing'].missingInputs).to.deep.equal([`${MISSING_SITE_METADATA}unknown.`]);
      expect(checks['attribute_required_missing'].status).to.equal('review');
      for (const errorCode of [
        'attribute_type_mismatch',
        'attribute_value_not_allowed',
        'attribute_value_out_of_bounds',
        'attribute_value_pattern_mismatch',
      ]) {
        expect(checks[errorCode].missingInputs).to.have.length(0);
      }
    });

    it('keeps conflicts and a missing catalog separate in the missing-definition request', async () => {
      const products =
        product('known', value('x', 'value-only')) +
        product('unresolved', '<classification-category catalog-id="absent">leaf</classification-category>');
      const [, checks] = await assess(products, {
        definitions:
          definition() + definition('conflict') + definition('conflict', '<localizable-flag>true</localizable-flag>'),
        groups: group() + group('conflict', 'conflict') + group('group-only', 'unknown'),
      });
      const required = checks['attribute_required_missing'];
      expect(required.missingInputs).to.deep.equal([
        "The site metadata doesn't contain definitions for these product custom attributes: group-only, value-only.",
        'Product metadata defines multiple attribute definitions with different properties: conflict',
        'Export catalog "absent" from Business Manager and include it in the data set. Products reference this missing catalog: unresolved',
      ]);
      expect(required.affectedEntities.map((entity) => [entity.productId, entity.attributeId])).to.deep.equal([
        ['known', 'material'],
      ]);
    });

    it('excludes offline and unconnected classification contexts from missing definitions', async () => {
      const products = [
        prod('visible', 'base.xml', 'base', {
          classificationCategoryId: 'visible-category',
          customAttributeRecords: [rec('value-only', 'default', 'default', ['x'])],
        }),
        prod('offline', 'base.xml', 'base', {
          online: flags({default: 'false'}),
          classificationCatalogId: 'offline-catalog',
          classificationCategoryId: 'leaf',
          customAttributeRecords: [rec('offline-only', 'default', 'default', ['x'])],
        }),
        prod('excluded', 'base.xml', 'base', {
          classificationCategoryId: 'excluded-category',
          customAttributeRecords: [rec('excluded-only', 'default', 'default', ['x'])],
        }),
      ];
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products,
            categoryIds: ['visible-category', 'excluded-category'],
            attributeGroups: new Map([
              [
                'visible-category',
                [{groupId: 'details', source: 'base.xml', attributes: [{attributeId: 'group-only', system: false}]}],
              ],
              [
                'excluded-category',
                [
                  {
                    groupId: 'details',
                    source: 'base.xml',
                    attributes: [{attributeId: 'excluded-group', system: false}],
                  },
                ],
              ],
            ]),
          }),
          createCatalog({
            catalogId: 'store',
            source: 'store.xml',
            assignments: [
              ['visible', 'category'],
              ['offline', 'category'],
            ],
          }),
        ],
        sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
        productAttributeDefinitions: [defn({attribute_id: 'known', type: 'string'})],
      });
      for (const check of await runAttributeChecks(data)) {
        const expected = check.errorCode === 'attribute_required_missing' ? 'group-only, value-only.' : 'value-only.';
        expect(check.missingInputs, check.errorCode).to.deep.equal([MISSING_SITE_METADATA + expected]);
        expect(check.affectedScope!.excludedCount).to.equal(2);
      }
    });

    it('groups products by catalog for missing classification catalogs', async () => {
      const body =
        product('z', '<classification-category catalog-id="other">leaf</classification-category>') +
        product('a', '<classification-category catalog-id="other">leaf</classification-category>') +
        product('b', '<classification-category catalog-id="another">leaf</classification-category>');
      const [, checks] = await assess(body);
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed');
      expect(check.findings).to.deep.equal([]);
      expect(check.missingInputs).to.deep.equal([
        'Export catalog "another" from Business Manager and include it in the data set. Products reference this missing catalog: b',
        'Export catalog "other" from Business Manager and include it in the data set. Products reference this missing catalog: a, z',
      ]);
    });

    it('uses the master classification for a variant, not its own', async () => {
      const categories =
        '<category category-id="no-details"><attribute-groups><attribute-group group-id="details"/></attribute-groups></category>';
      const master = product(
        'master',
        '<classification-category>no-details</classification-category><variations><variants><variant product-id="sku"/></variants></variations>',
      );
      const [, checks] = await assess(master + product('sku'), {categories});
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('keeps the own classification of a variation group instead of the master category', async () => {
      const categories =
        '<category category-id="no-details"><attribute-groups><attribute-group group-id="details"/></attribute-groups></category>';
      const master = product(
        'master',
        '<classification-category>no-details</classification-category><variations><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const [, checks] = await assess(master + product('g'), {categories});
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['g']);
    });

    it('does not drop cross-file classification enrichment and conflicts', async () => {
      const row = prod('p', 'first.xml', 'master');
      const enriched = prod('p', 'second.xml', 'master', {classificationCategoryId: 'leaf'});
      const category = createCatalog({
        catalogId: 'master',
        source: 'second.xml',
        products: [enriched],
        categoryIds: ['leaf'],
        attributeGroups: new Map([['leaf', [{groupId: 'details', source: 'second.xml', attributes: []}]]]),
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'first.xml', products: [row]}), category],
        productAttributeDefinitions: [mandatoryMaterial()],
        productAttributeGroups: [details('material')],
      });
      let checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
      expect(checks['attribute_required_missing'].missingInputs.some((gap) => gap.includes('conflicting'))).to.equal(
        false,
      );
      row.classificationCategoryId = 'other';
      checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
      expect(checks['attribute_required_missing'].missingInputs.some((gap) => gap.includes('conflicting'))).to.equal(
        true,
      );
    });

    it('lets a variant inherit a master value', async () => {
      const master = product(
        'master',
        value('cotton') + '<variations><variants><variant product-id="sku"/></variants></variations>',
      );
      const [, checks] = await assess(master + product('sku'));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('lets variation groups supply only their own variants', async () => {
      const master = product(
        'master',
        value('cotton') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const grouped = product(
        'g',
        value('silk') + '<variations><variants><variant product-id="sku"/></variants></variations>',
      );
      const [, checks] = await assess(master + grouped + product('sku'));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('does not treat a master variation attribute as a missing selected value', async () => {
      const master = product(
        'master',
        '<variations><attributes><variation-attribute attribute-id="material" variation-attribute-id="texture"><variation-attribute-values><variation-attribute-value value="cotton"/></variation-attribute-values></variation-attribute></attributes><variants><variant product-id="sku"/></variants></variations>',
      );
      const [, checks] = await assess(master + product('sku', value('cotton')));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('lets a group-only master also define dimensions without selected values', async () => {
      const master = product(
        'master',
        '<variations><attributes><variation-attribute attribute-id="material" variation-attribute-id="texture"/></attributes><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const [, checks] = await assess(master + product('g', value('cotton')));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('does not let a native metadata default fill a product value', async () => {
      // Metadata defaults are preference defaults, not a runtime fallback for product values.
      const [data, checks] = await assess(product('p'), {
        definitions: definition('material', '<default-value>cotton</default-value>'),
      });
      expect(checks['attribute_required_missing'].status).to.equal('review');
      expect(data.catalogs[0].products[0].customAttributes).to.deep.equal(new Map());
    });

    it('does not let an enum default marker fill a product value', async () => {
      const enumeration =
        '<attribute-definition attribute-id="material"><type>enum-of-string</type><mandatory-flag>true</mandatory-flag><value-definitions><value-definition default="true"><value>cotton</value></value-definition></value-definitions></attribute-definition>';
      const [data, checks] = await assess(product('p'), {definitions: enumeration});
      expect(checks['attribute_required_missing'].status).to.equal('review');
      expect(data.catalogs[0].products[0].customAttributes).to.deep.equal(new Map());
    });

    it('requires explicit launch locales for a localized missing value', async () => {
      const [, checks] = await assess(product('p'), {
        definitions: definition('material', '<localizable-flag>true</localizable-flag>'),
      });
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
    });

    it('does not assess a localized value with a confirmed locale or default fallback', async () => {
      for (const attributes of ['xml:lang="en_US"', '']) {
        const [, checks] = await assess(product('p', value('cotton', 'material', attributes)), {
          definitions: definition('material', '<localizable-flag>true</localizable-flag>'),
        });
        expect(checks['attribute_required_missing'].status, attributes).to.equal('not_assessed');
      }
    });

    it('does not let a language-only value establish required locale coverage', async () => {
      const [, missing] = await assess(product('p', value('cotton', 'material', 'xml:lang="en"')), {
        definitions: definition('material', '<localizable-flag>true</localizable-flag>'),
      });
      expect(missing['attribute_required_missing'].status).to.equal('not_assessed');
      expect(missing['attribute_required_missing'].missingInputs.some((gap) => gap.includes('locale'))).to.equal(true);
    });

    it('uses the selected site default fallback and override', async () => {
      const [, checks] = await assess(product('p', value('cotton')), {
        definitions: definition('material', '<site-specific-flag>true</site-specific-flag>'),
        siteId: 'US',
      });
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('removes an empty site string and uses the default context', async () => {
      const first = prod('p', 'default.xml', 'master', {
        customAttributeRecords: [rec('material', 'default', 'default', ['cotton'])],
      });
      const second = prod('p', 'site.xml', 'master', {
        customAttributeRecords: [rec('material', 'default', 'US', [''])],
      });
      const data = createDataset({
        catalogs: [
          createCatalog({catalogId: 'master', source: 'default.xml', products: [first]}),
          createCatalog({catalogId: 'master', source: 'site.xml', products: [second]}),
        ],
        productAttributeDefinitions: [
          defn({attribute_id: 'material', type: 'string', mandatory_flag: 'true', site_specific_flag: 'true'}),
        ],
        productAttributeGroups: [details('material')],
      });
      data.selectedSiteId = 'US';
      const checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('does not let an optional type limit change the mandatory presence result', async () => {
      for (const kind of ['image', 'password', 'unsupported-type']) {
        for (const present of [true, false]) {
          const attributes = new Map<string, Map<string, string[]>>([
            ['optional', new Map([['default', ['exported-value']]])],
          ]);
          if (present) attributes.set('material', new Map([['default', ['cotton']]]));
          const row = prod('p', 'catalog.xml', 'master', {
            customAttributes: attributes,
            customAttributeRecords: [...attributes].flatMap(([attributeId, localized]) =>
              [...localized].map(([locale, entries]) => rec(attributeId, locale, 'default', entries)),
            ),
          });
          const data = createDataset({
            catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products: [row]})],
            productAttributeDefinitions: [mandatoryMaterial(), defn({attribute_id: 'optional', type: kind})],
            productAttributeGroups: [details('material')],
          });
          const checks = byId(await runAttributeChecks(data));
          const label = `${kind} ${present}`;
          expect(checks['attribute_type_mismatch'].status, label).to.equal('not_assessed');
          const required = checks['attribute_required_missing'];
          expect(required.status, label).to.equal(present ? 'passed' : 'review');
          expect(required.missingInputs, label).to.have.length(0);
          expect(required.findings.length > 0, label).to.equal(!present);
        }
      }
    });

    it('does not let a partial export observation claim live absence', async () => {
      const [, checks] = await assess(product('p'));
      expect(checks['attribute_required_missing'].status).to.equal('review');
      expect(checks['attribute_required_missing'].missingInputs.some((gap) => gap.includes('completeness'))).to.equal(
        false,
      );
    });

    it('cannot claim a site-specific missing value without a site', async () => {
      const [, checks] = await assess(product('p'), {
        definitions: definition('material', '<site-specific-flag>true</site-specific-flag>'),
      });
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
    });

    it('does not assess a classification cycle', async () => {
      const categories =
        '<category category-id="a"><parent>b</parent></category><category category-id="b"><parent>a</parent></category>';
      const [, checks] = await assess(product('p', '<classification-category>a</classification-category>'), {
        categories,
      });
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
    });

    it('lets a missing literal root hide an attribute group override', async () => {
      const categories = '<category category-id="leaf"><parent>root</parent></category>';
      const [, checks] = await assess(product('p', '<classification-category>leaf</classification-category>'), {
        categories,
      });
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed');
      expect(check.missingInputs.some((gap) => gap.includes('category root'))).to.equal(true);
      expect(check.findings).to.have.length(0);
    });

    it('does not assess a repeated conflicting classification', async () => {
      const categories = '<category category-id="a"/><category category-id="b"/>';
      const [, checks] = await assess(
        product(
          'p',
          '<classification-category>a</classification-category><classification-category>b</classification-category>',
        ),
        {categories},
      );
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
    });

    it('does not let an ambiguous group fallback hide unknown applicability', async () => {
      const master = product(
        'master',
        '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const [, checks] = await assess(master + product('g', value('cotton')) + product('sku'));
      const check = checks['attribute_required_missing'];
      expect(check.missingInputs.some((gap) => gap.includes('variation-group'))).to.equal(true);
      expect(check.findings.some((finding) => finding.examples.some((example) => example.includes('sku:')))).to.equal(
        false,
      );
    });

    it('does not apply metadata groups of other objects', async () => {
      const extra = `<type-extension type-id="Customer"><group-definitions>${group()}</group-definitions></type-extension>`;
      const [, checks] = await assess(product('p'), {groups: '', extra});
      expect(checks['attribute_required_missing'].status).to.equal('not_assessed');
    });

    it('preserves known observations when unrelated attribute and product gaps exist', async () => {
      const categories = '<category category-id="leaf"><parent>missing</parent></category>';
      const [, checks] = await assess(
        product('known') + product('unknown', '<classification-category>leaf</classification-category>'),
        {
          definitions:
            definition() +
            definition('localized', '<localizable-flag>true</localizable-flag>') +
            definition('conflict') +
            definition('conflict', '<site-specific-flag>true</site-specific-flag>'),
          groups: group() + group('localized', 'translation') + group('conflict', 'conflict'),
          categories,
        },
      );
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => [entity.productId, entity.attributeId])).to.deep.equal([
        ['known', 'material'],
      ]);
      expect(check.missingInputs.some((gap) => gap.includes('category missing'))).to.equal(true);
      expect(check.missingInputs.some((gap) => gap.includes('localized'))).to.equal(true);
      expect(check.missingInputs.some((gap) => gap.includes('conflict'))).to.equal(true);
    });

    it('does not let a conflicting group block an independent group', async () => {
      const [, checks] = await assess(product('p'), {
        definitions: definition() + definition('other'),
        groups: group() + group('material', 'uncertain') + group('other', 'uncertain'),
      });
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => entity.attributeId)).to.deep.equal(['material']);
      expect(check.missingInputs).to.include('Multiple attribute-group assignments have the same name: uncertain');
    });

    it('does not use enabled site locales as the required locale context', async () => {
      const [data] = await assess(product('p'), {
        definitions: definition('material', '<localizable-flag>true</localizable-flag>'),
      });
      data.sites = [
        createSite({
          siteId: 'US',
          source: 'site.xml',
          catalogId: 'master',
          locales: ['en-US', 'fr-FR'],
          defaultLocale: 'en-US',
        }),
      ];
      const check = byId(await runAttributeChecks(data))['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed');
      expect(check.findings).to.have.length(0);
      expect(check.affectedScope!.assessedCount).to.equal(0);
      expect(check.missingInputs.some((gap) => gap.includes('locale'))).to.equal(true);
    });

    it('lets a group fallback satisfy only explicit members', async () => {
      const master = product(
        'base',
        '<variations><variants><variant product-id="member"/><variant product-id="other"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const grouped = product(
        'g',
        value('cotton') + '<variations><variants><variant product-id="member"/></variants></variations>',
      );
      const [, checks] = await assess(master + grouped + product('member') + product('other'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['base']);
      expect(check.missingInputs.some((gap) => gap.includes('other') && gap.includes('variation-group'))).to.equal(
        true,
      );
      expect(check.affectedScope!.assessedCount).to.equal(3);
    });

    it('prevents a false missing variant when a group record is missing', async () => {
      const master = product(
        'base',
        '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="absent"/></variation-groups></variations>',
      );
      const [, checks] = await assess(master + product('sku'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['base']);
      expect(check.missingInputs.some((gap) => gap.includes('absent'))).to.equal(true);
    });

    it('does not turn conflicting source values into missing values', async () => {
      const [, checks] = await assess(product('p', value('') + value('cotton')) + product('known'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('review');
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['known']);
      expect(
        check.missingInputs.some((gap) =>
          gap.includes('attribute material for product p because exported values conflict'),
        ),
      ).to.equal(true);
    });

    it('does not let multiple base owners prove applicability', async () => {
      const links = '<variations><variants><variant product-id="sku"/></variants></variations>';
      const [, checks] = await assess(product('one', links) + product('two', links) + product('sku'));
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['one', 'two']);
      expect(check.missingInputs.some((gap) => gap.includes('sku') && gap.includes('base'))).to.equal(true);
    });

    it('does not report a missing value for an inheritance cycle', async () => {
      const one = product(
        'one',
        '<variations><variants><variant product-id="two"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const two = product('two', '<variations><variants><variant product-id="one"/></variants></variations>');
      const [, checks] = await assess(one + two + product('g'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed');
      expect(check.findings).to.have.length(0);
      expect(check.missingInputs.some((gap) => gap.includes('cycl'))).to.equal(true);
    });

    it('does not let conflicting relationship definitions prove inheritance', async () => {
      const first = product('base', '<variations><variants><variant product-id="sku"/></variants></variations>');
      const second = product('base', '<variations><variants><variant product-id="other"/></variants></variations>');
      const [, checks] = await assess(first + second + product('sku') + product('other') + product('known'));
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['known']);
      expect(check.missingInputs.some((gap) => gap.includes('relationship'))).to.equal(true);
    });

    it('does not require an uncertain group fallback when a direct value is present', async () => {
      const master = product(
        'base',
        value('cotton') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="absent"/></variation-groups></variations>',
      );
      const [, checks] = await assess(master + product('sku', value('silk')));
      expect(checks['attribute_required_missing'].status).to.equal('passed');
    });

    it('does not treat a foreign locale of a non-localized attribute as a default value', async () => {
      const [, checks] = await assess(product('p', value('cotton', 'material', 'xml:lang="fr"')));
      expect(checks['attribute_required_missing'].status).to.equal('review');
    });

    it('leaves only the product with duplicate conflicting rows unassessed', async () => {
      const [data] = await assess(product('p') + product('known'));
      const first = data.catalogs[0].products[0];
      first.customAttributes = new Map([['material', new Map([['default', ['cotton']]])]]);
      first.customAttributeRecords = [rec('material', 'default', 'default', ['cotton'])];
      data.catalogs.push(
        createCatalog({
          catalogId: 'master',
          source: 'other.xml',
          products: [
            prod('p', 'other.xml', 'master', {
              customAttributes: new Map([['material', new Map([['default', ['silk']]])]]),
              customAttributeRecords: [rec('material', 'default', 'default', ['silk'])],
            }),
          ],
        }),
      );
      const check = byId(await runAttributeChecks(data))['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['known']);
      expect(
        check.missingInputs.some((gap) =>
          gap.includes('attribute material for product p because exported values conflict'),
        ),
      ).to.equal(true);
    });

    it('leaves a variant unassessed when explicit group values conflict', async () => {
      const base = product(
        'base',
        value('cotton') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g1"/><variation-group product-id="g2"/></variation-groups></variations>',
      );
      const membership = '<variations><variants><variant product-id="sku"/></variants></variations>';
      const [, checks] = await assess(
        base +
          product('g1', value('silk') + membership) +
          product('g2', value('linen') + membership) +
          product('sku') +
          product('known'),
      );
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['known']);
      expect(check.affectedScope!.assessedCount).to.equal(4);
      expect(check.missingInputs.some((gap) => gap.includes('group') && gap.includes('sku/material'))).to.equal(true);
    });

    it('does not infer a group from the product type for attribute applicability', async () => {
      const [, checks] = await assess(product('g', '<product-type>variation-group</product-type>') + product('known'));
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['g', 'known']);
      expect(check.missingInputs).to.have.length(0);
    });

    it('does not let a value on a cyclic branch confirm inheritance', async () => {
      const one = product(
        'one',
        value('cotton') +
          '<variations><variants><variant product-id="two"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const two = product('two', '<variations><variants><variant product-id="one"/></variants></variations>');
      const [, checks] = await assess(one + two + product('g') + product('known'));
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['known']);
      expect(check.affectedScope!.assessedCount).to.equal(1);
      expect(check.missingInputs.some((gap) => gap.includes('cycl'))).to.equal(true);
    });

    it('does not let a group inherit sibling group values', async () => {
      const base = product(
        'base',
        '<variations><variation-groups><variation-group product-id="missing"/><variation-group product-id="populated"/></variation-groups></variations>',
      );
      const [, checks] = await assess(base + product('missing') + product('populated', value('cotton')));
      const check = checks['attribute_required_missing'];
      expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(['base', 'missing']);
      expect(check.missingInputs).to.have.length(0);
    });

    it('does not infer a variant from the product type for attribute applicability', async () => {
      for (const body of ['', value('cotton')]) {
        const [, checks] = await assess(
          product('orphan', '<product-type>variant</product-type>' + body) + product('known'),
        );
        const check = checks['attribute_required_missing'];
        expect(check.affectedEntities.map((entity) => entity.productId)).to.deep.equal(
          body ? ['known'] : ['known', 'orphan'],
        );
        expect(check.affectedScope!.assessedCount).to.equal(2);
        expect(check.missingInputs).to.have.length(0);
      }
    });

    it('resolves a variant from an explicit group value before conflicting base values', async () => {
      const base = product(
        'base',
        value('cotton') +
          value('linen') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const grouped = product(
        'g',
        value('silk') + '<variations><variants><variant product-id="sku"/></variants></variations>',
      );
      const [, checks] = await assess(base + grouped + product('sku'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('not_assessed'); // Only the base remains unresolved.
      expect(check.affectedScope!.assessedCount).to.equal(2);
      expect(check.findings).to.have.length(0);
      expect(
        check.missingInputs.some((gap) =>
          gap.includes('attribute material for product base because exported values conflict'),
        ),
      ).to.equal(true);
    });

    it('falls back to the base for a blank explicit group without sibling uncertainty', async () => {
      const base = product(
        'base',
        value('cotton') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g"/></variation-groups></variations>',
      );
      const grouped = product('g', '<variations><variants><variant product-id="sku"/></variants></variations>');
      const [, checks] = await assess(base + grouped + product('sku'));
      const check = checks['attribute_required_missing'];
      expect(check.status).to.equal('passed');
      expect(check.affectedScope!.assessedCount).to.equal(3);
    });

    it('does not hide a conflicting group record behind an own value on another group', async () => {
      const base = product(
        'base',
        value('cotton') +
          '<variations><variants><variant product-id="sku"/></variants><variation-groups><variation-group product-id="g1"/><variation-group product-id="g2"/></variation-groups></variations>',
      );
      const membership = '<variations><variants><variant product-id="sku"/></variants></variations>';
      const [, checks] = await assess(
        base +
          product('g1', value('silk') + membership) +
          product('g2', value('linen') + value('cotton') + membership) +
          product('sku'),
      );
      const check = checks['attribute_required_missing'];
      expect(check.affectedScope!.assessedCount).to.equal(2);
      expect(
        check.missingInputs.some((gap) =>
          gap.includes('attribute material for product g2 because exported values conflict'),
        ),
      ).to.equal(true);
    });
  });
});
