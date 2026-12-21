/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Structural settings and reference integrity within supplied Business Manager exports.
 *
 * These rules inspect native export snapshots, not deployed indexes, storefront
 * code, shopper-specific sorting or the quality of a rule's resulting order.
 *
 * @internal
 */

import {repr, sortedStrings, stableStringify, strip} from './compat.js';
import {CONFIG_REFINEMENT_INVALID, CONFIG_SORT_INVALID, CONFIG_SORT_REFERENCE} from './check-definitions.js';
import {
  CheckResult,
  createFinding,
  scopeSite,
  type CheckDefinition,
  type Dataset,
  type SearchDefinition,
} from './model.js';
import {dynamicContext, SortingConfiguration} from './search-config-resolver.js';

const DIRECTIONS = new Set(['ascending', 'descending']);
const REFINEMENT_TYPES = new Set(['attribute', 'category', 'price', 'promotion']);
const REFINEMENT_SORT_MODES = new Set(['value-name', 'value-count', 'category-position']);
const REFERENCE_KINDS = new Set([
  'sorting-rule-assignment',
  'sorting-rule-campaign-assignment',
  'keyword-search-sorting-rule-assignment',
  'keyword-search-sorting-rule-campaign-assignment',
  'sorting-option',
]);

/** The text of a definition field that the exporter may have left out. */
function text(definition: SearchDefinition, key: string): string {
  const value = definition[key];
  return value === undefined || value === null ? '' : String(value);
}

/** Builds a result from the examples found and the inputs that were missing. */
export function createResult(
  definition: CheckDefinition,
  examples: string[],
  options: {available: boolean; missing: string[]; applicable?: boolean},
): CheckResult {
  const gaps = [...new Set(options.missing)];
  const applicable = options.applicable ?? true;
  let status: 'failed' | 'not_applicable' | 'not_assessed' | 'passed';
  if (gaps.length > 0 || !options.available) status = 'not_assessed';
  else if (examples.length > 0) status = 'failed';
  else status = applicable ? 'passed' : 'not_applicable';
  const description = {
    not_assessed: `Not assessed: ${gaps.join('; ')}`,
    failed: definition.description,
    passed:
      'No structural issue found in the explicitly exported settings inspected by this check. Required configuration, inheritance and runtime behavior are not established.',
    not_applicable: 'No applicable definitions were present in the confirmed exported configuration scope.',
  }[status];
  const sortedExamples = status === 'not_assessed' ? [] : sortedStrings(new Set(examples));
  return new CheckResult({
    definition,
    status,
    description,
    findings: sortedExamples.length > 0 ? [createFinding(sortedExamples.slice(0, 10), sortedExamples.length)] : [],
    missingInputs: gaps,
  });
}

/** Keeps Business Manager configuration intent separate from source-value requirements. */
export function runSearchConfigChecks(dataset: Dataset): CheckResult[] {
  const siteId = dataset.selectedSiteId;
  const site = scopeSite(dataset);
  const effectiveSiteId = siteId || (site ? site.siteId : '');
  const checks: CheckResult[] = [];

  // CONFIG_REFINEMENT_INVALID
  const catalogIds = dataset.selectedCatalogIds;
  let catalogs = dataset.catalogs;
  const refinementGaps: string[] = [];
  if (site && site.catalogId) {
    catalogs = catalogs.filter((catalog) => catalog.catalogId === site.catalogId);
    if (catalogs.length === 0) {
      refinementGaps.push("Export the selected site's storefront catalog to inspect its refinement settings.");
    }
  } else if (
    (new Set(catalogs.map((catalog) => catalog.catalogId)).size > 1 || dataset.sites.length > 1) &&
    catalogIds.length === 0
  ) {
    refinementGaps.push('Confirm the catalog and site before interpreting settings from multiple catalogs or sites.');
  }
  const refinementExamples: string[] = [];
  let refinementCount = 0;
  for (const catalog of catalogs) {
    for (const definition of catalog.refinements) {
      const kind = text(definition, 'kind');
      if (kind !== 'refinement-definition' && kind !== 'blocked-refinement-definition') {
        refinementGaps.push('Supply native catalog refinement definitions to inspect refinement settings.');
        continue;
      }
      refinementCount += 1;
      const categoryId = text(definition, 'category_id') || '(catalog refinement)';
      const attributeId = text(definition, 'attribute_id');
      const refinementType = text(definition, 'type');
      const label = `${catalog.catalogId}/${categoryId}: ${kind} ${attributeId || refinementType || '(without type)'}`;
      if (!REFINEMENT_TYPES.has(refinementType)) {
        refinementExamples.push(`${label}: unsupported type ${repr(refinementType)}`);
      }
      if (refinementType === 'attribute' && !strip(attributeId)) {
        refinementExamples.push(`${label}: attribute refinement has no attribute ID`);
      }
      if (kind === 'refinement-definition') {
        if ('sort_mode' in definition && !REFINEMENT_SORT_MODES.has(definition.sort_mode as string)) {
          refinementExamples.push(`${label}: unsupported sort mode ${repr(definition.sort_mode)}`);
        }
        if ('sort_direction' in definition && !DIRECTIONS.has(definition.sort_direction as string)) {
          refinementExamples.push(`${label}: unsupported sort direction ${repr(definition.sort_direction)}`);
        }
      }
    }
  }
  checks.push(
    createResult(CONFIG_REFINEMENT_INVALID, refinementExamples, {
      available: catalogs.length > 0,
      missing: refinementGaps,
      applicable: refinementCount > 0,
    }),
  );

  // CONFIG_SORT_INVALID
  const sortingDefinitions = dataset.searchDefinitions.filter((definition) => definition.kind === 'sorting-rule');
  const sortGaps: string[] = [];
  const selectedRules: SearchDefinition[] = [];
  if (sortingDefinitions.length === 0) {
    sortGaps.push("Supply the site's Business Manager sorting-rule export to inspect sorting instructions.");
  } else if (!effectiveSiteId) {
    sortGaps.push('Confirm the site for these sorting rules; no site is inferred from an unrelated file name.');
  }
  for (const definition of sortingDefinitions) {
    const originSite = definition.site_id ?? '';
    if (originSite && effectiveSiteId && originSite !== effectiveSiteId) continue;
    if (!originSite && definition.scope !== 'global' && !siteId) {
      sortGaps.push(
        'Confirm the site being reviewed when reviewing a standalone sorting export without site provenance.',
      );
      continue;
    }
    selectedRules.push(definition);
  }
  const sortExamples: string[] = [];
  for (const definition of selectedRules) {
    const label = `${effectiveSiteId || '(unconfirmed site)'}/${text(definition, 'rule_id') || '(rule without ID)'}`;
    for (const direction of definition.directions ?? []) {
      if (!DIRECTIONS.has(direction)) sortExamples.push(`${label}: unsupported direction ${repr(direction)}`);
    }
    for (const path of definition.attribute_paths ?? []) {
      if (!strip(String(path))) sortExamples.push(`${label}: attribute path is empty`);
    }
  }
  checks.push(
    createResult(CONFIG_SORT_INVALID, sortExamples, {
      available: sortingDefinitions.length > 0,
      missing: sortGaps,
      applicable: selectedRules.length > 0,
    }),
  );

  checks.push(sortingReferenceCheck(dataset));
  return checks;
}

