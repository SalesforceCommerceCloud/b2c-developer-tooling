/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Fixture helpers shared by the catalog check tests. Collections that the model keeps as Maps can be given as plain
 * objects here, which keeps the fixtures close to the reference tests.
 */
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {
  createDataset,
  createParsingResult,
  createProduct,
  type CheckResult,
  type Dataset,
  type Product,
  type ProductImage,
  type SearchDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';

type Dict = Record<string, string>;
type MapField =
  | 'longDescriptions'
  | 'names'
  | 'online'
  | 'onlineFrom'
  | 'onlineTo'
  | 'searchable'
  | 'shortDescriptions';

export type ProductInit = Partial<Omit<Product, 'customAttributes' | MapField>> & {
  customAttributes?: Map<string, Map<string, string[]>> | Record<string, Record<string, string[]>>;
} & {[key in MapField]?: Dict | Map<string, string>};

const MAP_FIELDS: MapField[] = [
  'longDescriptions',
  'names',
  'online',
  'onlineFrom',
  'onlineTo',
  'searchable',
  'shortDescriptions',
];

/** Converts a plain object to a Map in insertion order. */
export function toMap<V>(value: Map<string, V> | Record<string, V>): Map<string, V> {
  return value instanceof Map ? value : new Map(Object.entries(value));
}

/** Builds a product from an init whose Map fields may be plain objects. */
export function buildProduct(productId: string, source: string, catalogId: string, init: ProductInit = {}): Product {
  const converted: Record<string, unknown> = {...init};
  for (const field of MAP_FIELDS) {
    const value = init[field];
    if (value !== undefined) converted[field] = toMap(value);
  }
  if (init.customAttributes !== undefined) {
    const nested = new Map<string, Map<string, string[]>>();
    for (const [attributeId, localized] of toMap<Map<string, string[]> | Record<string, string[]>>(
      init.customAttributes,
    ))
      nested.set(attributeId, toMap(localized));
    converted.customAttributes = nested;
  }
  return createProduct({productId, source, catalogId, ...converted});
}

/** An image record; fields are optional so that tests can exercise partial records. */
export function img(image: Partial<ProductImage>): ProductImage {
  return image as ProductImage;
}

/** The short or long description Map field for a product init. */
export function descriptions(kind: 'long' | 'short', value: Dict): ProductInit {
  return kind === 'short' ? {shortDescriptions: value} : {longDescriptions: value};
}

/** Runs the catalog checks and indexes the results by validation ID, preparing the dataset when scope is given. */
export function checksById(
  data: Dataset,
  {siteId = '', catalogIds = []}: {siteId?: string; catalogIds?: string[]} = {},
): Record<string, CheckResult> {
  const input =
    siteId || catalogIds.length > 0 ? prepareDataset(createParsingResult({dataset: data}), {siteId, catalogIds}) : data;
  return Object.fromEntries(runCatalogChecks(input).map((result) => [result.validationId, result]));
}

export {createDataset};

/** A search definition with the empty defaults that the loader fills in. */
export function searchDefinition(init: Record<string, unknown>): SearchDefinition {
  return {
    category_id: '',
    attributes: {},
    attribute_paths: [],
    directions: [],
    scope: '',
    site_id: '',
    source: '',
    ...init,
  } as unknown as SearchDefinition;
}
