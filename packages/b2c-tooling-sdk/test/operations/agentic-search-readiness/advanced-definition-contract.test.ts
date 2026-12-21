/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {runAttributeChecks} from '../../../src/operations/agentic-search-readiness/attribute-checks.js';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {analyze} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  CheckResult,
  createCatalog,
  createDataset,
  createParsingResult,
  createProduct,
  type SearchDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {runSearchConfigChecks} from '../../../src/operations/agentic-search-readiness/search-config-checks.js';

const ADVANCED_IDS = new Set([
  'attribute_type_mismatch',
  'attribute_value_not_allowed',
  'attribute_value_out_of_bounds',
  'attribute_value_pattern_mismatch',
  'attribute_required_missing',
  'config_refinement_invalid',
  'config_sort_invalid',
  'config_sort_reference',
]);

function dataset() {
  const product = createProduct({
    productId: 'sku',
    source: 'catalog.xml',
    catalogId: 'master',
    customAttributes: new Map([['count', new Map([['default', ['not a number']]])]]),
    customAttributeRecords: [{attributeId: 'count', locale: 'default', siteId: 'default', values: ['not a number']}],
  });
  return createDataset({
    catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products: [product]})],
    productAttributeDefinitions: [{attribute_id: 'count', type: 'int'} as unknown as SearchDefinition],
  });
}

describe('operations/agentic-search-readiness/advanced-definition-contract', () => {
  describe('AdvancedDefinitionContractTests', () => {
    it('uses the canonical definition for every advanced result', async () => {
      const data = dataset();
      const results = [...(await runAttributeChecks(data)), ...runSearchConfigChecks(data)];
      expect(new Set(results.map((result) => result.definition.errorCode))).to.deep.equal(ADVANCED_IDS);
      for (const result of results) {
        const id = result.definition.errorCode;
        expect(result, id).to.be.instanceOf(CheckResult);
        expect(result.definition, id).to.equal(CHECK_DEFINITIONS.get(id));
        expect(result.definition.description, id).to.not.equal('');
        expect(result.definition.recommendation, id).to.not.equal('');
        const json = result.toJson();
        expect(json.priority, id).to.equal('WARNING');
        expect(json, id).to.not.have.property('definition');
        expect(json.recommendation, id).to.equal(result.definition.recommendation);
      }
    });

    it('keeps the partner error codes and Business Manager steps of the advanced definitions', () => {
      const expectedCodes: Record<string, string> = {
        attribute_type_mismatch: 'attribute_type_mismatch',
        attribute_value_not_allowed: 'attribute_value_not_allowed',
        attribute_value_out_of_bounds: 'attribute_value_out_of_bounds',
        attribute_value_pattern_mismatch: 'attribute_value_pattern_mismatch',
        attribute_required_missing: 'attribute_required_missing',
        config_refinement_invalid: 'config_refinement_invalid',
        config_sort_invalid: 'config_sort_invalid',
        config_sort_reference: 'config_sort_reference',
      };
      expect(new Set(Object.keys(expectedCodes))).to.deep.equal(ADVANCED_IDS);
      for (const [id, code] of Object.entries(expectedCodes)) {
        const definition = CHECK_DEFINITIONS.get(id)!;
        expect(definition.errorCode, id).to.equal(code);
        expect(definition.steps.length, id).to.be.at.least(2);
      }
      expect(CHECK_DEFINITIONS.get('attribute_value_not_allowed')!.steps[1]).to.contain('translated display labels');
      expect(CHECK_DEFINITIONS.get('config_refinement_invalid')!.steps[1]).to.contain(
        'inherited and blocked refinements',
      );
    });

    it('registers the advanced checks once in the engine without changing the output schema', async () => {
      const result = await analyze(createParsingResult({dataset: dataset()}), {
        startedAt: new Date('2026-11-17T00:00:00Z'),
        catalogIds: [],
        siteId: '',
      });
      const {checks} = result;
      const ids = checks.map((check) => check.error_code);
      expect(ids).to.have.length(new Set(ids).size);
      for (const id of ADVANCED_IDS) expect(ids).to.include(id);
      expect(new Set(ids)).to.deep.equal(new Set(CHECK_DEFINITIONS.keys()));
      expect(result.schema_version).to.equal(2);
      const invalid = checks.find((check) => check.error_code === 'attribute_type_mismatch')!;
      expect(invalid.status).to.equal('failed');
      expect(invalid.findings[0].count).to.equal(1);
      expect(invalid.findings[0].examples[0]).to.contain('count');
    });

    it('suppresses advanced customer corrections after an input error', async () => {
      const data = createParsingResult({
        dataset: dataset(),
        inputErrors: [{source: 'broken.xml', code: 'unreadable_xml', detail: 'Unreadable export'}],
      });
      let error: Error | undefined;
      try {
        await analyze(data, {startedAt: new Date('2026-11-17T00:00:00Z'), catalogIds: [], siteId: ''});
      } catch (error_) {
        error = error_ as Error;
      }
      expect(error?.message).to.match(/Unreadable export/);
    });
  });
});
