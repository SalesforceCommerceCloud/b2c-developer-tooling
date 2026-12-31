/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Resolves exported sorting references without runtime guesses.
 *
 * Explicit sorting references are resolved only within the confirmed site and
 * the sorting exports supplied for it.
 *
 * @internal
 */

import {repr, sorted, stableStringify} from './compat.js';
import {scopeSite, type Dataset, type SearchDefinition, type SortInstruction} from './model.js';

const SORT_KINDS = new Set([
  'dynamic-attribute',
  'keyword-search-sorting-rule-assignment',
  'keyword-search-sorting-rule-campaign-assignment',
  'sorting-option',
  'sorting-rule',
  'sorting-rule-assignment',
  'sorting-rule-campaign-assignment',
]);
const SIGNATURE_EXCLUDED = new Set(['object_type', 'scope', 'site_id', 'source']);

/** The definition's identity, ignoring where it was exported from. */
function signature(value: SearchDefinition): string {
  return stableStringify(Object.fromEntries(Object.entries(value).filter(([key]) => !SIGNATURE_EXCLUDED.has(key))));
}

/** One definition per signature, at the first position, keeping the last definition seen. */
function uniqueDefinitions(values: SearchDefinition[]): SearchDefinition[] {
  const result = new Map<string, SearchDefinition>();
  for (const value of values) result.set(signature(value), value);
  return [...result.values()];
}

export interface Resolution<T = SearchDefinition> {
  state: 'known' | 'missing' | 'partial' | 'unknown';
  value: null | T;
  gaps: string[];
}

function unknown(gap: string): Resolution {
  return {state: 'unknown', value: null, gaps: [gap]};
}

/** The sorting definitions that apply to the selected site, by export scope. */
export class SortingConfiguration {
  readonly definitions: SearchDefinition[] = [];
  readonly gaps: string[] = [];
  readonly siteId: string;
  /** Definitions from each sorting export, by scope ("site" or "global"). */
  readonly snapshots = new Map<string, SearchDefinition[][]>();
  readonly sourceScopes = new Set<string>();

  constructor(dataset: Dataset) {
    const selectedSiteId = dataset.selectedSiteId;
    const site = scopeSite(dataset);
    this.siteId = selectedSiteId || (site ? site.siteId : '');
    if (!this.siteId) this.gaps.push('Confirm the Business Manager site for its default sorting assignments.');
    for (const original of dataset.searchDefinitions) {
      if (!SORT_KINDS.has(original.kind)) continue;
      const origin = original.site_id ?? '';
      let scope = original.scope || (origin ? 'site' : 'unknown');
      if (scope !== 'global' && origin && origin !== this.siteId) continue;
      if (scope === 'unknown') {
        if (!selectedSiteId) continue;
        scope = 'site';
      }
      if (scope === 'site' && !this.siteId) continue;
      this.definitions.push({...original, scope});
      this.sourceScopes.add(scope);
    }
    const sources = new Map<string, Set<string>>();
    for (const definition of this.definitions) {
      if (!sources.has(definition.scope)) sources.set(definition.scope, new Set());
      sources.get(definition.scope)!.add(definition.source ?? '');
    }
    for (const source of dataset.searchConfigSources) {
      const scope = source.scope ?? 'unknown';
      if (scope === 'global' || (scope === 'site' && source.site_id === this.siteId)) {
        this.sourceScopes.add(scope);
        if (!sources.has(scope)) sources.set(scope, new Set());
        sources.get(scope)!.add(source.source ?? '');
      } else if (scope === 'unknown' && selectedSiteId) {
        this.sourceScopes.add('site');
        if (!sources.has('site')) sources.set('site', new Set());
        sources.get('site')!.add(source.source ?? '');
      }
    }
    for (const [scope, files] of sources) {
      this.snapshots.set(
        scope,
        [...files].map((file) =>
          this.definitions.filter((definition) => definition.scope === scope && (definition.source ?? '') === file),
        ),
      );
    }
  }

  /** Resolves a sorting rule or dynamic attribute reference in a site or global context. */
  lookup(kind: string, objectId: string, context: string): Resolution {
    if (context !== 'site' && context !== 'global') {
      return unknown(`Confirm the exported ${kind} reference context ${repr(context)}; expected site or global.`);
    }
    const idKey = kind === 'sorting-rule' ? 'rule_id' : 'dynamic_attribute_id';
    const matchesReference = (definition: SearchDefinition): boolean =>
      definition.kind === kind && definition[idKey] === objectId;
    const versions = new Set(
      (this.snapshots.get(context) ?? []).map((snapshot) =>
        JSON.stringify(
          sorted(
            uniqueDefinitions(snapshot)
              .filter(matchesReference)
              .map((d) => signature(d)),
          ),
        ),
      ),
    );
    if (versions.size > 1) {
      return unknown(`Exported files have conflicting ${context} sorting configuration. Export the files again.`);
    }
    const matches = uniqueDefinitions(
      this.definitions.filter((definition) => matchesReference(definition) && definition.scope === context),
    );
    if (matches.length > 1) {
      return unknown(
        `Exported files have conflicting definitions for ${context} ${kind} ${repr(objectId)}. Export the files again.`,
      );
    }
    if (matches.length > 0) {
      if (matches[0].mode === 'delete') {
        return unknown(`Supply an export snapshot rather than a delete instruction for ${kind} ${repr(objectId)}.`);
      }
      return {state: 'known', value: matches[0], gaps: []};
    }
    if (!this.sourceScopes.has(context)) {
      return unknown(`Supply the referenced ${context} sorting export to resolve ${kind} ${repr(objectId)}.`);
    }
    return {
      state: 'missing',
      value: null,
      gaps: [`Referenced ${context} ${kind} ${repr(objectId)} was not found in supplied exports.`],
    };
  }
}

/**
 * The context of a dynamic attribute referenced by a sorting instruction. The
 * native importer defaults an omitted context to the import scope, which is
 * global for organization-level rules (not always site).
 */
export function dynamicContext(rule: SearchDefinition, instruction: Partial<SortInstruction>): string {
  return instruction.attribute_context || (rule.scope ?? 'site');
}
