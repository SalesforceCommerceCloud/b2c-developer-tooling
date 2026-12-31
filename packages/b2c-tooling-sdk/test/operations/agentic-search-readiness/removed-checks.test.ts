/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {analyze, prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {runActivationChecks} from '../../../src/operations/agentic-search-readiness/activation-checks.js';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {
  runInventoryChecks,
  runPricebookChecks,
} from '../../../src/operations/agentic-search-readiness/inventory-checks.js';
import {runSearchConfigChecks} from '../../../src/operations/agentic-search-readiness/search-config-checks.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const REMOVED_IDS = [
  'missing_id',
  'invalid_id_format',
  'flag_online_invalid_bool',
  'flag_searchable_invalid_bool',
  'activation_date_invalid',
  'inventory_missing_id',
  'invalid_quantity_type',
  'inventory_availability_invalid_bool',
  'price_record_invalid',
  'price_currency_invalid',
  'price_activation_flag_invalid',
  'price_activation_date_invalid',
  'config_sort_invalid',
];

describe('operations/agentic-search-readiness/removed-checks', () => {
  it('does not register the removed check IDs', () => {
    for (const id of REMOVED_IDS) expect(CHECK_DEFINITIONS.has(id), id).to.equal(false);
  });

  it('registers the remaining 47 checks', () => {
    expect(CHECK_DEFINITIONS.size).to.equal(47);
  });

  it('omits removed checks from evaluators, analysis and required checks for malformed exports', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'readiness-removed-checks-'));
    try {
      const files = {
        'catalog.xml': `<catalog catalog-id="master">
          <product/><product product-id=" padded "><online-flag>invalid</online-flag>
            <searchable-flag>invalid</searchable-flag><online-from>invalid</online-from></product>
          <product product-id="scheduled"><online-flag>true</online-flag>
            <online-from>2027-01-01T00:00:00Z</online-from><online-to>2026-01-01T00:00:00Z</online-to></product>
        </catalog>`,
        'inventory.xml': `<inventory><inventory-list><header list-id="stock"><default-instock>invalid</default-instock></header>
          <records><record><allocation>invalid</allocation><perpetual>invalid</perpetual></record>
            <record product-id="scheduled"/><record product-id="scheduled"/></records></inventory-list></inventory>`,
        'pricebooks.xml': `<pricebooks><pricebook><header pricebook-id="prices"><currency>invalid</currency>
          <online-flag>invalid</online-flag><online-from>invalid</online-from></header>
          <price-tables><price-table><amount quantity="0">invalid</amount></price-table></price-tables>
        </pricebook></pricebooks>`,
        'sort.xml': `<sorting-rules><sorting-rule rule-id="bad"><sorting-rule-attribute attribute-id="">
          <sort-direction>invalid</sort-direction></sorting-rule-attribute></sorting-rule></sorting-rules>`,
      };
      const inputs: string[] = [];
      for (const [name, content] of Object.entries(files)) {
        const file = path.join(root, name);
        await fs.writeFile(file, content);
        inputs.push(file);
      }
      const parsed = await loadInputs(inputs);
      const options = {siteId: '', catalogIds: ['master'], startedAt: new Date('2026-11-17T00:00:00Z')};
      const dataset = prepareDataset(parsed, options);
      const evaluated = [
        ...runCatalogChecks(dataset),
        ...runInventoryChecks(dataset),
        ...runPricebookChecks(dataset, options),
        ...runActivationChecks(dataset, options),
        ...runSearchConfigChecks(dataset),
      ];
      const result = await analyze(parsed, options);
      for (const id of REMOVED_IDS) {
        expect(evaluated.map((check) => check.errorCode)).to.not.include(id);
        expect(result.checks.map((check) => check.error_code)).to.not.include(id);
        expect(result.review_scope.required_check_ids).to.not.include(id);
      }
      expect(result.checks).to.have.length(47);
      expect(result.review_scope.required_check_ids).to.include.members([
        'id_duplicate',
        'inventory_duplicate_records',
        'price_tier_qty_invalid',
      ]);
      for (const id of ['activation_order_invalid', 'inventory_duplicate_records', 'price_tier_qty_invalid']) {
        expect(result.checks.find((check) => check.error_code === id)?.status, id).to.equal('failed');
      }
    } finally {
      await fs.rm(root, {recursive: true, force: true});
    }
  });
});
