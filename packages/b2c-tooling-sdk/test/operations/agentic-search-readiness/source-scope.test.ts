/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {createProduct} from '../../../src/operations/agentic-search-readiness/model.js';
import {conflictingFields} from '../../../src/operations/agentic-search-readiness/source-scope.js';

describe('operations/agentic-search-readiness/source-scope', () => {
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
