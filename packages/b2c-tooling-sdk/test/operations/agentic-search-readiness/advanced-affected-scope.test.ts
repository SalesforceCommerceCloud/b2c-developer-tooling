/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {attributeDefinition} from './attribute-fixtures.js';
import {runAttributeChecks} from '../../../src/operations/agentic-search-readiness/attribute-checks.js';
import {
  createCatalog,
  createDataset,
  createProduct,
  type Product,
} from '../../../src/operations/agentic-search-readiness/model.js';

function product(productId: string, customAttributes: Record<string, Record<string, string[]>> = {}): Product {
  return createProduct({
    productId,
    source: 'catalog.xml',
    catalogId: 'master',
    productType: 'standard',
    customAttributes: new Map(
      Object.entries(customAttributes).map(([id, values]) => [id, new Map(Object.entries(values))]),
    ),
    customAttributeRecords: Object.entries(customAttributes).flatMap(([attributeId, localized]) =>
      Object.entries(localized).map(([locale, values]) => ({attributeId, locale, siteId: 'default', values})),
    ),
  });
}

describe('operations/agentic-search-readiness/advanced-affected-scope', () => {
  describe('AdvancedAffectedScopeTests', () => {
    it('does not mistake enum occurrences for unique products', async () => {
      const products = [
        product('p', {shade: {default: ['bad', 'worse'], fr: ['bad']}}),
        product('q', {shade: {default: ['red']}}),
        createProduct({productId: 'unrelated', source: 'catalog.xml', catalogId: 'master', productType: 'standard'}),
      ];
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
        productAttributeDefinitions: [
          attributeDefinition({
            attribute_id: 'shade',
            type: 'enum-of-string',
            select_multiple_flag: 'true',
            localizable_flag: 'true',
            value_definitions: [{value: 'red'}],
          }),
        ],
      });
      const check = (await runAttributeChecks(data)).find((c) => c.errorCode === 'attribute_value_not_allowed')!;
      const scope = check.toJson().affected_scope;
      expect(check.findings[0].count).to.equal(3);
      expect(scope.occurrence_count).to.equal(3);
      expect(scope.affected_count).to.equal(1);
      expect(scope.assessed_count).to.equal(2);
      expect(scope.percentage).to.equal(50);
      expect(scope.unit).to.equal('products');
      expect(scope.affected_attribute_ids).to.deep.equal(['shade']);
      expect(scope.locales).to.deep.equal(['default', 'fr']);
    });

    it('keeps full affected identifiers outside the bounded JSON examples', async () => {
      const ids = Array.from({length: 25}, (_, index) => `p${String(index).padStart(2, '0')}`);
      const products = ids.map((id) => product(id, {shade: {default: ['outside-list', 'another-invalid']}}));
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})],
        productAttributeDefinitions: [
          attributeDefinition({
            attribute_id: 'shade',
            type: 'enum-of-string',
            select_multiple_flag: 'true',
            value_definitions: [{value: 'red'}],
          }),
        ],
      });
      const check = (await runAttributeChecks(data)).find((c) => c.errorCode === 'attribute_value_not_allowed')!;
      expect(check.findings[0].examples).to.have.length(10);
      expect(check.affectedScope!.occurrenceCount).to.equal(50);
      expect(check.affectedScope!.affectedCount).to.equal(25);
      expect(check.affectedEntities).to.have.length(25);
      expect(new Set(check.affectedEntities.map((row) => row.productId))).to.deep.equal(new Set(ids));
      expect(JSON.stringify(check.affectedEntities)).to.not.include('outside-list');
      const publicJson = check.toJson();
      expect(publicJson).to.not.have.property('affected_entities');
      expect(JSON.stringify(publicJson)).to.not.include('p24');
    });
  });
});
