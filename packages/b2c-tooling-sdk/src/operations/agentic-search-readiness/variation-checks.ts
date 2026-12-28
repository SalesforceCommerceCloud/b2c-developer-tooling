/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Evidence-based checks for native Business Manager variation dimensions and values.
 *
 * Format and semantics follow the public catalog XSD and the ProductVariationModel API. Groups can specify
 * a subset of dimensions. A variant needs a value for every dimension; a missing export or an ambiguous
 * overlay is not a customer-data defect.
 *
 * @internal
 */
import {getOrCreate, repr, sortedStrings, strip, tupleKey, unique} from './compat.js';
import {
  CHECK_DEFINITIONS,
  VARIATION_COMBINATION_DUPLICATE,
  VARIATION_DEFINITION_INVALID,
  VARIATION_GROUP_MISMATCH,
  VARIATION_VALUE_INVALID,
  VARIATION_VALUE_MISSING,
} from './check-definitions.js';
import {
  CheckResult,
  scopeSite,
  type Catalog,
  type CheckDefinition,
  type CheckStatus,
  type Dataset,
  type Product,
  type VariationAttributeDefinition,
} from './model.js';
import {ScopeMetrics} from './scope-metrics.js';
import {buildSourceScope, relationshipScopeGap} from './source-scope.js';

/** The variation checks' definitions, by canonical error code. */
export const GUIDANCE_ADDITIONS: ReadonlyMap<string, CheckDefinition> = new Map(
  [
    'variation_definition_invalid',
    'variation_value_missing',
    'variation_value_invalid',
    'variation_combination_duplicate',
    'variation_group_mismatch',
  ].map((key) => [key, CHECK_DEFINITIONS.get(key)!]),
);

interface Dimension {
  attributeId: string;
  variationId: string;
  /** Null when no allowed values are declared. */
  allowed: Set<string> | null;
}

function dimensionKey(dimension: Dimension): string {
  return tupleKey([
    dimension.attributeId,
    dimension.variationId,
    dimension.allowed ? sortedStrings(dimension.allowed) : null,
  ]);
}

function signature(raw: VariationAttributeDefinition): string {
  return tupleKey([raw.attribute_id, raw.variation_attribute_id, sortedStrings(raw.values), Boolean(raw.shared)]);
}

const INTEGER = /^[+-]?[0-9]+$/;

/** Without attribute-type proof, equivalent integer spellings are ambiguous. */
function possiblySameInteger(first: string, second: string): boolean {
  if (!INTEGER.test(first) || !INTEGER.test(second)) return false;
  const canonical = (value: string): string => {
    const digits = value.replace(/^[+-]+/, '').replace(/^0+/, '') || '0';
    return (value.startsWith('-') && digits !== '0' ? '-' : '') + digits;
  };
  return canonical(first) === canonical(second);
}

