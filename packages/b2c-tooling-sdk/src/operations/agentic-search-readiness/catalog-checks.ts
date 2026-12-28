/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Deterministic, offline observations over native source catalogs.
 *
 * These checks inspect supplied source definitions. They do not impersonate the
 * Business Manager exporter or certify effective storefront or search behavior.
 *
 * @internal
 */
import {hasConflictingValues, selectCustomAttributesBySite} from './attribute-values.js';
import {
  CATEGORY_DUPLICATE,
  CATEGORY_PRODUCT_UNKNOWN,
  CATEGORY_MISSING_UNKNOWN,
  CATEGORY_UNKNOWN,
  CONTENT_LONG_DESCRIPTION_COVERAGE,
  CONTENT_MEDIA_ONLY,
  PRODUCT_NAME_MISSING,
  CONTENT_PLACEHOLDER,
  DESCRIPTION_EQUALS_NAME,
  CONTENT_SHORT_DESCRIPTION_COVERAGE,
  FLAG_ONLINE_INVALID_BOOL,
  FLAG_SEARCHABLE_INVALID_BOOL,
  ID_CONTROL_CHAR,
  ID_DUPLICATE,
  ID_EMOJI,
  MISSING_ID,
  ID_WHITESPACE,
  ID_NON_ASCII,
  INVALID_ID_FORMAT,
  IMAGE_MISSING_EXTENSION,
  IMAGE_PATH_INVALID,
  MISSING_IMAGE_URL,
  LINK_COMPONENT_MISSING,
  VARIATION_GRAPH_CYCLE,
  LINK_DUPLICATE_REFERENCE,
  LINK_SELF_REFERENCE,
  VARIANT_DEFINITION_MISSING,
  SORT_ATTR_MISSING,
} from './check-definitions.js';
import {getOrCreate, isSpace, repr, sorted, sortedStrings, strip, tupleKey, unique} from './compat.js';
import {DESCRIPTION_FIELDS, descriptionContent, isPlaceholder} from './content-text.js';
import {
  CheckResult,
  scopeSite,
  type Catalog,
  type CheckDefinition,
  type CheckStatus,
  type Dataset,
  type Finding,
  type Product,
  type SearchDefinition,
} from './model.js';
import {ScopeMetrics, type ScopeContext, type ScopeEntity} from './scope-metrics.js';
import {SortingConfiguration, dynamicContext} from './search-config-resolver.js';
import {
  buildSourceScope,
  conflictingFields,
  fieldValues as localized,
  productRelationships as refs,
  relationshipScopeGap as graphScopeGap,
  sourceScopeContentIds,
  type SourceScope,
} from './source-scope.js';
import {unicodeName} from './unicode-names.js';
import {urlSplit} from './url-split.js';

/** Observation modes that review explicit description values without inferring content policy. */
export function sourceDescriptionObservationMode(dataset: Dataset): boolean {
  return dataset.catalogs.length > 0;
}

function findingsFor(examples: string[]): Finding[] {
  return examples.length > 0 ? [{examples: examples.slice(0, 10), count: examples.length}] : [];
}

function label(product: Product): string {
  return `${product.catalogId || '(catalog without ID)'}/${product.productId || '(empty ID)'}`;
}

/** Review present cells only; never resolve inherited or required content. */
function sourceDescriptionObservations(catalogs: Catalog[]): CheckResult[] {
  const repeatedExamples = new Set<string>();
  const placeholderExamples = new Set<string>();
  const mediaExamples = new Set<string>();
  const repeatedGaps = new Set<string>();
  const placeholderGaps = new Set<string>();
  const mediaGaps = new Set<string>();
  let repeatedApplicable = 0;
  let placeholderApplicable = 0;
  let mediaApplicable = 0;
  const basis =
    'Unique supplied product IDs with an unambiguous explicit description inspected; no inheritance, required-content or live-site claim.';
  const repeatedMetrics = new ScopeMetrics({basis});
  const placeholderMetrics = new ScopeMetrics({basis});
  const mediaMetrics = new ScopeMetrics({basis});
  for (const catalog of catalogs) {
    for (const product of catalog.products) {
      for (const field of sortedStrings(DESCRIPTION_FIELDS)) {
        for (const [loc, values] of localized(product, field)) {
          const itemLabel = `${label(product)}: ${field}, ${loc} (source ${product.source})`;
          if (product.contentConflicts.includes(`${field}:${loc}`)) {
            const note = `Resolve conflicting explicit description values for ${itemLabel}`;
            repeatedGaps.add(note);
            placeholderGaps.add(note);
            mediaGaps.add(note);
            continue;
          }
          const raw = values.filter((value) => strip(value));
          if (raw.length === 0) continue;
          const observed = raw.map((value) => descriptionContent(value));
          const context: ScopeContext = {
            catalogId: catalog.catalogId,
            locale: loc,
            attributeId: field,
            source: product.source,
          };

          placeholderMetrics.inspect(product.productId, context);
          placeholderApplicable++;
          if (observed.every((item) => isPlaceholder(item.text))) {
            placeholderExamples.add(itemLabel);
            placeholderMetrics.flag(product.productId, context);
          }

          mediaMetrics.inspect(product.productId, context);
          mediaApplicable++;
          if (observed.every((item) => !item.text && item.hasMedia)) {
            mediaExamples.add(itemLabel);
            mediaMetrics.flag(product.productId, context);
          }

          if (product.contentConflicts.includes(`display-name:${loc}`)) {
            repeatedGaps.add(`Resolve conflicting explicit product names for ${itemLabel}`);
            continue;
          }
          const name = strip(product.names.get(loc) ?? '');
          const text = new Set(observed.filter((item) => item.text).map((item) => item.text));
          if (name && text.size > 0) {
            repeatedMetrics.inspect(product.productId, context);
            repeatedApplicable++;
            if (text.size === 1 && text.has(name) && observed.every((item) => item.text)) {
              repeatedExamples.add(itemLabel);
              repeatedMetrics.flag(product.productId, context);
            }
          }
        }
      }
    }
  }
  const reviews: Array<[CheckDefinition, Set<string>, Set<string>, number, ScopeMetrics]> = [
    [DESCRIPTION_EQUALS_NAME, repeatedExamples, repeatedGaps, repeatedApplicable, repeatedMetrics],
    [CONTENT_PLACEHOLDER, placeholderExamples, placeholderGaps, placeholderApplicable, placeholderMetrics],
    [CONTENT_MEDIA_ONLY, mediaExamples, mediaGaps, mediaApplicable, mediaMetrics],
  ];
  return reviews.map(([definition, exampleSet, gapSet, count, metrics]) => {
    const examples = sortedStrings(exampleSet);
    const missingInputs = sortedStrings(gapSet);
    const status: CheckStatus =
      examples.length > 0
        ? 'review'
        : missingInputs.length > 0
          ? 'not_assessed'
          : count > 0
            ? 'passed'
            : 'not_applicable';
    const description =
      examples.length > 0
        ? definition.description
        : count > 0
          ? 'No matching pattern found in the inspected explicit description values.'
          : 'No applicable unambiguous explicit description values were available.';
    return new CheckResult({
      definition,
      status,
      description,
      findings: findingsFor(examples),
      missingInputs,
      affectedScope: metrics.summary(examples.length, {scopeNotes: missingInputs}),
      affectedEntities: examples.length > 0 ? metrics.entities() : [],
    });
  });
}

