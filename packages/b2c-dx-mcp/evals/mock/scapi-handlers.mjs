/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Stateful SCAPI operations for mock scenarios, keyed by operationId.
 *
 * Responses follow the shapes recorded from a real tenant (see README.md). Where a response
 * couldn't be recorded read-only, the handler says so and follows the API contract and the SCAPI
 * skill's guidance instead.
 */

export const ERROR_TYPE = 'https://api.commercecloud.salesforce.com/documentation/error/v1/errors/';

export function problem(status, {type, ...body}) {
  return {status, body: {...body, type: ERROR_TYPE + type}, problem: true};
}

const notFound = {
  // Recorded.
  catalog: (catalogId) =>
    problem(404, {
      title: 'Catalog Not Found',
      type: 'catalog-not-found',
      detail: `No catalog with ID '${catalogId}' could be found.`,
      catalogId,
    }),
  category: (catalogId, categoryId) =>
    problem(404, {
      title: 'Category Not Found',
      type: 'category-not-found',
      detail: `No category with ID '${categoryId}' for catalog '${catalogId}' could be found.`,
      catalogId,
      categoryId,
    }),
  product: (productId) =>
    problem(404, {
      title: 'Product Not Found',
      type: 'product-not-found',
      detail: `No product with ID '${productId}' could be found.`,
      productId,
    }),
  assignment: (catalogId, categoryId, productId) =>
    problem(404, {
      title: 'Category Product Assignment Not Found',
      type: 'category-product-assignment-not-found',
      detail: `No product category assignment with catalog ID '${catalogId}' and category ID '${categoryId}' and product ID '${productId}' could be found.`,
      catalogId,
      categoryId,
      productId,
    }),
  // Extrapolated from the recorded catalog and product errors.
  site: (siteId) =>
    problem(404, {
      title: 'Site Not Found',
      type: 'site-not-found',
      detail: `No site with ID '${siteId}' could be found.`,
      siteId,
    }),
};

const localized = (value) => (value && typeof value === 'object' && 'default' in value ? value.default : value);

function fieldValues(doc, field) {
  const value = localized(doc[field]);
  if (Array.isArray(value)) return value.map((item) => localized(item));
  return value === undefined || value === null ? [] : [value];
}

/** Evaluates the SCAPI search query language subset these APIs use. */
export function matches(doc, query) {
  if (!query || query.matchAllQuery) return true;
  if (query.textQuery) {
    const {fields = [], searchPhrase = ''} = query.textQuery;
    const haystack = fields
      .flatMap((field) => fieldValues(doc, field))
      .join(' ')
      .toLowerCase();
    return searchPhrase
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => haystack.includes(word));
  }
  if (query.termQuery) {
    const {fields = [], operator = 'is', values = []} = query.termQuery;
    const found = fields.flatMap((field) => fieldValues(doc, field)).map(String);
    if (operator === 'is_null') return found.length === 0;
    if (operator === 'is_not_null') return found.length > 0;
    return values.some((value) => found.includes(String(value)));
  }
  if (query.boolQuery) {
    const {must = [], mustNot = [], should = []} = query.boolQuery;
    return (
      must.every((q) => matches(doc, q)) &&
      !mustNot.some((q) => matches(doc, q)) &&
      (should.length === 0 || should.some((q) => matches(doc, q)))
    );
  }
  if (query.filteredQuery) return matches(doc, query.filteredQuery.query);
  return true;
}

// The real API echoes the query with its type key capitalized (recorded: `TextQuery`).
function echoQuery(query) {
  if (!query) return;
  return Object.fromEntries(Object.entries(query).map(([key, value]) => [key[0].toUpperCase() + key.slice(1), value]));
}

function page(items, query, defaultLimit = 25) {
  const offset = Number(query.get?.('offset') ?? query.offset ?? 0);
  const limit = Number(query.get?.('limit') ?? query.limit ?? defaultLimit);
  const data = items.slice(offset, offset + limit);
  return {limit: data.length, offset, total: items.length, data};
}

function search(items, body) {
  const hits = items.filter((item) => matches(item, body?.query));
  const {data, ...paging} = page(hits, body ?? {});
  return {status: 200, body: {...paging, hits: data, query: echoQuery(body?.query)}};
}

const assigned = (product, catalogId, categoryId) =>
  (product.assignedCategories ?? []).some((a) => a.catalogId === catalogId && a.categoryId === categoryId);
const assignmentHit = (product, catalogId, categoryId) => ({
  catalogId,
  categoryId,
  creationDate: product.creationDate,
  lastModified: product.lastModified,
  owningCatalogName: product.owningCatalogName,
  product,
  productId: product.id,
  productName: product.name,
});

const now = () => new Date().toISOString().replace(/\.\d+Z$/, '.000Z');