function counter(values: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function resolveDimensions(
  product: Product,
  catalogs: Catalog[],
): {dimensions: Dimension[]; findings: string[]; gaps: string[]} {
  const dimensions: Dimension[] = [];
  const findings: string[] = [];
  const gaps: string[] = [];
  const declarations = product.variationAttributes;
  const attributes = counter(declarations.map((raw) => raw.attribute_id));
  const variationIds = counter(declarations.map((raw) => raw.variation_attribute_id));
  for (const [label, counts] of [
    ['attribute', attributes],
    ['variation attribute', variationIds],
  ] as const) {
    for (const [identifier, count] of counts) {
      if (identifier && count > 1) findings.push(`${product.productId}: repeated ${label} ID ${repr(identifier)}`);
    }
  }
  for (const raw of declarations) {
    const attribute = raw.attribute_id;
    const variation = raw.variation_attribute_id;
    if (!strip(attribute) || !strip(variation)) {
      let example = `${product.productId}: missing attribute-id and variation-attribute-id`;
      if (strip(attribute)) example = `${product.productId}: missing variation-attribute-id; attribute-id=${attribute}`;
      if (strip(variation)) example = `${product.productId}: missing attribute-id; variation-attribute-id=${variation}`;
      findings.push(example);
      continue;
    }
    let values = [...raw.values];
    if (raw.shared) {
      const candidates = catalogs
        .filter((catalog) => catalog.catalogId === product.catalogId)
        .flatMap((catalog) =>
          catalog.variationAttributes.filter((entry) => entry.variation_attribute_id === variation),
        );
      if (candidates.length !== 1) {
        gaps.push(`one shared variation definition ${repr(variation)} in catalog ${repr(product.catalogId)}`);
        dimensions.push({attributeId: attribute, variationId: variation, allowed: null});
        continue;
      }
      const shared = candidates[0];
      if (shared.attribute_id !== attribute) {
        gaps.push(`a matching attribute mapping for shared variation ${repr(variation)}`);
        dimensions.push({attributeId: attribute, variationId: variation, allowed: null});
        continue;
      }
      values = [...shared.values];
    }
    if (values.some((value) => !strip(value))) {
      findings.push(`${product.productId}: ${variation} has an empty allowed-value ID`);
    }
    const duplicates = [...counter(values)].filter(([, count]) => count > 1).map(([value]) => value);
    if (duplicates.length > 0) {
      findings.push(
        `${product.productId}: ${variation} repeats allowed values ${sortedStrings(duplicates)
          .map((value) => repr(value))
          .join(', ')}`,
      );
    }
    dimensions.push({
      attributeId: attribute,
      variationId: variation,
      allowed: values.length > 0 ? new Set(values) : null,
    });
  }
  return {dimensions, findings, gaps: unique(gaps)};
}

type Selection = {state: 'known'; value: string} | {state: 'missing' | 'unknown'; value: null};

const UNKNOWN: Selection = {state: 'unknown', value: null};

function nonBlank(values: readonly string[]): string[] {
  return values.filter((value) => strip(value) !== '');
}

/** Resolves exported context values; metadata enum defaults are not product values. */
function selection(definitions: Product[], attribute: string, siteId: string): Selection {
  const selections: string[] = [];
  let emptyObservation = false;
  for (const product of definitions) {
    const records = product.customAttributeRecords.filter((record) => record.attributeId === attribute);
    let observed: boolean;
    let variants: Map<string, string[]>;
    if (records.length > 0) {
      observed = true;
      let matching = records.filter((record) => siteId && record.siteId === siteId);
      if (matching.length === 0) matching = records.filter((record) => record.siteId === 'default');
      if (matching.length === 0) return UNKNOWN;
      variants = new Map(matching.map((record) => [tupleKey(nonBlank(record.values)), nonBlank(record.values)]));
    } else {
      const localized = product.customAttributes.get(attribute) ?? new Map<string, string[]>();
      observed = product.customAttributes.has(attribute);
      variants = new Map([...localized.values()].map((values) => [tupleKey(nonBlank(values)), nonBlank(values)]));
      if (variants.size > 1) return UNKNOWN;
    }
    if (records.length > 0 && variants.size !== 1) return UNKNOWN;
    const values = variants.size > 0 ? [...variants.values()][0] : [];
    if (new Set(values).size > 1) return UNKNOWN;
    if (values.length > 0) selections.push(values[0]);
    else if (observed) emptyObservation = true;
  }
  if (new Set(selections).size > 1 || (selections.length > 0 && emptyObservation)) return UNKNOWN;
  if (selections.length > 0) return {state: 'known', value: selections[0]};
  return {state: 'missing', value: null};
}

/**
 * Builds one variation check result from its examples and gaps. Examples are sorted and deduplicated;
 * without examples, gaps leave the check not assessed.
 */
export function createResult(
  definition: CheckDefinition,
  findings: string[],
  gaps: string[],
  metrics: ScopeMetrics,
  options: {findingStatus?: 'failed' | 'review'; scopeNotes?: string[]} = {},
): CheckResult {
  const examples = sortedStrings(new Set(findings));
  const missing = unique(gaps);
  let status: CheckStatus;
  if (examples.length > 0) status = options.findingStatus ?? 'failed';
  else if (missing.length > 0) status = 'not_assessed';
  else status = metrics.assessed.size > 0 ? 'passed' : 'not_applicable';
  const descriptions: Record<string, string> = {
    failed: definition.description,
    review: definition.description,
    not_assessed: `Not assessed: ${missing.join('; ')}`,
    passed:
      'No issue found in the assessed supplied base-product families; omitted catalogs and live data were not assessed.',
    not_applicable: 'No applicable variation comparison was represented in the supplied exports.',
  };
  return new CheckResult({
    definition,
    status,
    description: descriptions[status],
    findings: examples.length > 0 ? [{examples: examples.slice(0, 10), count: examples.length}] : [],
    missingInputs: missing,
    affectedScope: metrics.summary(examples.length, {scopeNotes: [...missing, ...(options.scopeNotes ?? [])]}),
    affectedEntities: examples.length > 0 ? metrics.entities() : [],
  });
}

const BASIS =
  'Supplied base-product families with at least one applicable variation comparison inspected; counts are families, not individual variants or live storefront products.';

function familyMetrics(): ScopeMetrics {
  return new ScopeMetrics({unit: 'product_families', basis: BASIS});
}

/** Runs the five variation checks (definition, missing value, invalid value, duplicate combination, group mismatch). */
export function runVariationChecks(dataset: Dataset): CheckResult[] {
  const catalogs = dataset.catalogs;
  const scope = buildSourceScope(dataset);

  const definitionFindings: string[] = [];
  const definitionGaps: string[] = [];
  const definitionMetrics = familyMetrics();
  const valueMissingFindings: string[] = [];
  const valueMissingGaps: string[] = [];
  const valueMissingMetrics = familyMetrics();
  const valueInvalidFindings: string[] = [];
  const valueInvalidGaps: string[] = [];
  const valueInvalidMetrics = familyMetrics();
  const combinationDuplicateFindings: string[] = [];
  const combinationDuplicateGaps: string[] = [];
  const combinationDuplicateMetrics = familyMetrics();
  const groupMismatchFindings: string[] = [];
  const groupMismatchGaps: string[] = [];
  const groupMismatchMetrics = familyMetrics();

  const valueGaps = [valueMissingGaps, valueInvalidGaps, combinationDuplicateGaps, groupMismatchGaps];
  const comparisonGaps = [valueInvalidGaps, combinationDuplicateGaps, groupMismatchGaps];
  const allGaps = [definitionGaps, ...valueGaps];
  const allMetrics = [
    definitionMetrics,
    valueMissingMetrics,
    valueInvalidMetrics,
    combinationDuplicateMetrics,
    groupMismatchMetrics,
  ];
  const scopeNotes: string[] = [];
  if (scope.unconfirmedSiteAnchors.size > 0) {
    for (const metrics of allMetrics) metrics.excluded = new Set(scope.unconfirmedSiteAnchors);
    const count = scope.unconfirmedSiteAnchors.size;
    scopeNotes.push(
      `Excluded ${count} source-family anchor${count === 1 ? '' : 's'} found only in additional catalogs ` +
        'without confirmed site membership. These anchors may be variation groups or standalone products; ' +
        'the excluded count is not a count of base-product families.',
    );
  }
  const site = scopeSite(dataset);
  const siteId = dataset.selectedSiteId || (site ? site.siteId : '');
  const definitions = new Map<string, Product[]>();
  for (const catalog of catalogs) {
    for (const product of catalog.products) getOrCreate(definitions, product.productId, () => []).push(product);
  }
  const definitionsOf = (productId: string): Product[] => definitions.get(productId) ?? [];
  const counts = counter(
    catalogs.flatMap((catalog) => catalog.products.map((p) => tupleKey([p.catalogId, p.productId]))),
  );
  const repeated = (product: Product): boolean =>
    (counts.get(tupleKey([product.catalogId, product.productId])) ?? 0) > 1;
  const groupIds = new Set([...definitions.values()].flatMap((products) => products.flatMap((p) => p.variationGroups)));
  const represented = new Set<string>();
  for (const members of scope.members.values()) for (const productId of members) represented.add(productId);
  for (const products of scope.contentDefinitions.values()) for (const p of products) represented.add(p.productId);
  const masters = sortedStrings(
    new Set(
      catalogs.flatMap((catalog) =>
        catalog.products
          .filter(
            (p) =>
              represented.has(p.productId) &&
              !groupIds.has(p.productId) &&
              (p.variants.length > 0 || p.variationGroups.length > 0 || p.variationAttributes.length > 0),
          )
          .map((p) => p.productId),
      ),
    ),
  );
  if (catalogs.length === 0 || !catalogs.some((catalog) => catalog.products.length > 0)) {
    for (const gaps of allGaps) gaps.push('Product definitions in the selected native catalogs');
  }
  if (scope.missingStorefrontCatalogId) {
    for (const gaps of allGaps) {
      gaps.push(`The selected site's storefront catalog ${repr(scope.missingStorefrontCatalogId)} export`);
    }
  } else if (scope.unconfirmedSiteAnchors.size > 0 && scope.anchors.length === 0) {
    for (const gaps of allGaps) gaps.push('A usable site-connected source-family population in the supplied exports');
  }
  const ambiguousScope: string[] = [];
  if (dataset.sites.length > 1 && !dataset.selectedSiteId) {
    ambiguousScope.push('Explicit site selection before comparing site-specific variation values');
  }
  for (const gaps of allGaps) gaps.push(...ambiguousScope);

  for (const masterId of masters) {
    if (ambiguousScope.length > 0) continue;
    const family = definitionsOf(masterId);
    const declarations = family.filter((p) => p.variationAttributes.length > 0);
    const variants = new Set(family.flatMap((p) => p.variants));
    const groups = new Set(family.flatMap((p) => p.variationGroups));
    for (const groupId of groups)
      for (const group of definitionsOf(groupId)) for (const v of group.variants) variants.add(v);
    const ambiguousFamily = family.some(repeated);
    const ambiguousGroups = [...groups].some(
      (groupId) => relationshipScopeGap(definitionsOf(groupId)).length > 0 || definitionsOf(groupId).some(repeated),
    );
    const metadataSignatures = new Set(
      declarations.map((p) => sortedStrings(p.variationAttributes.map(signature)).join('\u0000')),
    );
    if (ambiguousFamily || ambiguousGroups || metadataSignatures.size > 1 || relationshipScopeGap(family).length > 0) {
      for (const gaps of allGaps) {
        gaps.push(`Unambiguous native definitions and variation relationships for base product ${repr(masterId)}`);
      }
      continue;
    }
    if (declarations.length === 0) {
      for (const gaps of allGaps) {
        gaps.push(`Review product ${repr(masterId)} and provide the variation attribute definitions`);
      }
      continue;
    }
    const resolved = declarations.map((p) => resolveDimensions(p, catalogs));
    const dimensions = resolved[0].dimensions;
    const resolvedFindings = resolved.flatMap((r) => r.findings);
    const resolvedGaps = resolved.flatMap((r) => r.gaps);
    const dimensionSets = new Set(
      resolved.map((r) => sortedStrings(new Set(r.dimensions.map(dimensionKey))).join('\u0000')),
    );
    if (dimensionSets.size > 1) {
      for (const gaps of allGaps) {
        gaps.push(
          `Unambiguous resolved variation dimensions across supplied catalogs for base product ${repr(masterId)}`,
        );
      }
      definitionGaps.push(...resolvedGaps);
      continue;
    }
    const familyContext = {catalogId: declarations[0].catalogId, siteId};
    if (resolvedGaps.length === 0) definitionMetrics.inspect(masterId, familyContext);
    if (resolvedFindings.length > 0) definitionMetrics.flag(masterId, familyContext);
    definitionFindings.push(...resolvedFindings);
    definitionGaps.push(...resolvedGaps);
    if (resolvedFindings.length > 0 || resolvedGaps.length > 0 || dimensions.length === 0) {
      for (const gaps of valueGaps) {
        gaps.push(`Complete valid unambiguous variation dimensions for base product ${repr(masterId)}`);
      }
      continue;
    }
    const selected = new Map<string, Map<string, string>>();
    for (const childId of sortedStrings(new Set([...variants, ...groups]))) {
      const isGroup = groups.has(childId);
      if (scope.offline.has(childId)) continue;
      const children = definitionsOf(childId);
      if (children.length === 0 || children.some(repeated)) {
        for (const gaps of valueGaps) {
          gaps.push(`One complete unambiguous definition for referenced product ${repr(childId)}`);
        }
        continue;
      }
      const childValues = new Map<string, string>();
      selected.set(childId, childValues);
      const child = children[0];
      for (const dimension of dimensions) {
        let result = selection(children, dimension.attributeId, siteId);
        if (result.state === 'missing' && !isGroup) {
          // Native Variant.custom falls back to the base product. An absent own value is not proof that the
          // effective value is absent when the supplied base defines it.
          result = selection(family, dimension.attributeId, siteId);
        }
        if (result.state === 'unknown') {
          for (const gaps of valueGaps) {
            gaps.push(
              `Unambiguous exported/default value for ${repr(childId)}, dimension ${repr(dimension.variationId)}`,
            );
          }
          continue;
        }
        if (result.state === 'missing') {
          if (!isGroup) {
            valueMissingFindings.push(
              `${masterId}/${childId}: ${dimension.variationId} is absent from the supplied exports after base fallback`,
            );
            valueMissingMetrics.flag(masterId, {
              catalogId: child.catalogId,
              siteId,
              attributeId: dimension.attributeId,
              productId: childId,
              source: child.source,
            });
            valueInvalidGaps.push(`An exported value for ${repr(childId)}, dimension ${repr(dimension.variationId)}`);
            combinationDuplicateGaps.push(`Complete dimension values for supplied variant ${repr(childId)}`);
          }
          continue; // A group intentionally specifies only a subset.
        }
        if (result.state !== 'known') continue;
        const value = result.value;
        childValues.set(dimension.attributeId, value);
        if (!isGroup) {
          valueMissingMetrics.inspect(masterId, {
            catalogId: child.catalogId,
            siteId,
            attributeId: dimension.attributeId,
          });
        }
        if (dimension.allowed === null) {
          valueInvalidGaps.push(
            `Explicit allowed values for ${repr(masterId)}, dimension ${repr(dimension.variationId)}`,
          );
        } else if (!dimension.allowed.has(value)) {
          if ([...dimension.allowed].some((allowed) => possiblySameInteger(value, allowed))) {
            for (const gaps of comparisonGaps) {
              gaps.push(`Confirmed string/integer comparison semantics for dimension ${repr(dimension.variationId)}`);
            }
            childValues.delete(dimension.attributeId);
          } else {
            valueInvalidFindings.push(
              `${masterId}/${childId}: ${dimension.variationId}=${repr(value)} is outside the explicit allowed values in the supplied exports`,
            );
            valueInvalidMetrics.flag(masterId, {
              catalogId: child.catalogId,
              siteId,
              attributeId: dimension.attributeId,
              productId: childId,
              source: child.source,
            });
          }
        }
        if (dimension.allowed !== null && childValues.has(dimension.attributeId)) {
          valueInvalidMetrics.inspect(masterId, {
            catalogId: child.catalogId,
            siteId,
            attributeId: dimension.attributeId,
          });
        }
      }
    }
    const combinations = new Map<string, {combination: string[]; ids: string[]}>();
    for (const variantId of sortedStrings([...variants].filter((v) => !scope.offline.has(v)))) {
      const values = selected.get(variantId) ?? new Map<string, string>();
      if (dimensions.every((dimension) => values.has(dimension.attributeId))) {
        const combination = dimensions.map((dimension) => values.get(dimension.attributeId)!);
        getOrCreate(combinations, tupleKey(combination), () => ({combination, ids: []})).ids.push(variantId);
      }
    }
    if ([...combinations.values()].reduce((total, entry) => total + entry.ids.length, 0) > 1) {
      combinationDuplicateMetrics.inspect(masterId, familyContext);
    }
    for (const {combination, ids} of combinations.values()) {
      if (ids.length <= 1) continue;
      for (const variantId of ids) {
        const product = definitionsOf(variantId)[0];
        combinationDuplicateMetrics.flag(masterId, {
          siteId,
          productId: variantId,
          catalogId: product.catalogId,
          source: product.source,
        });
      }
      combinationDuplicateFindings.push(
        `${masterId}: supplied variants ${ids.join(', ')} share ` +
          dimensions.map((dimension, index) => `${dimension.variationId}=${repr(combination[index])}`).join(', '),
      );
    }
    for (const groupId of sortedStrings([...groups].filter((g) => !scope.offline.has(g)))) {
      const groupValues = selected.get(groupId) ?? new Map<string, string>();
      const members = new Set(definitionsOf(groupId).flatMap((p) => p.variants));
      for (const variantId of sortedStrings([...members].filter((m) => !scope.offline.has(m)))) {
        const memberValues = selected.get(variantId) ?? new Map<string, string>();
        for (const [attribute, restricted] of groupValues) {
          const memberValue = memberValues.get(attribute);
          if (memberValue === undefined) {
            groupMismatchGaps.push(
              `An unambiguous exported value for explicit group member ${repr(variantId)}, dimension ${repr(attribute)}`,
            );
            continue;
          }
          if (memberValue !== restricted && possiblySameInteger(memberValue, restricted)) {
            groupMismatchGaps.push(
              `Confirmed string/integer comparison semantics for group ${repr(groupId)}, dimension ${repr(attribute)}`,
            );
            continue;
          }
          const product = definitionsOf(variantId)[0];
          groupMismatchMetrics.inspect(masterId, {catalogId: product.catalogId, siteId, attributeId: attribute});
          if (memberValue !== restricted) {
            groupMismatchFindings.push(
              `${masterId}/${groupId}: supplied linked variant ${variantId} has ${attribute}=${repr(memberValue)}, group requires ${repr(restricted)}`,
            );
            groupMismatchMetrics.flag(masterId, {
              siteId,
              attributeId: attribute,
              productId: variantId,
              catalogId: product.catalogId,
              source: product.source,
            });
          }
        }
      }
    }
  }
  return [
    createResult(VARIATION_DEFINITION_INVALID, definitionFindings, definitionGaps, definitionMetrics, {scopeNotes}),
    createResult(VARIATION_VALUE_MISSING, valueMissingFindings, valueMissingGaps, valueMissingMetrics, {scopeNotes}),
    createResult(VARIATION_VALUE_INVALID, valueInvalidFindings, valueInvalidGaps, valueInvalidMetrics, {scopeNotes}),
    createResult(
      VARIATION_COMBINATION_DUPLICATE,
      combinationDuplicateFindings,
      combinationDuplicateGaps,
      combinationDuplicateMetrics,
      {findingStatus: 'review', scopeNotes},
    ),
    createResult(VARIATION_GROUP_MISMATCH, groupMismatchFindings, groupMismatchGaps, groupMismatchMetrics, {
      scopeNotes,
    }),
  ];
}