/** Turns a result into "not assessed" when something upstream blocks the whole check. */
function blockResult(check: CheckResult, blocking: string[]): CheckResult {
  if (blocking.length === 0) return check;
  const missingInputs = sortedStrings(new Set([...check.missingInputs, ...blocking]));
  return check.with({
    status: 'not_assessed',
    description: `Not assessed: ${missingInputs.join('; ')}`,
    findings: [],
    missingInputs,
    affectedEntities: [],
  });
}

interface ResultOptions {
  missingInputs?: string[];
  applicable?: boolean;
  metrics?: ScopeMetrics;
  blocking?: string[];
}

function createResult(
  definition: CheckDefinition,
  exampleValues: Iterable<string>,
  options: ResultOptions = {},
): CheckResult {
  const {applicable = true, metrics, blocking = []} = options;
  const name = definition.title;
  let examples = sortedStrings(new Set(exampleValues));
  const missingInputs = unique(options.missingInputs ?? []);
  let status: CheckStatus = examples.length > 0 ? 'failed' : 'passed';
  if (!applicable) {
    status = 'not_applicable';
    examples = [];
  } else if (missingInputs.length > 0) {
    status = 'not_assessed';
    examples = [];
  }
  const description = {
    passed: `No issue found by this check in the assessed source scope: ${name}.`,
    failed: definition.description,
    not_assessed: `Not assessed: ${missingInputs.join('; ')}`,
    not_applicable: 'No applicable source records or requirement.',
    review: '',
  }[status];
  const check = new CheckResult({
    definition,
    status,
    description,
    findings: findingsFor(examples),
    missingInputs,
    affectedScope: metrics ? metrics.summary(examples.length, {scopeNotes: missingInputs}) : null,
    affectedEntities: metrics && status === 'failed' ? metrics.entities() : [],
  });
  return blockResult(check, blocking);
}

/** A source definition is not a distinct shopper-visible product family. */
function definitionMetrics(products: Product[], affected: Iterable<Product>, attributeId = ''): ScopeMetrics {
  const metrics = new ScopeMetrics({
    unit: 'source_product_definitions',
    basis:
      'Supplied source product definitions with an applicable field inspected; repeated definitions remain separate source records, not distinct storefront products.',
  });
  const identities = new Map<Product, ScopeEntity>();
  products.forEach((product, index) => identities.set(product, [product.source, index]));
  for (const product of products) {
    metrics.inspect(identities.get(product)!, {catalogId: product.catalogId, attributeId});
  }
  for (const product of affected) {
    metrics.flag(identities.get(product)!, {
      catalogId: product.catalogId,
      attributeId,
      productId: product.productId,
      source: product.source,
    });
  }
  return metrics;
}

const EMOJI_CODE_POINTS = new Set([
  0x231a, 0x231b, 0x23f0, 0x23f3, 0x2614, 0x2615, 0x2648, 0x2649, 0x264a, 0x264b, 0x264c, 0x264d, 0x264e, 0x264f,
  0x2650, 0x2651, 0x2652, 0x2653, 0x267f, 0x2693, 0x26a1, 0x26bd, 0x26be, 0x26c4, 0x26c5, 0x26ce, 0x26d4, 0x26ea,
  0x26f2, 0x26f3, 0x26f5, 0x26fa, 0x26fd, 0x2705, 0x2728, 0x274c, 0x274e, 0x2753, 0x2754, 0x2755, 0x2757, 0x27b0,
  0x27bf, 0x1f004, 0x1f0cf,
]);

/** Conservative pictographic bands, not every Unicode symbol or arrow. */
function isEmojiCharacter(character: string): boolean {
  const code = character.codePointAt(0)!;
  return (
    (code >= 0x1f300 && code <= 0x1f6ff) ||
    (code >= 0x1f900 && code <= 0x1faff) ||
    (code >= 0x1f1e6 && code <= 0x1f1ff) ||
    EMOJI_CODE_POINTS.has(code)
  );
}

function isControlCharacter(character: string): boolean {
  const code = character.codePointAt(0)!;
  return (
    (code < 0x20 && character !== '\t' && character !== '\n' && character !== '\r') || (code >= 0x7f && code <= 0x9f)
  );
}

const WHITESPACE_LABELS: Record<string, string> = {
  ' ': 'regular spaces',
  '\t': 'tabs',
  '\n': 'line feeds',
  '\r': 'carriage returns',
};

function identifierCompatibilityChecks(products: Product[]): CheckResult[] {
  const rules: Array<[CheckDefinition, CheckStatus]> = [
    [ID_WHITESPACE, 'review'],
    [ID_EMOJI, 'failed'],
    [ID_CONTROL_CHAR, 'failed'],
    [ID_NON_ASCII, 'review'],
  ];
  const basis =
    'Unique nonempty product IDs inspected in the supplied catalog definitions; references are not definitions and repeated IDs are counted once. This is a source compatibility check, not a measured downstream join.';
  const metrics = new Map(rules.map(([definition]) => [definition.errorCode, new ScopeMetrics({basis})]));
  const examplesByErrorCode = new Map(rules.map(([definition]) => [definition.errorCode, new Set<string>()]));
  const occurrences = new Map<string, number>();
  for (const product of products) {
    const raw = product.productId;
    if (!strip(raw)) continue;
    const characters = [...raw];
    const emoji = new Set(characters.filter((c) => isEmojiCharacter(c)));
    const controls = new Set(characters.filter((c) => isControlCharacter(c)));
    const joiners = emoji.size > 0 ? '\u200d\ufe0e\ufe0f' : '';
    const found = new Map<string, Set<string>>([
      ['id_whitespace', new Set([...strip(raw)].filter((c) => ' \t\n\r'.includes(c)))],
      ['id_emoji', emoji],
      ['id_control_char', controls],
      [
        'id_non_ascii',
        new Set(
          characters.filter(
            (c) => c.codePointAt(0)! > 0x7f && !emoji.has(c) && !controls.has(c) && !(joiners && joiners.includes(c)),
          ),
        ),
      ],
    ]);
    const context: ScopeContext = {
      catalogId: product.catalogId,
      productId: raw,
      attributeId: 'product-id',
      source: product.source,
    };
    for (const [key, values] of found) {
      metrics.get(key)!.inspect(raw, context);
      if (values.size === 0) continue;
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
      let description: string;
      if (key === 'id_whitespace') {
        description = `contains ${sortedStrings(values)
          .map((c) => WHITESPACE_LABELS[c])
          .join(', ')}`;
      } else {
        const fallback = key === 'id_control_char' ? 'control character' : 'unnamed character';
        description = sortedStrings(values)
          .map((c) => {
            const code = c.codePointAt(0)!;
            return `${unicodeName(code) ?? fallback} (U+${code.toString(16).toUpperCase().padStart(4, '0')})`;
          })
          .join(', ');
      }
      examplesByErrorCode.get(key)!.add(`${label(product)}: raw ID=${repr(raw)}; ${description}`);
      metrics.get(key)!.flag(raw, context);
    }
  }
  return rules.map(([definition, findingState]) => {
    const key = definition.errorCode;
    const examples = sortedStrings(examplesByErrorCode.get(key)!);
    const state: CheckStatus =
      examples.length > 0 ? findingState : metrics.get(key)!.assessed.size > 0 ? 'passed' : 'not_applicable';
    const description =
      state === 'failed' || state === 'review'
        ? definition.description
        : 'No matching identifier pattern found in the inspected source IDs.';
    return new CheckResult({
      definition,
      status: state,
      description,
      findings: findingsFor(examples),
      affectedScope: metrics.get(key)!.summary(occurrences.get(key) ?? 0),
      affectedEntities: examples.length > 0 ? metrics.get(key)!.entities() : [],
    });
  });
}

