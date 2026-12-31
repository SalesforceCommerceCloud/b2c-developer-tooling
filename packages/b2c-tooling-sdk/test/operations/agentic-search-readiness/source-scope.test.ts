/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {createCatalog, createDataset, createProduct} from '../../../src/operations/agentic-search-readiness/model.js';
import {analyzeSourceScope, conflictingFields} from '../../../src/operations/agentic-search-readiness/source-scope.js';

describe('operations/agentic-search-readiness/source-scope', () => {
  it('rounds field coverage percentages to two decimal places with ties up', () => {
    const products = Array.from({length: 800}, (_, index) =>
      createProduct({
        productId: `p${index}`,
        source: 'catalog.xml',
        productType: 'standard',
        names: new Map(index === 0 ? [['default', 'Hat']] : []),
      }),
    );
    const analysis = analyzeSourceScope(
      createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]}),
    );
    const coverage = analysis.field_coverage.find((row) => row.field === 'display-name');
    expect(coverage).to.include({nonempty: 1, total: 800, percentage: 0.13});
  });

  it('removes only the final conflict suffix and preserves fields without a suffix', () => {
    const product = createProduct({
      productId: 'sku',
      source: 'catalog.xml',
      contentConflicts: ['display-name:en_US', 'custom:attribute:en_US', 'classification-category'],
    });

    expect(conflictingFields([product]).get('sku')).to.deep.equal(
      new Set(['display-name', 'custom:attribute', 'classification-category']),
    );
  });
});
