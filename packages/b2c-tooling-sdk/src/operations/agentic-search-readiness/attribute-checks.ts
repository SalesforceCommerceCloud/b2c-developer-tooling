/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Compares explicit product values with exported Product attribute metadata.
 *
 * @internal
 */
import {parseDateTime} from './bm-datetime.js';
import {validateEmails as nativeValidateEmails, type EmailAnswer} from './bm-email.js';
import {validatePatterns as nativeValidatePatterns, type PatternAnswer} from './bm-regex.js';
import {selectCustomAttributesBySite, hasConflictingValues} from './attribute-values.js';
import {
  ATTRIBUTE_VALUE_NOT_ALLOWED,
  ATTRIBUTE_VALUE_OUT_OF_BOUNDS,
  ATTRIBUTE_VALUE_PATTERN_MISMATCH,
  ATTRIBUTE_REQUIRED_MISSING,
  ATTRIBUTE_TYPE_MISMATCH,
} from './check-definitions.js';
import {compareStrings, repr, sorted} from './compat.js';
import {parseDecimal} from './decimal.js';
import {
  CheckResult,
  scopeSite,
  type AttributeGroup,
  type AttributeReference,
  type CheckDefinition,
  type Dataset,
  type Product,
  type ProductCustomAttribute,
} from './model.js';
import {ScopeMetrics, type ScopeContext} from './scope-metrics.js';
import {buildSourceScope, sourceScopeContentIds, type SourceScope} from './source-scope.js';

/** An exported attribute definition: a dictionary with snake_case keys whose values need not be text. */
export type AttributeDefinition = Record<string, unknown>;

/** Replacements for the optional validators, so that tests can observe batching and supply answers. */
export interface AttributeValidators {
  validateEmails?: (
    values: string[],
    options: {internationalEmailEnabled?: boolean | null},
  ) => EmailAnswer[] | Promise<EmailAnswer[]>;
  validatePatterns?: (pairs: Array<[string, string]>) => PatternAnswer[] | Promise<PatternAnswer[]>;
  selectCustomAttributes?: typeof selectCustomAttributesBySite;
}

const NUMERIC = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const INTEGER = /^[+-]?[0-9]+$/;
const DATE = /^(-?[0-9]{4,}-[0-9]{2}-[0-9]{2})(Z|[+-][0-9]{2}:[0-9]{2})?$/;
const LENGTH_LIMIT = /^\+?[0-9]{1,10}$/;
const EMPTY: ReadonlySet<string> = new Set();

const CONFLICT_GAP = (attributeId: string, productId: string): string =>
  `Cannot assess attribute ${attributeId} for product ${productId} because exported values conflict for the selected site and locale. ` +
  'Supply matching exports from the same environment and download window.';
const SITE_GAP = (attributeId: string): string =>
  `Cannot assess site-specific attribute ${attributeId} because no assessment site is selected. ` +
  'Rerun with --site-id <site-id>, or supply a site export containing exactly one site so its ID can be selected automatically.';

/** The text a value has when converted with `str`, so that flags and limits may arrive as non-text values. */
function pyStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