/** Collects source values from a product and its variation ancestors only. */
export function ancestorValues(
  product: Product,
  definitionsById: Map<string, Product[]>,
  parents: Map<Product, Product[]>,
  field: string,
): string[] {
  const values: string[] = [];
  const visited = new Set<Product>();
  const pending = [...(definitionsById.get(product.productId) ?? [])];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const localizedValues of localized(current, field).values()) values.push(...localizedValues);
    pending.push(...(parents.get(current) ?? []));
  }
  return values;
}

/** Closed reference paths and their product IDs. Iterative, so long chains cannot overflow the stack. */
function cycles(products: Product[]): {chains: string[]; members: Set<string>} {
  const graph = new Map<string, Set<string>>();
  for (const product of products) {
    const edges = getOrCreate(graph, product.productId, () => new Set());
    for (const [, target] of refs(product)) if (target !== product.productId) edges.add(target);
  }
  const VISITING = 1;
  const VISITED = 2;
  const visitState = new Map<string, number>();
  const members = new Set<string>();
  const chains: string[] = [];
  for (const start of sortedStrings(graph.keys())) {
    if (visitState.get(start)) continue;
    const stack: Array<{node: string; edges: string[]; next: number}> = [
      {node: start, edges: sortedStrings(graph.get(start)!), next: 0},
    ];
    visitState.set(start, VISITING);
    const path = [start];
    const positions = new Map<string, number>([[start, 0]]);
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      if (top.next >= top.edges.length) {
        visitState.set(top.node, VISITED);
        stack.pop();
        positions.delete(top.node);
        path.pop();
        continue;
      }
      const target = top.edges[top.next++];
      if (visitState.get(target) === VISITING) {
        const cycle = path.slice(positions.get(target)!);
        for (const member of cycle) members.add(member);
        chains.push([...cycle, target].join(' > '));
      } else if (!visitState.get(target)) {
        visitState.set(target, VISITING);
        positions.set(target, path.length);
        path.push(target);
        stack.push({node: target, edges: sortedStrings(graph.get(target) ?? []), next: 0});
      }
    }
  }
  return {chains: sortedStrings(chains), members};
}

/** Inspects selected source definitions for explicit or inherited content. */
export function checkContentField(
  sourceScope: SourceScope,
  definition: CheckDefinition,
  field: string,
  options: {siteId: string; missingInputs: string[]; blocking: string[]; applicable: boolean},
): CheckResult {
  const {siteId} = options;
  const products = sourceScope.products;
  const contentIds = sourceScopeContentIds(sourceScope);
  const definitionsById = new Map<string, Product[]>();
  for (const product of products) getOrCreate(definitionsById, product.productId, () => []).push(product);
  const parents = new Map<Product, Product[]>();
  for (const product of products) {
    for (const childId of [...product.variants, ...product.variationGroups]) {
      for (const child of definitionsById.get(childId) ?? []) getOrCreate(parents, child, () => []).push(product);
    }
  }
  const metrics = new ScopeMetrics({
    unit: 'source_product_definitions',
    basis: `Selected source product definitions inspected individually; an explicit ${field} on a reachable variation-group or base ancestor satisfies a child definition. This is not a deployed storefront inheritance result.`,
  });
  const blank: Array<[ScopeEntity, Product]> = [];
  products.forEach((product, index) => {
    if (!contentIds.has(product.productId) || sourceScope.offline.has(product.productId)) return;
    const identity: ScopeEntity = [product.source, product.catalogId, index];
    metrics.inspect(identity, {
      siteId,
      productId: product.productId,
      catalogId: product.catalogId,
      attributeId: field,
      source: product.source,
    });
    const values = ancestorValues(product, definitionsById, parents, field);
    if (!values.some((value) => strip(value))) blank.push([identity, product]);
  });
  for (const [identity, product] of blank) {
    metrics.flag(identity, {
      siteId,
      productId: product.productId,
      catalogId: product.catalogId,
      attributeId: field,
      source: product.source,
    });
  }
  return createResult(
    definition,
    blank.map(([, product]) => product.productId),
    {missingInputs: options.missingInputs, blocking: options.blocking, applicable: options.applicable, metrics},
  );
}

function text(definition: SearchDefinition, key: string, fallback = ''): string {
  const value = definition[key];
  return typeof value === 'string' ? value : fallback;
}

