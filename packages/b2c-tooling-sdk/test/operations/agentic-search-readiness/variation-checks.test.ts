/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {analyze, prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createParsingResult,
  createProduct,
  createSite,
  type CheckResult,
  type Dataset,
  type Product,
  type SearchDefinition,
  type VariationAttributeDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {ScopeMetrics} from '../../../src/operations/agentic-search-readiness/scope-metrics.js';
import {renderHtml} from '../../../src/operations/agentic-search-readiness/reporting.js';
import {
  createResult,
  GUIDANCE_ADDITIONS,
  runVariationChecks,
} from '../../../src/operations/agentic-search-readiness/variation-checks.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

/** A variation attribute definition, defaulting to a two-value color attribute. */
function dimension(
  attribute = 'color',
  values?: string[],
  options: {variation?: string; shared?: boolean} = {},
): VariationAttributeDefinition {
  return {
    attribute_id: attribute,
    variation_attribute_id: options.variation ?? attribute,
    values: values ?? ['red', 'blue'],
    shared: options.shared ?? false,
    legacy: false,
  };
}

interface ProductExtra {
  variants?: string[];
  variationGroups?: string[];
  variationAttributes?: VariationAttributeDefinition[];
  online?: Map<string, string>;
  catalogId?: string;
}

/** A product in the catalog named "catalog" whose custom attribute values apply to the default locale. */
function product(identifier: string, values: Record<string, string> = {}, extra: ProductExtra = {}): Product {
  return createProduct({
    productId: identifier,
    source: 'catalog.xml',
    catalogId: 'catalog',
    customAttributes: new Map(Object.entries(values).map(([key, value]) => [key, new Map([['default', [value]]])])),
    ...extra,
  });
}

function dataset(
  products: Product[],
  extra: {
    source?: string;
    variationAttributes?: VariationAttributeDefinition[];
    attributeDefinitions?: Map<string, SearchDefinition>;
  } = {},
): Dataset {
  const {source, ...rest} = extra;
  return createDataset({
    catalogs: [createCatalog({catalogId: 'catalog', source: source ?? 'catalog.xml', products, ...rest})],
  });
}

function checks(data: Dataset, options: {siteId?: string; catalogIds?: string[]} = {}): Record<string, CheckResult> {
  const siteId = options.siteId ?? '';
  const catalogIds = options.catalogIds ?? [];
  const prepared =
    siteId || catalogIds.length > 0 ? prepareDataset(createParsingResult({dataset: data}), {siteId, catalogIds}) : data;
  return Object.fromEntries(runVariationChecks(prepared).map((check) => [check.errorCode, check]));
}

/** A dataset with a connected family and a site whose storefront catalog may be missing. */
function siteDataset(
  additionalProducts: Product[] = [],
  options: {connected?: boolean; storefront?: boolean} = {},
): Dataset {
  const connected = options.connected ?? true;
  const storefront = options.storefront ?? true;
  const products = connected
    ? [
        product('base', {}, {variants: ['red', 'blue'], variationAttributes: [dimension()]}),
        product('red', {color: 'red'}),
        product('blue', {color: 'blue'}),
      ]
    : [];
  const data = dataset([...products, ...additionalProducts]);
  data.sites.push(createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'}));
  if (storefront) {
    data.catalogs.push(
      createCatalog({
        catalogId: 'store',
        source: 'store.xml',
        assignments: connected ? [['base', 'category']] : [],
      }),
    );
  }
  return data;
}

/** Writes files into a temporary directory, loads them, and removes the directory. */
async function loadFiles(files: Record<string, string>) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  try {
    const paths = Object.entries(files).map(([name, content]) => {
      const file = path.join(directory, name);
      fs.writeFileSync(file, content, 'utf8');
      return file;
    });
    return await loadInputs(paths);
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

const identifiers = Array.from({length: 25}, (_, index) => `v-${String(index).padStart(2, '0')}`);

describe('search-readiness variation checks', () => {
  it('reads custom attribute records once per product when resolving multiple dimensions and base fallbacks', () => {
    const base = product(
      'base',
      {color: 'red', size: 'small'},
      {
        variants: ['one', 'two'],
        variationAttributes: [dimension(), dimension('size', ['small', 'large'])],
      },
    );
    const one = product('one');
    const two = product('two', {size: 'large'});
    const reads = new Map<string, number>();
    for (const entry of [base, one, two]) {
      Object.defineProperty(entry, 'customAttributeRecords', {
        get() {
          reads.set(entry.productId, (reads.get(entry.productId) ?? 0) + 1);
          return [];
        },
      });
    }

    const result = checks(dataset([base, one, two]));

    expect(result['variation_value_missing'].status).to.equal('passed');
    expect(result['variation_value_invalid'].status).to.equal('passed');
    expect(result['variation_combination_duplicate'].status).to.equal('passed');
    expect(Object.fromEntries(reads)).to.deep.equal({one: 1, base: 1, two: 1});
  });

  it('reports every ambiguous base-product and group cause with specific identifiers', () => {
    const result = checks(
      dataset([
        product('base', {}, {variationGroups: ['group'], variationAttributes: [dimension()]}),
        product('base', {}, {variants: ['v'], variationAttributes: [dimension('size')]}),
        product('group', {color: 'red'}, {variants: ['v']}),
        product('group', {color: 'red'}, {variants: ['other']}),
        product('v', {color: 'red'}),
        product('other', {color: 'blue'}),
      ]),
    );
    const expected = [
      'Base product "base" appears more than once in supplied catalog "catalog". Supply one matching export snapshot with one record per product ID in each catalog.',
      'Variation group "group" appears more than once in supplied catalog "catalog". Supply one matching export snapshot with one record per product ID in each catalog.',
      'Supplied records for variation group "group" list different product relationships. Export matching files with consistent relationships.',
      'Supplied records for base product "base" contain different variation attribute definitions. Export matching files with consistent definitions.',
      'Supplied records for base product "base" list different product relationships. Export matching files with consistent relationships.',
    ];
    for (const check of Object.values(result)) {
      expect(check.status, check.errorCode).to.equal('not_assessed');
      expect(check.missingInputs, check.errorCode).to.deep.equal(expected);
    }
  });

  it('reports missing definitions once and excludes that family from downstream comparisons', () => {
    const result = checks(
      dataset([
        product('complete', {}, {variants: ['red', 'blue'], variationAttributes: [dimension()]}),
        product('red', {color: 'red'}),
        product('blue', {color: 'blue'}),
        product('incomplete', {}, {variants: ['unknown']}),
        product('unknown'),
      ]),
    );
    for (const key of [
      'variation_definition_invalid',
      'variation_value_missing',
      'variation_value_invalid',
      'variation_combination_duplicate',
    ]) {
      const check = result[key].toJson();
      expect(check.status, key).to.equal('passed');
      expect(check.affected_scope.assessed_count, key).to.equal(1);
      expect(check.affected_scope.affected_count, key).to.equal(0);
      expect(check.missing_inputs, key).to.deep.equal([]);
      expect(check.affected_scope.excluded_count, key).to.equal(1);
      expect(check.affected_scope.scope_notes.join(' '), key).to.include('variation_attribute_missing');
      expect(check.affected_scope.scope_notes.join(' '), key).to.include('incomplete');
      expect(check.affected_scope.scope_notes.join(' '), key).to.include('they are not compared here.');
      expect(check.affected_scope.scope_notes.join(' '), key).not.to.include('remain unverified');
    }
    const missing = result['variation_attribute_missing']?.toJson();
    expect(missing, 'registered missing-definition check').not.to.equal(undefined);
    expect(missing!.status).to.equal('failed');
    expect(missing!.priority).to.equal('WARNING');
    expect(missing!.affected_scope.assessed_count).to.equal(2);
    expect(missing!.affected_scope.affected_count).to.equal(1);
    expect(missing!.findings[0].examples.join(' ')).to.include('incomplete');
    expect(result['variation_attribute_missing'].affectedEntities.map((entity) => entity.productId)).to.deep.equal([
      'incomplete',
    ]);
    const html = renderHtml({checks: Object.values(result).map((check) => check.toJson())});
    expect(html).to.include('Warnings to Review');
    expect(html).to.include('1 of 2 product families checked');
  });

  it('keeps group mismatch inapplicable when an incomplete family has no groups', () => {
    const check = checks(dataset([product('incomplete', {}, {variants: ['v']}), product('v')]))[
      'variation_group_mismatch'
    ].toJson();
    expect(check.status).to.equal('not_applicable');
    expect(check.missing_inputs).to.deep.equal([]);
    expect(check.description).to.include('No variation groups');
  });

  it('does not pass downstream checks when every family lacks definitions', () => {
    const result = checks(dataset([product('base', {}, {variants: ['v']}), product('v')]));
    for (const id of [
      'variation_definition_invalid',
      'variation_value_missing',
      'variation_value_invalid',
      'variation_combination_duplicate',
    ]) {
      const check = result[id].toJson();
      expect(check.status, id).to.equal('not_assessed');
      expect(check.affected_scope.assessed_count, id).to.equal(null);
      expect(check.affected_scope.excluded_count, id).to.equal(1);
      expect(check.missing_inputs.join(' '), id).to.include('variation_attribute_missing');
    }
  });

  it('retains partial counts for unresolved shared definitions in another family', () => {
    const result = checks(
      dataset([
        product('complete', {}, {variants: ['red'], variationAttributes: [dimension()]}),
        product('red', {color: 'red'}),
        product('unresolved', {}, {variants: ['v'], variationAttributes: [dimension('color', [], {shared: true})]}),
        product('v', {color: 'red'}),
      ]),
    );
    const check = result['variation_definition_invalid'].toJson();
    expect(check.status).to.equal('partial');
    expect(check.affected_scope.assessed_count).to.equal(1);
    expect(renderHtml({checks: [check]})).to.include(
      'No issues found in 1 product family; however, other comparisons remain unverified.',
    );
    expect(result['variation_attribute_missing'].status).to.equal('passed');
  });

  it('keeps actual groups unassessed when their family dimensions are missing', () => {
    const check = checks(
      dataset([
        product('incomplete', {}, {variationGroups: ['group']}),
        product('group', {color: 'red'}, {variants: ['v']}),
        product('v', {color: 'red'}),
      ]),
    )['variation_group_mismatch'].toJson();
    expect(check.status).to.equal('not_assessed');
    expect(check.affected_scope.assessed_count).to.equal(null);
    expect(check.missing_inputs).to.have.length(1);
  });

  it('reports missing definitions for a family with only variation groups', () => {
    const result = checks(
      dataset([
        product('base', {}, {variationGroups: ['group']}),
        product('group', {color: 'red'}, {variants: ['v']}),
        product('v', {color: 'red'}),
      ]),
    );
    expect(result['variation_attribute_missing']?.status).to.equal('failed');
    expect(result['variation_attribute_missing'].toJson().affected_scope.assessed_count).to.equal(1);
    expect(result['variation_group_mismatch'].missingInputs.join(' ')).to.include('variation_attribute_missing');
  });

  it('does not flag missing shared definitions as absent local declarations', () => {
    const result = checks(
      dataset([
        product('base', {}, {variants: ['v'], variationAttributes: [dimension('color', [], {shared: true})]}),
        product('v', {color: 'red'}),
      ]),
    );
    expect(result['variation_attribute_missing']?.status).to.equal('passed');
    expect(result['variation_definition_invalid'].status).to.equal('not_assessed');
  });

  it('checks declarations on a group-only base even when the group export is missing', () => {
    const result = checks(dataset([product('base', {}, {variationGroups: ['absent-group']})]));
    expect(result['variation_attribute_missing'].status).to.equal('failed');
    expect(result['variation_group_mismatch'].status).to.equal('not_assessed');
  });

  it('includes a base when the storefront assigns its omitted group', () => {
    const data = dataset([product('base', {}, {variationGroups: ['absent-group']})]);
    data.sites.push(createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'}));
    data.catalogs.push(
      createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['absent-group', 'category']]}),
    );
    const result = checks(data, {siteId: 'S'});
    expect(result['variation_attribute_missing'].status).to.equal('failed');
    expect(result['variation_group_mismatch'].status).to.equal('not_assessed');
  });

  it('does not require base declarations on an explicitly typed orphan group', () => {
    const group = product('group', {color: 'red'}, {variants: ['v']});
    group.productType = 'variation-group';
    const result = checks(dataset([group, product('v', {color: 'red'})]));
    expect(result['variation_attribute_missing'].status).to.equal('not_assessed');
    expect(result['variation_attribute_missing'].findings).to.deep.equal([]);
    expect(result['variation_group_mismatch'].status).to.equal('not_assessed');
  });

  it('preserves group comparisons despite an unrelated incomplete family', () => {
    const check = checks(
      dataset([
        product('complete', {}, {variationGroups: ['group'], variationAttributes: [dimension()]}),
        product('group', {color: 'red'}, {variants: ['v']}),
        product('v', {color: 'red'}),
        product('incomplete', {}, {variants: ['unknown']}),
        product('unknown'),
      ]),
    )['variation_group_mismatch'].toJson();
    expect(check.status).to.equal('passed');
    expect(check.affected_scope.assessed_count).to.equal(1);
    expect(check.missing_inputs).to.deep.equal([]);
  });

  it('discloses excluded missing values without requesting the same correction under invalid values', () => {
    const result = checks(
      dataset([
        product('base', {}, {variants: ['red', 'missing'], variationAttributes: [dimension()]}),
        product('red', {color: 'red'}),
        product('missing'),
      ]),
    );
    const missing = result['variation_value_missing'].toJson();
    expect(missing.status).to.equal('failed');
    expect(missing.affected_scope.affected_count).to.equal(1);
    expect(missing.affected_scope.occurrence_count).to.equal(1);
    const invalid = result['variation_value_invalid'].toJson();
    expect(invalid.status).to.equal('partial');
    expect(invalid.affected_scope.assessed_count).to.equal(1);
    expect(invalid.findings).to.deep.equal([]);
    expect(invalid.missing_inputs).to.deep.equal([
      'Variant "missing" cannot be checked for invalid variation values because variation attribute "color" is missing from the supplied exports, even after checking the base product for a fallback value.',
    ]);
    expect(invalid.missing_inputs.join(' ')).not.to.include("An exported value for 'missing'");
  });

  it('matches the definition descriptions for failed and review results', () => {
    for (const definition of GUIDANCE_ADDITIONS.values()) {
      for (const status of ['failed', 'review'] as const) {
        const result = createResult(definition, ['variant'], [], new ScopeMetrics(), {findingStatus: status});
        expect(result.status).to.equal(status);
        expect(result.description).to.equal(definition.description);
        expect(result.toJson().description).to.equal(definition.description);
      }
    }
  });

  it('excludes an unconfirmed additional family without blocking connected checks', () => {
    const data = siteDataset([
      product('other', {}, {variants: ['other-v'], variationAttributes: [dimension()]}),
      product('other-v', {color: 'red'}),
    ]);
    for (const check of Object.values(checks(data, {siteId: 'S'}))) {
      const expected = check.errorCode === 'variation_group_mismatch' ? 'not_applicable' : 'passed';
      expect(check.status, check.errorCode).to.equal(expected);
      expect(check.missingInputs, check.errorCode).to.deep.equal([]);
      expect(check.affectedScope!.excludedCount, check.errorCode).to.equal(1);
      expect(
        check.affectedScope!.scopeNotes.some(
          (note) => note.includes('1 source-family anchor') && note.includes('additional catalogs'),
        ),
        check.errorCode,
      ).to.equal(true);
    }
  });

  it('keeps all unconfirmed families unassessed with an exclusion disclosure', () => {
    const data = siteDataset(
      [product('other', {}, {variants: ['other-v'], variationAttributes: [dimension()]}), product('other-v')],
      {connected: false},
    );
    for (const check of Object.values(checks(data, {siteId: 'S'}))) {
      const key = check.errorCode;
      expect(check.status, key).to.equal('not_assessed');
      expect(
        check.missingInputs.some((gap) => gap.includes('site-connected')),
        key,
      ).to.equal(true);
      expect(
        check.missingInputs.some((gap) => gap.includes('families found only in additional catalogs')),
        key,
      ).to.equal(false);
      expect(check.affectedScope!.excludedCount, key).to.equal(1);
      expect(check.affectedScope!.assessedCount, key).to.equal(0);
      expect(check.findings, key).to.deep.equal([]);
      expect(check.affectedEntities, key).to.deep.equal([]);
    }
  });

  it('keeps a missing storefront export unassessed', () => {
    const data = siteDataset([], {storefront: false});
    for (const check of Object.values(checks(data, {siteId: 'S'}))) {
      const key = check.errorCode;
      expect(check.status, key).to.equal('not_assessed');
      expect(
        check.missingInputs.some((gap) => gap.includes('storefront catalog') && gap.includes('store')),
        key,
      ).to.equal(true);
      expect(check.affectedScope!.excludedCount, key).to.equal(1);
      expect(check.findings, key).to.deep.equal([]);
    }
  });

  it('does not leak variation findings or gaps from excluded source anchors', () => {
    const data = siteDataset([
      product(
        'other',
        {},
        {
          variants: ['missing', 'invalid', 'one', 'two', 'absent'],
          variationGroups: ['other-group'],
          variationAttributes: [dimension()],
        },
      ),
      product('missing'),
      product('invalid', {color: 'green'}),
      product('one', {color: 'red'}),
      product('two', {color: 'red'}),
      product('other-group', {color: 'blue'}, {variants: ['one']}),
      product('bad-definition', {}, {variationAttributes: [dimension(), dimension()]}),
      product('standalone'),
    ]);
    for (const check of Object.values(checks(data, {siteId: 'S'}))) {
      const key = check.errorCode;
      expect(['passed', 'not_applicable'], key).to.include(check.status);
      expect(check.affectedScope!.excludedCount, key).to.equal(4);
      expect(check.findings, key).to.deep.equal([]);
      expect(check.affectedEntities, key).to.deep.equal([]);
      expect(check.missingInputs, key).to.deep.equal([]);
      expect(check.affectedScope!.affectedCount, key).to.equal(0);
    }
  });

  it('counts exclusions by source anchors, not base families', () => {
    const data = siteDataset([
      product('other', {}, {variationGroups: ['g1', 'g2'], variationAttributes: [dimension()]}),
      product('g1', {}, {variants: ['v1']}),
      product('g2', {}, {variants: ['v2']}),
      product('v1'),
      product('v2'),
      product('standalone'),
    ]);
    for (const check of Object.values(checks(data, {siteId: 'S'}))) {
      expect(check.affectedScope!.excludedCount).to.equal(3);
      expect(check.affectedScope!.scopeNotes.some((note) => note.includes('3 source-family anchors'))).to.equal(true);
    }
  });

  it('preserves variation exclusions and notes through engine serialization', async () => {
    for (const [connected, storefront] of [
      [true, true],
      [false, true],
      [false, false],
    ]) {
      const data = siteDataset(
        [product('other', {}, {variants: ['other-v'], variationAttributes: [dimension()]}), product('other-v')],
        {connected, storefront},
      );
      const output = await analyze(createParsingResult({dataset: data}), {
        siteId: 'S',
        catalogIds: [],
        startedAt: new Date(Date.UTC(2026, 10, 30)),
      });
      const serialized = JSON.parse(JSON.stringify(output));
      const results = serialized.checks.filter((check: {error_code: string}) =>
        [
          'variation_definition_invalid',
          'variation_attribute_missing',
          'variation_value_missing',
          'variation_value_invalid',
          'variation_combination_duplicate',
          'variation_group_mismatch',
        ].includes(check.error_code),
      );
      expect(results).to.have.length(6);
      for (const check of results) {
        const scope = check.affected_scope;
        const label = `connected=${connected} storefront=${storefront} ${check.error_code}`;
        expect(scope.excluded_count, label).to.equal(1);
        expect(
          scope.scope_notes.some((note: string) => note.includes('source-family anchor')),
          label,
        ).to.equal(true);
        expect(scope.assessed_count, label).to.equal(connected ? (check.status === 'not_applicable' ? 0 : 1) : null);
        expect(Boolean(check.missing_inputs.length), label).to.equal(!connected);
      }
    }
  });

  it('detects issues in a supplied family without claiming live completeness', () => {
    const data = dataset([
      product(
        'master',
        {},
        {
          variants: ['missing', 'invalid', 'one', 'two'],
          variationGroups: ['group'],
          variationAttributes: [dimension()],
        },
      ),
      product('missing'),
      product('invalid', {color: 'green'}),
      product('one', {color: 'red'}),
      product('two', {color: 'red'}),
      product('group', {color: 'blue'}, {variants: ['one']}),
    ]);
    const result = checks(data);
    expect(result['variation_definition_invalid'].status).to.equal('passed');
    for (const [key, status] of [
      ['variation_value_missing', 'failed'],
      ['variation_value_invalid', 'failed'],
      ['variation_combination_duplicate', 'review'],
      ['variation_group_mismatch', 'failed'],
    ]) {
      const check = result[key];
      expect(check.status, key).to.equal(status);
      expect(check.findings.length, key).to.be.greaterThan(0);
      expect(check.affectedEntities.length, key).to.be.greaterThan(0);
      expect(check.affectedScope!.affectedCount, key).to.equal(1);
      expect(check.affectedScope!.assessedCount, key).to.equal(1);
      expect(check.affectedScope!.basis, key).to.contain('Supplied');
    }
  });

  it('counts many missing or invalid values as one family with all occurrences', () => {
    for (const [values, key] of [
      [{}, 'variation_value_missing'],
      [{color: 'green'}, 'variation_value_invalid'],
    ] as const) {
      const data = dataset([
        product('master', {}, {variants: identifiers, variationAttributes: [dimension()]}),
        ...identifiers.map((identifier) => product(identifier, values)),
      ]);
      const result = checks(data)[key];
      expect(result.status, key).to.equal('failed');
      expect(result.affectedScope!.affectedCount, key).to.equal(1);
      expect(result.affectedScope!.assessedCount, key).to.equal(1);
      expect(result.affectedScope!.occurrenceCount, key).to.equal(25);
      expect(new Set(result.affectedEntities.map((entity) => entity.productId)), key).to.deep.equal(
        new Set(identifiers),
      );
      expect(result.findings[0].examples, key).to.have.length(10);
    }
  });

  it('reports many duplicate combinations as one review with all variant entities', () => {
    const data = dataset([
      product('master', {}, {variants: identifiers, variationAttributes: [dimension()]}),
      ...identifiers.map((identifier) => product(identifier, {color: 'red'})),
    ]);
    const result = checks(data)['variation_combination_duplicate'];
    expect(result.status).to.equal('review');
    expect(result.affectedScope!.affectedCount).to.equal(1);
    expect(result.affectedScope!.occurrenceCount).to.equal(1);
    expect(new Set(result.affectedEntities.map((entity) => entity.productId))).to.deep.equal(new Set(identifiers));
  });

  it('has stable unique IDs for empty input and does not pass', () => {
    const results = runVariationChecks(createDataset());
    expect(results).to.have.length(6);
    expect(new Set(results.map((check) => check.errorCode)).size).to.equal(6);
    expect(results.every((check) => check.status === 'not_assessed')).to.equal(true);
    expect(new Set(GUIDANCE_ADDITIONS.keys())).to.deep.equal(new Set(results.map((check) => check.errorCode)));
  });

  it('finds no applicable variation family in a standalone catalog', () => {
    const statuses = new Set(Object.values(checks(dataset([product('standalone')]))).map((check) => check.status));
    expect(statuses).to.deep.equal(new Set(['not_applicable']));
  });

  it('uses default value IDs for a valid single dimension', () => {
    const data = dataset([
      product('master', {}, {variants: ['red', 'blue'], variationAttributes: [dimension()]}),
      product('red', {color: 'red'}),
      product('blue', {color: 'blue'}),
    ]);
    const result = checks(data);
    for (const key of [
      'variation_definition_invalid',
      'variation_value_missing',
      'variation_value_invalid',
      'variation_combination_duplicate',
    ]) {
      expect(result[key].status, key).to.equal('passed');
      expect(result[key].findings, key).to.deep.equal([]);
    }
    expect(result['variation_group_mismatch'].status).to.equal('not_applicable');
  });

  it('compares complete tuples for valid multiple dimensions', () => {
    const data = dataset([
      product(
        'master',
        {},
        {variants: ['small', 'large'], variationAttributes: [dimension(), dimension('size', ['S', 'L'])]},
      ),
      product('small', {color: 'red', size: 'S'}),
      product('large', {color: 'red', size: 'L'}),
    ]);
    expect(checks(data)['variation_combination_duplicate'].status).to.equal('passed');
  });

  it('reports a missing variant dimension as absent from the supplied exports', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension(), dimension('size', ['S', 'L'])]}),
      product('v', {color: 'red'}),
    ]);
    const check = checks(data)['variation_value_missing'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples[0]).to.contain('size');
    expect(check.findings[0].examples[0]).to.contain('supplied exports');
  });

  it('detects values outside the supplied allowed IDs', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {color: 'green'}),
    ]);
    const check = checks(data)['variation_value_invalid'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples[0]).to.contain('green');
  });

  it('requires review only for duplicate full combinations', () => {
    const data = dataset([
      product('master', {}, {variants: ['one', 'two'], variationAttributes: [dimension()]}),
      product('one', {color: 'red'}),
      product('two', {color: 'red'}),
    ]);
    const check = checks(data)['variation_combination_duplicate'];
    expect(check.status).to.equal('review');
    expect(check.findings[0].examples[0]).to.contain('one, two');
  });

  it('does not treat incomplete combinations as duplicates', () => {
    const data = dataset([
      product('master', {}, {variants: ['one', 'two'], variationAttributes: [dimension(), dimension('size', ['S'])]}),
      product('one', {color: 'red'}),
      product('two', {color: 'red'}),
    ]);
    expect(checks(data)['variation_combination_duplicate'].status).to.equal('not_assessed');
    expect(checks(data)['variation_value_missing'].status).to.equal('failed');
    expect(checks(data)['variation_combination_duplicate'].affectedScope!.assessedCount).to.equal(0);
  });

  it('reports partial duplicate coverage when another variant cannot be compared', () => {
    const check = checks(
      dataset([
        product('master', {}, {variants: ['red', 'blue', 'unknown'], variationAttributes: [dimension()]}),
        product('red', {color: 'red'}),
        product('blue', {color: 'blue'}),
        product('unknown'),
      ]),
    )['variation_combination_duplicate'].toJson();
    expect(check.status).to.equal('partial');
    expect(check.affected_scope.assessed_count).to.equal(1);
    expect(check.findings).to.deep.equal([]);
    expect(check.missing_inputs).not.to.be.empty;
  });

  it('retains duplicate findings when another variant cannot be compared', () => {
    const check = checks(
      dataset([
        product('master', {}, {variants: ['one', 'two', 'unknown'], variationAttributes: [dimension()]}),
        product('one', {color: 'red'}),
        product('two', {color: 'red'}),
        product('unknown'),
      ]),
    )['variation_combination_duplicate'].toJson();
    expect(check.status).to.equal('review');
    expect(check.findings).not.to.be.empty;
    expect(check.missing_inputs).not.to.be.empty;
  });

  it('accepts partial group restrictions', () => {
    const data = dataset([
      product(
        'master',
        {},
        {variants: ['v'], variationGroups: ['group'], variationAttributes: [dimension(), dimension('size', ['S'])]},
      ),
      product('group', {color: 'red'}, {variants: ['v']}),
      product('v', {color: 'red', size: 'S'}),
    ]);
    const result = checks(data);
    expect(result['variation_value_missing'].status).to.equal('passed');
    expect(result['variation_group_mismatch'].status).to.equal('passed');
  });

  it('does not let a group implicitly claim every master variant', () => {
    const data = dataset([
      product('master', {}, {variants: ['blue'], variationGroups: ['red-group'], variationAttributes: [dimension()]}),
      product('red-group', {color: 'red'}),
      product('blue', {color: 'blue'}),
    ]);
    expect(checks(data)['variation_group_mismatch'].status).to.equal('not_applicable');
  });

  it('has no applicable comparison for a group without restrictions', () => {
    const data = dataset([
      product('base', {}, {variationGroups: ['group'], variationAttributes: [dimension()]}),
      product('group', {}, {variants: ['v']}),
      product('v', {color: 'red'}),
    ]);
    const check = checks(data)['variation_group_mismatch'];
    expect(check.status).to.equal('not_applicable');
    expect(check.affectedScope!.assessedCount).to.equal(0);
  });

  it('does not count a missing member restricted value as a successful group comparison', () => {
    const data = dataset([
      product('base', {}, {variationGroups: ['group'], variationAttributes: [dimension()]}),
      product('group', {color: 'red'}, {variants: ['v']}),
      product('v'),
    ]);
    const check = checks(data)['variation_group_mismatch'];
    expect(check.status).to.equal('not_assessed');
    expect(check.findings).to.deep.equal([]);
    expect(check.affectedScope!.assessedCount).to.equal(0);
  });

  it('leaves value checks inapplicable when only offline variants exist', () => {
    const data = dataset([
      product('base', {}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {}, {online: new Map([['default', 'false']])}),
    ]);
    for (const key of ['variation_value_missing', 'variation_value_invalid', 'variation_combination_duplicate']) {
      expect(checks(data)[key].status, key).to.equal('not_applicable');
      expect(checks(data)[key].affectedScope!.assessedCount, key).to.equal(0);
    }
  });

  it('compares all supplied catalogs by default', () => {
    const data = dataset([product('base', {}, {variants: ['v'], variationAttributes: [dimension()]})]);
    const variant = product('v', {color: 'green'}, {catalogId: 'other'});
    data.catalogs.push(createCatalog({catalogId: 'other', source: 'other.xml', products: [variant]}));
    const prepared = prepareDataset(createParsingResult({dataset: data}), {siteId: '', catalogIds: []});
    expect(prepared.selectedCatalogIds).to.deep.equal(['catalog', 'other']);
    for (const supplied of [data, prepared]) {
      expect(checks(supplied)['variation_value_invalid'].status).to.equal('failed');
    }
  });

  it('does not guess context values when several sites are unselected', () => {
    const data = dataset([product('base', {}, {variants: ['v'], variationAttributes: [dimension()]}), product('v')]);
    data.sites.push(
      createSite({siteId: 'A', source: 'a.xml', catalogId: 'catalog'}),
      createSite({siteId: 'B', source: 'b.xml', catalogId: 'catalog'}),
    );
    expect(Object.values(checks(data)).every((check) => check.status === 'not_assessed')).to.equal(true);
  });

  it('keeps conflicting base dimension snapshots unassessed', () => {
    const data = dataset([product('base', {}, {variants: ['v'], variationAttributes: [dimension()]}), product('v')]);
    const overlay = product('base', {}, {catalogId: 'other', variationAttributes: [dimension('color', ['green'])]});
    data.catalogs.push(createCatalog({catalogId: 'other', source: 'other.xml', products: [overlay]}));
    const result = checks(data, {catalogIds: ['catalog', 'other']});
    for (const check of Object.values(result)) {
      expect(check.status, check.errorCode).to.equal(
        check.errorCode === 'variation_group_mismatch' ? 'not_applicable' : 'not_assessed',
      );
    }
  });

  it('requires explicit group membership to match the provided restrictions', () => {
    const data = dataset([
      product('master', {}, {variationGroups: ['red-group'], variationAttributes: [dimension()]}),
      product('red-group', {color: 'red'}, {variants: ['blue']}),
      product('blue', {color: 'blue'}),
    ]);
    const check = checks(data)['variation_group_mismatch'];
    expect(check.status).to.equal('failed');
    expect(check.findings[0].examples[0]).to.contain('linked variant blue');
  });

  it('requires a group partial value to belong to the allowed values', () => {
    const data = dataset([
      product('master', {}, {variationGroups: ['g'], variationAttributes: [dimension()]}),
      product('g', {color: 'purple'}),
    ]);
    expect(checks(data)['variation_value_invalid'].status).to.equal('failed');
    expect(checks(data)['variation_value_missing'].status).to.equal('not_applicable');
  });

  it('detects empty and duplicate dimension identifiers', () => {
    const bad = [dimension(), dimension(), dimension('', undefined, {variation: 'empty'})];
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: bad}),
      product('v', {color: 'red'}),
    ]);
    const result = checks(data);
    expect(result['variation_definition_invalid'].status).to.equal('failed');
    expect(
      result['variation_definition_invalid'].findings[0].examples.some((example) => example.includes('repeated')),
    ).to.equal(true);
    expect(result['variation_value_missing'].status).to.equal('not_assessed');
  });

  for (const [attribute, variation, example] of [
    ['color', 'size', null],
    ['', '', 'tshirt: missing attribute-id and variation-attribute-id'],
    ['', 'size', 'tshirt: missing attribute-id; variation-attribute-id=size'],
    ['color', '', 'tshirt: missing variation-attribute-id; attribute-id=color'],
    ['   ', 'size', 'tshirt: missing attribute-id; variation-attribute-id=size'],
    ['color', '   ', 'tshirt: missing variation-attribute-id; attribute-id=color'],
  ] as const) {
    it(`identifies available variation identifiers for attribute=${JSON.stringify(attribute)}, variation=${JSON.stringify(variation)}`, () => {
      const data = dataset([
        product('tshirt', {}, {variationAttributes: [dimension(attribute, undefined, {variation})]}),
      ]);
      const check = checks(data)['variation_definition_invalid'];
      expect(check.status).to.equal(example === null ? 'passed' : 'failed');
      expect(check.findings).to.deep.equal(example === null ? [] : [{examples: [example], count: 1}]);
    });
  }

  it('explains definition errors and missing information separately without redundant messages', () => {
    const errorMessage =
      'Variant and group values cannot be checked because the variation attribute definitions for base product "base" contain errors.';
    const gapMessage =
      'Variant and group values cannot be checked because information needed to interpret the variation attribute definitions for base product "base" is missing or conflicting.';
    const invalid = dimension('', undefined, {variation: 'invalid'});
    const unresolved = dimension('color', [], {shared: true});
    for (const [definitions, expected] of [
      [[invalid], [errorMessage]],
      [[unresolved], [gapMessage]],
      [
        [invalid, unresolved],
        [errorMessage, gapMessage],
      ],
    ] as Array<[VariationAttributeDefinition[], string[]]>) {
      const result = checks(
        dataset([
          product('base', {}, {variants: ['v'], variationGroups: ['g'], variationAttributes: definitions}),
          product('v'),
          product('g', {}, {variants: ['v']}),
        ]),
      );
      for (const id of [
        'variation_value_missing',
        'variation_value_invalid',
        'variation_combination_duplicate',
        'variation_group_mismatch',
      ]) {
        expect(result[id].status, id).to.equal('not_assessed');
        expect(result[id].missingInputs, id).to.deep.equal(expected);
      }
    }
  });

  it('reports duplicate allowed value IDs', () => {
    const data = dataset([product('master', {}, {variationAttributes: [dimension('color', ['red', 'red'])]})]);
    expect(checks(data)['variation_definition_invalid'].status).to.equal('failed');
  });

  it('resolves shared definitions in the declaring catalog', () => {
    const reference = dimension('color', [], {variation: 'shared-colors', shared: true});
    const data = dataset(
      [product('master', {}, {variants: ['v'], variationAttributes: [reference]}), product('v', {color: 'red'})],
      {variationAttributes: [dimension('color', undefined, {variation: 'shared-colors'})]},
    );
    expect(checks(data)['variation_value_invalid'].status).to.equal('passed');
  });

  it('leaves conflicting resolved shared definitions unassessed in either order', () => {
    for (const reverse of [false, true]) {
      const reference = dimension('color', [], {variation: 'shared-colors', shared: true});
      const data = dataset(
        [product('base', {}, {variants: ['v'], variationAttributes: [reference]}), product('v', {color: 'red'})],
        {variationAttributes: [dimension('color', ['red'], {variation: 'shared-colors'})]},
      );
      const overlay = product('base', {}, {catalogId: 'other', variants: ['v'], variationAttributes: [reference]});
      data.catalogs.push(
        createCatalog({
          catalogId: 'other',
          source: 'other.xml',
          products: [overlay],
          variationAttributes: [dimension('color', ['blue'], {variation: 'shared-colors'})],
        }),
      );
      if (reverse) data.catalogs.reverse();
      const prepared = prepareDataset(createParsingResult({dataset: data}), {siteId: '', catalogIds: []});
      for (const check of Object.values(checks(prepared))) {
        const label = `reverse=${reverse} ${check.errorCode}`;
        if (check.errorCode === 'variation_attribute_missing') {
          expect(check.status, label).to.equal('passed');
          expect(check.toJson().affected_scope.assessed_count, label).to.equal(1);
          continue;
        }
        const hasGroups = check.errorCode === 'variation_group_mismatch';
        expect(check.status, label).to.equal(hasGroups ? 'not_applicable' : 'not_assessed');
        if (hasGroups) expect(check.missingInputs, label).to.deep.equal([]);
        else expect(check.missingInputs.length, label).to.be.greaterThan(0);
        expect(check.findings, label).to.deep.equal([]);
        expect(check.affectedScope!.assessedCount, label).to.equal(0);
        expect(check.affectedScope!.affectedCount, label).to.equal(0);
      }
    }
  });

  it('does not hide a later missing shared definition behind the first resolved declaration', () => {
    const reference = dimension('color', [], {variation: 'shared-colors', shared: true});
    const data = dataset(
      [product('base', {}, {variants: ['v'], variationAttributes: [reference]}), product('v', {color: 'red'})],
      {variationAttributes: [dimension('color', undefined, {variation: 'shared-colors'})]},
    );
    const overlay = product('base', {}, {catalogId: 'other', variationAttributes: [reference]});
    data.catalogs.push(createCatalog({catalogId: 'other', source: 'other.xml', products: [overlay]}));
    const result = checks(data, {catalogIds: ['catalog', 'other']});
    for (const check of Object.values(result)) {
      expect(check.status, check.errorCode).to.equal(
        check.errorCode === 'variation_attribute_missing'
          ? 'passed'
          : check.errorCode === 'variation_group_mismatch'
            ? 'not_applicable'
            : 'not_assessed',
      );
    }
  });

  it('compares matching resolved shared definitions', () => {
    const reference = dimension('color', [], {variation: 'shared-colors', shared: true});
    const data = dataset(
      [product('base', {}, {variants: ['v'], variationAttributes: [reference]}), product('v', {color: 'red'})],
      {variationAttributes: [dimension('color', undefined, {variation: 'shared-colors'})]},
    );
    const overlay = product('base', {}, {catalogId: 'other', variationAttributes: [reference]});
    data.catalogs.push(
      createCatalog({
        catalogId: 'other',
        source: 'other.xml',
        products: [overlay],
        variationAttributes: [dimension('color', ['blue', 'red'], {variation: 'shared-colors'})],
      }),
    );
    const result = checks(data, {catalogIds: ['catalog', 'other']});
    expect(result['variation_definition_invalid'].status).to.equal('passed');
    expect(result['variation_value_invalid'].status).to.equal('passed');
  });

  it('treats a missing shared definition as unknown, not an invalid variant', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension('color', [], {shared: true})]}),
      product('v'),
    ]);
    const result = checks(data);
    expect(result['variation_definition_invalid'].status).to.equal('not_assessed');
    expect(result['variation_value_missing'].status).to.equal('not_assessed');
    expect(result['variation_value_missing'].findings).to.deep.equal([]);
  });

  it('does not guess shared definitions from another catalog', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension('color', [], {shared: true})]}),
      product('v', {color: 'red'}),
    ]);
    data.catalogs.push(createCatalog({catalogId: 'other', source: 'other.xml', variationAttributes: [dimension()]}));
    expect(checks(data, {catalogIds: ['catalog', 'other']})['variation_value_invalid'].status).to.equal('not_assessed');
  });

  it('does not count a missing referenced variant definition as a missing dimension value', () => {
    const data = dataset([product('master', {}, {variants: ['missing'], variationAttributes: [dimension()]})]);
    const result = checks(data);
    expect(result['variation_value_missing'].status).to.equal('not_assessed');
    expect(result['variation_value_missing'].findings).to.deep.equal([]);
  });

  it('reports a supplied missing value and keeps the missing product gap in a partial catalog', () => {
    const data = dataset([
      product('master', {}, {variants: ['v', 'omitted'], variationAttributes: [dimension()]}),
      product('v'),
    ]);
    const result = checks(data);
    expect(result['variation_value_missing'].status).to.equal('failed');
    expect(result['variation_value_missing'].missingInputs.join(' ')).to.contain('omitted');
    expect(result['variation_value_missing'].affectedEntities).to.have.length(1);
  });

  it('leaves validity unassessed without explicit allowed values', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension('color', [])]}),
      product('v', {color: 'green'}),
    ]);
    const result = checks(data);
    expect(result['variation_value_invalid'].status).to.equal('not_assessed');
    expect(result['variation_value_invalid'].findings).to.deep.equal([]);
  });

  it('accepts a supplied base custom value as the variant fallback', () => {
    const data = dataset([
      product('master', {color: 'red'}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v'),
    ]);
    const result = checks(data);
    expect(result['variation_value_missing'].status).to.equal('passed');
    expect(result['variation_value_invalid'].status).to.equal('passed');
  });

  it('lets the variant own value override the base fallback', () => {
    const data = dataset([
      product('master', {color: 'red'}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {color: 'blue'}),
    ]);
    expect(checks(data)['variation_value_invalid'].status).to.equal('passed');
  });

  it('needs type proof before advising on equivalent integer spellings', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension('size', ['1', '2'])]}),
      product('v', {size: '01'}),
    ]);
    const result = checks(data);
    expect(result['variation_value_invalid'].status).to.equal('not_assessed');
    expect(result['variation_value_invalid'].findings).to.deep.equal([]);
  });

  it('needs type proof for integer-equivalent group values without recording metrics', () => {
    for (const [restricted, member] of [
      ['1', '01'],
      ['01', '1'],
    ]) {
      const data = dataset([
        product('base', {}, {variationGroups: ['group'], variationAttributes: [dimension('size', ['1', '01'])]}),
        product('group', {size: restricted}, {variants: ['v']}),
        product('v', {size: member}),
      ]);
      const result = checks(data);
      expect(result['variation_value_invalid'].status).to.equal('passed');
      const check = result['variation_group_mismatch'];
      expect(check.status).to.equal('not_assessed');
      expect(check.missingInputs.length).to.be.greaterThan(0);
      expect(check.findings).to.deep.equal([]);
      expect(check.affectedScope!.assessedCount).to.equal(0);
      expect(check.affectedScope!.affectedCount).to.equal(0);
      expect(check.affectedEntities).to.deep.equal([]);
    }
  });

  it('does not crash integer ambiguity detection on a large numeric value', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension('size', ['1'])]}),
      product('v', {size: `${'0'.repeat(5000)}1`}),
    ]);
    expect(checks(data)['variation_value_invalid'].status).to.equal('not_assessed');
  });

  it('distinguishes missing referenced products from duplicate records in each catalog', () => {
    const data = dataset([
      product('base', {}, {variants: ['missing', 'repeated'], variationAttributes: [dimension()]}),
      product('repeated', {color: 'red'}),
      product('repeated', {color: 'blue'}),
    ]);
    data.catalogs.push(
      createCatalog({
        catalogId: 'overlay',
        source: 'overlay.xml',
        products: [
          product('repeated', {color: 'red'}, {catalogId: 'overlay'}),
          product('repeated', {color: 'blue'}, {catalogId: 'overlay'}),
        ],
      }),
    );
    const result = checks(data);
    for (const id of ['variation_value_missing', 'variation_value_invalid', 'variation_combination_duplicate']) {
      expect(result[id].status, id).to.equal('not_assessed');
      expect(result[id].missingInputs, id).to.include.members([
        'Referenced product "missing" is missing from the supplied exports. Supply an export that includes this product.',
        'Referenced product "repeated" appears more than once in supplied catalog "catalog". Supply one matching export snapshot with one record per product ID in each catalog.',
        'Referenced product "repeated" appears more than once in supplied catalog "overlay". Supply one matching export snapshot with one record per product ID in each catalog.',
      ]);
    }
    expect(result['variation_group_mismatch'].status).to.equal('not_applicable');
  });

  it('leaves conflicting repeated variant definitions unassessed', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {color: 'red'}),
      product('v', {color: 'blue'}),
    ]);
    expect(checks(data)['variation_value_invalid'].status).to.equal('not_assessed');
  });

  it('does not union conflicting group relationships into customer findings', () => {
    const data = dataset([
      product('master', {}, {variationGroups: ['g'], variationAttributes: [dimension()]}),
      product('g', {color: 'red'}, {variants: ['one']}),
      product('one'),
      product('two'),
    ]);
    const conflicting = product('g', {color: 'red'}, {catalogId: 'overlay', variants: ['two']});
    data.catalogs.push(createCatalog({catalogId: 'overlay', source: 'overlay.xml', products: [conflicting]}));
    const result = checks(data, {catalogIds: ['catalog', 'overlay']});
    expect(Object.values(result).every((check) => check.status === 'not_assessed')).to.equal(true);
    expect(Object.values(result).every((check) => check.findings.length === 0)).to.equal(true);
  });

  it('does not let an explicit blank overlay borrow another definition', () => {
    const data = dataset([
      product('master', {}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {color: 'red'}),
    ]);
    const overlay = product('v', {color: ''}, {catalogId: 'overlay'});
    data.catalogs.push(createCatalog({catalogId: 'overlay', source: 'overlay.xml', products: [overlay]}));
    expect(checks(data, {catalogIds: ['catalog', 'overlay']})['variation_value_missing'].status).to.equal(
      'not_assessed',
    );
  });

  it('does not review duplicate combinations of explicitly offline variants', () => {
    const data = dataset([
      product('master', {}, {variants: ['one', 'two'], variationAttributes: [dimension()]}),
      product('one', {color: 'red'}),
      product('two', {color: 'red'}, {online: new Map([['default', 'false']])}),
    ]);
    expect(checks(data)['variation_combination_duplicate'].status).to.equal('not_applicable');
  });

  it('does not take a metadata default as a runtime product selection', () => {
    const data = dataset([product('master', {}, {variants: ['v'], variationAttributes: [dimension()]}), product('v')], {
      attributeDefinitions: new Map([['color', {'default-value': 'red'} as unknown as SearchDefinition]]),
    });
    expect(checks(data)['variation_value_missing'].status).to.equal('failed');
    expect(data.catalogs[0].products[1].customAttributes.size).to.equal(0);
  });

  it("does not flag another brand's family as this site's variation problem", () => {
    const data = dataset([
      product('good', {}, {variants: ['v'], variationAttributes: [dimension()]}),
      product('v', {color: 'red'}),
      product('other', {}, {variants: ['bad'], variationAttributes: [dimension()]}),
      product('bad'),
    ]);
    data.sites.push(createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'}));
    data.catalogs.push(createCatalog({catalogId: 'store', source: 'store.xml', assignments: [['good', 'category']]}));
    const result = checks(data, {siteId: 'S', catalogIds: ['catalog', 'store']});
    expect(result['variation_value_missing'].status).to.not.equal('failed');
    expect(Object.values(result).every((check) => check.findings.length === 0)).to.equal(true);
  });

  it('runs the parser output through the variation rules with a real native shape', async () => {
    const xml = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="catalog">
        <product product-id="master"><variations><attributes><variation-attribute attribute-id="color" variation-attribute-id="color">
          <variation-attribute-values><variation-attribute-value value="red"/></variation-attribute-values>
        </variation-attribute></attributes><variants><variant product-id="v"/></variants></variations></product>
        <product product-id="v"><custom-attributes><custom-attribute attribute-id="color">red</custom-attribute></custom-attributes></product>
        </catalog>`;
    const data = await loadFiles({'catalog.xml': xml});
    expect(data.inputErrors).to.deep.equal([]);
    expect(checks(data.dataset)['variation_value_missing'].status).to.equal('passed');
    expect(data.dataset.catalogs[0].products[1].customAttributes.get('color')!.get('default')).to.deep.equal(['red']);
  });

  it('detects supplied family findings in native XML', async () => {
    const xml = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="catalog">
        <product product-id="base"><variations><attributes>
          <variation-attribute attribute-id="color" variation-attribute-id="color"><variation-attribute-values>
            <variation-attribute-value value="red"/><variation-attribute-value value="blue"/>
          </variation-attribute-values></variation-attribute></attributes>
          <variants><variant product-id="missing"/><variant product-id="invalid"/>
            <variant product-id="one"/><variant product-id="two"/></variants>
          <variation-groups><variation-group product-id="group"/></variation-groups>
        </variations></product>
        <product product-id="missing"/>
        <product product-id="invalid"><custom-attributes><custom-attribute attribute-id="color">green</custom-attribute></custom-attributes></product>
        <product product-id="one"><custom-attributes><custom-attribute attribute-id="color">red</custom-attribute></custom-attributes></product>
        <product product-id="two"><custom-attributes><custom-attribute attribute-id="color">red</custom-attribute></custom-attributes></product>
        <product product-id="group"><custom-attributes><custom-attribute attribute-id="color">blue</custom-attribute></custom-attributes>
          <variations><variants><variant product-id="one"/></variants></variations></product>
        </catalog>`;
    const parsed = await loadFiles({'catalog.xml': xml});
    expect(parsed.inputErrors).to.deep.equal([]);
    const result = checks(parsed.dataset);
    for (const [key, status] of [
      ['variation_definition_invalid', 'passed'],
      ['variation_value_missing', 'failed'],
      ['variation_value_invalid', 'failed'],
      ['variation_combination_duplicate', 'review'],
      ['variation_group_mismatch', 'failed'],
    ]) {
      expect(result[key].status, key).to.equal(status);
    }
  });

  describe('native enum defaults', () => {
    /** Loads a catalog whose color attribute definition marks the first value as the default. */
    async function withNativeEnumDefault(options: {inline?: boolean; objectType?: string} = {}) {
      const definition = `<attribute-definition attribute-id="color"><type>enum-of-string</type>
          <value-definitions><value-definition default="true"><value>red</value></value-definition>
          <value-definition><value>blue</value></value-definition></value-definitions></attribute-definition>`;
      const catalog = `<catalog catalog-id="catalog"><product product-id="master"><variations><attributes>
          <variation-attribute attribute-id="color" variation-attribute-id="color"><variation-attribute-values>
          <variation-attribute-value value="red"/><variation-attribute-value value="blue"/>
          </variation-attribute-values></variation-attribute></attributes><variants><variant product-id="v"/>
          </variants></variations></product><product product-id="v"/>${
            options.inline ? `<custom-attribute-definitions>${definition}</custom-attribute-definitions>` : ''
          }</catalog>`;
      const files: Record<string, string> = {'catalog.xml': catalog};
      if (!options.inline) {
        files['meta-data.xml'] =
          `<metadata><type-extension type-id="${options.objectType ?? 'Product'}"><custom-attribute-definitions>${definition}</custom-attribute-definitions></type-extension></metadata>`;
      }
      return loadFiles(files);
    }

    it('does not take a product metadata enum default as an exported product value', async () => {
      const data = await withNativeEnumDefault();
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.productAttributeDefinitions[0].value_definitions![0].default).to.equal('true');
      const result = checks(data.dataset);
      expect(result['variation_value_missing'].status).to.equal('failed');
      expect(result['variation_value_missing'].findings.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs[0].products[1].customAttributes.size).to.equal(0);
    });

    it('does not take an inline catalog enum default as an exported product value', async () => {
      const data = await withNativeEnumDefault({inline: true});
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs[0].attributeDefinitions.get('color')!.value_definitions![0].default).to.equal(
        'true',
      );
      expect(checks(data.dataset)['variation_value_missing'].status).to.equal('failed');
      expect(data.dataset.catalogs[0].products[1].customAttributes.size).to.equal(0);
    });

    it('does not let unrelated object metadata defaults hide a missing product value', async () => {
      const data = await withNativeEnumDefault({objectType: 'Customer'});
      expect(data.dataset.productAttributeDefinitions).to.deep.equal([]);
      expect(checks(data.dataset)['variation_value_missing'].status).to.equal('failed');
    });
  });
});