/** Dictionary lookup with a default that applies only when the key is absent. */
function lookup(definition: AttributeDefinition, key: string, fallback?: unknown): unknown {
  return key in definition ? definition[key] : fallback;
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

/**
 * Whether a stored value fits its declared type: true or false when that can be established,
 * null when the type or the value format is outside the supported comparison rules.
 */
export function typeValid(rawValue: string, rawKind: string): boolean | null {
  const value = rawValue.trim();
  let kind = rawKind;
  if (kind.startsWith('set-of-') || kind.startsWith('enum-of-')) kind = kind.split('-').slice(2).join('-');
  if (['string', 'text', 'html', 'image', 'password'].includes(kind)) {
    return true; // A stored string cannot establish media existence or a password policy.
  }
  if (kind === 'email') {
    // Business Manager applies strict mail parsing plus its platform email validator. Only
    // context-independent malformed values are rejected, never a guessed pattern.
    return value.includes('@') ? null : false;
  }
  if (kind === 'int') {
    if (!INTEGER.test(value)) return false;
    const digits = value.replace(/^[+-]+/, '').replace(/^0+/, '') || '0';
    return digits.length <= 10 && Math.abs(Number(digits)) <= (value.startsWith('-') ? 2 ** 31 : 2 ** 31 - 1);
  }
  if (kind === 'double') return ['INF', '-INF', 'NaN'].includes(value) || NUMERIC.test(value);
  if (kind === 'boolean') return ['true', 'false', '1', '0'].includes(value);
  if (kind === 'date' || kind === 'datetime') {
    let text = value;
    if (kind === 'date') {
      const match = value.match(DATE);
      if (!match) return false;
      text = `${match[1]}T00:00:00${match[2] ?? ''}`;
    } else {
      // Custom datetimes use compact offsets in native exports, unlike schema dateTime elements.
      text = text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    }
    const parsed = parseDateTime(text);
    return parsed.unsupported ? null : !parsed.malformed;
  }
  return null;
}

/** Whether an exported flag is set. Flags are text in exports but arrive as other types in programmatic input. */
export function isTrue(values: AttributeDefinition, key: string): boolean {
  return ['true', '1'].includes(pyStr(lookup(values, key, 'false')).toLowerCase());
}

/** Whether two definitions have the same validation rules; display-only differences are ignored. */
export function isSameAttributeDefinition(first: AttributeDefinition, second: AttributeDefinition): boolean {
  for (const field of ['type', 'min_value', 'max_value', 'min_length', 'regex']) {
    if (pyStr(lookup(first, field, '')) !== pyStr(lookup(second, field, ''))) return false;
  }
  for (const field of ['localizable_flag', 'site_specific_flag', 'select_multiple_flag', 'mandatory_flag']) {
    if (isTrue(first, field) !== isTrue(second, field)) return false;
  }
  if ('value_definitions' in first !== 'value_definitions' in second) return false;
  // Allowed IDs affect validation; display ordering, enum default markers,
  // field-length and numeric scale do not affect stored Product values.
  const allowedIds = (definition: AttributeDefinition): string[] =>
    [
      ...((lookup(definition, 'value_definitions', []) ?? []) as Array<Record<string, unknown>>).map((item) =>
        pyStr(lookup(item, 'value', '')),
      ),
    ].sort(compareStrings);
  const left = allowedIds(first);
  const right = allowedIds(second);
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Business Manager's String length counts Java UTF-16 code units, which is what JavaScript counts as well. */
function utf16Length(value: string): number {
  return value.length;
}

/** The resolved relationships between source products. */
export interface AttributeRelationships {
  parents: Map<string, Set<string>>;
  variationGroupIds: Set<string>;
  groupsForChild: Map<string, Set<string>>;
  baseGroups: Map<string, Set<string>>;
  badRelationships: Set<string>;
  cyclic: Set<string>;
}

/** Derives owners, variation groups, conflicting relationship definitions and unresolved cycles from the scope. */
export function prepareAttributeRelationships(scope: SourceScope): AttributeRelationships {
  const variationGroupIds = new Set(scope.products.flatMap((product) => product.variationGroups));

  const relationshipSignatures = new Map<string, Set<string>>();
  for (const product of scope.products) {
    if (product.variants.length > 0 || product.variationGroups.length > 0) {
      // A signature of the variants and variation groups, to find conflicting definitions later.
      const signature = JSON.stringify([
        [...new Set(product.variants)].sort(compareStrings),
        [...new Set(product.variationGroups)].sort(compareStrings),
      ]);
      if (!relationshipSignatures.has(product.productId)) relationshipSignatures.set(product.productId, new Set());
      relationshipSignatures.get(product.productId)!.add(signature);
    }
  }

  const groupsForChild = new Map<string, Set<string>>();
  const parents = new Map<string, Set<string>>();
  const baseGroups = new Map<string, Set<string>>();
  for (const product of scope.products) {
    if (!variationGroupIds.has(product.productId)) {
      // base_groups for "shirt" may be {"red-shirts", "blue-shirts"}
      if (!baseGroups.has(product.productId)) baseGroups.set(product.productId, new Set());
      const groups = baseGroups.get(product.productId)!;
      for (const group of product.variationGroups) groups.add(group);
      for (const child of [...product.variants, ...product.variationGroups]) {
        if (!parents.has(child)) parents.set(child, new Set());
        parents.get(child)!.add(product.productId);
      }
    }
  }

  for (const product of scope.products) {
    if (variationGroupIds.has(product.productId)) {
      for (const child of product.variants) {
        if (!parents.has(child)) parents.set(child, new Set());
        const childParents = parents.get(child)!;
        for (const parent of parents.get(product.productId) ?? EMPTY) childParents.add(parent);
        if (!groupsForChild.has(child)) groupsForChild.set(child, new Set());
        groupsForChild.get(child)!.add(product.productId);
      }
    }
  }

  // A product with several different variant or variation-group definitions is in conflict.
  const badRelationships = new Set(
    [...relationshipSignatures].filter(([, signatures]) => signatures.size > 1).map(([productId]) => productId),
  );

  const children = new Map<string, Set<string>>();
  for (const [child, thisParents] of parents) {
    for (const parent of thisParents) {
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(child);
    }
  }

  const pending = [...badRelationships];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const child of [...(children.get(current) ?? EMPTY)].filter((id) => !badRelationships.has(id))) {
      badRelationships.add(child);
      pending.push(child);
    }
  }

  // Walk the variant tree starting with products without parents; whatever remains is cyclic.
  const indegrees = new Map<string, number>();
  for (const productId of scope.definitions.keys()) indegrees.set(productId, parents.get(productId)?.size ?? 0);
  const pendingRoots = [...indegrees].filter(([, degree]) => degree === 0).map(([productId]) => productId);
  for (let index = 0; index < pendingRoots.length; index++) {
    for (const child of children.get(pendingRoots[index]) ?? EMPTY) {
      if (indegrees.has(child)) {
        const degree = indegrees.get(child)! - 1;
        indegrees.set(child, degree);
        if (degree === 0) pendingRoots.push(child);
      }
    }
  }
  const cyclic = new Set([...indegrees].filter(([, degree]) => degree > 0).map(([productId]) => productId));

  return {parents, variationGroupIds, groupsForChild, baseGroups, badRelationships, cyclic};
}

function buildGroups(attributeGroups: AttributeGroup[]): {groups: Map<string, AttributeReference[]>; gaps: string[]} {
  const groups = new Map<string, AttributeReference[]>();
  const gaps: string[] = [];
  const byId = new Map<string, AttributeGroup[]>();
  for (const attributeGroup of attributeGroups) {
    if (attributeGroup.groupId) {
      if (!byId.has(attributeGroup.groupId)) byId.set(attributeGroup.groupId, []);
      byId.get(attributeGroup.groupId)!.push(attributeGroup);
    }
  }
  for (const [groupId, definitions] of byId) {
    const signatures = new Set(
      definitions.map((group) =>
        JSON.stringify(sorted(group.attributes.map((attribute) => [attribute.attributeId, attribute.system ? 1 : 0]))),
      ),
    );
    if (signatures.size === 1) {
      groups.set(groupId, definitions[0].attributes);
    } else {
      gaps.push(`Multiple attribute-group assignments have the same name: ${groupId}`);
      groups.set(groupId, []);
    }
  }
  return {groups, gaps};
}

/**
 * Resolves Business Manager group assignments; category groups replace equal global IDs.
 *
 * A primary storefront category is deliberately not a classification category.
 * Mandatory flags describe Business Manager editing, so callers produce advisory findings.
 * Returns the applicable mandatory attribute IDs, the gaps, and the assigned IDs without a definition.
 */