export function createScapiHandlers(state) {
  const catalog = (id) => state.catalogs[id];
  const categories = (catalogId) => Object.values(state.categories[catalogId] ?? {});

  // Resolves the catalog and category of a category-scoped request, or the 404 the API returns.
  function categoryTarget({catalogId, categoryId}) {
    if (!catalog(catalogId)) return {error: notFound.catalog(catalogId)};
    const category = state.categories[catalogId]?.[categoryId];
    if (!category) return {error: notFound.category(catalogId, categoryId)};
    return {category};
  }

  return {
    // site/sites/v1. Without `select`, getSites returns only IDs (see the SCAPI skill's catalogs reference).
    getSites({query}) {
      const full = query.get('select')?.includes('**');
      const sites = Object.values(state.sites).map((site) => (full ? site : {id: site.id}));
      return {status: 200, body: page(sites, query)};
    },
    getSiteById: ({params}) =>
      state.sites[params.siteId] ? {status: 200, body: state.sites[params.siteId]} : notFound.site(params.siteId),

    // product/catalogs/v1
    getCatalogs: ({query}) => ({status: 200, body: page(Object.values(state.catalogs), query)}),
    getCatalog: ({params}) =>
      catalog(params.catalogId) ? {status: 200, body: catalog(params.catalogId)} : notFound.catalog(params.catalogId),
    searchCatalogs: ({body}) => search(Object.values(state.catalogs), body),
    getCategoriesFromCatalog: ({params, query}) =>
      catalog(params.catalogId)
        ? {status: 200, body: page(categories(params.catalogId), query)}
        : notFound.catalog(params.catalogId),
    getCategoryFromCatalog({params}) {
      const {category, error} = categoryTarget(params);
      return error ?? {status: 200, body: category};
    },
    searchCategoriesInCatalog: ({params, body}) =>
      catalog(params.catalogId) ? search(categories(params.catalogId), body) : notFound.catalog(params.catalogId),
    searchProductsAssignedToCategory({params, body}) {
      const {error} = categoryTarget(params);
      if (error) return error;
      const hits = Object.values(state.products)
        .filter((product) => assigned(product, params.catalogId, params.categoryId))
        .map((product) => assignmentHit(product, params.catalogId, params.categoryId));
      return search(hits, body);
    },
    // Code mode refuses to send this PUT without a body, so there is no missing-body case to model.
    getAssignedProductFromCategory({params}) {
      const {error} = categoryTarget(params);
      if (error) return error;
      const product = state.products[params.productId];
      if (!product || !assigned(product, params.catalogId, params.categoryId)) {
        return notFound.assignment(params.catalogId, params.categoryId, params.productId);
      }
      const {product: _product, ...assignment} = assignmentHit(product, params.catalogId, params.categoryId);
      return {status: 200, body: assignment};
    },
    // Dynamic categorization rules; the recorded empty list has no `data` key.
    getCategoryRules({params}) {
      const {error} = categoryTarget(params);
      if (error) return error;
      const rules = state.rules?.[params.catalogId]?.[params.categoryId] ?? [];
      return {
        status: 200,
        body: rules.length > 0 ? {limit: rules.length, total: rules.length, data: rules} : {limit: 0, total: 0},
      };
    },
    assignProductToCategory({params, body}) {
      const {error} = categoryTarget(params);
      if (error) return error;
      const product = state.products[params.productId];
      if (!product) return notFound.product(params.productId);
      const existed = assigned(product, params.catalogId, params.categoryId);
      if (!existed) {
        product.assignedCategories = [
          ...(product.assignedCategories ?? []),
          {catalogId: params.catalogId, categoryId: params.categoryId},
        ];
        product.lastModified = now();
      }
      const {
        product: _product,
        creationDate: _created,
        lastModified: _modified,
        ...assignment
      } = assignmentHit(product, params.catalogId, params.categoryId);
      return {status: existed ? 200 : 201, body: {...assignment, ...(typeof body === 'object' ? body : {})}};
    },
    unassignProductFromCategory({params}) {
      const {error} = categoryTarget(params);
      if (error) return error;
      const product = state.products[params.productId];
      if (!product || !assigned(product, params.catalogId, params.categoryId)) {
        return notFound.assignment(params.catalogId, params.categoryId, params.productId);
      }
      product.assignedCategories = (product.assignedCategories ?? []).filter(
        (a) => !(a.catalogId === params.catalogId && a.categoryId === params.categoryId),
      );
      return {status: 204};
    },

    // product/products/v1
    getProduct: ({params}) =>
      state.products[params.productId]
        ? {status: 200, body: state.products[params.productId]}
        : notFound.product(params.productId),
    searchProducts: ({body}) => search(Object.values(state.products), body),
  };
}
