/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {attributeDefinition} from './attribute-fixtures.js';
import {runAttributeChecks} from '../../../src/operations/agentic-search-readiness/attribute-checks.js';
import {selectCustomAttributesBySite} from '../../../src/operations/agentic-search-readiness/attribute-values.js';
import {
  createCatalog,
  createDataset,
  createProduct,
  type ProductCustomAttribute,
} from '../../../src/operations/agentic-search-readiness/model.js';

const attribute = (attributeId: string, values: string[]): ProductCustomAttribute => ({
  attributeId,
  locale: 'default',
  siteId: 'default',
  values,
});

/** Wraps an array so that reads by numeric index, which every iteration performs, are counted. */
function countVisits<T>(items: T[], counter: {visits: number}): T[] {
  return new Proxy(items, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) counter.visits++;
      return Reflect.get(target, key, receiver);
    },
  });
}

const make = (productId: string, extra: Partial<Parameters<typeof createProduct>[0]> = {}) =>
  createProduct({productId, source: 'catalog.xml', catalogId: 'master', ...extra});

describe('operations/agentic-search-readiness/validation-scaling', () => {
  describe('ValidationScalingTest', () => {
    it('evaluates absent attribute metadata once without losing gaps', async () => {
      const products = Array.from({length: 100}, (_, index) =>
        make(String(index), {customAttributeRecords: [attribute('present', ['value'])]}),
      );
      const definitions = [attributeDefinition({attribute_id: 'present', type: 'string'})];
      for (let index = 0; index < 80; index++) {
        definitions.push(attributeDefinition({attribute_id: `absent${index}`, type: 'int', min_value: 'invalid'}));
      }
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
        productAttributeDefinitions: definitions,
      });
      let calls = 0;
      const checks = new Map(
        (
          await runAttributeChecks(data, {
            selectCustomAttributes(...args) {
              calls++;
              return selectCustomAttributesBySite(...args);
            },
          })
        ).map((check) => [check.errorCode, check]),
      );
      expect(checks.get('attribute_value_out_of_bounds')!.status).to.equal('not_assessed');
      expect(
        checks.get('attribute_value_out_of_bounds')!.missingInputs.filter((gap) => gap.includes('numeric bounds')),
      ).to.have.length(80);
      expect(calls).to.be.at.most(products.length + definitions.length);
    });

    it('does not search every product for each product when resolving mandatory applicability', async () => {
      const count = 200;
      const counter = {visits: 0};
      const products = Array.from({length: count}, (_, index) => {
        const groups: string[] = [];
        return make(String(index), {
          variationGroups: new Proxy(groups, {
            get(target, key, receiver) {
              if (key === 'includes' || key === 'indexOf') counter.visits++;
              return Reflect.get(target, key, receiver);
            },
          }),
        });
      });
      const data = createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]});
      const checks = await runAttributeChecks(data);
      expect(checks).to.have.length(5);
      expect(checks.every((check) => check.status === 'not_assessed')).to.equal(true);
      expect(counter.visits).to.be.at.most(count);
    });

    it('does not rescan product attribute records for each metadata field', async () => {
      const count = 80;
      const fields = Array.from({length: count}, (_, index) => `field${index}`);
      const counter = {visits: 0};
      const records = fields.map((field, index) => attribute(field, [index === 0 ? 'invalid' : '1']));
      const item = make('p', {
        customAttributeRecords: countVisits(records, counter),
        customAttributes: new Map(records.map((record) => [record.attributeId, new Map([['default', record.values]])])),
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products: [item]})],
        productAttributeDefinitions: fields.map((field) => attributeDefinition({attribute_id: field, type: 'int'})),
      });
      const checks = new Map((await runAttributeChecks(data)).map((check) => [check.errorCode, check]));
      const typeCheck = checks.get('attribute_type_mismatch')!;
      expect(typeCheck.status).to.equal('failed');
      expect(typeCheck.findings[0].count).to.equal(1);
      expect(typeCheck.findings[0].examples[0]).to.include('field0');
      expect(counter.visits).to.be.at.most(count * 3);
    });

    it('indexes mandatory records once for many attributes and variants', async () => {
      const count = 80;
      const fields = Array.from({length: count}, (_, index) => `field${index}`);
      const counter = {visits: 0};
      const records = fields.map((field) => attribute(field, ['cotton']));
      const variants = Array.from({length: 100}, (_, index) => `sku${index}`);
      const base = make('base', {customAttributeRecords: countVisits(records, counter), variants});
      const products = [base, ...variants.map((id) => make(id))];
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
        productAttributeDefinitions: fields.map((field) =>
          attributeDefinition({attribute_id: field, type: 'string', mandatory_flag: 'true'}),
        ),
        productAttributeGroups: [
          {
            groupId: 'details',
            source: 'metadata.xml',
            attributes: fields.map((attributeId) => ({attributeId, system: false})),
          },
        ],
      });
      const check = (await runAttributeChecks(data)).find((item) => item.errorCode === 'attribute_required_missing')!;
      expect(check.status).to.equal('passed');
      expect(check.affectedScope!.assessedCount).to.equal(101);
      expect(counter.visits).to.be.at.most(count * 3);
    });
  });
});