export function resolveMandatoryAttributes(
  product: Product,
  dataset: Dataset,
  scope: SourceScope,
  resolvedAttributeDefinitions: Map<string, AttributeDefinition>,
  relationships: AttributeRelationships,
  missingCatalogProducts: Map<string, Set<string>>,
): [Set<string>, string[], Set<string>] {
  const {groups: attributesMap, gaps} = buildGroups(dataset.productAttributeGroups);
  const isGroup = relationships.variationGroupIds.has(product.productId);
  // The classification fallback applies to variants. A variation group has a master
  // but is a distinct product role and keeps its own category.
  const owners = isGroup ? EMPTY : (relationships.parents.get(product.productId) ?? EMPTY);
  const [firstOwner] = owners;
  const selected =
    owners.size === 1
      ? (scope.definitions.get(firstOwner) ?? [])
      : (scope.definitions.get(product.productId) ?? [product]);
  if (owners.size > 1) {
    return [
      new Set(),
      [`Confirm one source base for Product attribute applicability on ${product.productId}.`],
      new Set(),
    ];
  }
  if (selected.length === 0) {
    return [new Set(), [`Include source inheritance product ${firstOwner} for ${product.productId}.`], new Set()];
  }
  const conflictingClassification = [`Resolve conflicting classification categories for ${product.productId}.`];
  if (selected.some((row) => row.contentConflicts.includes('classification-category'))) {
    return [new Set(), conflictingClassification, new Set()];
  }
  const classifications = new Map<string, [string, string]>();
  for (const row of selected) {
    if (row.classificationCategoryId) {
      const entry: [string, string] = [row.classificationCatalogId || row.catalogId, row.classificationCategoryId];
      classifications.set(JSON.stringify(entry), entry);
    }
  }
  if (classifications.size > 1) return [new Set(), conflictingClassification, new Set()];
  if (classifications.size === 1) {
    const [[catalogId, categoryId]] = classifications.values();
    const catalogs = scope.catalogs.filter((catalog) => catalog.catalogId === catalogId);
    if (catalogs.length === 0) {
      if (!missingCatalogProducts.has(catalogId)) missingCatalogProducts.set(catalogId, new Set());
      missingCatalogProducts.get(catalogId)!.add(product.productId);
      return [new Set(), [], new Set()];
    }
    const ancestry: string[] = [];
    const seen = new Set<string>();
    let current = categoryId;
    while (current) {
      if (seen.has(current)) {
        gaps.push(`Resolve the cyclic classification-category hierarchy for ${product.productId}.`);
        break;
      }
      seen.add(current);
      const defining = catalogs.filter((catalog) => catalog.categoryIds.includes(current));
      if (defining.length === 0) {
        gaps.push(`Include classification category ${current} and its parent hierarchy.`);
        break;
      }
      ancestry.push(current);
      const parentIds = new Set(defining.map((catalog) => catalog.categoryParents.get(current) ?? ''));
      if (parentIds.size > 1) {
        gaps.push(`Resolve conflicting parents for classification category ${current}.`);
        break;
      }
      [current = ''] = parentIds;
    }
    if (current) return [new Set(), gaps, new Set()]; // Unknown ancestors may replace any global group.
    for (const category of ancestry.reverse()) {
      const {groups: categoryGroups, gaps: categoryGaps} = buildGroups(
        catalogs.flatMap((catalog) => catalog.attributeGroups.get(category) ?? []),
      );
      for (const [groupId, rows] of categoryGroups) attributesMap.set(groupId, rows);
      gaps.push(...categoryGaps);
    }
  }
  const assigned = new Set<string>();
  for (const rows of attributesMap.values()) {
    for (const attribute of rows) if (!attribute.system) assigned.add(attribute.attributeId);
  }
  const unknown = new Set([...assigned].filter((attributeId) => !resolvedAttributeDefinitions.has(attributeId)));
  const mandatory = new Set(
    [...assigned].filter((attributeId) =>
      isTrue(resolvedAttributeDefinitions.get(attributeId) ?? {}, 'mandatory_flag'),
    ),
  );
  return [mandatory, gaps, unknown];
}

/** The custom attribute records that apply to one product and attribute, and why they may not be usable. */
export interface AttributePresenceContext {
  attributes: ProductCustomAttribute[];
  gaps: string[];
  groupGaps: string[];
  blocked: boolean;
}

type SelectCustomAttributes = typeof selectCustomAttributesBySite;

/** Selects the records for the site once, so that traversing inheritance never repeats the selection. */
export function prepareAttributePresenceContext(
  productId: string,
  attributeId: string,
  siteId: string,
  customAttrs: ProductCustomAttribute[],
  select: SelectCustomAttributes = selectCustomAttributesBySite,
): AttributePresenceContext {
  if (customAttrs.some((attr) => attr.attributeId !== attributeId)) {
    throw new Error(`Expected only custom attributes with attribute_id=${repr(attributeId)}`);
  }
  const {selected, unknownSite} = select(customAttrs, siteId);
  const conflicting = hasConflictingValues(selected);
  const conflictGap = CONFLICT_GAP(attributeId, productId);
  const siteGap = SITE_GAP(attributeId);
  const groupGaps = conflicting ? [conflictGap] : unknownSite ? [siteGap] : [];
  const gaps: string[] = [];
  let blocked = conflicting;
  if (blocked) gaps.push(conflictGap);
  else if (unknownSite) {
    gaps.push(siteGap);
    blocked = true;
  }
  return {attributes: unknownSite ? [] : selected, gaps, groupGaps, blocked};
}

/** Presence contexts by product ID and mandatory attribute ID. */
export type AttributeContexts = Map<string, Map<string, AttributePresenceContext>>;

/** Prepares the presence context of every mandatory attribute for every source product ID. */
export function prepareAttributeValues(
  scope: SourceScope,
  mandatoryAttributeIds: Set<string>,
  siteId: string,
  select: SelectCustomAttributes = selectCustomAttributesBySite,
): AttributeContexts {
  const byProductAndAttribute = new Map<string, Map<string, ProductCustomAttribute[]>>();
  // Group all records by product ID and attribute once.
  for (const product of scope.products) {
    if (!byProductAndAttribute.has(product.productId)) byProductAndAttribute.set(product.productId, new Map());
    const byAttribute = byProductAndAttribute.get(product.productId)!;
    for (const record of product.customAttributeRecords) {
      if (!byAttribute.has(record.attributeId)) byAttribute.set(record.attributeId, []);
      byAttribute.get(record.attributeId)!.push(record);
    }
  }
  const contexts: AttributeContexts = new Map();
  for (const productId of scope.definitions.keys()) {
    const byAttribute = new Map<string, AttributePresenceContext>();
    for (const attributeId of mandatoryAttributeIds) {
      byAttribute.set(
        attributeId,
        prepareAttributePresenceContext(
          productId,
          attributeId,
          siteId,
          byProductAndAttribute.get(productId)?.get(attributeId) ?? [],
          select,
        ),
      );
    }
    contexts.set(productId, byAttribute);
  }
  return contexts;
}

/** What presence resolution needs besides the product and attribute. */
export interface PresenceInputs {
  scope: SourceScope;
  relationships: AttributeRelationships;
  contextsByProductAndAttr: AttributeContexts;
}

