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
  createResult,
  isSameAttributeDefinition,
  isTrue,
  resolveAttributeDefinitions,
  runAttributeChecks,
  typeValid,
  type AttributeValidators,
} from '../../../src/operations/agentic-search-readiness/attribute-checks.js';
import {selectCustomAttributesBySite} from '../../../src/operations/agentic-search-readiness/attribute-values.js';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createProduct,
  createSite,
  type AttributeGroup,
  type CheckResult,
  type Product,
  type ProductCustomAttribute,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {buildSourceScope} from '../../../src/operations/agentic-search-readiness/source-scope.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const rec = (attributeId: string, locale: string, siteId: string, values: string[]): ProductCustomAttribute => ({
  attributeId,
  locale,
  siteId,
  values,
});
const prod = (productId: string, source: string, catalogId: string, extra: Partial<Product> = {}): Product =>
  createProduct({productId, source, catalogId, ...extra});
const flags = (values: Record<string, string>): Map<string, string> => new Map(Object.entries(values));
const group = (groupId: string, ids: string[]): AttributeGroup => ({
  groupId,
  source: 'metadata.xml',
  attributes: ids.map((attributeId) => ({attributeId, system: false})),
});
const byId = (checks: CheckResult[]): Record<string, CheckResult> =>
  Object.fromEntries(checks.map((check) => [check.errorCode, check]));
const defn = attributeDefinition;

