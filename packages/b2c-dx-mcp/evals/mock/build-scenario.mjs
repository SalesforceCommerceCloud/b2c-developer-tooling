/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Builds a scenario's seed data from recordings made with record.mjs.
 *
 *   node evals/mock/build-scenario.mjs <scenario.json> <recording.jsonl>...
 *
 * Reads successful reads of sites, catalogs, categories and products out of the recordings and
 * writes them into the scenario's `seed`, keeping its other fields. The data is cleaned for a
 * public repository: the recorded organization becomes the mock tenant, instance hostnames become
 * the mock hostname, and cartridge lists keep only public storefront cartridges. Review the diff
 * before committing; the cleaning only covers the fields these APIs return.
 */
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import process from 'node:process';
import {MOCK_HOSTNAME, MOCK_ORGANIZATION_ID} from './identity.mjs';

const [scenarioFile, ...recordings] = process.argv.slice(2);
if (!scenarioFile || recordings.length === 0) {
  throw new Error('usage: node evals/mock/build-scenario.mjs <scenario.json> <recording.jsonl>...');
}

const PUBLIC_CARTRIDGE = /^(app_|plugin_|sitegenesis_|bm_)/;
// Large fields no case reads; dropped to keep scenarios small.
const DROPPED_FIELDS = new Set(['imageGroups', 'sortingRules']);
const LOCALE = /^(default|[a-z]{2}(-[A-Z]{2})?)$/;

function clean(value, organizationId) {
  if (typeof value === 'string') {
    return value
      .replaceAll(organizationId, MOCK_ORGANIZATION_ID)
      .replaceAll(/[a-z0-9-]+(\.[a-z0-9-]+)*\.(demandware\.net|my\.cc\.salesforce\.com)/g, MOCK_HOSTNAME);
  }
  if (Array.isArray(value)) return value.map((item) => clean(item, organizationId));
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    // Localized values keep the default locale only.
    if ('default' in value && keys.every((key) => LOCALE.test(key))) {
      return {default: clean(value.default, organizationId)};
    }
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !DROPPED_FIELDS.has(key))
        .map(([key, item]) => {
          if ((key === 'cartridges' || key === 'customCartridges') && typeof item === 'string') {
            return [
              key,
              item
                .split(':')
                .filter((name) => PUBLIC_CARTRIDGE.test(name))
                .join(':'),
            ];
          }
          return [key, clean(item, organizationId)];
        }),
    );
  }
  return value;
}

const seed = {sites: {}, catalogs: {}, categories: {}, products: {}};
const addProduct = (product) => {
  if (product?.id) seed.products[product.id] = {...seed.products[product.id], ...product};
};

for (const file of recordings) {
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const exchange = JSON.parse(line);
    if (exchange.status !== 200 || typeof exchange.responseBody !== 'object') continue;
    const url = new URL(exchange.url);
    const match = url.pathname.match(/^\/([a-z-]+\/[a-z-]+\/v\d+)\/organizations\/([^/]+)(\/.*)$/);
    if (!match) continue;
    const [, api, organizationId, rest] = match;
    const body = clean(exchange.responseBody, organizationId);
    const route = `${exchange.method} ${api}${rest}`;
    let m;
    if (route === 'GET site/sites/v1/sites' && url.searchParams.get('select')?.includes('**')) {
      for (const site of body.data ?? []) seed.sites[site.id] = site;
    } else if ((m = route.match(/^GET site\/sites\/v1\/sites\/([^/]+)$/))) {
      seed.sites[m[1]] = body;
    } else if (route === 'GET product/catalogs/v1/catalogs') {
      for (const catalog of body.data ?? []) seed.catalogs[catalog.id] = {...seed.catalogs[catalog.id], ...catalog};
    } else if ((m = route.match(/^GET product\/catalogs\/v1\/catalogs\/([^/]+)$/))) {
      seed.catalogs[m[1]] = {...seed.catalogs[m[1]], ...body};
    } else if ((m = route.match(/^GET product\/catalogs\/v1\/catalogs\/([^/]+)\/categories$/))) {
      seed.categories[m[1]] = Object.fromEntries((body.data ?? []).map((category) => [category.id, category]));
    } else if ((m = route.match(/^GET product\/catalogs\/v1\/catalogs\/([^/]+)\/categories\/([^/]+)$/))) {
      seed.categories[m[1]] = {...seed.categories[m[1]], [m[2]]: body};
    } else if (route.endsWith('/category-product-assignment-search')) {
      for (const hit of body.hits ?? []) addProduct(hit.product);
    } else if ((m = route.match(/^GET product\/products\/v1\/products\/([^/]+)$/))) {
      addProduct(body);
    } else if (route === 'POST product/products/v1/product-search') {
      for (const hit of body.hits ?? []) addProduct(hit);
    }
  }
}

const scenario = existsSync(scenarioFile) ? JSON.parse(readFileSync(scenarioFile, 'utf8')) : {};
writeFileSync(scenarioFile, `${JSON.stringify({...scenario, seed}, null, 2)}\n`);
console.log(
  `Wrote ${scenarioFile}: ${Object.keys(seed.sites).length} sites, ${Object.keys(seed.catalogs).length} catalogs, ` +
    `${Object.values(seed.categories).reduce((n, c) => n + Object.keys(c).length, 0)} categories, ` +
    `${Object.keys(seed.products).length} products`,
);