const hasDefaultValue = (attribute: ProductCustomAttribute): boolean =>
  (attribute.locale === 'default' || attribute.locale === 'x-default') &&
  attribute.values.some((value) => value.trim() !== '');

/**
 * Checks whether a product attribute has a nonblank value, either on the product itself or through
 * supplied inheritance records. Returns whether it is present and the gaps that make the answer uncertain.
 */
export function resolveAttributePresence(
  productId: string,
  attributeId: string,
  {scope, relationships, contextsByProductAndAttr}: PresenceInputs,
): [boolean, string[]] {
  const pending: Array<[string, Set<string>]> = [[productId, new Set()]];
  const seen = new Set<string>();
  const localGaps: string[] = [];
  const uncertainGroups: string[] = [];
  let present = false;
  while (pending.length > 0) {
    const [current, ancestry] = pending.pop()!;
    if (ancestry.has(current)) {
      localGaps.push(`Resolve cyclic source inheritance for ${productId}/${attributeId}.`);
      continue;
    }
    if (seen.has(current)) continue;
    seen.add(current);
    const rows = scope.definitions.get(current) ?? [];
    if (rows.length === 0) {
      localGaps.push(`Include source inheritance product ${current} for ${productId}.`);
      continue;
    }
    if (relationships.badRelationships.has(current)) {
      localGaps.push(`Resolve conflicting relationship definitions for ${current}.`);
      continue;
    }
    if (relationships.cyclic.has(current)) {
      localGaps.push(`Resolve cyclic or unresolved source base inheritance for ${current}.`);
      continue;
    }
    const context = contextsByProductAndAttr.get(current)!.get(attributeId)!;
    localGaps.push(...context.gaps);
    if (context.blocked) continue;
    if (context.attributes.some(hasDefaultValue)) {
      present = true;
      continue;
    }
    const owners = relationships.parents.get(current) ?? EMPTY;
    if (relationships.variationGroupIds.has(current) && owners.size === 0) {
      localGaps.push(`Include the source base relationship for variation group ${current}.`);
    }
    if (owners.size > 1) {
      localGaps.push(`Confirm one source base for ${current}.`);
      continue;
    }
    const explicitGroups = relationships.groupsForChild.get(current) ?? EMPTY;
    const groupValues = new Set<string>();
    const groupGaps: string[] = [];
    for (const group of explicitGroups) {
      if ((scope.definitions.get(group) ?? []).length > 0) {
        if (relationships.badRelationships.has(group) || relationships.cyclic.has(group)) {
          groupGaps.push(`Resolve cyclic or conflicting source inheritance for variation group ${group}.`);
          continue;
        }
        const groupContext = contextsByProductAndAttr.get(group)!.get(attributeId)!;
        if (groupContext.groupGaps.length > 0) {
          groupGaps.push(...groupContext.groupGaps);
          continue;
        }
        for (const attribute of groupContext.attributes) {
          if (hasDefaultValue(attribute)) groupValues.add(JSON.stringify([...attribute.values].sort(compareStrings)));
        }
      } else {
        groupGaps.push(`Include source inheritance product ${group} for ${current}.`);
      }
    }
    if (groupValues.size > 1) {
      groupGaps.push(`Resolve conflicting variation-group fallback values for ${current}/${attributeId}.`);
    }
    localGaps.push(...groupGaps);
    if (groupGaps.length > 0) continue;
    if (groupValues.size > 0) {
      present = true;
      continue; // Explicit group values override the lower-priority base.
    }
    const possibleGroups = new Set<string>();
    if (!relationships.variationGroupIds.has(current)) {
      for (const owner of owners) {
        for (const group of relationships.baseGroups.get(owner) ?? EMPTY) {
          if (!explicitGroups.has(group)) possibleGroups.add(group);
        }
      }
    }
    for (const group of [...possibleGroups].sort(compareStrings)) {
      uncertainGroups.push(
        scope.definitions.has(group)
          ? `Confirm variation-group applicability for ${group} before resolving ${current}/${attributeId}.`
          : `Include source inheritance product ${group} for ${current}.`,
      );
    }
    const nextAncestry = new Set(ancestry).add(current);
    for (const next of new Set([...owners, ...explicitGroups])) pending.push([next, nextAncestry]);
  }
  return [present, [...localGaps, ...(present ? [] : uncertainGroups)]];
}

function attributeProductIds(dataset: Dataset, scope: SourceScope): Set<string> {
  const site = scopeSite(dataset);
  return site?.catalogId ? sourceScopeContentIds(scope) : new Set(scope.definitions.keys());
}

/** Replaceable parts of the required-attribute check, for tests that observe how it is composed. */
export interface RequiredCheckHooks {
  resolveAttributePresence?: (productId: string, attributeId: string, inputs: PresenceInputs) => [boolean, string[]];
  selectCustomAttributes?: SelectCustomAttributes;
}

