/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Product family and category measurements over the supplied exports; never a
 * claim about what the storefront rolls up at runtime.
 *
 * @internal
 */

import {roundHalfEven, sorted, unique} from './compat.js';
import {contentHasValue} from './content-text.js';
import {scopeSite, type Catalog, type Dataset, type Product} from './model.js';

const CORE_FIELDS = ['display-name', 'short-description', 'long-description'] as const;
const CORE_FIELD_SET: ReadonlySet<string> = new Set(CORE_FIELDS);
const GROUP_TYPES = new Set(['variation-group', 'variation_group', 'variationgroup']);

/** Normalizes a locale ID for comparison ("en_US" and "en-us" are the same locale). */
export function locale(value: string): string {
  return value.replaceAll('_', '-').toLowerCase();
}

/** The core fields followed by the product's custom attribute IDs. */
export function productFields(product: Product): string[] {
  return [...CORE_FIELDS, ...product.customAttributes.keys()];
}

/** Values of one field, by normalized locale. */
export function fieldValues(product: Product, field: string): Map<string, string[]> {
  const builtins: Record<string, Map<string, string>> = {
    'display-name': product.names,
    'short-description': product.shortDescriptions,
    'long-description': product.longDescriptions,
  };
  const result = new Map<string, string[]>();
  if (Object.hasOwn(builtins, field)) {
    for (const [key, value] of builtins[field]) result.set(locale(key), [value]);
    return result;
  }
  for (const [key, values] of product.customAttributes.get(field) ?? []) result.set(locale(key), [...values]);
  return result;
}

/** [relationship kind, target product ID] pairs. */
export function productRelationships(product: Product): Array<[string, string]> {
  const kinds: Array<[string, string[]]> = [
    ['variant', product.variants],
    ['variation group', product.variationGroups],
    ['bundle component', product.bundledProducts],
    ['set member', product.setProducts],
  ];
  return kinds.flatMap(([kind, targets]) => targets.map((target): [string, string] => [kind, target]));
}

/** A reference-only enrichment is valid; contradictory nonempty relationship graphs are not precedence. */
export function relationshipScopeGap(products: Product[]): string[] {
  const definitions = new Map<string, Set<string>>();
  for (const product of products) {
    const refs = sorted(unique(productRelationships(product), (pair) => JSON.stringify(pair)));
    if (refs.length > 0) {
      if (!definitions.has(product.productId)) definitions.set(product.productId, new Set());
      definitions.get(product.productId)!.add(JSON.stringify(refs));
    }
  }
  if ([...definitions.values()].some((variants) => variants.size > 1)) {
    return ['Exported files have conflicting relationship definitions. Export the files again.'];
  }
  return [];
}

/** Fields whose overlapping explicit values disagree, by product ID. A partial enrichment is allowed. */
export function conflictingFields(products: Product[]): Map<string, Set<string>> {
  const observed = new Map<string, {field: string; productId: string; values: Set<string>}>();
  const result = new Map<string, Set<string>>();
  for (const product of products) {
    for (const conflict of product.contentConflicts) {
      if (!result.has(product.productId)) result.set(product.productId, new Set());
      const separator = conflict.lastIndexOf(':');
      result.get(product.productId)!.add(separator < 0 ? conflict : conflict.slice(0, separator));
    }
    for (const field of productFields(product)) {
      for (const [loc, values] of fieldValues(product, field)) {
        const key = JSON.stringify([product.productId, field, loc]);
        if (!observed.has(key)) {
          observed.set(key, {field, productId: product.productId, values: new Set<string>()});
        }
        const entry = observed.get(key)!;
        entry.values.add(JSON.stringify(sorted(new Set(values.map((value) => value.trim())))));
      }
    }
  }
  for (const {field, productId, values} of observed.values()) {
    if (values.size > 1) {
      if (!result.has(productId)) result.set(productId, new Set());
      result.get(productId)!.add(field);
    }
  }
  return result;
}

/** Product IDs that are explicitly offline, and those whose online flags disagree, for a site. */
export function onlineStates(products: Product[], siteId: string): {ambiguous: Set<string>; offline: Set<string>} {
  const byId = new Map<string, Product[]>();
  for (const product of products) {
    if (!byId.has(product.productId)) byId.set(product.productId, []);
    byId.get(product.productId)!.push(product);
  }
  const offline = new Set<string>();
  const ambiguous = new Set<string>();
  for (const [productId, definitions] of byId) {
    const explicit = definitions.flatMap((p) => (siteId && p.online.has(siteId) ? [p.online.get(siteId)!] : []));
    const values =
      explicit.length > 0
        ? explicit
        : definitions.flatMap((p) => (p.online.has('default') ? [p.online.get('default')!] : []));
    const normalized = new Set(values.map((value) => value.trim().toLowerCase()));
    const falsy = [...normalized].filter((value) => value === 'false' || value === '0');
    if (normalized.size > 0 && falsy.length === normalized.size) offline.add(productId);
    else if (falsy.length > 0) ambiguous.add(productId);
  }
  return {offline, ambiguous};
}

