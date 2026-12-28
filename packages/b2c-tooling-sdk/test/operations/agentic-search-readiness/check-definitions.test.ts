/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import * as definitions from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {
  CheckResult,
  createCatalog,
  createDataset,
  createFinding,
  createProduct,
  type CheckDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {GROUPS} from '../../../src/operations/agentic-search-readiness/priorities.js';
import {findingRows} from '../../../src/operations/agentic-search-readiness/reporting.js';

const CANONICAL_CODES = [
  'description_equals_name',
  'content_placeholder',
  'content_media_only',
  'missing_id',
  'invalid_id_format',
  'id_duplicate',
  'attribute_type_mismatch',
  'attribute_value_not_allowed',
  'attribute_value_out_of_bounds',
  'attribute_value_pattern_mismatch',
  'attribute_required_missing',
  'config_refinement_invalid',
  'config_sort_invalid',
  'config_sort_reference',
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
  'image_missing_extension',
  'sort_attr_missing',
  'id_whitespace',
  'id_emoji',
  'id_control_char',
  'id_non_ascii',
  'inventory_duplicate_records',
  'inventory_missing_id',
  'invalid_quantity_type',
  'inventory_availability_invalid_bool',
  'inventory_empty_blackout',
  'price_record_invalid',
  'price_tier_qty_invalid',
  'price_currency_invalid',
  'price_duplicate_entry',
  'price_parent_cycle',
  'price_parent_missing',
  'price_base_qty_one_missing',
  'variation_attribute_missing',
  'variation_definition_invalid',
  'variation_value_missing',
  'variation_value_invalid',
  'variation_combination_duplicate',
  'variation_group_mismatch',
  'activation_date_invalid',
  'activation_order_invalid',
  'activation_timing_excluded',
  'price_activation_flag_invalid',
  'price_activation_date_invalid',
  'price_activation_order_invalid',
];

function definitionFor(id: string): CheckDefinition {
  return CHECK_DEFINITIONS.get(id)!;
}

describe('operations/agentic-search-readiness/check-definitions', () => {
  describe('CheckDefinitionTests', () => {
    it('registers all 60 canonical error codes as the sole registry keys', () => {
      expect([...CHECK_DEFINITIONS.keys()]).to.deep.equal(CANONICAL_CODES);
      for (const [code, definition] of CHECK_DEFINITIONS) expect(definition.errorCode).to.equal(code);
      expect(CHECK_DEFINITIONS.size).to.equal(60);
    });

    it('exports each registered definition under its uppercase canonical error code', () => {
      for (const code of CANONICAL_CODES) {
        expect(definitions, code).to.have.property(code.toUpperCase(), definitionFor(code));
      }
    });

    it('keeps every registered error code unique', () => {
      const codes = [...CHECK_DEFINITIONS.values()].map((definition) => definition.errorCode);
      expect(new Set(codes).size).to.equal(codes.length);
    });

    it('reports canonical error_code values for every registered check', () => {
      const rows = findingRows({
        checks: [...CHECK_DEFINITIONS.values()].map((definition) =>
          new CheckResult({definition, status: 'review', description: 'Observed finding'}).toJson(),
        ),
      });

      expect(rows.map((row) => row.error_code)).to.have.members(CANONICAL_CODES);
    });

    it('reports distinct canonical codes for short and long description coverage', () => {
      const checks = runCatalogChecks(
        createDataset({
          catalogs: [
            createCatalog({
              catalogId: 'store',
              source: 'catalog.xml',
              products: [createProduct({productId: 'sku', source: 'catalog.xml', catalogId: 'store'})],
            }),
          ],
        }),
      ).filter((check) =>
        ['content_short_description_coverage', 'content_long_description_coverage'].includes(check.errorCode),
      );
      const rows = findingRows({checks: checks.map((check) => check.toJson())});

      expect(rows.map((row) => row.error_code)).to.have.members([
        'content_short_description_coverage',
        'content_long_description_coverage',
      ]);
    });

    it('JSON uses the result description instead of a summary', () => {
      const definition = definitionFor('description_equals_name');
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
      const definition = definitionFor('description_equals_name');
      const result = new CheckResult({
        definition,
        status: 'review',
        description: 'Repeated description',
        findings: [createFinding(['sku'], 1)],
      }).toJson();

      expect(result).to.have.property('recommendation');
      expect(result.recommendation).to.equal(
        'Review the field in Business Manager and replace the value with details about the product.',
      );
      expect(result).to.not.have.property('action');
      expect(result).to.not.have.property('owner');
      expect(result.findings).to.deep.equal([{examples: ['sku'], count: 1}]);
    });

    it('registered checks have complete definitions', () => {
      const definitions = CHECK_DEFINITIONS;

      expect(definitions.size).to.be.at.least(32);
      for (const [key, definition] of definitions) {
        expect(key).to.equal(definition.errorCode);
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
        group: 'product_information',
        title: 'Content field only repeats the product name',
        description: "A product field repeats the product's name in the same locale.",
        recommendation: 'Review the field in Business Manager and replace the value with details about the product.',
        errorCode: 'description_equals_name',
        steps: [
          'Find the product in Business Manager.',
          'Select the indicated locale.',
          'Review the field listed in the example.',
          'After confirming the field value, replace the value with details about the product.',
        ],
        reviewPolicy: {
          importance: 'Low',
          potentialImpact:
            "Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results.",
          actionKind: 'review_in_bm',
        },
        blocking: false,
      };
      const actual = definitions.get(expected.errorCode)!;
      for (const name of ['errorCode', 'group', 'title', 'description', 'recommendation'] as const) {
        expect(actual[name], name).to.equal(expected[name]);
      }
    });

    it('a check delegates static metadata to its definition', () => {
      const definition = definitionFor('description_equals_name');
      const check = new CheckResult({definition, status: 'review', description: 'Observed description'});

      expect(check.definition).to.equal(definition);
      expect(check.errorCode).to.equal(definition.errorCode);
      expect(check.title).to.equal(definition.title);
      expect(check.group).to.equal(definition.group);
      const json = check.toJson();
      expect(json).to.not.have.property('definition');
      expect(json).to.not.have.property('required_inputs');
      expect(json.group).to.equal('product_information');
      expect(json.customer_advice).to.not.have.property('group');
    });

    it('a catalog rule uses the registered definition and recommendation', () => {
      const definition = definitionFor('description_equals_name');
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
      const check = runCatalogChecks(data).find((result) => result.errorCode === definition.errorCode)!;
      expect(check.definition).to.equal(definition);
      expect(check.status).to.equal('review');
      expect(check.toJson().recommendation).to.equal(definition.recommendation);
    });
  });
});