/** The mandatory attribute check, which gives advisory review findings rather than failures. */
export function requiredCheck(
  dataset: Dataset,
  scope: SourceScope,
  resolvedAttributeDefinitions: Map<string, AttributeDefinition>,
  coverageGaps: string[],
  unknownAttributeIds: Set<string>,
  conflictingAttributeIds: string[],
  options: {scopeNotes?: string[]} & RequiredCheckHooks = {},
): CheckResult {
  const resolvePresence = options.resolveAttributePresence ?? resolveAttributePresence;
  const gaps = [...coverageGaps];
  const allUnknownAttributeIds = new Set(unknownAttributeIds);
  const findings: string[] = [];
  const allProductIds = new Set([...attributeProductIds(dataset, scope)].filter((id) => !scope.offline.has(id)));
  const metrics = new ScopeMetrics({
    excluded: [...scope.definitions.keys()].filter((id) => !allProductIds.has(id)),
    basis:
      'Unique supplied product IDs with an applicable mandatory attribute and confirmed source inheritance inspected. When the site identifies a storefront catalog, assessment is limited to connected source families, including sibling variants and fallback base products. Explicitly offline products are excluded but remain available as inheritance sources; this does not establish live-site eligibility.',
  });

  const mandatoryAttributeIds = new Set(
    [...resolvedAttributeDefinitions]
      .filter(([, definition]) => isTrue(definition, 'mandatory_flag'))
      .map(([id]) => id),
  );

  if (
    mandatoryAttributeIds.size > 0 &&
    dataset.productAttributeGroups.length === 0 &&
    !scope.catalogs.some((catalog) => catalog.attributeGroups.size > 0)
  ) {
    gaps.push(
      'Include Product attribute-group assignments to establish which mandatory attributes apply; a mandatory flag alone does not apply to every product.',
    );
  }

  const site = scopeSite(dataset);
  const selectedSiteId = dataset.selectedSiteId || (site ? site.siteId : '');

  const relationships = prepareAttributeRelationships(scope);
  const contextsByProductAndAttr = prepareAttributeValues(
    scope,
    mandatoryAttributeIds,
    selectedSiteId,
    options.selectCustomAttributes,
  );

  const missingCatalogProducts = new Map<string, Set<string>>();
  for (const productId of [...allProductIds].sort(compareStrings)) {
    const products = scope.definitions.get(productId) ?? [];
    if (products.length === 0) continue;

    if (relationships.badRelationships.has(productId)) {
      gaps.push(`Resolve conflicting relationship definitions for ${productId}.`);
      continue;
    }

    const [applicableAttributeIds, applicabilityGaps, thisUnknownAttributeIds] = resolveMandatoryAttributes(
      products[0],
      dataset,
      scope,
      resolvedAttributeDefinitions,
      relationships,
      missingCatalogProducts,
    );
    gaps.push(...applicabilityGaps);
    for (const attributeId of thisUnknownAttributeIds) allUnknownAttributeIds.add(attributeId);
    for (const attributeId of [...applicableAttributeIds].sort(compareStrings)) {
      if (
        products.some(
          (product) =>
            (product.variants.length > 0 || product.variationGroups.length > 0) &&
            product.variationAttributes.some((attribute) => attributeId === pyStr(attribute.attribute_id ?? '')),
        )
      ) {
        continue; // A base defines dimensions, not selected variation values.
      }
      const definition = resolvedAttributeDefinitions.get(attributeId)!;
      if (isTrue(definition, 'localizable_flag')) {
        gaps.push(
          `Confirm required locale context before reviewing localized mandatory attribute ${attributeId}; enabled site locales do not establish required locales.`,
        );
        continue;
      }
      if (isTrue(definition, 'site_specific_flag') && !selectedSiteId) {
        gaps.push(
          `Cannot assess mandatory site-specific attribute ${attributeId} because no assessment site is selected. ` +
            'Rerun with --site-id <site-id>, or supply a site export containing exactly one site so its ID can be selected automatically.',
        );
        continue;
      }
      const [present, inheritanceGaps] = resolvePresence(productId, attributeId, {
        scope,
        relationships,
        contextsByProductAndAttr,
      });
      gaps.push(...inheritanceGaps);
      if (inheritanceGaps.length > 0) continue;
      const context: ScopeContext = {
        catalogId: products[0].catalogId,
        siteId: selectedSiteId,
        locale: 'default',
        attributeId,
      };
      metrics.inspect(productId, context);
      if (!present) {
        findings.push(`${productId}: ${attributeId}`);
        metrics.flag(productId, context);
      }
    }
  }
  for (const [catalogId, productIds] of sorted(missingCatalogProducts)) {
    gaps.push(
      `Export catalog "${catalogId}" from Business Manager and include it in the data set. Products reference this missing catalog: ${[...productIds].sort(compareStrings).join(', ')}`,
    );
  }
  return createResult(
    ATTRIBUTE_REQUIRED_MISSING,
    findings,
    gaps,
    resolvedAttributeDefinitions.size > 0,
    new Set([...allUnknownAttributeIds].filter((id) => !conflictingAttributeIds.includes(id))),
    {review: true, metrics, scopeNotes: options.scopeNotes},
  );
}

/** Builds one check result: failed or review when there are findings, else not assessed when inputs are missing. */
export function createResult(
  definition: CheckDefinition,
  rawExamples: string[],
  gaps: string[],
  hasAttributeDefinitions: boolean,
  unknownAttributeIds: Set<string>,
  options: {review?: boolean; metrics?: ScopeMetrics | null; scopeNotes?: string[]} = {},
): CheckResult {
  const examples = [...new Set(rawExamples)].sort(compareStrings);
  const missing = [...new Set(gaps)];
  const metrics = options.metrics ?? null;

  if (!hasAttributeDefinitions) {
    let request =
      'Export product custom attribute definitions in the Business Manager by selecting "Global Data" in the "Data Units to Export".';
    if (unknownAttributeIds.size > 0) {
      request += ` Missing definitions for the following attributes: ${[...unknownAttributeIds].sort(compareStrings).join(', ')}.`;
    }
    missing.unshift(request);
  } else if (unknownAttributeIds.size > 0) {
    missing.unshift(
      `The site metadata doesn't contain definitions for these product custom attributes: ${[...unknownAttributeIds].sort(compareStrings).join(', ')}.`,
    );
  }

  const status =
    examples.length > 0 ? (options.review ? 'review' : 'failed') : missing.length > 0 ? 'not_assessed' : 'passed';
  const description = {
    review: definition.description,
    failed: definition.description,
    not_assessed: `Not assessed: ${missing.join('; ')}`,
    passed: 'No conflict found for supported constraints on the supplied product values.',
  }[status];
  return new CheckResult({
    definition,
    status,
    description,
    findings: examples.length > 0 ? [{examples: examples.slice(0, 10), count: examples.length}] : [],
    missingInputs: missing,
    affectedScope: metrics
      ? metrics.summary(examples.length, {scopeNotes: [...missing, ...(options.scopeNotes ?? [])]})
      : null,
    affectedEntities: metrics && examples.length > 0 ? metrics.entities() : [],
  });
}

/**
 * Retrieves all product attribute definitions: the metadata export first, then catalog definitions.
 * Definitions with the same ID but different validation rules are dropped and reported by ID.
 */