/** The product families in the selected scope and the source evidence for each. */
export interface SourceScope {
  catalogs: Catalog[];
  products: Product[];
  /** Every definition of each product ID, in input order. */
  definitions: Map<string, Product[]>;
  /** Family anchors: standalone products, masters with direct variants, and variation groups. */
  anchors: string[];
  /** Product IDs in each anchor's family. */
  members: Map<string, Set<string>>;
  /** Definitions that can supply an anchor's content, including a group's master. */
  contentDefinitions: Map<string, Product[]>;
  conflicts: Map<string, Set<string>>;
  offline: Set<string>;
  ambiguousOnline: Set<string>;
  unconfirmedSiteAnchors: Set<string>;
  missingStorefrontCatalogId: string;
}

/** Product IDs in selected families, including fallback content sources. */
export function sourceScopeContentIds(scope: SourceScope): Set<string> {
  const productIds = new Set<string>();
  for (const members of scope.members.values()) for (const productId of members) productIds.add(productId);
  for (const definitions of scope.contentDefinitions.values()) {
    for (const product of definitions) productIds.add(product.productId);
  }
  return productIds;
}

const EMPTY: ReadonlySet<string> = new Set();

export function buildSourceScope(dataset: Dataset): SourceScope {
  const catalogs = dataset.catalogs;
  const products = catalogs.flatMap((catalog) => catalog.products);
  const definitions = new Map<string, Product[]>();
  const variants = new Map<string, Set<string>>();
  const groups = new Map<string, Set<string>>();
  const parentMasters = new Map<string, Set<string>>();
  for (const product of products) {
    if (!definitions.has(product.productId)) definitions.set(product.productId, []);
    definitions.get(product.productId)!.push(product);
    if (!variants.has(product.productId)) variants.set(product.productId, new Set());
    const productVariants = variants.get(product.productId)!;
    for (const variant of product.variants) productVariants.add(variant);
    if (!groups.has(product.productId)) groups.set(product.productId, new Set());
    const productGroups = groups.get(product.productId)!;
    for (const group of product.variationGroups) {
      productGroups.add(group);
      if (!parentMasters.has(group)) parentMasters.set(group, new Set());
      parentMasters.get(group)!.add(product.productId);
    }
  }
  const variantsOf = (id: string): ReadonlySet<string> => variants.get(id) ?? EMPTY;
  const groupsOf = (id: string): ReadonlySet<string> => groups.get(id) ?? EMPTY;
  const childIds = new Set([...variants.values()].flatMap((children) => [...children]));
  const groupIds = new Set([...groups.values()].flatMap((children) => [...children]));
  // Explicit native group types are useful in partial exports too.
  for (const product of products)
    if (GROUP_TYPES.has(product.productType.toLowerCase())) groupIds.add(product.productId);
  const candidates = new Set([...groupIds].filter((id) => definitions.has(id)));
  for (const productId of definitions.keys()) {
    if (groupIds.has(productId) || childIds.has(productId)) continue;
    const groupedVariants = new Set([...groupsOf(productId)].flatMap((group) => [...variantsOf(group)]));
    // A master shell whose variants are all represented by groups is not
    // another independently missing product. Mixed families keep the master
    // anchor for direct variants not covered by groups.
    if (groupsOf(productId).size > 0 && [...variantsOf(productId)].every((variant) => groupedVariants.has(variant))) {
      continue;
    }
    candidates.add(productId);
  }
  const site = scopeSite(dataset);
  const siteId = dataset.selectedSiteId || (site ? site.siteId : '');
  const {offline, ambiguous} = onlineStates(products, siteId);
  let anchors = sorted([...candidates].filter((id) => !offline.has(id)));
  let members = new Map<string, Set<string>>();
  let content = new Map<string, Product[]>();
  for (const anchor of anchors) {
    const visited = new Set<string>();
    const pending = [anchor];
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (visited.has(node)) continue;
      visited.add(node);
      let children = [...variantsOf(node)];
      if (node === anchor && groupsOf(anchor).size > 0) {
        const grouped = new Set([...groupsOf(anchor)].flatMap((group) => [...variantsOf(group)]));
        children = children.filter((child) => !grouped.has(child));
      }
      pending.push(...children.filter((child) => !visited.has(child)));
    }
    members.set(anchor, new Set([...visited].filter((id) => definitions.has(id))));
    // Group content can fall back to its source master. This supplies source
    // evidence only; measurements do not promise inheritance in the target.
    const anchorContent = [...(definitions.get(anchor) ?? [])];
    for (const parent of sorted(parentMasters.get(anchor) ?? []))
      anchorContent.push(...(definitions.get(parent) ?? []));
    content.set(anchor, anchorContent);
  }
  let unconfirmed = new Set<string>();
  const storefront = catalogs.filter((catalog) => site && catalog.catalogId === site.catalogId);
  const missingStorefront = site && site.catalogId && storefront.length === 0 ? site.catalogId : '';
  if (site && site.catalogId && (missingStorefront || new Set(catalogs.map((c) => c.catalogId)).size > 1)) {
    // A complete shared base catalog can include other sites and brands. Only
    // membership observed in this storefront establishes site scope.
    const observed = new Set<string>();
    for (const catalog of storefront) {
      for (const product of catalog.products) observed.add(product.productId);
      for (const [productId] of catalog.assignments) observed.add(productId);
    }
    const selected = new Set(
      anchors.filter(
        (anchor) =>
          [...members.get(anchor)!].some((id) => observed.has(id)) ||
          content.get(anchor)!.some((product) => observed.has(product.productId)),
      ),
    );
    unconfirmed = new Set(anchors.filter((anchor) => !selected.has(anchor)));
    anchors = anchors.filter((anchor) => selected.has(anchor));
    members = new Map(anchors.map((anchor) => [anchor, members.get(anchor)!]));
    content = new Map(anchors.map((anchor) => [anchor, content.get(anchor)!]));
  }
  const scope: SourceScope = {
    catalogs,
    products,
    definitions,
    anchors,
    members,
    contentDefinitions: content,
    conflicts: new Map(),
    offline,
    ambiguousOnline: ambiguous,
    unconfirmedSiteAnchors: unconfirmed,
    missingStorefrontCatalogId: missingStorefront,
  };
  const contentIds = sourceScopeContentIds(scope);
  for (const [productId, fields] of conflictingFields(products)) {
    if (contentIds.has(productId)) scope.conflicts.set(productId, fields);
  }
  return scope;
}