/** Writes the metadata and catalog XML to a temporary directory, loads them and runs the attribute checks. */
async function assess(
  definition: string,
  values: string,
  options: {extraMetadata?: string; siteId?: string; validators?: AttributeValidators} = {},
): Promise<Record<string, CheckResult>> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  try {
    const metadata = path.join(directory, 'metadata.xml');
    fs.writeFileSync(
      metadata,
      '<metadata><type-extension type-id="Product"><custom-attribute-definitions>' +
        definition +
        '</custom-attribute-definitions></type-extension>' +
        (options.extraMetadata ?? '') +
        '</metadata>',
    );
    const catalog = path.join(directory, 'catalog.xml');
    fs.writeFileSync(
      catalog,
      '<catalog catalog-id="demo"><product product-id="p"><custom-attributes>' +
        values +
        '</custom-attributes></product></catalog>',
    );
    const data = await loadInputs([metadata, catalog]);
    expect(data.inputErrors).to.have.length(0);
    const dataset = prepareDataset(data, {siteId: options.siteId ?? '', catalogIds: []});
    return byId(await runAttributeChecks(dataset, options.validators));
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

const typeDefinition = (kind: string, extra = ''): string =>
  `<attribute-definition attribute-id="f"><type>${kind}</type>${extra}</attribute-definition>`;
const single = (value: string, attributes = ''): string =>
  `<custom-attribute attribute-id="f"${attributes}>${value}</custom-attribute>`;
const MISSING_METADATA =
  'Export product custom attribute definitions in the Business Manager by selecting ' +
  '"Global Data" in the "Data Units to Export".';

describe('operations/agentic-search-readiness/attribute-checks', () => {
  describe('AttributeChecksTest', () => {
    it('uses the definition for failed and review descriptions', () => {
      for (const key of [
        'attribute_type_mismatch',
        'attribute_value_not_allowed',
        'attribute_value_out_of_bounds',
        'attribute_value_pattern_mismatch',
        'attribute_required_missing',
      ]) {
        for (const review of [false, true]) {
          const definition = CHECK_DEFINITIONS.get(key)!;
          const result = createResult(definition, ['product/attribute'], [], true, new Set(), {review});
          expect(result.status).to.equal(review ? 'review' : 'failed');
          expect(result.description).to.equal(definition.description);
          expect(result.toJson().description).to.equal(definition.description);
        }
      }
    });

    it('excludes only explicitly offline products from stored value checks', async () => {
      const cases: Array<[Record<string, string>, boolean]> = [
        [{default: 'true'}, false],
        [{default: 'false'}, true],
        [{default: '0'}, true],
        [{}, false],
        [{default: 'false', US: 'true'}, false],
        [{default: 'true', US: 'false'}, true],
        [{CA: 'false'}, false],
      ];
      for (const [online, excluded] of cases) {
        const baseProduct = prod('base-only', 'base.xml', 'base', {
          online: flags(online),
          customAttributeRecords: [
            rec('count', 'default', 'default', ['invalid']),
            rec('rank', 'default', 'default', ['11']),
            rec('color', 'default', 'default', ['blue']),
            rec('code', 'default', 'default', ['abc']),
          ],
        });
        const data = createDataset({
          catalogs: [
            createCatalog({catalogId: 'base', source: 'base.xml', products: [baseProduct]}),
            createCatalog({
              catalogId: 'store',
              source: 'store.xml',
              products: [prod('visible', 'store.xml', 'store')],
              assignments: [['base-only', 'category']],
            }),
          ],
          sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
          productAttributeDefinitions: [
            defn({attribute_id: 'count', type: 'int'}),
            defn({attribute_id: 'rank', type: 'int', max_value: '10'}),
            defn({attribute_id: 'color', type: 'enum-of-string', value_definitions: [{value: 'red'}]}),
            defn({attribute_id: 'code', type: 'string', regex: '[A-Z]+'}),
          ],
        });
        const checks = byId(await runAttributeChecks(data));
        for (const errorCode of [
          'attribute_type_mismatch',
          'attribute_value_not_allowed',
          'attribute_value_out_of_bounds',
          'attribute_value_pattern_mismatch',
        ]) {
          const check = checks[errorCode];
          if (excluded) {
            expect(check.findings).to.have.length(0);
            expect(check.affectedEntities).to.have.length(0);
            expect(check.affectedScope!.assessedCount).to.equal(0);
          } else {
            expect(check.status).to.equal('failed');
            expect(new Set(check.affectedEntities.map((entity) => entity.productId))).to.deep.equal(
              new Set(['base-only']),
            );
          }
          expect(check.missingInputs).to.have.length(0);
        }
        expect(checks['attribute_required_missing'].missingInputs).to.have.length(0);
      }
    });

    it('uses storefront-connected families for attribute checks', async () => {
      const cases: Array<[string, string[]]> = [
        ['base', ['base', 'direct', 'sibling']],
        ['direct', ['base', 'direct', 'sibling']],
        ['group-base', ['group-base', 'group', 'member']],
        ['group', ['group-base', 'group', 'member']],
        ['member', ['group-base', 'group', 'member']],
      ];
      for (const [assigned, expected] of cases) {
        const products = [
          prod('base', 'base.xml', 'base', {variants: ['direct', 'sibling']}),
          prod('direct', 'base.xml', 'base'),
          prod('sibling', 'base.xml', 'base'),
          prod('group-base', 'base.xml', 'base', {variants: ['member'], variationGroups: ['group']}),
          prod('group', 'base.xml', 'base', {variants: ['member']}),
          prod('member', 'base.xml', 'base'),
          prod('unrelated', 'base.xml', 'base'),
        ];
        for (const product of products) {
          product.customAttributeRecords = [
            rec('count', 'default', 'default', ['invalid']),
            rec('rank', 'default', 'default', ['11']),
            rec('color', 'default', 'default', ['blue']),
            rec('code', 'default', 'default', ['abc']),
          ];
        }
        const data = createDataset({
          catalogs: [
            createCatalog({catalogId: 'base', source: 'base.xml', products}),
            createCatalog({catalogId: 'store', source: 'store.xml', assignments: [[assigned, 'category']]}),
          ],
          sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
          productAttributeDefinitions: [
            defn({attribute_id: 'count', type: 'int'}),
            defn({attribute_id: 'rank', type: 'int', max_value: '10'}),
            defn({attribute_id: 'color', type: 'enum-of-string', value_definitions: [{value: 'red'}]}),
            defn({attribute_id: 'code', type: 'string', regex: '[A-Z]+'}),
            defn({attribute_id: 'material', type: 'string', mandatory_flag: 'true'}),
          ],
          productAttributeGroups: [group('details', ['material'])],
        });
        for (const check of await runAttributeChecks(data)) {
          expect(new Set(check.affectedEntities.map((entity) => entity.productId))).to.deep.equal(new Set(expected));
          expect(check.affectedScope!.assessedCount).to.equal(expected.length);
          expect(check.missingInputs).to.have.length(0);
          expect(check.affectedScope!.scopeNotes.some((note) => note.includes('without confirmed'))).to.equal(true);
        }
      }
    });

    it('does not let excluded shared-catalog products prevent attribute passes', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products: [
              prod('visible', 'base.xml', 'base', {
                customAttributeRecords: [
                  rec('count', 'default', 'default', ['1']),
                  rec('code', 'default', 'default', ['ABC']),
                ],
              }),
              prod('unrelated', 'base.xml', 'base'),
            ],
          }),
          createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['visible', 'category']]}),
        ],
        sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
        productAttributeDefinitions: [
          defn({
            attribute_id: 'count',
            type: 'enum-of-int',
            mandatory_flag: 'true',
            value_definitions: [{value: '1'}],
            max_value: '10',
          }),
          defn({attribute_id: 'code', type: 'string', regex: '[A-Z]+'}),
        ],
        productAttributeGroups: [group('details', ['count'])],
      });
      for (const check of await runAttributeChecks(data)) {
        expect(check.status, check.errorCode).to.equal('passed');
        expect(check.missingInputs).to.have.length(0);
        expect(check.affectedScope!.excludedCount).to.equal(1);
        expect(check.affectedScope!.scopeNotes.some((note) => note.includes('without confirmed'))).to.equal(true);
      }
    });

    it('leaves all attribute checks unassessed when the storefront catalog is missing', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products: [
              prod('unrelated', 'base.xml', 'base', {
                customAttributeRecords: [rec('count', 'default', 'default', ['invalid'])],
              }),
            ],
          }),
        ],
        sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'missing'})],
        productAttributeDefinitions: [defn({attribute_id: 'count', type: 'int', mandatory_flag: 'true'})],
        productAttributeGroups: [group('details', ['count'])],
      });
      for (const check of await runAttributeChecks(data)) {
        expect(check.status).to.equal('not_assessed');
        expect(check.findings).to.have.length(0);
        expect(check.affectedScope!.assessedCount).to.equal(0);
        expect(check.missingInputs.some((gap) => gap.toLowerCase().includes('storefront catalog'))).to.equal(true);
      }
    });

    it('leaves an online child unassessed when its storefront anchor is offline', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products: [
              prod('base', 'base.xml', 'base', {variants: ['child'], online: flags({default: 'false'})}),
              prod('child', 'base.xml', 'base', {
                online: flags({default: 'true'}),
                customAttributeRecords: [rec('count', 'default', 'default', ['invalid'])],
              }),
            ],
          }),
          createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['child', 'category']]}),
        ],
        sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
        productAttributeDefinitions: [defn({attribute_id: 'count', type: 'int'})],
      });
      for (const check of await runAttributeChecks(data)) {
        expect(check.status).to.equal('not_assessed');
        expect(check.affectedScope!.assessedCount).to.equal(0);
        expect(check.affectedScope!.excludedCount).to.equal(2);
        expect(check.missingInputs.length).to.be.greaterThan(0);
      }
    });

    it('adds no gaps for attribute conflicts and unknown fields outside the storefront', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'base',
            source: 'base.xml',
            products: [
              prod('visible', 'base.xml', 'base', {
                customAttributeRecords: [rec('count', 'default', 'default', ['1'])],
              }),
              prod('unrelated', 'base.xml', 'base', {
                customAttributeRecords: [
                  rec('count', 'default', 'default', ['2']),
                  rec('count', 'default', 'default', ['3']),
                  rec('unknown', 'default', 'default', ['value']),
                ],
              }),
            ],
          }),
          createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['visible', 'category']]}),
        ],
        sites: [createSite({siteId: 'US', source: 'site.xml', catalogId: 'store'})],
        productAttributeDefinitions: [defn({attribute_id: 'count', type: 'int'})],
      });
      for (const check of await runAttributeChecks(data)) {
        expect(check.findings).to.have.length(0);
        expect(
          check.missingInputs.some((gap) => gap.toLowerCase().includes('conflict') || gap.includes('unknown')),
        ).to.equal(false);
      }
    });

    it('leaves attribute checks unassessed when all products are offline', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'master',
            source: 'catalog.xml',
            products: [prod('offline', 'catalog.xml', 'master', {online: flags({default: 'false'})})],
          }),
        ],
        productAttributeDefinitions: [defn({attribute_id: 'count', type: 'int', mandatory_flag: 'true'})],
      });
      const checks = await runAttributeChecks(data);
      expect(checks).to.have.length(5);
      for (const check of checks) {
        expect(check.status).to.equal('not_assessed');
        expect(check.findings).to.have.length(0);
        expect(check.affectedScope!.assessedCount).to.equal(0);
        expect(check.affectedScope!.excludedCount).to.equal(1);
        expect(check.missingInputs.some((gap) => gap.toLowerCase().includes('offline'))).to.equal(true);
        expect(check.missingInputs.some((gap) => gap.includes('Include the exported product data'))).to.equal(false);
      }
    });

    it('does not exclude a product whose online flags conflict across catalogs', async () => {
      for (const pair of [
        ['false', 'true'],
        ['true', 'false'],
      ]) {
        const data = createDataset({
          catalogs: [
            createCatalog({
              catalogId: 'base',
              source: 'base.xml',
              products: [
                prod('shared', 'base.xml', 'base', {
                  online: flags({default: pair[0]}),
                  customAttributeRecords: [rec('count', 'default', 'default', ['invalid'])],
                }),
              ],
            }),
            createCatalog({
              catalogId: 'store',
              source: 'store.xml',
              products: [prod('shared', 'store.xml', 'store', {online: flags({default: pair[1]})})],
            }),
          ],
          productAttributeDefinitions: [
            defn({attribute_id: 'count', type: 'int'}),
            defn({attribute_id: 'material', type: 'string', mandatory_flag: 'true'}),
          ],
          productAttributeGroups: [group('details', ['material'])],
        });
        const checks = byId(await runAttributeChecks(data));
        for (const [errorCode, status] of [
          ['attribute_type_mismatch', 'failed'],
          ['attribute_required_missing', 'review'],
        ]) {
          const check = checks[errorCode];
          expect(check.status).to.equal(status);
          expect(new Set(check.affectedEntities.map((entity) => entity.productId))).to.deep.equal(new Set(['shared']));
          expect(check.affectedScope!.assessedCount).to.equal(1);
          expect(check.affectedScope!.excludedCount).to.equal(0);
        }
      }
    });

    it('adds no gaps for offline attribute conflicts and unknown fields', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'master',
            source: 'catalog.xml',
            products: [
              prod('online', 'catalog.xml', 'master', {
                online: flags({default: 'true'}),
                customAttributeRecords: [rec('count', 'default', 'default', ['1'])],
              }),
              prod('offline', 'catalog.xml', 'master', {
                online: flags({default: 'false'}),
                customAttributeRecords: [
                  rec('count', 'default', 'default', ['2']),
                  rec('count', 'default', 'default', ['3']),
                  rec('unknown', 'default', 'default', ['value']),
                ],
              }),
            ],
          }),
        ],
        productAttributeDefinitions: [defn({attribute_id: 'count', type: 'int'})],
      });
      const checks = await runAttributeChecks(data);
      for (const check of checks) {
        expect(check.missingInputs).to.have.length(0);
        expect(check.findings).to.have.length(0);
        expect(check.affectedScope!.excludedCount).to.equal(1);
      }
      const typeCheck = checks.find((check) => check.errorCode === 'attribute_type_mismatch')!;
      expect(typeCheck.status).to.equal('passed');
      expect(typeCheck.affectedScope!.assessedCount).to.equal(1);
    });

    it('preserves locale fallback and duplicate values in site selection', () => {
      const customAttrs = [
        rec('f', 'default', 'default', ['base']),
        rec('f', 'default', 'US', ['one']),
        rec('f', 'default', 'US', ['two']),
        rec('f', 'fr', 'default', ['fr-base']),
        rec('f', 'fr', 'US', [' ']),
        rec('f', 'default', 'CA', ['other']),
      ];
      const {selected, unknownSite} = selectCustomAttributesBySite(customAttrs, 'US');
      expect(selected.map((attr) => [attr.locale, attr.values])).to.deep.equal([
        ['default', ['one']],
        ['default', ['two']],
        ['fr', ['fr-base']],
      ]);
      expect(unknownSite).to.equal(false);
    });

    it('compares validation rules when checking attribute definition equality', () => {
      const first = {
        type: 'enum-of-string',
        mandatory_flag: 'true',
        min_length: 2,
        source: 'first.xml',
        field_length: '10',
        value_definitions: [{value: 'red', default: 'true'}, {value: 'blue'}],
      };
      const equivalent = {
        ...first,
        source: 'second.xml',
        field_length: '20',
        scale: '3',
        mandatory_flag: '1',
        min_length: '2',
        value_definitions: [{value: 'blue'}, {value: 'red', default: 'false'}],
      };
      expect(isSameAttributeDefinition(first, equivalent)).to.equal(true);
      const changes: Array<Record<string, unknown>> = [
        {type: 'string'},
        {min_value: '0'},
        {max_value: '10'},
        {min_length: '3'},
        {regex: '[A-Z]+'},
        {mandatory_flag: 'false'},
        {localizable_flag: 'true'},
        {site_specific_flag: 'true'},
        {select_multiple_flag: 'true'},
        {value_definitions: [{value: 'red'}]},
      ];
      for (const changed of changes) {
        expect(isSameAttributeDefinition(first, {...first, ...changed}), JSON.stringify(changed)).to.equal(false);
      }
      expect(isSameAttributeDefinition({}, {value_definitions: []})).to.equal(false);
    });

    it('skips definitions without attribute IDs', () => {
      const valid = defn({attribute_id: 'f', type: 'string'});
      const data = createDataset({
        productAttributeDefinitions: [defn({type: 'int'}), defn({attribute_id: '', type: 'string'}), valid],
        catalogs: [
          createCatalog({
            catalogId: 'demo',
            source: 'catalog.xml',
            attributeDefinitions: new Map([['', defn({type: 'int'})]]),
          }),
        ],
      });
      expect(resolveAttributeDefinitions(data, buildSourceScope(data))).to.deep.equal([new Map([['f', valid]]), []]);
    });

    it('does not clear a definition conflict with a later matching definition', () => {
      const first = defn({attribute_id: 'f', type: 'string'});
      const data = createDataset({
        productAttributeDefinitions: [first, {...first, type: 'int'}, first],
        catalogs: [
          createCatalog({catalogId: 'demo', source: 'catalog.xml', attributeDefinitions: new Map([['f', first]])}),
        ],
      });
      expect(resolveAttributeDefinitions(data, buildSourceScope(data))).to.deep.equal([new Map(), ['f']]);
    });

    it('does not request metadata for dictionary-only attributes', async () => {
      const product = prod('p', 'catalog.xml', 'demo', {
        customAttributes: new Map([['stale', new Map([['default', ['x']]])]]),
        customAttributeRecords: [rec('f', 'default', 'default', ['1'])],
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'demo', source: 'catalog.xml', products: [product]})],
        productAttributeDefinitions: [defn({attribute_id: 'f', type: 'int'})],
      });
      const checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
      expect(checks['attribute_type_mismatch'].missingInputs).to.have.length(0);
    });

    it('handles absent records and an unknown site in site selection', () => {
      const cases: Array<[ProductCustomAttribute[], string, [Array<[string, string[]]>, boolean]]> = [
        [[], '', [[], false]],
        [
          [rec('f', 'default', 'default', ['red']), rec('f', 'default', 'US', ['blue'])],
          'US',
          [[['default', ['blue']]], false],
        ],
        [[rec('f', 'default', 'US', ['blue'])], '', [[], true]],
      ];
      for (const [customAttrs, siteId, expected] of cases) {
        const {selected, unknownSite} = selectCustomAttributesBySite(customAttrs, siteId);
        expect([selected.map((attr) => [attr.locale, attr.values]), unknownSite]).to.deep.equal(expected);
      }
    });

    it('interprets dictionary boolean flags', () => {
      for (const value of ['true', 'TRUE', 'True', '1', true, 1]) {
        expect(isTrue({flag: value}, 'flag'), String(value)).to.equal(true);
      }
      for (const value of ['false', '0', 'yes', '', null, false, 0, ' true ']) {
        expect(isTrue({flag: value}, 'flag'), String(value)).to.equal(false);
      }
      expect(isTrue({}, 'flag')).to.equal(false);
    });

    it('scopes metadata to Product and preserves all enum values', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="color"><type>enum-of-string</type>' +
          '<value-definitions><value-definition><value>red</value></value-definition>' +
          '<value-definition><value>blue</value></value-definition></value-definitions></attribute-definition>',
        '<custom-attribute attribute-id="color">blue</custom-attribute>',
        {
          extraMetadata:
            '<type-extension type-id="Customer"><custom-attribute-definitions>' +
            '<attribute-definition attribute-id="color"><type>int</type></attribute-definition>' +
            '</custom-attribute-definitions></type-extension>',
        },
      );
      expect(checks['attribute_value_not_allowed'].status).to.equal('passed');
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('fails invalid numeric and boolean types', async () => {
      const cases = [
        ['int', 'one'],
        ['int', '2147483648'],
        ['double', '£9'],
        ['boolean', 'yes'],
        ['date', '2026-02-30'],
        ['datetime', 'yesterday'],
      ];
      for (const [kind, value] of cases) {
        const checks = await assess(typeDefinition(kind), single(value));
        expect(checks['attribute_type_mismatch'].status, `${kind} ${value}`).to.equal('failed');
      }
    });

    it('passes valid types and preserves zeros, sets and emoji', async () => {
      const cases = [
        ['int', '000123'],
        ['int', '-2147483648'],
        ['double', '0'],
        ['double', 'NaN'],
        ['boolean', 'false'],
        ['date', '2026-11-17'],
        ['datetime', '2026-11-17T11:00:00'],
        ['string', '👩‍💻'],
      ];
      for (const [kind, value] of cases) {
        const checks = await assess(typeDefinition(kind), single(value));
        expect(checks['attribute_type_mismatch'].status, `${kind} ${value}`).to.equal('passed');
      }
    });

    it('accepts native compact timezone offsets in custom datetime XML values', async () => {
      for (const value of [
        '2022-10-10T05:00:00.000+0000',
        '2022-10-10T10:30:00.000+0530',
        '2022-10-10T01:30:00.000-0330',
        '2022-10-10T05:00:00.000Z',
        '2022-10-10T05:00:00.000+00:00',
        '2022-10-10T05:00:00.000+1400',
        '2022-10-10T05:00:00.000-1400',
      ]) {
        const checks = await assess(typeDefinition('datetime'), single(value));
        expect(checks['attribute_type_mismatch'].status, value).to.equal('passed');
        expect(checks['attribute_type_mismatch'].affectedEntities, value).to.have.length(0);
      }
    });

    it('rejects invalid custom datetimes with compact timezone offsets', () => {
      for (const value of [
        '2022-02-30T05:00:00.000+0000',
        '2022-10-10T25:00:00.000+0000',
        '2022-10-10T05:00:00.000+1401',
        '2022-10-10T05:00:00.000-1401',
        '2022-10-10T05:00:00.000+1500',
        '2022-10-10T05:00:00.000+0560',
        '2022-10-10T05:00:00.000+530',
        '2022-10-10T05:00:00.000+00000',
      ]) {
        expect(typeValid(value, 'datetime'), value).to.equal(false);
      }
    });

    it('preserves unsupported custom datetime ranges with compact offsets', () => {
      expect(typeValid('12026-10-10T05:00:00.000+0000', 'datetime')).to.equal(null);
      expect(typeValid('2022-10-10T05:00:00.1234567+0000', 'datetime')).to.equal(null);
    });

    it('does not accept compact timezone offsets for date-only attributes', () => {
      expect(typeValid('2022-10-10+0000', 'date')).to.equal(false);
      expect(typeValid('2022-10-10+00:00', 'date')).to.equal(true);
    });

    it('does not crash on a huge integer', () => {
      expect(typeValid('9'.repeat(10_000), 'int')).to.equal(false);
      expect(typeValid('0'.repeat(10_000) + '1', 'int')).to.equal(true);
    });

    it('rejects non-native numeric lexical forms', () => {
      for (const value of ['1_000', '١٢٣']) expect(typeValid(value, 'double')).to.equal(false);
    });

    it('parses native dates with the same bounded parser', () => {
      expect(typeValid('2026-11-18T24:00:00Z', 'datetime')).to.equal(true);
      expect(typeValid('2026-11-18+14:00', 'date')).to.equal(true);
      expect(typeValid('12026-11-18T00:00:00Z', 'datetime')).to.equal(null);
      expect(typeValid('-0001-11-18', 'date')).to.equal(null);
      expect(typeValid('2026-11-18T00:00:00+1500', 'datetime')).to.equal(false);
      expect(typeValid('2026-11-18T00:00:00+15:00', 'datetime')).to.equal(false);
    });

    it('does not pass conflicting same-scope XML values', async () => {
      const checks = await assess(typeDefinition('int'), single('1') + single('2'));
      expect(Object.values(checks).every((check) => check.status === 'not_assessed')).to.equal(true);
    });

    it('detects conflicting multiple-selection metadata independently of order', async () => {
      const product = prod('p', 'catalog.xml', 'demo', {
        customAttributes: new Map([['f', new Map([['default', ['red', 'blue']]])]]),
        customAttributeRecords: [rec('f', 'default', 'default', ['red', 'blue'])],
      });
      const first = defn({
        attribute_id: 'f',
        type: 'enum-of-string',
        select_multiple_flag: 'true',
        value_definitions: [{value: 'red'}, {value: 'blue'}],
      });
      const second = {...first, select_multiple_flag: 'false'};
      for (const definitions of [
        [first, second],
        [second, first],
      ]) {
        const data = createDataset({
          catalogs: [createCatalog({catalogId: 'demo', source: 'catalog.xml', products: [product]})],
          productAttributeDefinitions: definitions,
        });
        expect((await runAttributeChecks(data)).every((check) => check.status === 'not_assessed')).to.equal(true);
      }
    });

    it('does not pass an unknown type', async () => {
      const checks = await assess(typeDefinition('new-type'), single('x'));
      expect(checks['attribute_type_mismatch'].status).to.equal('not_assessed');
    });

    it('does not assess missing metadata', async () => {
      const checks = await assess('', single('x'));
      expect(Object.values(checks).every((check) => check.status === 'not_assessed')).to.equal(true);
      for (const check of Object.values(checks)) {
        expect(check.missingInputs).to.deep.equal([
          `${MISSING_METADATA} Missing definitions for the following attributes: f.`,
        ]);
      }
    });

    it('passes the type check for a native catalog with an absent optional attribute', async () => {
      const data = createDataset({
        catalogs: [
          createCatalog({catalogId: 'demo', source: 'catalog.xml', products: [prod('p', 'catalog.xml', 'demo')]}),
        ],
        productAttributeDefinitions: [defn({attribute_id: 'f', type: 'string'})],
      });
      expect((await runAttributeChecks(data))[0].status).to.equal('passed');
    });

    it('keeps partial coverage explicit for unknown attribute metadata', async () => {
      const checks = await assess(
        typeDefinition('string'),
        single('valid') + '<custom-attribute attribute-id="other">x</custom-attribute>',
      );
      expect(checks['attribute_type_mismatch'].status).to.equal('not_assessed');
      expect(checks['attribute_type_mismatch'].missingInputs.some((gap) => gap.includes('other'))).to.equal(true);
    });

    it('consolidates missing definitions across products and catalogs', async () => {
      const cases: Array<[Array<Record<string, unknown>>, string]> = [
        [[], `${MISSING_METADATA} Missing definitions for the following attributes: a, f, shared, z.`],
        [
          [{attribute_id: 'f', type: 'string'}],
          "The site metadata doesn't contain definitions for these product custom attributes: a, shared, z.",
        ],
      ];
      const withValues = (ids: string[], value: string) => ({
        customAttributes: new Map(ids.map((id) => [id, new Map([['default', [value]]])])),
        customAttributeRecords: ids.map((id) => rec(id, 'default', 'default', [value])),
      });
      for (const [definitions, expected] of cases) {
        const data = createDataset({
          catalogs: [
            createCatalog({
              catalogId: 'first',
              source: 'first.xml',
              products: [
                prod('p', 'first.xml', 'first', withValues(['z', 'shared'], 'x')),
                prod('q', 'first.xml', 'first', {
                  customAttributes: new Map([
                    ['f', new Map([['default', ['valid']]])],
                    ['shared', new Map([['default', ['x']]])],
                  ]),
                  customAttributeRecords: [
                    rec('f', 'default', 'default', ['valid']),
                    rec('shared', 'default', 'default', ['x']),
                  ],
                }),
              ],
            }),
            createCatalog({
              catalogId: 'second',
              source: 'second.xml',
              products: [prod('p', 'second.xml', 'second', withValues(['a', 'shared'], 'x'))],
            }),
          ],
          productAttributeDefinitions: definitions.map((definition) => defn(definition)),
        });
        for (const check of await runAttributeChecks(data)) {
          expect(check.missingInputs, check.errorCode).to.deep.equal([expected]);
          expect(check.status).to.equal('not_assessed');
          expect(check.findings).to.deep.equal([]);
        }
      }
    });

    it('includes record-only attributes in missing metadata without repeating conflicts', async () => {
      const product = prod('p', 'catalog.xml', 'demo', {
        customAttributes: new Map([['lookup', new Map([['default', ['x']]])]]),
        customAttributeRecords: [
          rec('lookup', 'default', 'default', ['x']),
          rec('record-only', 'default', 'default', ['x']),
          rec('conflicting', 'default', 'default', ['x']),
        ],
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'demo', source: 'catalog.xml', products: [product]})],
        productAttributeDefinitions: [
          defn({attribute_id: 'conflicting', type: 'string'}),
          defn({attribute_id: 'conflicting', type: 'int'}),
        ],
      });
      for (const check of await runAttributeChecks(data)) {
        expect(check.missingInputs, check.errorCode).to.deep.equal([
          `${MISSING_METADATA} Missing definitions for the following attributes: lookup, record-only.`,
          'Product metadata defines multiple attribute definitions with different properties: conflicting',
        ]);
        expect(check.status).to.equal('not_assessed');
        expect(check.findings).to.deep.equal([]);
      }
    });

    it('compares enum source IDs, not display labels', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="f"><type>enum-of-string</type>' +
          '<value-definitions><value-definition><display xml:lang="en">Red</display><value>red</value></value-definition>' +
          '</value-definitions></attribute-definition>',
        single('Red'),
      );
      expect(checks['attribute_value_not_allowed'].status).to.equal('failed');
    });

    it('compares numeric identity for enum-of-int', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="f"><type>enum-of-int</type><value-definitions>' +
          '<value-definition><value>1</value></value-definition></value-definitions></attribute-definition>',
        single('01'),
      );
      expect(checks['attribute_value_not_allowed'].status).to.equal('passed');
    });

    it('compares zero numerically for enum-of-int', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="f"><type>enum-of-int</type><value-definitions>' +
          '<value-definition><value>0</value></value-definition></value-definitions></attribute-definition>',
        single('00'),
      );
      expect(checks['attribute_value_not_allowed'].status).to.equal('passed');
    });

    it('previews at most five allowed values in an invalid enum message', async () => {
      const cases: Array<[string[], string]> = [
        [['red'], '"red"'],
        [['e', 'c', 'a', 'd', 'b'], '"a", "b", "c", "d", "e"'],
        [['f', 'e', 'd', 'c', 'b', 'a'], '"a", "b", "c", "d", "e", ...'],
      ];
      for (const [values, expected] of cases) {
        const definitions = values
          .map((value) => `<value-definition><value>${value}</value></value-definition>`)
          .join('');
        const checks = await assess(
          `<attribute-definition attribute-id="f"><type>enum-of-string</type><value-definitions>${definitions}</value-definitions></attribute-definition>`,
          single('invalid'),
        );
        const check = checks['attribute_value_not_allowed'];
        expect(check.status).to.equal('failed');
        expect(check.findings[0].examples[0].endsWith(`= "invalid"; expected one of ${expected}`)).to.equal(true);
      }
    });

    it('skips an enum without choices and does not request metadata', async () => {
      for (const choices of ['', '<value-definitions/>']) {
        const checks = await assess(
          `<attribute-definition attribute-id="f"><type>enum-of-string</type>${choices}</attribute-definition>`,
          single('red'),
        );
        const check = checks['attribute_value_not_allowed'];
        expect(check.status).to.equal('not_applicable');
        expect(check.findings).to.have.length(0);
        expect(check.missingInputs).to.have.length(0);
        expect(check.affectedScope!.scopeNotes.some((note) => note.includes('no configured choices'))).to.equal(true);
      }
    });

    it('does not let an enum without choices block other membership comparisons', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="f"><type>enum-of-string</type></attribute-definition>' +
          '<attribute-definition attribute-id="g"><type>enum-of-string</type><value-definitions>' +
          '<value-definition><value>red</value></value-definition></value-definitions></attribute-definition>',
        single('anything') + '<custom-attribute attribute-id="g">blue</custom-attribute>',
      );
      const check = checks['attribute_value_not_allowed'];
      expect(check.status).to.equal('failed');
      expect(check.findings[0].count).to.equal(1);
      expect(check.missingInputs).to.have.length(0);
      expect(check.description).to.equal(check.definition.description);
    });

    it('checks numeric bounds', async () => {
      const checks = await assess(
        typeDefinition('double', '<min-value>0</min-value><max-value>10</max-value>'),
        single('11'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('failed');
      expect(checks['attribute_value_out_of_bounds'].description).to.equal(
        CHECK_DEFINITIONS.get('attribute_value_out_of_bounds')!.description,
      );
    });

    it('treats zero as matching inclusive bounds', async () => {
      const checks = await assess(
        typeDefinition('double', '<min-value>0</min-value><max-value>10</max-value>'),
        single('0'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('passed');
    });

    it('leaves exponent notation and overflow unassessed for numeric bounds', async () => {
      for (const value of ['1e3', '9'.repeat(400)]) {
        const checks = await assess(
          typeDefinition('double', '<min-value>0</min-value><max-value>10</max-value>'),
          single(value),
        );
        expect(checks['attribute_value_out_of_bounds'].status).to.equal('not_assessed');
        expect(checks['attribute_value_out_of_bounds'].description).to.include('finite plain-decimal format');
      }
    });

    it('does not treat a bad metadata range as a customer value failure', async () => {
      const checks = await assess(
        typeDefinition('double', '<min-value>10</min-value><max-value>0</max-value>'),
        single('5'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('not_assessed');
    });

    it('checks string length constraints', async () => {
      const checks = await assess(
        typeDefinition('string', '<min-length>3</min-length><field-length>5</field-length>'),
        single('ab'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('failed');
      expect(checks['attribute_value_out_of_bounds'].description).to.equal(
        CHECK_DEFINITIONS.get('attribute_value_out_of_bounds')!.description,
      );
    });

    it('treats field length as a Business Manager UI setting, not a universal data maximum', async () => {
      const checks = await assess(
        typeDefinition('string', '<field-length>2</field-length>'),
        single('longer product value'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('passed');
    });

    it('treats scale as display formatting, not a numeric precision limit', async () => {
      const checks = await assess(typeDefinition('double', '<scale>2</scale>'), single('1.234567'));
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('passed');
    });

    it('measures minimum length in Java UTF-16 units', async () => {
      const checks = await assess(typeDefinition('string', '<min-length>2</min-length>'), single('😀'));
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('passed');
    });

    it('does not crash on a huge invalid minimum length', async () => {
      const checks = await assess(
        typeDefinition('string', `<min-length>${'9'.repeat(5000)}</min-length>`),
        single('ok'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('not_assessed');
    });

    it('leaves text minimum length unassessed under the fixed Business Manager policy', async () => {
      const checks = await assess(typeDefinition('text', '<min-length>4</min-length>'), single('abc'));
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('not_assessed');
      expect(checks['attribute_value_out_of_bounds'].description).to.include('Business Manager policy');
    });

    it('does not invent numeric bounds from the integer selection type', async () => {
      const checks = await assess(
        '<attribute-definition attribute-id="f"><type>enum-of-int</type><max-value>1</max-value>' +
          '<value-definitions><value-definition><value>2</value></value-definition></value-definitions></attribute-definition>',
        single('2'),
      );
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('passed');
    });

    it('treats image and password semantics as explicitly unknown', async () => {
      for (const [kind, value] of [
        ['image', 'images/item.jpg'],
        ['password', 'secret-password'],
      ]) {
        const checks = await assess(typeDefinition(kind), single(value));
        expect(checks['attribute_type_mismatch'].status).to.equal('not_assessed');
        expect(JSON.stringify(Object.values(checks))).to.not.include('secret-password');
      }
    });

    it('treats an email without an at sign as a definite invalid value', async () => {
      const checks = await assess(typeDefinition('email'), single('not-an-email'), {
        validators: {validateEmails: () => [{valid: false, reason: ''}]},
      });
      expect(checks['attribute_type_mismatch'].status).to.equal('failed');
    });

    it('batches emails and does not leave a native success unknown', async () => {
      const batches: string[][] = [];
      const checks = await assess(
        typeDefinition('email'),
        single('"quoted@local"@gmail', ' xml:lang="en"') + single('mail+tag@gmail.com', ' xml:lang="fr"'),
        {
          validators: {
            validateEmails(values) {
              batches.push(values);
              return [
                {valid: true, reason: ''},
                {valid: true, reason: ''},
              ];
            },
          },
        },
      );
      expect(batches).to.have.length(1);
      expect(batches[0]).to.have.length(2);
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('keeps an unknown international email setting as a coverage gap', async () => {
      const checks = await assess(typeDefinition('email'), single('üser@gmail.com'), {
        validators: {validateEmails: () => [{valid: null, reason: 'Confirm the International Email setting.'}]},
      });
      expect(checks['attribute_type_mismatch'].status).to.equal('not_assessed');
      expect(checks['attribute_type_mismatch'].findings).to.have.length(0);
      expect(
        checks['attribute_type_mismatch'].missingInputs.some((gap) => gap.includes('International Email')),
      ).to.equal(true);
    });

    it('treats an unavailable email runtime as a coverage gap, not a customer defect', async () => {
      const checks = await assess(typeDefinition('email'), single('mail@gmail.com'));
      const check = checks['attribute_type_mismatch'];
      expect(check.status).to.equal('not_assessed');
      expect(check.findings).to.have.length(0);
      expect(check.missingInputs.some((gap) => gap.includes('BM') || gap.includes('Business Manager'))).to.equal(true);
    });

    it('does not print a rejected email value in findings', async () => {
      const checks = await assess(typeDefinition('email'), single('private-address@example.com'), {
        validators: {validateEmails: () => [{valid: false, reason: ''}]},
      });
      expect(checks['attribute_type_mismatch'].status).to.equal('failed');
      expect(JSON.stringify(Object.values(checks))).to.not.include('private-address');
    });

    it('batches patterns once and does not print values', async () => {
      const batches: Array<Array<[string, string]>> = [];
      const checks = await assess(
        typeDefinition('string', '<regex>[A-Z]+</regex>'),
        single('sensitive text', ' xml:lang="en"') + single('BON', ' xml:lang="fr"'),
        {
          validators: {
            validatePatterns(pairs) {
              batches.push(pairs);
              return [
                {matched: false, reason: ''},
                {matched: true, reason: ''},
              ];
            },
          },
        },
      );
      expect(batches).to.have.length(1);
      expect(batches[0]).to.have.length(2);
      expect(checks['attribute_value_pattern_mismatch'].status).to.equal('failed');
      expect(JSON.stringify(checks['attribute_value_pattern_mismatch'])).to.not.include('sensitive text');
    });

    it('does not guess OCAPI text pattern semantics', async () => {
      const checks = await assess(typeDefinition('text', '<regex>[A-Z]+</regex>'), single('abc'));
      expect(checks['attribute_value_pattern_mismatch'].status).to.equal('not_assessed');
    });

    it('does not mistake password exports for confirmed plaintext', async () => {
      const checks = await assess(
        typeDefinition('password', '<regex>[A-Z]+</regex><min-length>30</min-length>'),
        single('secret-password'),
      );
      expect(checks['attribute_value_pattern_mismatch'].status).to.equal('not_assessed');
      expect(checks['attribute_value_out_of_bounds'].status).to.equal('not_assessed');
      expect(JSON.stringify(Object.values(checks))).to.not.include('secret-password');
    });

    it('gives an actionable gap for an unsupported pattern', async () => {
      const checks = await assess(typeDefinition('string', '<regex>complex-pattern</regex>'), single('value'), {
        validators: {
          validatePatterns: () => [
            {matched: null, reason: 'Review this unsupported platform pattern in Business Manager.'},
          ],
        },
      });
      expect(checks['attribute_value_pattern_mismatch'].status).to.equal('not_assessed');
      expect(
        checks['attribute_value_pattern_mismatch'].missingInputs.some((gap) => gap.includes('Business Manager')),
      ).to.equal(true);
    });

    it('does not invent a mandatory requirement from an optional blank value', async () => {
      const checks = await assess(typeDefinition('int'), '<custom-attribute attribute-id="f"/>');
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('validates sets element by element', async () => {
      const checks = await assess(
        typeDefinition('set-of-int'),
        '<custom-attribute attribute-id="f"><value>1</value><value>2</value></custom-attribute>',
      );
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('treats multiple values for a single field as invalid', async () => {
      const checks = await assess(
        typeDefinition('int'),
        '<custom-attribute attribute-id="f"><value>1</value><value>2</value></custom-attribute>',
      );
      expect(checks['attribute_type_mismatch'].status).to.equal('failed');
    });

    it('uses the confirmed site for site-specific values', async () => {
      const checks = await assess(
        typeDefinition('int', '<site-specific-flag>true</site-specific-flag>'),
        single('1', ' site-id="US"') + single('invalid', ' site-id="CA"'),
        {siteId: 'US'},
      );
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('treats unconfirmed site-specific values as unknown', async () => {
      const checks = await assess(typeDefinition('int'), single('invalid', ' site-id="CA"'));
      expect(checks['attribute_type_mismatch'].status).to.equal('not_assessed');
    });

    it('does not block the selected site on other site conflicts', async () => {
      const checks = await assess(
        typeDefinition('int', '<site-specific-flag>true</site-specific-flag>'),
        single('1', ' site-id="CA"') + single('2', ' site-id="CA"'),
        {siteId: 'US'},
      );
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
      expect(checks['attribute_type_mismatch'].missingInputs).to.have.length(0);
    });

    it('lets the selected site override win over the default', async () => {
      const checks = await assess(typeDefinition('int'), single('invalid') + single('1', ' site-id="US"'), {
        siteId: 'US',
      });
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('lets the selected site override win across partial definitions', async () => {
      const first = prod('p', 'default.xml', 'demo', {
        customAttributeRecords: [rec('f', 'default', 'default', ['invalid'])],
      });
      const second = prod('p', 'site.xml', 'demo', {customAttributeRecords: [rec('f', 'default', 'US', ['1'])]});
      const data = createDataset({
        catalogs: [
          createCatalog({catalogId: 'demo', source: 'default.xml', products: [first]}),
          createCatalog({catalogId: 'demo', source: 'site.xml', products: [second]}),
        ],
        productAttributeDefinitions: [defn({attribute_id: 'f', type: 'int', site_specific_flag: 'true'})],
      });
      data.selectedSiteId = 'US';
      expect(byId(await runAttributeChecks(data))['attribute_type_mismatch'].status).to.equal('passed');
    });

    it('uses the default context for a blank site scalar and an empty set', async () => {
      const cases: Array<[string, string[]]> = [
        ['int', ['']],
        ['set-of-int', []],
        ['set-of-string', ['   ']],
      ];
      for (const [kind, blank] of cases) {
        const row = prod('p', 'catalog.xml', 'demo', {
          customAttributeRecords: [
            rec('f', 'default', 'default', [kind.includes('int') ? 'bad' : 'red']),
            rec('f', 'default', 'US', blank),
          ],
        });
        const data = createDataset({
          catalogs: [createCatalog({catalogId: 'demo', source: 'catalog.xml', products: [row]})],
          productAttributeDefinitions: [defn({attribute_id: 'f', type: kind, site_specific_flag: 'true'})],
        });
        data.selectedSiteId = 'US';
        expect(byId(await runAttributeChecks(data))['attribute_type_mismatch'].status, kind).to.equal(
          kind.includes('int') ? 'failed' : 'passed',
        );
      }
    });

    it('lets false and zero values override the default context', async () => {
      for (const [kind, text] of [
        ['int', '0'],
        ['boolean', 'false'],
      ]) {
        const checks = await assess(
          typeDefinition(kind, '<site-specific-flag>true</site-specific-flag>'),
          single('bad') + single(text, ' site-id="US"'),
          {siteId: 'US'},
        );
        expect(checks['attribute_type_mismatch'].status, kind).to.equal('passed');
      }
    });

    it('exposes conflicting default values when a site override is cleared', async () => {
      const cases: Array<[string, string[]]> = [
        ['int', ['']],
        ['set-of-int', []],
        ['set-of-string', ['   ']],
      ];
      for (const [kind, blank] of cases) {
        for (const secondValue of ['2', 'bad']) {
          const first = prod('p', 'first.xml', 'demo', {
            customAttributeRecords: [rec('f', 'default', 'default', ['1']), rec('f', 'default', 'US', blank)],
          });
          const second = prod('p', 'second.xml', 'demo', {
            customAttributeRecords: [rec('f', 'default', 'default', [secondValue])],
          });
          const data = createDataset({
            catalogs: [
              createCatalog({catalogId: 'demo', source: 'first.xml', products: [first]}),
              createCatalog({catalogId: 'demo', source: 'second.xml', products: [second]}),
            ],
            productAttributeDefinitions: [defn({attribute_id: 'f', type: kind, site_specific_flag: 'true'})],
          });
          data.selectedSiteId = 'US';
          const check = byId(await runAttributeChecks(data))['attribute_type_mismatch'];
          expect(check.status).to.equal('not_assessed');
          expect(check.findings).to.deep.equal([]);
          expect(check.missingInputs.some((gap) => gap.includes('exported values conflict'))).to.equal(true);
          first.customAttributeRecords[1].values = ['3'];
          expect(byId(await runAttributeChecks(data))['attribute_type_mismatch'].status).to.equal('passed');
        }
      }
    });

    it('does not treat same allowed values and UI-only changes as conflicting metadata', async () => {
      const first = defn({
        attribute_id: 'f',
        type: 'enum-of-string',
        field_length: '10',
        value_definitions: [{value: 'red', default: 'true'}, {value: 'blue'}],
      });
      const second = defn({
        ...first,
        field_length: '20',
        scale: '3',
        value_definitions: [{value: 'blue'}, {value: 'red', default: 'false'}],
      });
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'demo',
            source: 'catalog.xml',
            products: [
              prod('p', 'catalog.xml', 'demo', {
                customAttributes: new Map([['f', new Map([['default', ['red']]])]]),
                customAttributeRecords: [rec('f', 'default', 'default', ['red'])],
              }),
            ],
          }),
        ],
        productAttributeDefinitions: [first, second],
      });
      const checks = byId(await runAttributeChecks(data));
      expect(checks['attribute_type_mismatch'].status).to.equal('passed');
      expect(checks['attribute_value_not_allowed'].status).to.equal('passed');
    });

    it('checks the whole value with the portable regex engine', async () => {
      const definition = typeDefinition('string', '<regex>[A-Z]{3}</regex>');
      for (const [value, status] of [
        ['ABC', 'passed'],
        ['xABCx', 'failed'],
        ['abc', 'failed'],
      ]) {
        const checks = await assess(definition, single(value));
        expect(checks['attribute_value_pattern_mismatch'].status, value).to.equal(status);
      }
    });

    it('reads product attribute definitions in a catalog export', async () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
      try {
        const file = path.join(directory, 'catalog.xml');
        fs.writeFileSync(
          file,
          '<catalog catalog-id="demo"><product-attribute-definitions>' +
            '<attribute-definition attribute-id="f"><type>int</type></attribute-definition>' +
            '</product-attribute-definitions><product product-id="p"><custom-attributes>' +
            '<custom-attribute attribute-id="f">bad</custom-attribute></custom-attributes></product></catalog>',
        );
        const data = await loadInputs([file]);
        const result = byId(await runAttributeChecks(data.dataset));
        expect(result['attribute_type_mismatch'].status).to.equal('failed');
      } finally {
        fs.rmSync(directory, {recursive: true, force: true});
      }
    });
  });
});