export function resolveAttributeDefinitions(
  dataset: Dataset,
  scope: SourceScope,
): [Map<string, AttributeDefinition>, string[]] {
  const definitionsById = new Map<string, AttributeDefinition>();
  const conflicting = new Set<string>();
  const candidates: Array<[unknown, AttributeDefinition]> = [
    ...dataset.productAttributeDefinitions.map((definition): [unknown, AttributeDefinition] => [
      lookup(definition, 'attribute_id', ''),
      definition,
    ]),
    ...scope.catalogs.flatMap((catalog) =>
      [...catalog.attributeDefinitions]
        .filter(([, definition]) => truthy(lookup(definition, 'type')))
        .map(([attributeId, definition]): [unknown, AttributeDefinition] => [attributeId, definition]),
    ),
  ];
  for (const [rawId, definition] of candidates) {
    const attributeId = rawId as string;
    if (!attributeId) continue;
    const existing = definitionsById.get(attributeId);
    if (existing === undefined) definitionsById.set(attributeId, definition);
    else if (!isSameAttributeDefinition(existing, definition)) conflicting.add(attributeId);
  }
  const resolved = new Map([...definitionsById].filter(([attributeId]) => !conflicting.has(attributeId)));
  return [resolved, [...conflicting].sort(compareStrings)];
}

/** One product's selected values of one defined attribute, by locale. */
interface AttributeComparison {
  product: Product;
  attributeId: string;
  definition: AttributeDefinition;
  values: Array<[string, string[]]>;
}

function prepareAttributeComparisons(
  scope: SourceScope,
  productIds: Set<string>,
  definitionsById: Map<string, AttributeDefinition>,
  conflictingAttributeIds: string[],
  siteId: string,
  select: typeof selectCustomAttributesBySite = selectCustomAttributesBySite,
): {comparisons: AttributeComparison[]; gaps: string[]; requiredGaps: string[]; unknownFields: Set<string>} {
  const fieldOrder = new Map([...definitionsById.keys()].map((field, index) => [field, index]));
  const remainingAttributeIds = new Set(definitionsById.keys());
  const gaps: string[] = [];

  if (conflictingAttributeIds.length > 0) {
    gaps.push(
      `Product metadata defines multiple attribute definitions with different properties: ${conflictingAttributeIds.join(', ')}`,
    );
  }

  const onlineDefined = [...scope.definitions.keys()].some((id) => !scope.offline.has(id));
  const onlineSelected = [...productIds].some((id) => !scope.offline.has(id));
  if (scope.products.length > 0 && !onlineDefined) {
    gaps.push('No products remain for attribute assessment after excluding explicitly offline products.');
  } else if (scope.products.length > 0 && !onlineSelected) {
    gaps.push(
      'No products remain for attribute assessment in the selected storefront-connected source families after excluding explicitly offline products.',
    );
  }

  if (scope.missingStorefrontCatalogId) {
    gaps.push(`Supply the selected site's storefront catalog ${scope.missingStorefrontCatalogId}.`);
  }

  const requiredGaps = [...gaps];
  const allGaps = [gaps, requiredGaps];
  const products = scope.products.filter((product) => productIds.has(product.productId));
  const productsById = new Map<string, Product[]>();
  for (const product of products) {
    if (!productsById.has(product.productId)) productsById.set(product.productId, []);
    productsById.get(product.productId)!.push(product);
  }

  if (definitionsById.size > 0 && scope.products.length === 0) {
    for (const missing of allGaps) missing.push('Include the exported product data for the selected catalogs.');
  }

  const unknownFields = new Set<string>();
  const comparisons: AttributeComparison[] = [];
  for (const product of products) {
    if (scope.offline.has(product.productId)) continue;
    // Multiple catalogs may contain the same product. The full group is processed at once with its first definition.
    const sameId = productsById.get(product.productId)!;
    if (product !== sameId[0]) continue;

    const customAttrsById = new Map<string, ProductCustomAttribute[]>();
    for (const definition of sameId) {
      for (const customAttr of definition.customAttributeRecords) {
        if (!customAttrsById.has(customAttr.attributeId)) customAttrsById.set(customAttr.attributeId, []);
        customAttrsById.get(customAttr.attributeId)!.push(customAttr);
      }
    }

    // Fields found in the product without a definition.
    for (const attributeId of customAttrsById.keys()) {
      if (!definitionsById.has(attributeId) && !conflictingAttributeIds.includes(attributeId)) {
        unknownFields.add(attributeId);
      }
    }

    const fields = new Set([
      ...[...customAttrsById.keys()].filter((attributeId) => definitionsById.has(attributeId)),
      ...remainingAttributeIds,
    ]);
    for (const field of sorted(fields, (item) => fieldOrder.get(item)!)) {
      const {selected, unknownSite} = select(customAttrsById.get(field) ?? [], siteId);

      if (hasConflictingValues(selected)) {
        for (const missing of allGaps) missing.push(CONFLICT_GAP(field, product.productId));
        continue;
      }

      if (unknownSite) {
        for (const missing of allGaps) missing.push(SITE_GAP(field));
        continue;
      }

      remainingAttributeIds.delete(field);
      comparisons.push({
        product,
        attributeId: field,
        definition: definitionsById.get(field)!,
        values: selected.map((customAttr): [string, string[]] => [customAttr.locale, customAttr.values]),
      });
    }
  }

  return {comparisons, gaps, requiredGaps, unknownFields};
}

/** The location of a value in a message, which never includes the value itself. */
function labelOf(product: Product, field: string, locale: string): string {
  return `${product.catalogId}/${product.productId}: ${field} (${locale})`;
}

function basisFor(constraint: string): string {
  return `Unique supplied product IDs with at least one supported, applicable ${constraint} constraint inspected. When the site identifies a storefront catalog, assessment is limited to connected source families, including sibling variants and fallback base products. Explicitly offline products are excluded. Other attributes may remain unassessed; this does not establish live-site coverage.`;
}