/** One row of family field coverage. */
export interface FieldCoverage {
  field: string;
  locale: string;
  nonempty: number;
  total: number;
  percentage: null | number;
}

export interface CategoryCoverage {
  category_id: string;
  family_count: number;
  field_coverage: FieldCoverage[];
  missing_inputs: string[];
}

/** Family and category observations, written to the report as they are. */
export interface SourceScopeAnalysis {
  basis: string;
  eligibility: string;
  family_count: number;
  field_coverage: FieldCoverage[];
  category_coverage: CategoryCoverage[];
  unconfirmed_site_family_count: number;
  unconfirmed_site_family_examples: string[];
  missing_storefront_catalog_id: null | string;
  category_field_scope: string;
  missing_inputs: string[];
  conflicting_product_count: number;
}

function fieldKey(field: string, loc: string): string {
  return JSON.stringify([field, loc]);
}

/** Family and category observations alongside the raw-definition census. */
export function analyzeSourceScope(dataset: Dataset): SourceScopeAnalysis {
  const scope = buildSourceScope(dataset);
  const keys = new Map<string, [string, string]>();
  const addKey = (field: string, loc: string): void => {
    keys.set(fieldKey(field, loc), [field, loc]);
  };
  for (const product of scope.products) {
    for (const field of productFields(product))
      for (const loc of fieldValues(product, field).keys()) addKey(field, loc);
  }
  for (const catalog of scope.catalogs)
    for (const field of catalog.attributeDefinitions.keys()) addKey(field, 'default');
  for (const field of CORE_FIELDS) {
    if (![...keys.values()].some(([name]) => name === field)) addKey(field, 'default');
  }
  const nonempty = (product: Product): Set<string> => {
    const result = new Set<string>();
    const conflicts = scope.conflicts.get(product.productId) ?? EMPTY;
    for (const field of productFields(product)) {
      if (conflicts.has(field)) continue;
      for (const [loc, values] of fieldValues(product, field)) {
        if (values.some((value) => contentHasValue(field, value))) result.add(fieldKey(field, loc));
      }
    }
    return result;
  };
  const present = new Map<string, Set<string>>();
  for (const [anchor, members] of scope.members) {
    const values = new Set<string>();
    for (const member of members) {
      for (const product of scope.definitions.get(member) ?? []) for (const key of nonempty(product)) values.add(key);
    }
    // Include master values as a source fallback for content-bearing groups.
    for (const product of scope.contentDefinitions.get(anchor) ?? [])
      for (const key of nonempty(product)) values.add(key);
    present.set(anchor, values);
  }
  const unresolved = [
    'Catalog completeness cannot be established from the supplied exports; these are supplied-source families only.',
  ];
  if (new Set(scope.catalogs.map((c) => c.catalogId)).size > 1 && dataset.selectedCatalogIds.length === 0) {
    unresolved.push('Select catalog_ids before combining source-family observations from multiple catalogs.');
  }
  if (dataset.sites.length > 1 && !dataset.selectedSiteId) {
    unresolved.push('Select site_id before interpreting site-specific family coverage.');
  }
  if (scope.conflicts.size > 0) {
    unresolved.push(
      'Conflicting source fields are excluded from family-presence counts until catalog precedence is confirmed.',
    );
  }
  if (scope.ambiguousOnline.size > 0) {
    unresolved.push('Conflicting online flags prevent confirming current eligible families.');
  }
  unresolved.push(...relationshipScopeGap(scope.products));

  const sortedKeys = sorted(keys.values(), (key) => key);
  const coverage = (anchors: string[], fields?: ReadonlySet<string>): FieldCoverage[] => {
    const total = anchors.length;
    return sortedKeys
      .filter(([field]) => !fields || fields.has(field))
      .map(([field, loc]) => {
        const key = fieldKey(field, loc);
        const count = anchors.filter((anchor) => present.get(anchor)?.has(key)).length;
        return {
          field: CORE_FIELD_SET.has(field) ? field : `custom:${field}`,
          locale: loc,
          nonempty: count,
          total,
          percentage: total ? roundHalfEven((count / total) * 100, 2) : null,
        };
      });
  };

  const known = new Set(scope.catalogs.flatMap((catalog) => catalog.categoryIds));
  const parentValues = new Map<string, Set<string>>();
  for (const catalog of scope.catalogs) {
    for (const [category, parent] of catalog.categoryParents) {
      if (!parentValues.has(category)) parentValues.set(category, new Set());
      parentValues.get(category)!.add(parent);
    }
  }
  const parents = new Map<string, string>();
  for (const [category, values] of parentValues) if (values.size === 1) parents.set(category, [...values][0]);
  const ancestors = new Map<string, Set<string>>();
  const hierarchyGaps: string[] = [];
  if ([...parentValues.values()].some((values) => values.size > 1)) {
    hierarchyGaps.push('unambiguous category parents across selected catalogs');
  }
  for (const category of known) {
    const seen = new Set<string>();
    let current = category;
    while (current) {
      if (seen.has(current)) {
        hierarchyGaps.push('acyclic category hierarchy');
        break;
      }
      const memo = ancestors.get(current);
      if (memo) {
        for (const id of memo) seen.add(id);
        break;
      }
      seen.add(current);
      const parent = parents.get(current) ?? '';
      if (parent && !known.has(parent) && parent !== 'root') {
        hierarchyGaps.push(`complete category hierarchy; parent ${parent} is absent`);
        break;
      }
      current = parent;
    }
    ancestors.set(category, seen);
  }
  const productCategories = new Map<string, Set<string>>();
  for (const catalog of scope.catalogs) {
    for (const [productId, category] of catalog.assignments) {
      if (!productCategories.has(productId)) productCategories.set(productId, new Set());
      const target = productCategories.get(productId)!;
      for (const id of ancestors.get(category) ?? [category]) target.add(id);
    }
  }
  const categoryAnchors = new Map<string, Set<string>>();
  for (const [anchor, members] of scope.members) {
    const ids = new Set([...members, ...(scope.contentDefinitions.get(anchor) ?? []).map((p) => p.productId)]);
    for (const productId of ids) {
      for (const category of productCategories.get(productId) ?? []) {
        if (!categoryAnchors.has(category)) categoryAnchors.set(category, new Set());
        categoryAnchors.get(category)!.add(anchor);
      }
    }
  }
  const missingInputs = [...new Set(hierarchyGaps)];
  const categoryRows = sorted(known)
    .filter((category) => (categoryAnchors.get(category)?.size ?? 0) > 0)
    .map((category) => {
      const anchors = categoryAnchors.get(category)!;
      return {
        category_id: category,
        family_count: anchors.size,
        field_coverage: coverage(sorted(anchors), CORE_FIELD_SET),
        missing_inputs: [...missingInputs],
      };
    });
  return {
    basis:
      'Values found on assessed product families, including variation groups, masters and standalone products. Presence in an exported family is not proof of what shoppers see or what a later integration will use.',
    eligibility:
      'Explicitly offline anchors are excluded; unknown activation is retained as source evidence, not certified active/searchable eligibility.',
    family_count: scope.anchors.length,
    field_coverage: coverage(scope.anchors),
    category_coverage: categoryRows,
    unconfirmed_site_family_count: scope.unconfirmedSiteAnchors.size,
    unconfirmed_site_family_examples: sorted(scope.unconfirmedSiteAnchors).slice(0, 10),
    missing_storefront_catalog_id: scope.missingStorefrontCatalogId || null,
    category_field_scope: 'Core names/descriptions; other attributes remain in the whole-scope family census.',
    missing_inputs: unresolved,
    conflicting_product_count: scope.conflicts.size,
  };
}
