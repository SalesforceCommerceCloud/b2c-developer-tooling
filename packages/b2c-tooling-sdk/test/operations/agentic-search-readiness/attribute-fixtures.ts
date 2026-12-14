/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {SearchDefinition} from '../../../src/operations/agentic-search-readiness/model.js';

/**
 * Builds a product attribute definition for tests. The model type demands search-definition fields that
 * attribute metadata never carries, so they are filled with neutral values.
 */
export function attributeDefinition(fields: Record<string, unknown>): SearchDefinition {
  return {
    kind: 'attribute',
    source: 'metadata.xml',
    category_id: '',
    attributes: {},
    attribute_paths: [],
    directions: [],
    scope: '',
    site_id: '',
    ...fields,
  };
}