/** Runs the type, allowed value, bounds, pattern and required attribute checks. */
export async function runAttributeChecks(
  dataset: Dataset,
  validators: AttributeValidators = {},
): Promise<CheckResult[]> {
  const scope = buildSourceScope(dataset);
  const site = scopeSite(dataset);
  const siteId = dataset.selectedSiteId || (site ? site.siteId : '');
  const [resolvedAttributeDefinitions, conflictingAttributeIds] = resolveAttributeDefinitions(dataset, scope);
  const productIds = attributeProductIds(dataset, scope);
  const excluded = [...scope.definitions.keys()].filter((id) => !productIds.has(id) || scope.offline.has(id));
  const scopeNotes =
    scope.unconfirmedSiteAnchors.size > 0
      ? [
          "Products without confirmed membership in the selected site's storefront families were excluded. " +
            'Attribute results cover only the selected source families.',
        ]
      : [];
  const {
    comparisons: preparedAttributes,
    gaps,
    requiredGaps,
    unknownFields: unknownAttributeIds,
  } = prepareAttributeComparisons(
    scope,
    productIds,
    resolvedAttributeDefinitions,
    conflictingAttributeIds,
    siteId,
    validators.selectCustomAttributes,
  );
  const available = resolvedAttributeDefinitions.size > 0;
  const contextFor = (product: Product, field: string, locale: string): ScopeContext => ({
    catalogId: product.catalogId,
    siteId,
    locale,
    attributeId: field,
  });

  // ---- ATTRIBUTE_TYPE_MISMATCH
  const typeGaps = [...gaps];
  const invalidTypes: string[] = [];
  const typeMetrics = new ScopeMetrics({excluded, basis: basisFor('type')});
  const emailJobs: string[] = [];
  const emailLabels: string[] = [];
  const emailContexts: Array<[string, ScopeContext]> = [];
  for (const {product, attributeId: field, definition, values} of preparedAttributes) {
    const kind = pyStr(lookup(definition, 'type', ''));
    for (const [locale, entries] of values) {
      const nonempty = entries.filter((value) => value !== '');
      const label = labelOf(product, field, locale);
      const context = contextFor(product, field, locale);
      if (!kind.startsWith('set-of-') && !kind.startsWith('enum-of-') && nonempty.length > 1) {
        invalidTypes.push(`${label} has several values for single-valued type ${kind}`);
        typeMetrics.flag(product.productId, context);
      }
      if (kind.startsWith('enum-of-') && !isTrue(definition, 'select_multiple_flag') && nonempty.length > 1) {
        invalidTypes.push(`${label} has several values although multiple selection is disabled`);
        typeMetrics.flag(product.productId, context);
      }
      for (const value of nonempty) {
        if (kind === 'email') {
          // The exact optional local validator runs once below, for all values together.
          emailJobs.push(value);
          emailLabels.push(label);
          emailContexts.push([product.productId, context]);
        } else {
          const valid = typeValid(value, kind);
          if (valid !== null) typeMetrics.inspect(product.productId, context);
          if (valid === false) {
            const shown = kind === 'password' ? '[redacted password value]' : repr(value);
            invalidTypes.push(`${label} = ${shown}; expected ${kind}`);
            typeMetrics.flag(product.productId, context);
          } else if (valid === null) {
            typeGaps.push(
              `The declared type or exported value format for ${field} (${kind || 'missing type'}) is outside this tool's supported comparison rules.`,
            );
          }
        }
        if (kind === 'image') {
          typeGaps.push(`An exported image reference cannot confirm media-file availability for ${field}.`);
        } else if (kind === 'password') {
          typeGaps.push(
            `Password exports may be encrypted; exported values cannot establish password-policy compliance for ${field}. Values are not included in findings.`,
          );
        }
      }
    }
  }
  if (emailJobs.length > 0) {
    const answers = await (validators.validateEmails ?? nativeValidateEmails)(emailJobs, {
      internationalEmailEnabled: null,
    });
    for (const [index, label] of emailLabels.entries()) {
      const [productId, context] = emailContexts[index];
      const {valid, reason} = answers[index];
      if (valid !== null) typeMetrics.inspect(productId, context);
      if (valid === false) {
        invalidTypes.push(`${label}: email value is rejected by the native email-validation rules`);
        typeMetrics.flag(productId, context);
      } else if (valid === null) {
        typeGaps.push(`${label}: ${reason}`);
      }
    }
  }
  const typeCheck = createResult(ATTRIBUTE_TYPE_MISMATCH, invalidTypes, typeGaps, available, unknownAttributeIds, {
    metrics: typeMetrics,
    scopeNotes,
  });

  // ---- ATTRIBUTE_VALUE_NOT_ALLOWED
  const enumGaps = [...gaps];
  const invalidEnums: string[] = [];
  const enumsWithoutChoices = new Set<string>();
  const enumMetrics = new ScopeMetrics({excluded, basis: basisFor('enum')});
  for (const {product, attributeId: field, definition, values} of preparedAttributes) {
    const kind = pyStr(lookup(definition, 'type', ''));
    if (!kind.startsWith('enum-of-')) continue;
    const valueDefinitions = lookup(definition, 'value_definitions') as Array<{value: string}> | undefined;
    if (!truthy(valueDefinitions)) {
      // It is valid for an enum to have no configured choices.
      enumsWithoutChoices.add(field);
      continue;
    }
    const allowed = new Set(valueDefinitions!.map((item) => item.value));
    const sortedAllowed = [...allowed].sort(compareStrings);
    let allowedValues = sortedAllowed
      .slice(0, 5)
      .map((value) => repr(value))
      .join(', ');
    if (allowed.size > 5) allowedValues += ', ...';
    const allowedNumbers = kind === 'enum-of-int' ? [...allowed].map((item) => parseDecimal(item)) : [];
    for (const [locale, entries] of values) {
      const label = labelOf(product, field, locale);
      const context = contextFor(product, field, locale);
      for (const value of entries) {
        if (value === '') continue;
        enumMetrics.inspect(product.productId, context);
        let matches = allowed.has(value);
        const number = kind === 'enum-of-int' ? parseDecimal(value) : null;
        if (number !== null) {
          matches = allowedNumbers.some((item) => item !== null && number === item);
        }
        if (!matches) {
          invalidEnums.push(`${label} = ${repr(value)}; expected one of ${allowedValues}`);
          enumMetrics.flag(product.productId, context);
        }
      }
    }
  }
  const enumScopeNotes = [...scopeNotes];
  if (enumsWithoutChoices.size > 0) {
    enumScopeNotes.push(
      `Enum membership was not compared for attributes with no configured choices in the export: ${[...enumsWithoutChoices].sort(compareStrings).join(', ')}. This does not establish an incomplete export.`,
    );
  }
  let enumCheck = createResult(ATTRIBUTE_VALUE_NOT_ALLOWED, invalidEnums, enumGaps, available, unknownAttributeIds, {
    metrics: enumMetrics,
    scopeNotes: enumScopeNotes,
  });
  if (enumsWithoutChoices.size > 0 && enumMetrics.assessed.size === 0 && enumCheck.missingInputs.length === 0) {
    enumCheck = enumCheck.with({
      status: 'not_applicable',
      description:
        'No enum membership comparison was applicable; no configured choices were exported for the represented enum attributes.',
    });
  }

  // ---- ATTRIBUTE_VALUE_OUT_OF_BOUNDS
  const boundGaps = [...gaps];
  const invalidBounds: string[] = [];
  const boundMetrics = new ScopeMetrics({excluded, basis: basisFor('bounds')});
  for (const {product, attributeId: field, definition, values} of preparedAttributes) {
    const kind = pyStr(lookup(definition, 'type', ''));
    if ('min_length' in definition && kind !== 'string') {
      boundGaps.push(
        `The Business Manager policy does not establish minimum-length validation for ${field} (${kind}).`,
      );
    }
    if (kind === 'password' && 'min_length' in definition) {
      boundGaps.push(
        `Exported password values may be encrypted; plaintext confirmation is needed before comparing ${field} with a password length or pattern rule.`,
      );
    }
    const low = lookup(definition, 'min_value');
    const high = lookup(definition, 'max_value');
    const hasLow = low !== undefined && low !== null;
    const hasHigh = high !== undefined && high !== null;
    const minimum = hasLow ? parseDecimal(pyStr(low)) : null;
    const maximum = hasHigh ? parseDecimal(pyStr(high)) : null;
    const badRange =
      (hasLow && minimum === null) ||
      (hasHigh && maximum === null) ||
      (minimum !== null && maximum !== null && minimum > maximum);
    if (badRange) boundGaps.push(`Confirm valid numeric bounds in Product metadata for ${field}.`);
    for (const [locale, entries] of values) {
      const label = labelOf(product, field, locale);
      const context = contextFor(product, field, locale);
      for (const value of entries) {
        if (value === '') continue;
        if (!badRange && ['int', 'double', 'set-of-int', 'set-of-double'].includes(kind)) {
          const number = parseDecimal(value);
          if (number === null && ['INF', '-INF', 'NaN'].includes(value) && (minimum !== null || maximum !== null)) {
            boundGaps.push(`Confirm how non-finite values should be handled for bounded numeric attribute ${field}.`);
          } else if (number === null && typeValid(value, kind) === true && (minimum !== null || maximum !== null)) {
            boundGaps.push(
              `The numeric value for ${field} is outside this tool's supported finite plain-decimal format.`,
            );
          }
          if (number !== null && ((minimum !== null && number < minimum) || (maximum !== null && number > maximum))) {
            invalidBounds.push(
              `${label} = ${repr(value)}; outside declared bounds ${hasLow ? pyStr(low) : 'none'} to ${hasHigh ? pyStr(high) : 'none'}`,
            );
            boundMetrics.flag(product.productId, context);
          }
          if (number !== null && (minimum !== null || maximum !== null)) {
            boundMetrics.inspect(product.productId, context);
          }
        }
        if (kind === 'string' && 'min_length' in definition) {
          const rawLimit = pyStr(definition.min_length);
          if (!LENGTH_LIMIT.test(rawLimit)) {
            boundGaps.push(`Confirm valid min length metadata for ${field}.`);
            continue;
          }
          const limit = Number(rawLimit);
          const length = utf16Length(value);
          boundMetrics.inspect(product.productId, context);
          if (length < limit) {
            invalidBounds.push(`${label} has ${length} UTF-16 code units; declared min length is ${limit}`);
            boundMetrics.flag(product.productId, context);
          }
        }
      }
    }
  }
  const boundCheck = createResult(
    ATTRIBUTE_VALUE_OUT_OF_BOUNDS,
    invalidBounds,
    boundGaps,
    available,
    unknownAttributeIds,
    {
      metrics: boundMetrics,
      scopeNotes,
    },
  );

  // ---- ATTRIBUTE_VALUE_PATTERN_MISMATCH
  const patternGaps = [...gaps];
  const invalidPatterns: string[] = [];
  const patternMetrics = new ScopeMetrics({excluded, basis: basisFor('pattern')});
  const patternJobs: Array<[string, string]> = [];
  const patternLabels: string[] = [];
  const patternContexts: Array<[string, ScopeContext]> = [];
  for (const {product, attributeId: field, definition, values} of preparedAttributes) {
    if (!truthy(lookup(definition, 'regex'))) continue;
    const kind = pyStr(lookup(definition, 'type', ''));
    if (kind === 'password') {
      patternGaps.push(
        `Exported password values may be encrypted; plaintext confirmation is needed before comparing ${field} with a password length or pattern rule.`,
      );
    }
    for (const [locale, entries] of values) {
      const label = labelOf(product, field, locale);
      const context = contextFor(product, field, locale);
      for (const value of entries) {
        if (value === '') continue;
        if (kind === 'string') {
          patternJobs.push([pyStr(definition.regex), value]);
          patternLabels.push(label);
          patternContexts.push([product.productId, context]);
        } else {
          patternGaps.push(`The Business Manager policy does not establish pattern validation for ${field} (${kind}).`);
        }
      }
    }
  }
  if (patternJobs.length > 0) {
    const answers = await (validators.validatePatterns ?? nativeValidatePatterns)(patternJobs);
    for (const [index, label] of patternLabels.entries()) {
      const [productId, context] = patternContexts[index];
      const {matched, reason} = answers[index];
      if (matched !== null) patternMetrics.inspect(productId, context);
      if (matched === false) {
        invalidPatterns.push(`${label} does not match the exported BM whole-value pattern`);
        patternMetrics.flag(productId, context);
      } else if (matched === null) {
        patternGaps.push(`${label}: ${reason}`);
      }
    }
  }
  const patternCheck = createResult(
    ATTRIBUTE_VALUE_PATTERN_MISMATCH,
    invalidPatterns,
    patternGaps,
    available,
    unknownAttributeIds,
    {
      metrics: patternMetrics,
      scopeNotes,
    },
  );

  // ---- ATTRIBUTE_REQUIRED_MISSING
  const required = requiredCheck(
    dataset,
    scope,
    resolvedAttributeDefinitions,
    requiredGaps,
    unknownAttributeIds,
    conflictingAttributeIds,
    {scopeNotes, selectCustomAttributes: validators.selectCustomAttributes},
  );
  return [typeCheck, enumCheck, boundCheck, patternCheck, required];
}