interface Reference {
  definition: SearchDefinition;
  kind: string;
  objectId: string;
  context: string;
}

function sortingReferenceCheck(dataset: Dataset): CheckResult {
  const sorting = new SortingConfiguration(dataset);
  const referenceExamples: string[] = [];
  const referenceGaps = [...sorting.gaps];

  const references: Reference[] = [];
  for (const definition of sorting.definitions) {
    if (definition.mode === 'delete') {
      referenceGaps.push(
        `Supply an export snapshot rather than a delete instruction in ${text(definition, 'source')}.`,
      );
      continue;
    }
    if (REFERENCE_KINDS.has(definition.kind)) {
      references.push({
        definition,
        kind: 'sorting-rule',
        objectId: text(definition, 'rule_id'),
        context: (definition.rule_context as string | undefined) ?? 'site',
      });
    } else if (definition.kind === 'sorting-rule') {
      for (const instruction of definition.instructions ?? []) {
        if (instruction.kind === 'dynamic-attribute') {
          references.push({
            definition,
            kind: 'dynamic-attribute',
            objectId: instruction.dynamic_attribute_id ?? '',
            context: dynamicContext(definition, instruction),
          });
        }
      }
    }
  }
  if (!sorting.sourceScopes.has('site')) {
    referenceGaps.push("Supply the selected site's sorting export, including any referenced global rules.");
  }
  for (const {definition, kind, objectId, context} of references) {
    if (sorting.gaps.length > 0) continue;
    const label =
      `${sorting.siteId}/${text(definition, 'category_id') || text(definition, 'option_id') || text(definition, 'rule_id') || definition.kind} ` +
      `(${text(definition, 'source')}): ${context} ${kind} ${repr(objectId)}`;
    const identityKeys = [
      'category_id',
      'option_id',
      'campaign_id',
      ...(definition.kind === 'sorting-rule' ? ['rule_id'] : []),
    ];
    const versions = new Set<string>();
    for (const snapshot of sorting.snapshots.get(definition.scope) ?? []) {
      const members = new Set<string>();
      for (const candidate of snapshot) {
        if (candidate.kind !== definition.kind) continue;
        if (!identityKeys.every((key) => candidate[key] === definition[key])) continue;
        const {source: _source, ...rest} = candidate;
        members.add(stableStringify(rest));
      }
      versions.add(JSON.stringify(sortedStrings(members)));
    }
    if (versions.size > 1 || [...versions].some((version) => (JSON.parse(version) as string[]).length > 1)) {
      referenceGaps.push(`${label}: exported files have conflicting reference snapshots.`);
      continue;
    }
    if (kind === 'dynamic-attribute' && definition.scope === 'global' && context === 'site') {
      referenceExamples.push(`${label}: a global sorting rule cannot reference site dynamic-attribute`);
      continue;
    }
    const resolved = sorting.lookup(kind, objectId, context);
    if (resolved.state === 'missing') referenceExamples.push(`${label}: not found in supplied exports`);
    else referenceGaps.push(...resolved.gaps);
  }
  const examples = sortedStrings(new Set(referenceExamples));
  const gaps = [...new Set(referenceGaps)];
  let status: 'failed' | 'not_applicable' | 'not_assessed' | 'passed';
  if (examples.length > 0) status = 'failed';
  else if (gaps.length > 0) status = 'not_assessed';
  else status = references.length > 0 ? 'passed' : 'not_applicable';
  const definition = CONFIG_SORT_REFERENCE;
  const description = {
    failed: definition.description,
    passed:
      'All inspected sorting references resolve in their declared site or global context within the supplied exports. Omitted settings and runtime behavior are not assessed.',
    not_applicable:
      'No sorting references are present in the supplied configuration scope. Omitted settings and runtime behavior are not assessed.',
    not_assessed:
      'Sorting references cannot be fully assessed from the supplied export contexts. See the coverage limitations.',
  }[status];
  return new CheckResult({
    definition,
    status,
    description,
    findings: examples.length > 0 ? [createFinding(examples.slice(0, 10), examples.length)] : [],
    missingInputs: gaps,
  });
}