/** Reviews source values for direct product and category sorting assignments only. */
function checkSortValues(dataset: Dataset): CheckResult {
  const sorting = new SortingConfiguration(dataset);
  const selectedIds = dataset.selectedCatalogIds;
  const catalogs = dataset.catalogs.filter(
    (catalog) => selectedIds.length === 0 || selectedIds.includes(catalog.catalogId),
  );
  const categoryIds = new Set(catalogs.flatMap((catalog) => catalog.categoryIds));
  const categoryGaps =
    catalogs.length > 0
      ? []
      : ['Export catalogs in Business Manager to inspect categories and product assignments for sorting.'];
  const gaps = unique([...sorting.gaps, ...categoryGaps]);
  const metrics = new ScopeMetrics({
    basis:
      'Unique supplied product IDs checked for catalog-backed sorting fields in explicitly assigned categories only. Category inheritance, campaigns, keyword search, live eligibility and required-field policy are not established.',
  });
  const examples = new Set<string>();
  const missingPairs = new Set<string>();
  const productsById = new Map<string, Product[]>();
  for (const catalog of catalogs) {
    for (const product of catalog.products) getOrCreate(productsById, product.productId, () => []).push(product);
  }
  const parents = new Map<string, Set<string>>();
  for (const [productId, definitions] of productsById) {
    for (const product of definitions) {
      for (const childId of [...product.variants, ...product.variationGroups]) {
        getOrCreate(parents, childId, () => new Set()).add(productId);
      }
    }
  }
  const allDefinitions = [...productsById.values()].flat();
  const conflicts = conflictingFields(allDefinitions);
  const sortGraphGaps = graphScopeGap(allDefinitions);
  gaps.push(...sortGraphGaps);
  const conflictingGraphIds = new Set(
    [...productsById].filter(([, rows]) => graphScopeGap(rows).length > 0).map(([productId]) => productId),
  );
  const assignedProducts = new Map<string, Set<string>>();
  for (const catalog of catalogs) {
    for (const [productId, categoryId] of catalog.assignments) {
      getOrCreate(assignedProducts, categoryId, () => new Set()).add(productId);
    }
  }
  /** category ID to its (rule ID, rule context) pairs, keyed by tupleKey */
  const assignments = new Map<string, Map<string, [string, string]>>();
  for (const definition of sorting.definitions) {
    if (definition.kind !== 'sorting-rule-assignment') continue;
    if (definition.mode === 'delete') {
      gaps.push('Supply sorting assignment snapshots rather than delete instructions.');
      continue;
    }
    const pair: [string, string] = [text(definition, 'rule_id'), text(definition, 'rule_context', 'site')];
    getOrCreate(assignments, text(definition, 'category_id'), () => new Map()).set(tupleKey(pair), pair);
  }
  if (assignments.size === 0) gaps.push('Missing sorting-rule assignments in the exported site metadata.');
  const assignedRules = new Set([...assignments.values()].flatMap((rules) => [...rules.keys()]));
  const unassignedOptions = new Set<string>();
  const missingCategories = new Set<string>();
  const unsupportedFields = new Set<string>();
  for (const definition of sorting.definitions) {
    if (
      definition.kind === 'sorting-option' &&
      !assignedRules.has(tupleKey([text(definition, 'rule_id'), text(definition, 'rule_context', 'site')]))
    ) {
      unassignedOptions.add(text(definition, 'rule_id'));
    }
  }
  let knownRules = 0;
  let unknownCriteria = false;
  const resolutions = new Map<string, ReturnType<SortingConfiguration['lookup']>>();
  const lookup = (kind: string, objectId: string, context: string) => {
    const key = tupleKey([kind, objectId, context]);
    if (!resolutions.has(key)) resolutions.set(key, sorting.lookup(kind, objectId, context));
    return resolutions.get(key)!;
  };
  const assignmentSnapshots: Array<Map<string, Set<string>>> = [];
  for (const snapshot of sorting.snapshots.get('site') ?? []) {
    const byCategory = new Map<string, Set<string>>();
    for (const definition of snapshot) {
      if (definition.kind === 'sorting-rule-assignment') {
        getOrCreate(byCategory, text(definition, 'category_id'), () => new Set()).add(
          tupleKey([text(definition, 'rule_id'), text(definition, 'rule_context', 'site')]),
        );
      }
    }
    assignmentSnapshots.push(byCategory);
  }
  for (const [categoryId, rules] of sorted(assignments.entries(), ([id]) => id)) {
    if (sorting.gaps.length > 0 || categoryGaps.length > 0) continue;
    const versions = new Set(
      assignmentSnapshots.map((snapshot) => JSON.stringify(sortedStrings(snapshot.get(categoryId) ?? []))),
    );
    if (rules.size !== 1 || versions.size > 1) {
      gaps.push(`Conflicting sorting assignments for category ${repr(categoryId)}.`);
      continue;
    }
    if (!categoryIds.has(categoryId)) {
      missingCategories.add(categoryId);
      continue;
    }
    const [ruleId, context] = [...rules.values()][0];
    const resolved = lookup('sorting-rule', ruleId, context);
    gaps.push(...resolved.gaps);
    if (resolved.state !== 'known') continue;
    const rule = resolved.value!;
    const instructions = rule.instructions;
    if (!instructions || instructions.length === 0) {
      gaps.push(`Supply sorting instructions for rule ${repr(ruleId)}.`);
      continue;
    }
    knownRules++;
    const fields: Array<[string, string]> = [];
    for (const instruction of instructions) {
      const kind = instruction.kind;
      if (kind === 'attribute') {
        fields.push([instruction.attribute_path ?? '', '']);
      } else if (kind === 'dynamic-attribute') {
        const dynamicId = instruction.dynamic_attribute_id ?? '';
        const dynamicScope = dynamicContext(rule, instruction);
        if (context === 'global' && dynamicScope === 'site') {
          gaps.push(`Global rule ${repr(ruleId)} cannot use site dynamic attribute ${repr(dynamicId)}.`);
          unknownCriteria = true;
          continue;
        }
        const dynamic = lookup('dynamic-attribute', dynamicId, dynamicScope);
        gaps.push(...dynamic.gaps);
        const weightedAttributes = dynamic.value?.weighted_attributes;
        if (dynamic.state !== 'known' || !weightedAttributes || weightedAttributes.length === 0) {
          gaps.push(`Supply weighted attributes for dynamic attribute ${repr(dynamicId)}.`);
          unknownCriteria = true;
          continue;
        }
        for (const weighted of weightedAttributes) {
          const defaultValue = weighted.default_value ?? '';
          fields.push([
            weighted.attribute_path ?? '',
            `dynamic attribute=${repr(dynamicId)}, default=${repr(defaultValue || '(not exported)')}`,
          ]);
        }
      } else if (['price', 'unit-price', 'availability-status', 'predictive-sort'].includes(kind)) {
        gaps.push(`Sorting criterion ${repr(kind)} is outside catalog product-value coverage.`);
      } else if (!['category-position', 'text-relevance', 'explicit-sortings'].includes(kind)) {
        gaps.push(`Unsupported sorting instruction ${repr(kind)} in rule ${repr(ruleId)}.`);
        unknownCriteria = true;
      }
    }
    for (const [path, fallback] of fields) {
      const custom = path.startsWith('product.custom.');
      const field = custom ? path.slice('product.custom.'.length) : path === 'product.name' ? 'display-name' : '';
      if (!field) {
        unsupportedFields.add(path);
        unknownCriteria = true;
        continue;
      }
      const assigned = assignedProducts.get(categoryId) ?? new Set<string>();
      if (assigned.size === 0) {
        gaps.push(
          `No explicit product assignments supplied for category ${repr(categoryId)} and rule ${repr(ruleId)}.`,
        );
      }
      for (const productId of sortedStrings(assigned)) {
        if (!productsById.has(productId)) {
          gaps.push(`Supply product definition ${repr(productId)} assigned to category ${repr(categoryId)}.`);
          continue;
        }
        let pending = new Set([productId]);
        const visited = new Set<string>();
        let values: string[] = [];
        let uncertain = false;
        while (pending.size > 0) {
          const level = new Set([...pending].filter((id) => !visited.has(id)));
          if (level.size === 0) {
            gaps.push(`Cyclic sorting-field ancestry for product ${repr(productId)}, field ${repr(path)}.`);
            uncertain = true;
            break;
          }
          for (const id of level) visited.add(id);
          values = [];
          let conflicting = false;
          for (const current of level) {
            const definitions = productsById.get(current) ?? [];
            let localizedValues: Array<[string, string[]]>;
            if (custom) {
              const records = definitions.flatMap((product) =>
                product.customAttributeRecords.filter((record) => record.attributeId === field),
              );
              const {selected, unknownSite} = selectCustomAttributesBySite(records, sorting.siteId);
              conflicting ||= hasConflictingValues(selected);
              if (!definitions.some((product) => product.customAttributeRecords.length > 0)) {
                const explicit = new Map<string, Set<string>>();
                for (const product of definitions) {
                  for (const [loc, localizedList] of product.customAttributes.get(field) ?? []) {
                    getOrCreate(explicit, loc, () => new Set()).add(
                      tupleKey(sortedStrings(localizedList.map((value) => strip(value)))),
                    );
                  }
                }
                conflicting ||= [...explicit.values()].some((choices) => choices.size > 1);
              }
              localizedValues = unknownSite ? [] : selected.map((attr) => [attr.locale, attr.values]);
            } else {
              conflicting ||= conflicts.get(current)?.has(field) ?? false;
              localizedValues = definitions.flatMap((product) => [...localized(product, field)]);
            }
            for (const [, list] of localizedValues) values.push(...list);
          }
          if (conflicting) {
            gaps.push(`Conflicting source values for product ${repr(productId)}, field ${repr(path)}.`);
            uncertain = true;
            break;
          }
          if (values.length > 0) {
            if (level.size > 1) {
              gaps.push(`Ambiguous sorting-field ancestors for product ${repr(productId)}, field ${repr(path)}.`);
              uncertain = true;
            }
            break;
          }
          if ([...level].some((id) => conflictingGraphIds.has(id))) {
            gaps.push(...sortGraphGaps);
            uncertain = true;
            break;
          }
          pending = new Set([...level].flatMap((current) => [...(parents.get(current) ?? [])]));
        }
        if (uncertain) continue;
        const product = productsById.get(productId)![0];
        const evidence: ScopeContext = {
          productId,
          catalogId: product.catalogId,
          siteId: sorting.siteId,
          attributeId: path,
          source: product.source,
        };
        metrics.inspect(productId, evidence);
        if (!values.some((value) => strip(value))) {
          missingPairs.add(tupleKey([productId, path]));
          metrics.flag(productId, evidence);
          examples.add(
            `${productId}: category=${repr(categoryId)}, rule=${context}/${ruleId}, field=${path}, ` +
              `product source=${product.source}, sorting source=${text(rule, 'source')}` +
              (fallback ? `, ${fallback}` : ''),
          );
        }
      }
    }
  }
  for (const [values, message] of [
    [
      unassignedOptions,
      'Sorting options have no explicit category assignment; their product populations are not assessed: ',
    ],
    [missingCategories, 'Categories are not defined in the selected source catalogs: '],
    [unsupportedFields, 'Sorting fields are outside supported catalog product-value coverage: '],
  ] as Array<[Set<string>, string]>) {
    if (values.size > 0)
      gaps.push(
        `${message}${sortedStrings(values)
          .map((value) => repr(value))
          .join(', ')}.`,
      );
  }
  const finalGaps = unique(gaps);
  let status: CheckStatus =
    missingPairs.size > 0
      ? 'review'
      : metrics.assessed.size > 0
        ? 'passed'
        : knownRules > 0 && !unknownCriteria && finalGaps.length === 0
          ? 'not_applicable'
          : 'not_assessed';
  // Built-in-only rules have no catalog-backed fields, even when excluded criteria are disclosed.
  if (
    metrics.assessed.size === 0 &&
    knownRules > 0 &&
    !unknownCriteria &&
    finalGaps.every((gap) => gap.startsWith('Sorting criterion '))
  ) {
    status = 'not_applicable';
  }
  const description = {
    review: SORT_ATTR_MISSING.description,
    passed: 'No missing sorting-field values found in the assessed source scope.',
    not_applicable: 'No catalog-backed sorting fields apply to the explicit assignments.',
    not_assessed: `Not assessed: ${finalGaps.join('; ')}`,
    failed: '',
  }[status];
  const exampleList = sortedStrings(examples);
  return new CheckResult({
    definition: SORT_ATTR_MISSING,
    status,
    description,
    findings: findingsFor(exampleList),
    missingInputs: finalGaps,
    affectedScope: metrics.summary(missingPairs.size, {scopeNotes: finalGaps}),
    affectedEntities: metrics.entities(),
  });
}

