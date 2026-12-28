/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Reads that marketstreet-catalog.json is built from, against an instance with the MarketStreet site:
 *
 *   node evals/mock/record.mjs /tmp/marketstreet.jsonl evals/mock/scenarios/marketstreet-catalog.record.mjs --instance <name>
 *   node evals/mock/build-scenario.mjs evals/mock/scenarios/marketstreet-catalog.json /tmp/marketstreet.jsonl
 */
const CATALOGS = '/product/catalogs/v1/organizations/{organizationId}';
const PRODUCTS = '/product/products/v1/organizations/{organizationId}';
const SITES = '/site/sites/v1/organizations/{organizationId}';

const requests = [
  {method: 'GET', path: `${SITES}/sites`, query: {select: '(**)'}},
  {method: 'GET', path: `${CATALOGS}/catalogs`},
  ...['market-storefront', 'market-product'].map((id) => ({method: 'GET', path: `${CATALOGS}/catalogs/${id}`})),
  // Every catalog's categories: the site's storefront catalog and the ones an agent could pick by mistake.
  ...[
    'market-storefront',
    'market-product',
    'storefront-catalog-en',
    'storefront-catalog-non-en',
    'apparel-catalog',
    'electronics-catalog',
  ].map((id) => ({method: 'GET', path: `${CATALOGS}/catalogs/${id}/categories`, query: {limit: 50}})),
  // Assignment hits embed each product, so this records the category's products too.
  {
    method: 'POST',
    path: `${CATALOGS}/catalogs/market-storefront/categories/mens-shirts/category-product-assignment-search`,
    body: {query: {matchAllQuery: {}}, limit: 25},
  },
  {method: 'GET', path: `${PRODUCTS}/products/mens-knit-polo`},
  {
    method: 'POST',
    path: `${PRODUCTS}/product-search`,
    body: {query: {textQuery: {fields: ['id', 'name'], searchPhrase: 'knit polo'}}, limit: 10},
  },
];

// Each request is the program's input, not part of its source.
export default requests.map((request, index) => ({
  name: `${request.method} ${request.path.split('{organizationId}')[1]} (${index})`,
  code: 'async (input) => (await scapi.request(input)).status',
  input: request,
}));
