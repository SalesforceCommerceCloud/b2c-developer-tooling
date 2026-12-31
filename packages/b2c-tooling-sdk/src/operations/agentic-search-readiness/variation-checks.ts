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
import {compareStrings, repr} from './compat.js';
import {
  CHECK_DEFINITIONS,
  VARIATION_ATTRIBUTE_MISSING,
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
    'variation_attribute_missing',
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
  return JSON.stringify([
    dimension.attributeId,
    dimension.variationId,
    dimension.allowed ? [...dimension.allowed].sort(compareStrings) : null,
  ]);
}

function signature(raw: VariationAttributeDefinition): string {
  return JSON.stringify([
    raw.attribute_id,
    raw.variation_attribute_id,
    [...raw.values].sort(compareStrings),
    Boolean(raw.shared),
  ]);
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
    if (!attribute.trim() || !variation.trim()) {
      let example = `${product.productId}: missing attribute-id and variation-attribute-id`;
      if (attribute.trim()) example = `${product.productId}: missing variation-attribute-id; attribute-id=${attribute}`;
      if (variation.trim()) example = `${product.productId}: missing attribute-id; variation-attribute-id=${variation}`;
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
    if (values.some((value) => !value.trim())) {
      findings.push(`${product.productId}: ${variation} has an empty allowed-value ID`);
    }
    const duplicates = [...counter(values)].filter(([, count]) => count > 1).map(([value]) => value);
    if (duplicates.length > 0) {
      findings.push(
        `${product.productId}: ${variation} repeats allowed values ${[...duplicates]
          .sort(compareStrings)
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
  return {dimensions, findings, gaps: [...new Set(gaps)]};
}

type VariationValue =
  | {state: 'known'; value: string}
  | {state: 'missing'; value: null}
  | {state: 'unknown'; value: null};

const UNKNOWN: VariationValue = {state: 'unknown', value: null};

function nonBlank(values: readonly string[]): string[] {
  return values.filter((value) => value.trim() !== '');
}

/** Resolves exported context values; metadata enum defaults are not product values. */
function resolveVariationValues(
  definitions: Product[],
  attributeIds: string[],
  siteId: string,
): Map<string, VariationValue> {
  const requested = new Set(attributeIds);
  const indexedDefinitions = definitions.map((product) => {
    const attrsById = new Map<string, Product['customAttributeRecords']>();
    for (const record of product.customAttributeRecords) {
      if (requested.has(record.attributeId)) {
        if (!attrsById.has(record.attributeId)) attrsById.set(record.attributeId, []);
        attrsById.get(record.attributeId)!.push(record);
      }
    }
    return {product, attrsById};
  });

  return new Map(
    [...requested].map((attributeId): [string, VariationValue] => {
      const result = resolveValue(attributeId);
      return [attributeId, result];
    }),
  );

  function resolveValue(attributeId: string): VariationValue {
    const selections: string[] = [];
    let emptyObservation = false;
    for (const {product, attrsById} of indexedDefinitions) {
      const attrs = attrsById.get(attributeId) ?? [];
      let observed: boolean;
      let distinctValueLists: Map<string, string[]>;
      if (attrs.length > 0) {
        // The attribute ID was found
        observed = true;
        let matching = attrs.filter((record) => siteId && record.siteId === siteId);
        if (matching.length === 0) matching = attrs.filter((record) => record.siteId === 'default');
        if (matching.length === 0) return UNKNOWN;
        distinctValueLists = new Map(
          matching.map((record) => [JSON.stringify(nonBlank(record.values)), nonBlank(record.values)]),
        );
      } else {
        // The attribute ID could not be found
        const localized = product.customAttributes.get(attributeId) ?? new Map<string, string[]>();
        observed = product.customAttributes.has(attributeId);
        distinctValueLists = new Map(
          [...localized.values()].map((values) => [JSON.stringify(nonBlank(values)), nonBlank(values)]),
        );
        if (distinctValueLists.size > 1) return UNKNOWN;
      }
      if (attrs.length > 0 && distinctValueLists.size !== 1) return UNKNOWN;
      const values = distinctValueLists.size > 0 ? [...distinctValueLists.values()][0] : [];
      if (new Set(values).size > 1) return UNKNOWN;
      if (values.length > 0) selections.push(values[0]);
      else if (observed) emptyObservation = true;
    }
    if (new Set(selections).size > 1 || (selections.length > 0 && emptyObservation)) return UNKNOWN;
    if (selections.length > 0) return {state: 'known', value: selections[0]};
    return {state: 'missing', value: null};
  }
}

/**
 * Builds one variation check result from its examples and gaps. Examples are sorted and deduplicated;
 * without examples, gaps distinguish partial from wholly unassessed comparisons.
 */
export function createResult(
  definition: CheckDefinition,
  findings: string[],
  gaps: string[],
  metrics: ScopeMetrics,
  options: {findingStatus?: 'failed' | 'review'; scopeNotes?: string[]; excludedFamilies?: string[]} = {},
): CheckResult {
  const examples = [...new Set(findings)].sort(compareStrings);
  const missing = [...new Set(gaps)];
  const exclusions = options.excludedFamilies ?? [];
  const exclusionNotes =
    exclusions.length > 0
      ? [
          `Excluded ${exclusions.length} base-product ${exclusions.length === 1 ? 'family' : 'families'} (examples: ${[...exclusions].sort(compareStrings).slice(0, 10).map(repr).join(', ')}): missing variation definitions are reported by ${VARIATION_ATTRIBUTE_MISSING.errorCode}; they are not compared here.`,
        ]
      : [];
  if (exclusions.length > 0 && metrics.assessed.size === 0) missing.push(...exclusionNotes);
  if (exclusions.length > 0) {
    metrics.excluded ??= new Set();
    for (const id of exclusions) metrics.excluded.add(id);
  }
  let status: CheckStatus;
  if (examples.length > 0) status = options.findingStatus ?? 'failed';
  else if (missing.length > 0) status = metrics.assessed.size > 0 ? 'partial' : 'not_assessed';
  else status = metrics.assessed.size > 0 ? 'passed' : 'not_applicable';
  const descriptions: Record<string, string> = {
    failed: definition.description,
    review: definition.description,
    partial: 'No issues found in assessed comparisons; however, other comparisons remain unverified.',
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
    affectedScope: metrics.summary(examples.length, {
      scopeNotes: [...missing, ...exclusionNotes, ...(options.scopeNotes ?? [])],
    }),
    affectedEntities: examples.length > 0 ? metrics.entities() : [],
  });
}

const BASIS =
  'Supplied base-product families with at least one applicable variation comparison inspected; counts are families, not individual variants or live storefront products.';

function familyMetrics(): ScopeMetrics {
  return new ScopeMetrics({unit: 'product_families', basis: BASIS});
}

/** Runs definition presence, definition validity, and variation value and relationship checks. */
export function runVariationChecks(dataset: Dataset): CheckResult[] {
  const catalogs = dataset.catalogs;
  const scope = buildSourceScope(dataset);

  const definitionMissingFindings: string[] = [];
  const definitionMissingGaps: string[] = [];
  const definitionMissingMetrics = familyMetrics();
  const excludedFamilies: string[] = [];
  const excludedGroupFamilies: string[] = [];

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
  const allGaps = [definitionMissingGaps, definitionGaps, ...valueGaps];
  const allMetrics = [
    definitionMissingMetrics,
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
    for (const product of catalog.products) {
      if (!definitions.has(product.productId)) definitions.set(product.productId, []);
      definitions.get(product.productId)!.push(product);
    }
  }
  const definitionsOf = (productId: string): Product[] => definitions.get(productId) ?? [];
  const counts = counter(
    catalogs.flatMap((catalog) => catalog.products.map((p) => JSON.stringify([p.catalogId, p.productId]))),
  );
  const repeated = (product: Product): boolean =>
    (counts.get(JSON.stringify([product.catalogId, product.productId])) ?? 0) > 1;
  const referencedGroupIds = new Set(
    [...definitions.values()].flatMap((products) => products.flatMap((p) => p.variationGroups)),
  );
  const groupIds = new Set<string>();
  for (const products of definitions.values()) {
    for (const product of products) {
      if (['variation-group', 'variation_group', 'variationgroup'].includes(product.productType.toLowerCase())) {
        groupIds.add(product.productId);
      }
    }
  }
  const allGroupIds = new Set([...referencedGroupIds, ...groupIds]);
  const represented = new Set<string>();
  for (const members of scope.members.values()) for (const productId of members) represented.add(productId);
  for (const products of scope.contentDefinitions.values()) for (const p of products) represented.add(p.productId);
  // Source scope omits master shells whose children are all groups, including omitted group exports.
  const storefrontIds = new Set(
    catalogs
      .filter((catalog) => catalog.catalogId === site?.catalogId)
      .flatMap((catalog) => [
        ...catalog.products.map((product) => product.productId),
        ...catalog.assignments.map(([id]) => id),
      ]),
  );
  for (const catalog of catalogs) {
    for (const product of catalog.products) {
      if (scope.offline.has(product.productId) || product.variationGroups.length === 0) continue;
      const siteConnected =
        !site ||
        !site.catalogId ||
        storefrontIds.has(product.productId) ||
        product.variationGroups.some((id) => storefrontIds.has(id));
      if (siteConnected) represented.add(product.productId);
    }
  }

  // Variation groups with no base products
  for (const groupId of allGroupIds) {
    if (!represented.has(groupId) || referencedGroupIds.has(groupId)) continue;
    for (const gaps of allGaps)
      gaps.push(
        `Supply the base product that references variation group ${repr(groupId)}, including its variation attribute definitions.`,
      );
  }

  const baseProductIds = [
    ...new Set(
      catalogs.flatMap((catalog) =>
        catalog.products
          .filter(
            (p) =>
              represented.has(p.productId) &&
              !allGroupIds.has(p.productId) &&
              (p.variants.length > 0 || p.variationGroups.length > 0 || p.variationAttributes.length > 0),
          )
          .map((p) => p.productId),
      ),
    ),
  ].sort(compareStrings);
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

  for (const baseProductId of baseProductIds) {
    if (ambiguousScope.length > 0) continue;
    const baseProducts = definitionsOf(baseProductId);
    const declarations = baseProducts.filter((p) => p.variationAttributes.length > 0);
    const groups = new Set(baseProducts.flatMap((p) => p.variationGroups));
    const familyValueGaps = groups.size > 0 ? valueGaps : valueGaps.filter((gaps) => gaps !== groupMismatchGaps);
    const familyGaps = [definitionGaps, ...familyValueGaps];
    const familyComparisonGaps = groups.size > 0 ? comparisonGaps : [valueInvalidGaps, combinationDuplicateGaps];

    const variants = new Set(baseProducts.flatMap((p) => p.variants));
    for (const groupId of groups)
      for (const group of definitionsOf(groupId)) for (const v of group.variants) variants.add(v);

    const ambiguityGaps: string[] = [];

    const repeatedBaseCatalogIds = [...new Set(baseProducts.filter(repeated).map((p) => p.catalogId))].sort(
      compareStrings,
    );
    for (const catalogId of repeatedBaseCatalogIds) {
      ambiguityGaps.push(
        `Base product ${repr(baseProductId)} appears more than once in supplied catalog ${repr(catalogId)}. Supply one matching export snapshot with one record per product ID in each catalog.`,
      );
    }

    for (const groupId of [...groups].sort(compareStrings)) {
      const groupProducts = definitionsOf(groupId);
      const repeatedGroupCatalogIds = [...new Set(groupProducts.filter(repeated).map((p) => p.catalogId))].sort(
        compareStrings,
      );

      for (const catalogId of repeatedGroupCatalogIds) {
        ambiguityGaps.push(
          `Variation group ${repr(groupId)} appears more than once in supplied catalog ${repr(catalogId)}. Supply one matching export snapshot with one record per product ID in each catalog.`,
        );
      }

      if (relationshipScopeGap(groupProducts).length > 0) {
        ambiguityGaps.push(
          `Supplied records for variation group ${repr(groupId)} list different product relationships. Export matching files with consistent relationships.`,
        );
      }
    }

    const metadataSignatures = new Set(
      declarations.map((p) => [...p.variationAttributes.map(signature)].sort(compareStrings).join('\u0000')),
    );
    if (metadataSignatures.size > 1) {
      ambiguityGaps.push(
        `Supplied records for base product ${repr(baseProductId)} contain different variation attribute definitions. Export matching files with consistent definitions.`,
      );
    }

    if (relationshipScopeGap(baseProducts).length > 0) {
      ambiguityGaps.push(
        `Supplied records for base product ${repr(baseProductId)} list different product relationships. Export matching files with consistent relationships.`,
      );
    }

    if (ambiguityGaps.length > 0) {
      for (const gaps of [definitionMissingGaps, ...familyGaps]) {
        gaps.push(...ambiguityGaps);
      }
      continue;
    }

    const presenceContext = {catalogId: baseProducts[0].catalogId, siteId};
    definitionMissingMetrics.inspect(baseProductId, presenceContext);
    if (declarations.length === 0) {
      definitionMissingFindings.push(
        `${baseProductId}: variants or variation groups are declared without variation attribute definitions in the supplied exports`,
      );
      definitionMissingMetrics.flag(baseProductId, {...presenceContext, source: baseProducts[0].source});
      excludedFamilies.push(baseProductId);
      if (groups.size > 0) excludedGroupFamilies.push(baseProductId);
      continue;
    }

    const resolved = declarations.map((p) => resolveDimensions(p, catalogs));
    const resolvedFindings = resolved.flatMap((r) => r.findings);
    const resolvedGaps = resolved.flatMap((r) => r.gaps);
    const dimensionSets = new Set(
      resolved.map((r) => [...new Set(r.dimensions.map(dimensionKey))].sort(compareStrings).join('\u0000')),
    );
    if (dimensionSets.size > 1) {
      for (const gaps of familyGaps) {
        gaps.push(
          `Supplied catalogs disagree on the variation attributes or allowed values for base product ${repr(baseProductId)}. Export matching files with consistent definitions.`,
        );
      }
      definitionGaps.push(...resolvedGaps);
      continue;
    }

    const dimensions = resolved[0].dimensions;
    const familyContext = {catalogId: declarations[0].catalogId, siteId};
    const valueCheckGaps: string[] = [];

    if (resolvedGaps.length === 0) definitionMetrics.inspect(baseProductId, familyContext);

    if (resolvedFindings.length > 0) definitionMetrics.flag(baseProductId, familyContext);

    definitionFindings.push(...resolvedFindings);
    definitionGaps.push(...resolvedGaps);

    if (resolvedFindings.length > 0) {
      valueCheckGaps.push(
        `Variant and group values cannot be checked because the variation attribute definitions for base product ${repr(baseProductId)} contain errors.`,
      );
    }

    if (resolvedGaps.length > 0) {
      valueCheckGaps.push(
        `Variant and group values cannot be checked because information needed to interpret the variation attribute definitions for base product ${repr(baseProductId)} is missing or conflicting.`,
      );
    }

    if (dimensions.length === 0 && valueCheckGaps.length === 0) {
      valueCheckGaps.push(
        `Variant and group values cannot be checked because no usable variation attributes could be determined for base product ${repr(baseProductId)}.`,
      );
    }

    if (valueCheckGaps.length > 0) {
      for (const gaps of familyValueGaps) {
        gaps.push(...valueCheckGaps);
      }
      continue;
    }

    const selected = new Map<string, Map<string, string>>();
    const attributeIds = dimensions.map((dimension) => dimension.attributeId);
    let baseVariationValues: Map<string, VariationValue> | undefined;
    for (const childId of [...new Set([...variants, ...groups])].sort(compareStrings)) {
      if (scope.offline.has(childId)) continue;

      const isGroup = groups.has(childId);
      const children = definitionsOf(childId);
      const repeatedCatalogIds = [...new Set(children.filter(repeated).map((p) => p.catalogId))].sort(compareStrings);

      if (children.length === 0) {
        for (const gaps of familyValueGaps) {
          gaps.push(
            `Referenced product ${repr(childId)} is missing from the supplied exports. Supply an export that includes this product.`,
          );
        }
        continue;
      }

      if (repeatedCatalogIds.length > 0) {
        for (const catalogId of repeatedCatalogIds) {
          for (const gaps of familyValueGaps) {
            gaps.push(
              `Referenced product ${repr(childId)} appears more than once in supplied catalog ${repr(catalogId)}. Supply one matching export snapshot with one record per product ID in each catalog.`,
            );
          }
        }
        continue;
      }

      const childValues = new Map<string, string>();
      const variationValues = resolveVariationValues(children, attributeIds, siteId);
      selected.set(childId, childValues);
      const child = children[0];
      for (const dimension of dimensions) {
        let variationValueResult = variationValues.get(dimension.attributeId)!;
        if (variationValueResult.state === 'missing' && !isGroup) {
          // Native Variant.custom falls back to the base product. An absent own value is not proof that the
          // effective value is absent when the supplied base defines it.
          baseVariationValues ??= resolveVariationValues(baseProducts, attributeIds, siteId);
          variationValueResult = baseVariationValues.get(dimension.attributeId)!;
        }

        if (variationValueResult.state === 'unknown') {
          for (const gaps of familyValueGaps) {
            gaps.push(
              `The value of variation attribute ${repr(dimension.variationId)} for product ${repr(childId)} cannot be determined from the supplied records. Supply matching exports with a single consistent value for the selected site.`,
            );
          }
          continue;
        }

        if (variationValueResult.state === 'missing') {
          if (!isGroup) {
            valueMissingFindings.push(
              `${baseProductId}/${childId}: ${dimension.variationId} is absent from the supplied exports, even after checking the base product for a fallback value.`,
            );
            valueMissingMetrics.flag(baseProductId, {
              catalogId: child.catalogId,
              siteId,
              attributeId: dimension.attributeId,
              productId: childId,
              source: child.source,
            });
            valueInvalidGaps.push(
              `Variant ${repr(childId)} cannot be checked for invalid variation values because variation attribute ${repr(dimension.variationId)} is missing from the supplied exports, even after checking the base product for a fallback value.`,
            );
            combinationDuplicateGaps.push(
              `Variant ${repr(childId)} cannot be checked for duplicate variation combinations because a variation attribute value is missing from the supplied exports, even after checking the base product for a fallback value.`,
            );
          }
          continue; // A group intentionally specifies only a subset.
        }

        const value = variationValueResult.value;
        childValues.set(dimension.attributeId, value);
        if (!isGroup) {
          valueMissingMetrics.inspect(baseProductId, {
            catalogId: child.catalogId,
            siteId,
            attributeId: dimension.attributeId,
          });
        }
        if (dimension.allowed === null) {
          valueInvalidGaps.push(
            `Values for variation attribute ${repr(dimension.variationId)} cannot be validated because the supplied exports do not list allowed values for base product ${repr(baseProductId)}.`,
          );
        } else if (!dimension.allowed.has(value)) {
          if ([...dimension.allowed].some((allowed) => possiblySameInteger(value, allowed))) {
            for (const gaps of familyComparisonGaps) {
              gaps.push(`Confirmed string/integer comparison semantics for dimension ${repr(dimension.variationId)}`);
            }
            childValues.delete(dimension.attributeId);
          } else {
            valueInvalidFindings.push(
              `${baseProductId}/${childId}: ${dimension.variationId}=${repr(value)} is outside the explicit allowed values in the supplied exports`,
            );
            valueInvalidMetrics.flag(baseProductId, {
              catalogId: child.catalogId,
              siteId,
              attributeId: dimension.attributeId,
              productId: childId,
              source: child.source,
            });
          }
        }
        if (dimension.allowed !== null && childValues.has(dimension.attributeId)) {
          valueInvalidMetrics.inspect(baseProductId, {
            catalogId: child.catalogId,
            siteId,
            attributeId: dimension.attributeId,
          });
        }
      }
    }
    const combinations = new Map<string, {combination: string[]; ids: string[]}>();
    for (const variantId of [...[...variants].filter((v) => !scope.offline.has(v))].sort(compareStrings)) {
      const values = selected.get(variantId) ?? new Map<string, string>();
      if (dimensions.every((dimension) => values.has(dimension.attributeId))) {
        const combination = dimensions.map((dimension) => values.get(dimension.attributeId)!);
        const key = JSON.stringify(combination);
        if (!combinations.has(key)) combinations.set(key, {combination, ids: []});
        combinations.get(key)!.ids.push(variantId);
      }
    }
    if ([...combinations.values()].reduce((total, entry) => total + entry.ids.length, 0) > 1) {
      combinationDuplicateMetrics.inspect(baseProductId, familyContext);
    }
    for (const {combination, ids} of combinations.values()) {
      if (ids.length <= 1) continue;
      for (const variantId of ids) {
        const product = definitionsOf(variantId)[0];
        combinationDuplicateMetrics.flag(baseProductId, {
          siteId,
          productId: variantId,
          catalogId: product.catalogId,
          source: product.source,
        });
      }
      combinationDuplicateFindings.push(
        `${baseProductId}: supplied variants ${ids.join(', ')} share ` +
          dimensions.map((dimension, index) => `${dimension.variationId}=${repr(combination[index])}`).join(', '),
      );
    }
    for (const groupId of [...[...groups].filter((g) => !scope.offline.has(g))].sort(compareStrings)) {
      const groupValues = selected.get(groupId) ?? new Map<string, string>();
      const members = new Set(definitionsOf(groupId).flatMap((p) => p.variants));
      for (const variantId of [...[...members].filter((m) => !scope.offline.has(m))].sort(compareStrings)) {
        const memberValues = selected.get(variantId) ?? new Map<string, string>();
        for (const [attribute, restricted] of groupValues) {
          const memberValue = memberValues.get(attribute);
          if (memberValue === undefined) {
            groupMismatchGaps.push(
              `Variant ${repr(variantId)} cannot be compared with variation group ${repr(groupId)} because its value for attribute ${repr(attribute)} could not be determined from the supplied exports.`,
            );
            continue;
          }

          if (memberValue !== restricted && possiblySameInteger(memberValue, restricted)) {
            groupMismatchGaps.push(
              `Variant ${repr(variantId)} and variation group ${repr(groupId)} have different text values for attribute ${repr(attribute)} that represent the same integer. Confirm whether this attribute should be compared as text or as an integer.`,
            );
            continue;
          }

          const product = definitionsOf(variantId)[0];
          groupMismatchMetrics.inspect(baseProductId, {catalogId: product.catalogId, siteId, attributeId: attribute});
          if (memberValue !== restricted) {
            groupMismatchFindings.push(
              `${baseProductId}/${groupId}: supplied linked variant ${variantId} has ${attribute}=${repr(memberValue)}, group requires ${repr(restricted)}`,
            );
            groupMismatchMetrics.flag(baseProductId, {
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
    createResult(
      VARIATION_ATTRIBUTE_MISSING,
      definitionMissingFindings,
      definitionMissingGaps,
      definitionMissingMetrics,
      {scopeNotes},
    ),
    createResult(VARIATION_DEFINITION_INVALID, definitionFindings, definitionGaps, definitionMetrics, {
      scopeNotes,
      excludedFamilies,
    }),
    createResult(VARIATION_VALUE_MISSING, valueMissingFindings, valueMissingGaps, valueMissingMetrics, {
      scopeNotes,
      excludedFamilies,
    }),
    createResult(VARIATION_VALUE_INVALID, valueInvalidFindings, valueInvalidGaps, valueInvalidMetrics, {
      scopeNotes,
      excludedFamilies,
    }),
    createResult(
      VARIATION_COMBINATION_DUPLICATE,
      combinationDuplicateFindings,
      combinationDuplicateGaps,
      combinationDuplicateMetrics,
      {findingStatus: 'review', scopeNotes, excludedFamilies},
    ),
    createResult(VARIATION_GROUP_MISMATCH, groupMismatchFindings, groupMismatchGaps, groupMismatchMetrics, {
      scopeNotes,
      excludedFamilies: excludedGroupFamilies,
    }).with(
      groupMismatchMetrics.assessed.size === 0 && groupMismatchGaps.length === 0 && allGroupIds.size === 0
        ? {description: 'No variation groups were represented in the supplied exports.'}
        : {},
    ),
  ];
}