const VARIANT_KINDS = new Set(['variant', 'variation group']);
const COMPONENT_KINDS = new Set(['bundle component', 'set member']);
const FLAG_VALUES = new Set(['true', 'false', '1', '0']);
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];

/** True when an image path is not a usable http(s) reference. Parsing never touches the network. */
function isInvalidImagePath(imagePath: string): {invalid: boolean; url: ReturnType<typeof urlSplit> | null} {
  try {
    const url = urlSplit(imagePath);
    const invalid =
      !strip(imagePath) ||
      [...imagePath].some((c) => c.codePointAt(0)! < 32) ||
      Boolean(url.scheme && !['http', 'https'].includes(url.scheme.toLowerCase())) ||
      Boolean(url.scheme && (!url.netloc || !url.hostname || [...imagePath].some((c) => isSpace(c))));
    return {invalid, url};
  } catch {
    return {invalid: true, url: null};
  }
}

/** Returns a stable result for each supported source-catalog validation. */
export function runCatalogChecks(dataset: Dataset): CheckResult[] {
  const catalogs = dataset.catalogs;
  const products = catalogs.flatMap((catalog) => catalog.products);
  const catalogIds = dataset.selectedCatalogIds;
  let checks: CheckResult[] = [];
  const catalogGap = catalogs.length > 0 ? [] : ['No catalogs available to validate.'];
  if (catalogs.length > 0 && products.length === 0)
    catalogGap.push('No product definitions found in the supplied catalogs.');
  const create = (definition: CheckDefinition, examples: Iterable<string>, options: ResultOptions = {}): CheckResult =>
    createResult(definition, examples, {blocking: catalogGap, ...options});
  const site = scopeSite(dataset);
  const contentScopeGap =
    dataset.sites.length > 1 && site === null && catalogIds.length === 0
      ? ['Select a site or explicitly identify the catalogs belonging to this site for a multi-site bundle.']
      : [];
  if (catalogs.length > 1 && catalogIds.length === 0) {
    contentScopeGap.push('Confirm which catalogs belong to this site when supplying exports from multiple catalogs.');
  }
  const sourceScope = buildSourceScope(dataset);
  const siteId = dataset.selectedSiteId || (site ? site.siteId : '');
  const scopeMissing: string[] = [];
  if (new Set(dataset.catalogs.map((catalog) => catalog.catalogId)).size > 1 && catalogIds.length === 0) {
    scopeMissing.push('Export the site catalog and base catalogs from Business Manager.');
  }
  if (dataset.sites.length > 1 && !siteId) scopeMissing.push('Select one site from the site-export archive');
  const content = sourceScope.anchors.flatMap((productId) => sourceScope.definitions.get(productId)!);
  const contentIds = sourceScopeContentIds(sourceScope);
  const contentProducts = products.filter((product) => contentIds.has(product.productId));
  contentScopeGap.push(...graphScopeGap(contentProducts));
  if (sourceScope.unconfirmedSiteAnchors.size > 0 && sourceScope.anchors.length === 0) {
    contentScopeGap.push(
      'Confirmed products belonging to this site; a complete shared base catalog alone does not establish site membership',
    );
  }
  const contentPopulation = content.length > 0 || sourceScope.unconfirmedSiteAnchors.size > 0;
  const ambiguous = sortedStrings([...sourceScope.ambiguousOnline].filter((id) => sourceScope.anchors.includes(id)));
  const onlineScopeGap =
    ambiguous.length > 0
      ? [
          `Confirmed online setting for products with conflicting source definitions: ${ambiguous.slice(0, 20).join(', ')}`,
        ]
      : [];
  const uncertainOnlineIds = new Set([...sourceScope.offline, ...sourceScope.ambiguousOnline]);
  const uncertainGroups = [...sourceScope.contentDefinitions]
    .filter(([anchor, definitions]) =>
      definitions.some((product) => product.productId !== anchor && uncertainOnlineIds.has(product.productId)),
    )
    .map(([anchor]) => anchor);
  if (uncertainGroups.length > 0) {
    onlineScopeGap.push(
      `Confirmed group activation when its source master is offline or ambiguous: ${uncertainGroups.slice(0, 20).join(', ')}`,
    );
  }
  const productsById = sourceScope.contentDefinitions;

  const familyContext = (productId: string, attributeId: string): ScopeContext => {
    const definitions = productsById.get(productId)!;
    const product = definitions.find((row) => row.productId === productId) ?? definitions[0];
    return {siteId, attributeId, locale: '', productId, catalogId: product.catalogId, source: product.source};
  };

  const familyMetrics = (affected: Iterable<string>, basis: string, attributeId = ''): ScopeMetrics => {
    const metrics = new ScopeMetrics({unit: 'product_families', basis});
    for (const catalog of catalogs) metrics.catalogIds.add(catalog.catalogId);
    for (const productId of productsById.keys()) metrics.inspect(productId, {siteId, attributeId});
    for (const productId of affected) metrics.flag(productId, familyContext(productId, attributeId));
    return metrics;
  };

  const conflictGap = (fields: string[]): string[] => {
    const affected = [...sourceScope.conflicts]
      .filter(([, values]) => fields.some((f) => values.has(f)))
      .map(([id]) => id);
    for (const [anchor, definitions] of sourceScope.contentDefinitions) {
      const own = definitions.filter((p) => p.productId === anchor);
      const parents = definitions.filter((p) => p.productId !== anchor);
      for (const field of fields) {
        const locales = new Set(parents.flatMap((p) => [...localized(p, field).keys()]));
        for (const loc of locales) {
          const parentValues = new Set<string>();
          for (const p of parents) {
            const values = localized(p, field).get(loc);
            if (values && values.some((v) => strip(v))) parentValues.add(tupleKey(sortedStrings(new Set(values))));
          }
          if (parentValues.size > 1 && !own.some((p) => (localized(p, field).get(loc) ?? []).some((v) => strip(v)))) {
            affected.push(anchor);
          }
        }
      }
    }
    return affected.length > 0
      ? [
          `Unambiguous source values or confirmed catalog precedence for ${sortedStrings(affected).slice(0, 20).join(', ')}`,
        ]
      : [];
  };

  // MISSING_ID
  const emptyIdProducts = products.filter((p) => !strip(p.productId));
  checks.push(
    create(
      MISSING_ID,
      products.flatMap((p, index) => (strip(p.productId) ? [] : [`${label(p)} (source definition ${index + 1})`])),
      {metrics: definitionMetrics(products, emptyIdProducts, 'product-id')},
    ),
  );

  // INVALID_ID_FORMAT
  const whitespaceProducts = products.filter((p) => p.productId && p.productId !== strip(p.productId));
  checks.push(
    create(
      INVALID_ID_FORMAT,
      whitespaceProducts.map((p) => label(p)),
      {metrics: definitionMetrics(products, whitespaceProducts, 'product-id')},
    ),
  );

  // ID_WHITESPACE, ID_EMOJI, ID_CONTROL_CHAR, ID_NON_ASCII
  checks.push(...identifierCompatibilityChecks(products).map((check) => blockResult(check, catalogGap)));

  // ID_DUPLICATE
  const duplicates = new Map<string, {catalogId: string; productId: string; count: number}>();
  for (const p of products) {
    getOrCreate(duplicates, tupleKey([p.catalogId, p.productId]), () => ({
      catalogId: p.catalogId,
      productId: p.productId,
      count: 0,
    })).count++;
  }
  checks.push(
    create(
      ID_DUPLICATE,
      [...duplicates.values()]
        .filter(({count}) => count > 1)
        .map(({catalogId, productId, count}) => `${catalogId}/${productId} (${count} definitions)`),
      {
        metrics: definitionMetrics(
          products,
          products.filter((p) => duplicates.get(tupleKey([p.catalogId, p.productId]))!.count > 1),
          'product-id',
        ),
      },
    ),
  );

  // FLAG_ONLINE_INVALID_BOOL and FLAG_SEARCHABLE_INVALID_BOOL
  for (const [definition, flagName, flags] of [
    [FLAG_ONLINE_INVALID_BOOL, 'online', (p: Product) => p.online],
    [FLAG_SEARCHABLE_INVALID_BOOL, 'searchable', (p: Product) => p.searchable],
  ] as Array<[CheckDefinition, string, (p: Product) => Map<string, string>]>) {
    const eligible = products.filter((p) =>
      [...flags(p).keys()].some((setting) => !p.clearedFields.has(`${flagName}:${setting}`)),
    );
    const badValues = eligible.flatMap((p) =>
      [...flags(p)]
        .filter(
          ([setting, value]) =>
            !p.clearedFields.has(`${flagName}:${setting}`) && !FLAG_VALUES.has(strip(value).toLowerCase()),
        )
        .map(([setting, value]): [Product, string, string] => [p, setting, value]),
    );
    checks.push(
      create(
        definition,
        badValues.map(([p, setting, value]) => `${label(p)}: ${setting}=${repr(value)}`),
        {
          metrics: definitionMetrics(
            eligible,
            badValues.map(([p]) => p),
            flagName,
          ),
        },
      ),
    );
  }

  // LINK_SELF_REFERENCE
  const selfLinked = products.filter((p) => refs(p).some(([, target]) => target === p.productId));
  checks.push(
    create(
      LINK_SELF_REFERENCE,
      products.flatMap((p) =>
        refs(p)
          .filter(([, target]) => target === p.productId)
          .map(([kind]) => `${label(p)}: ${kind}`),
      ),
      {
        metrics: definitionMetrics(
          products.filter((p) => refs(p).length > 0),
          selfLinked,
        ),
      },
    ),
  );

  // LINK_DUPLICATE_REFERENCE
  const repeated: string[] = [];
  const repeatedProducts: Product[] = [];
  for (const p of products) {
    const counts = new Map<string, {kind: string; target: string; count: number}>();
    for (const [kind, target] of refs(p)) {
      if (!VARIANT_KINDS.has(kind)) continue;
      getOrCreate(counts, tupleKey([kind, target]), () => ({kind, target, count: 0})).count++;
    }
    const multiple = [...counts.values()].filter(({count}) => count > 1);
    if (multiple.length > 0) repeatedProducts.push(p);
    repeated.push(...multiple.map(({kind, target, count}) => `${label(p)}: ${kind} ${target} (${count} references)`));
  }
  checks.push(
    create(LINK_DUPLICATE_REFERENCE, repeated, {
      metrics: definitionMetrics(
        products.filter((p) => p.variants.length > 0 || p.variationGroups.length > 0),
        repeatedProducts,
      ),
    }),
  );

  // VARIATION_GRAPH_CYCLE
  const relationshipGap = graphScopeGap(products);
  const {chains, members: cycleIds} = cycles(products);
  checks.push(
    create(VARIATION_GRAPH_CYCLE, chains, {
      missingInputs: relationshipGap,
      blocking: [...catalogGap, ...scopeMissing],
      metrics: definitionMetrics(
        products,
        products.filter((p) => cycleIds.has(p.productId)),
        'relationships',
      ),
    }),
  );

  // VARIANT_DEFINITION_MISSING and LINK_COMPONENT_MISSING
  const allProductIds = new Set(products.map((p) => p.productId));
  for (const [definition, kinds] of [
    [VARIANT_DEFINITION_MISSING, VARIANT_KINDS],
    [LINK_COMPONENT_MISSING, COMPONENT_KINDS],
  ] as Array<[CheckDefinition, Set<string>]>) {
    const referenced = products.filter((p) => refs(p).some(([kind]) => kinds.has(kind)));
    const broken = referenced.filter((p) =>
      refs(p).some(([kind, target]) => kinds.has(kind) && !allProductIds.has(target)),
    );
    checks.push(
      create(
        definition,
        products.flatMap((p) =>
          refs(p)
            .filter(([kind, target]) => kinds.has(kind) && !allProductIds.has(target))
            .map(([kind, target]) => `${label(p)}: ${kind} ${target}`),
        ),
        {blocking: [...catalogGap, ...scopeMissing], metrics: definitionMetrics(referenced, broken, 'relationships')},
      ),
    );
  }

  // CATEGORY_DUPLICATE
  const duplicateCategories: string[] = [];
  for (const catalog of catalogs) {
    const counts = new Map<string, number>();
    for (const categoryId of catalog.categoryIds) counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
    for (const [categoryId, count] of counts) {
      if (count > 1) duplicateCategories.push(`${catalog.catalogId}/${categoryId} (${count} definitions)`);
    }
  }
  checks.push(create(CATEGORY_DUPLICATE, duplicateCategories));

  // CATEGORY_UNKNOWN
  const unknownCategories: string[] = [];
  const categoryAssignmentMetrics = new ScopeMetrics({
    unit: 'category_assignments',
    basis: 'Explicit supplied product/category assignments checked against category definitions in that catalog.',
  });
  for (const catalog of catalogs) {
    const categoryIds = new Set(catalog.categoryIds);
    for (const [productId, categoryId] of catalog.assignments) {
      const identity: ScopeEntity = [catalog.catalogId, productId, categoryId];
      const context: ScopeContext = {
        productId,
        catalogId: catalog.catalogId,
        siteId,
        attributeId: categoryId,
        source: catalog.source.path,
      };
      categoryAssignmentMetrics.inspect(identity, context);
      if (!categoryIds.has(categoryId)) {
        categoryAssignmentMetrics.flag(identity, context);
        unknownCategories.push(`${catalog.catalogId}/${productId} -> ${categoryId}`);
      }
    }
  }
  checks.push(
    create(CATEGORY_UNKNOWN, unknownCategories, {
      blocking: [...catalogGap, ...scopeMissing],
      metrics: categoryAssignmentMetrics,
    }),
  );

  // CATEGORY_PRODUCT_UNKNOWN
  const productAssignmentMetrics = new ScopeMetrics({
    unit: 'category_assignments',
    basis:
      'Explicit supplied product/category assignments checked against product definitions across all supplied source catalogs in the selected scope.',
  });
  const unknownProducts: string[] = [];
  for (const catalog of catalogs) {
    for (const [productId, categoryId] of catalog.assignments) {
      const identity: ScopeEntity = [catalog.catalogId, productId, categoryId];
      const context: ScopeContext = {
        productId,
        catalogId: catalog.catalogId,
        siteId,
        attributeId: categoryId,
        source: catalog.source.path,
      };
      productAssignmentMetrics.inspect(identity, context);
      if (!allProductIds.has(productId)) {
        productAssignmentMetrics.flag(identity, context);
        unknownProducts.push(`${catalog.catalogId}/${productId} -> ${categoryId}`);
      }
    }
  }
  checks.push(
    create(CATEGORY_PRODUCT_UNKNOWN, unknownProducts, {
      blocking: [...catalogGap, ...scopeMissing],
      metrics: productAssignmentMetrics,
    }),
  );

  // CATEGORY_MISSING_UNKNOWN
  // Preserve activation context without restricting families to storefront membership.
  const categoryScope = buildSourceScope({...dataset, sites: [], selectedSiteId: siteId});
  const assigned = new Set(catalogs.flatMap((catalog) => catalog.assignments.map(([productId]) => productId)));
  const categoryMetrics = new ScopeMetrics({
    unit: 'product_families',
    basis:
      "Source product families across all supplied catalogs; explicitly offline anchors are excluded. An assignment on the anchor, a family variant, or a variation group's source master satisfies the family. This does not establish required assignment or live-site coverage.",
  });
  for (const catalog of catalogs) categoryMetrics.catalogIds.add(catalog.catalogId);
  const unassignedFamilies: string[] = [];
  for (const [anchor, definitions] of categoryScope.contentDefinitions) {
    const familyIds = new Set([
      ...categoryScope.members.get(anchor)!,
      ...definitions.map((product) => product.productId),
    ]);
    categoryMetrics.inspect(anchor);
    if (![...familyIds].some((id) => assigned.has(id))) {
      unassignedFamilies.push(anchor);
      const product = definitions.find((row) => row.productId === anchor)!;
      categoryMetrics.flag(anchor, {productId: anchor, catalogId: product.catalogId, source: product.source});
    }
  }
  checks.push(create(CATEGORY_MISSING_UNKNOWN, unassignedFamilies, {metrics: categoryMetrics}));

  // PRODUCT_NAME_MISSING, CONTENT_SHORT_DESCRIPTION_COVERAGE, CONTENT_LONG_DESCRIPTION_COVERAGE
  for (const [definition, field] of [
    [PRODUCT_NAME_MISSING, 'display-name'],
    [CONTENT_SHORT_DESCRIPTION_COVERAGE, 'short-description'],
    [CONTENT_LONG_DESCRIPTION_COVERAGE, 'long-description'],
  ] as Array<[CheckDefinition, string]>) {
    checks.push(
      checkContentField(sourceScope, definition, field, {
        siteId,
        missingInputs: [...contentScopeGap, ...onlineScopeGap, ...conflictGap([field])],
        blocking: [...catalogGap, ...scopeMissing],
        applicable: contentPopulation,
      }),
    );
  }

  const localeGap = ['This source review does not assess required locales or locale fallback policy.'];
  const fieldGap = ['This source review does not assess required source fields.'];
  const familyBasis = 'Source description policy is not assessed; explicit native values are reviewed separately.';

  // DESCRIPTION_EQUALS_NAME, CONTENT_PLACEHOLDER and CONTENT_MEDIA_ONLY. These are
  // replaced by the observations below whenever catalogs exist; without catalogs, they stay blocked.
  for (const [definition, fields] of [
    [DESCRIPTION_EQUALS_NAME, ['display-name', 'short-description', 'long-description']],
    [CONTENT_PLACEHOLDER, ['short-description', 'long-description']],
    [CONTENT_MEDIA_ONLY, ['short-description', 'long-description']],
  ] as Array<[CheckDefinition, string[]]>) {
    checks.push(
      create(definition, [], {
        missingInputs: [...fieldGap, ...localeGap, ...contentScopeGap, ...onlineScopeGap, ...conflictGap(fields)],
        blocking: [...catalogGap, ...scopeMissing],
        applicable: contentPopulation,
        metrics: new ScopeMetrics({unit: 'product_families', basis: familyBasis}),
      }),
    );
  }

  if (sourceDescriptionObservationMode(dataset)) {
    const observations = new Map(
      sourceDescriptionObservations(catalogs).map((check) => [check.errorCode, blockResult(check, catalogGap)]),
    );
    checks = checks.map((check) => observations.get(check.errorCode) ?? check);
  }

  // MISSING_IMAGE_URL
  const imageExamples = [...productsById]
    .filter(([, definitions]) => !definitions.some((product) => product.images.length > 0))
    .map(([productId]) => productId);
  checks.push(
    create(MISSING_IMAGE_URL, imageExamples, {
      missingInputs: [...contentScopeGap, ...onlineScopeGap],
      blocking: [...catalogGap, ...scopeMissing],
      applicable: contentPopulation,
      metrics: familyMetrics(
        imageExamples,
        'Counts product families rather than individual variants. Checks images on each family’s master or variation group, including inherited master images. Images defined only on individual variants are not considered.',
        'images',
      ),
    }),
  );

  // IMAGE_PATH_INVALID
  const malformedPaths: string[] = [];
  const imageProducts = products.filter((p) => p.images.length > 0);
  const malformedImageMetrics = definitionMetrics(imageProducts, [], 'images');
  for (const [index, p] of imageProducts.entries()) {
    for (const image of p.images) {
      const imagePath = image.path ?? '';
      if (isInvalidImagePath(imagePath).invalid) {
        malformedPaths.push(
          `${label(p)}: view=${image.view_type || '(unspecified)'}, locale=${image.locale || '(unspecified)'}, path=${repr(imagePath)}`,
        );
        malformedImageMetrics.flag([p.source, index], {
          productId: p.productId,
          catalogId: p.catalogId,
          attributeId: 'images',
          locale: image.locale ?? '',
          source: p.source,
        });
      }
    }
  }
  checks.push(
    create(IMAGE_PATH_INVALID, malformedPaths, {
      metrics: malformedImageMetrics,
    }),
  );

  // IMAGE_MISSING_EXTENSION
  const compatibilityExamples = new Set<string>();
  let imageOccurrences = 0;
  const imageMetrics = new ScopeMetrics({
    basis:
      'Unique nonempty product IDs with explicit source image assignments inspected, across all supplied views, locales and activation states. The selected Agentic Commerce Search image and effective pipeline configuration are not established.',
  });
  for (const p of products) {
    if (p.images.length > 0 && strip(p.productId)) {
      imageMetrics.inspect(p.productId, {catalogId: p.catalogId, attributeId: 'images'});
    }
    for (const image of p.images) {
      const imagePath = image.path ?? '';
      const {invalid, url} = isInvalidImagePath(imagePath);
      if (
        !invalid &&
        url &&
        strip(p.productId) &&
        url.query &&
        !IMAGE_EXTENSIONS.some((extension) => url.path.toLowerCase().endsWith(extension))
      ) {
        imageOccurrences++;
        compatibilityExamples.add(
          `${label(p)}: view=${image.view_type || '(unspecified)'}, locale=${image.locale || '(unspecified)'}, path=${repr(imagePath)}`,
        );
        imageMetrics.flag(p.productId, {
          productId: p.productId,
          catalogId: p.catalogId,
          attributeId: 'images',
          locale: image.locale ?? '',
          source: p.source,
        });
      }
    }
  }
  const imageFindings = sortedStrings(compatibilityExamples);
  const imageStatus: CheckStatus =
    imageFindings.length > 0 ? 'review' : imageMetrics.assessed.size > 0 ? 'passed' : 'not_applicable';
  checks.push(
    blockResult(
      new CheckResult({
        definition: IMAGE_MISSING_EXTENSION,
        status: imageStatus,
        description:
          imageStatus === 'review'
            ? IMAGE_MISSING_EXTENSION.description
            : 'No matching query/extension pattern found in inspected source image assignments.',
        findings: findingsFor(imageFindings),
        affectedScope: imageMetrics.summary(imageOccurrences),
        affectedEntities: imageFindings.length > 0 ? imageMetrics.entities() : [],
      }),
      catalogGap,
    ),
  );

  // SORT_ATTR_MISSING
  checks.push(blockResult(checkSortValues(dataset), [...catalogGap, ...scopeMissing]));

  if (checks.length !== new Set(checks.map((check) => check.errorCode)).size) {
    throw new Error('Catalog checks produced duplicate error codes.');
  }
  return checks;
}
