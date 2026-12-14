/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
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
  createProduct,
  type CheckDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {GROUPS} from '../../../src/operations/agentic-search-readiness/priorities.js';

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));

function definitionFor(id: string): CheckDefinition {
  return CHECK_DEFINITIONS.get(id)!;
}

describe('operations/agentic-search-readiness/check-definitions', () => {
  describe('CheckDefinitionTests', () => {
    it('JSON uses the result description instead of a summary', () => {
      const definition = definitionFor('SRC-CONTENT-REPEATED-NAME');
      const result = new CheckResult({
        definition,
        status: 'review',
        description: 'Observed repeated description',
      }).toJson();

      expect(result).to.have.property('description');
      expect(result.description).to.equal('Observed repeated description');
      expect(result).to.not.have.property('summary');
    });

    it('JSON has the check recommendation without finding actions', () => {
      const definition = definitionFor('SRC-CONTENT-REPEATED-NAME');
      const result = new CheckResult({
        definition,
        status: 'review',
        description: 'Repeated description',
        findings: [createFinding(['sku'], 1)],
      }).toJson();

      expect(result).to.have.property('recommendation');
      expect(result.recommendation).to.equal(
        'Review the description field in Business Manager. Update the description to include details about the product.',
      );
      expect(result).to.not.have.property('action');
      expect(result).to.not.have.property('owner');
      expect(result.findings).to.deep.equal([{examples: ['sku'], count: 1}]);
    });

    it('the pricebook currency check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-PRICE-007')).to.equal(false);
      expect(
        new Set(runPricebookChecks(createDataset(), {startedAt: STARTED_AT}).map((check) => check.validationId)),
      ).to.not.include('SRC-PRICE-007');
    });

    it('the pricebook assignment check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-PRICE-009')).to.equal(false);
      expect(
        new Set(runPricebookChecks(createDataset(), {startedAt: STARTED_AT}).map((check) => check.validationId)),
      ).to.not.include('SRC-PRICE-009');
    });

    it('the inventory coverage check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-INV-006')).to.equal(false);
      expect(new Set(runInventoryChecks(createDataset()).map((check) => check.validationId))).to.not.include(
        'SRC-INV-006',
      );
    });

    it('the inventory assignment check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-INV-007')).to.equal(false);
      expect(new Set(runInventoryChecks(createDataset()).map((check) => check.validationId))).to.not.include(
        'SRC-INV-007',
      );
    });

    it('the site locale check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-LOCALE-SITE')).to.equal(false);
      expect(new Set(runCatalogChecks(createDataset()).map((check) => check.validationId))).to.not.include(
        'SRC-LOCALE-SITE',
      );
    });

    it('the custom content check is not registered or emitted', () => {
      expect(CHECK_DEFINITIONS.has('SRC-CONTENT-CUSTOM')).to.equal(false);
      expect(new Set(runCatalogChecks(createDataset()).map((check) => check.validationId))).to.not.include(
        'SRC-CONTENT-CUSTOM',
      );
    });

    it('registered checks have complete definitions', () => {
      const definitions = CHECK_DEFINITIONS;

      expect(definitions.size).to.be.at.least(32);
      for (const [key, definition] of definitions) {
        expect(key).to.equal(definition.validationId);
        expect(definition.title, key).to.not.equal('');
        expect(definition.description, key).to.not.equal('');
        expect(definition.recommendation, key).to.not.equal('');
        expect(definition.steps.length, key).to.be.greaterThan(0);
        expect(definition.errorCode, key).to.not.equal('');
      }
      const groups = new Set(GROUPS.map(([group]) => group));
      for (const [key, definition] of definitions) {
        expect(groups.has(definition.group), key).to.equal(true);
        expect(definition.reviewPolicy.potentialImpact, key).to.not.equal('');
      }
      const expected: CheckDefinition = {
        validationId: 'SRC-CONTENT-REPEATED-NAME',
        group: 'product_information',
        title: 'Description only repeats the product name',
        description: "A product description repeats the product's name in the same locale.",
        recommendation:
          'Review the description field in Business Manager. Update the description to include details about the product.',
        errorCode: 'description_repeats_name',
        steps: [
          'Find the product in Business Manager and review the description.',
          'Update the description to include details about the product.',
        ],
        reviewPolicy: {
          importance: 'Low',
          potentialImpact:
            "Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results.",
          actionKind: 'review_in_bm',
        },
        blocking: false,
      };
      const actual = definitions.get(expected.validationId)!;
      for (const name of ['validationId', 'group', 'title', 'description', 'recommendation'] as const) {
        expect(actual[name], name).to.equal(expected[name]);
      }
    });

    it('a check delegates static metadata to its definition', () => {
      const definition = definitionFor('SRC-CONTENT-REPEATED-NAME');
      const check = new CheckResult({definition, status: 'review', description: 'Observed description'});

      expect(check.definition).to.equal(definition);
      expect(check.validationId).to.equal(definition.validationId);
      expect(check.title).to.equal(definition.title);
      expect(check.group).to.equal(definition.group);
      const json = check.toJson();
      expect(json).to.not.have.property('definition');
      expect(json).to.not.have.property('required_inputs');
      expect(json.group).to.equal('product_information');
      expect(json.customer_advice).to.not.have.property('group');
    });

    it('a catalog rule uses the registered definition and recommendation', () => {
      const definition = definitionFor('SRC-CONTENT-REPEATED-NAME');
      const product = createProduct({
        productId: 'sku',
        source: 'catalog.xml',
        catalogId: 'store',
        names: new Map([['default', 'Shoe']]),
        longDescriptions: new Map([['default', 'Shoe']]),
      });
      const data = createDataset({
        catalogs: [createCatalog({catalogId: 'store', source: 'catalog.xml', products: [product]})],
      });
      const check = runCatalogChecks(data).find((result) => result.validationId === definition.validationId)!;
      expect(check.definition).to.equal(definition);
      expect(check.status).to.equal('review');
      expect(check.toJson().recommendation).to.equal(definition.recommendation);
    });
  });
});
