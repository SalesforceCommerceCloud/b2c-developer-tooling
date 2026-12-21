/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  createCatalog,
  createDataset,
  createParsingResult,
  createSite,
  type CheckResult,
  type Dataset,
  type SearchDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {runSearchConfigChecks} from '../../../src/operations/agentic-search-readiness/search-config-checks.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildZip} from './zip-test-helper.js';

function checkMap(dataset: Dataset, options: {siteId?: string; catalogIds?: string[]} = {}): Map<string, CheckResult> {
  const {siteId = '', catalogIds = []} = options;
  let scoped = dataset;
  if (siteId || catalogIds.length > 0) {
    scoped = prepareDataset(createParsingResult({dataset}), {siteId, catalogIds});
  }
  return new Map(runSearchConfigChecks(scoped).map((check) => [check.errorCode, check]));
}

function get(map: Map<string, CheckResult>, id: string): CheckResult {
  const result = map.get(id);
  if (!result) throw new Error(`Missing check ${id}`);
  return result;
}

/** A native definition exactly as given: only the supplied keys are present. */
function raw(values: Record<string, unknown>): SearchDefinition {
  return values as unknown as SearchDefinition;
}

function definition(values: Record<string, unknown> = {}): SearchDefinition {
  return raw({kind: 'refinement-definition', category_id: 'hats', type: 'attribute', attribute_id: 'color', ...values});
}

function catalogData(...definitions: SearchDefinition[]): Dataset {
  return createDataset({
    catalogs: [createCatalog({catalogId: 'store', source: 'catalog.xml', refinements: definitions})],
  });
}

function withTempDirectory<T>(body: (directory: string) => Promise<T>): Promise<T> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  return body(directory).finally(() => fs.rmSync(directory, {recursive: true, force: true}));
}

const SORT_NAMESPACE = 'http://www.demandware.com/xml/impex/sort/2009-05-15';

describe('operations/agentic-search-readiness/search-config-checks', () => {
  describe('SearchConfigurationTests', () => {
    it('uses the canonical definition description for every failed check', () => {
      const data = catalogData(definition({attribute_id: ''}));
      data.sites = [createSite({siteId: 'S', source: 'site.xml', catalogId: 'store'})];
      data.selectedSiteId = 'S';
      data.searchDefinitions = [
        raw({
          kind: 'sorting-rule',
          rule_id: 'invalid',
          scope: 'site',
          site_id: 'S',
          source: 'sort.xml',
          directions: ['up'],
        }),
        raw({
          kind: 'sorting-rule-assignment',
          category_id: 'hats',
          rule_id: 'missing',
          scope: 'site',
          site_id: 'S',
          source: 'sort.xml',
        }),
      ];
      const results = checkMap(data);
      expect(results.size).to.equal(3);
      for (const result of results.values()) {
        expect(result.status, result.errorCode).to.equal('failed');
        expect(result.description).to.equal(result.definition.description);
        expect(result.toJson().description).to.equal(result.definition.description);
      }
    });

    it('exposes invalid refinement settings in a native catalog export', async () => {
      const xml =
        '<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">' +
        '<refinement-definitions>' +
        '<refinement-definition type="attribute" bucket-type="none" attribute-id="brand" system="true"/>' +
        '<refinement-definition type="attribute" bucket-type="none"/>' +
        '</refinement-definitions></catalog>';
      await withTempDirectory(async (directory) => {
        const file = path.join(directory, 'catalog.xml');
        fs.writeFileSync(file, xml);
        const parsed = await loadInputs([file]);
        expect(parsed.inputErrors).to.deep.equal([]);
        const data = prepareDataset(parsed, {siteId: '', catalogIds: []});
        const result = get(checkMap(data), 'config_refinement_invalid');
        expect(result.status).to.equal('failed');
        expect(result.findings[0].count).to.equal(1);
        expect(result.findings[0].examples[0]).to.contain('store/');
        expect(result.findings[0].examples[0]).to.contain('no attribute ID');
      });
    });

    it('has stable unassessed checks for an empty dataset', () => {
      const result = checkMap(createDataset());
      expect(new Set(result.keys())).to.deep.equal(
        new Set(['config_refinement_invalid', 'config_sort_reference', 'config_sort_invalid']),
      );
      expect(new Set([...result.values()].map((check) => check.status))).to.deep.equal(new Set(['not_assessed']));
    });

    it('needs no custom attribute values for native builtin refinements', () => {
      const data = catalogData(
        ...['category', 'price', 'promotion'].map((kind) => definition({type: kind, attribute_id: ''})),
        definition({attribute_id: 'brand', system: 'true'}),
      );
      const result = get(checkMap(data), 'config_refinement_invalid');
      expect(result.status).to.equal('passed');
      expect(result.findings).to.deep.equal([]);
    });

    it('needs an attribute ID for an attribute refinement', () => {
      const result = get(checkMap(catalogData(definition({attribute_id: ''}))), 'config_refinement_invalid');
      expect(result.status).to.equal('failed');
      expect(result.findings[0].examples[0]).to.contain('no attribute ID');
    });

    it('validates known native refinement enums when they are explicit', () => {
      let data = catalogData(
        definition({sort_mode: 'alphabetical', sort_direction: 'up'}),
        definition({type: 'string'}),
      );
      const result = get(checkMap(data), 'config_refinement_invalid');
      expect(result.status).to.equal('failed');
      expect(result.findings[0].count).to.equal(3);
      data = catalogData(
        definition({sort_mode: 'value-name', sort_direction: 'ascending'}),
        definition({sort_mode: 'value-count', sort_direction: 'descending'}),
        definition({sort_mode: 'category-position'}),
      );
      expect(get(checkMap(data), 'config_refinement_invalid').status).to.equal('passed');
    });

    it('does not treat an empty explicit refinement setting as omitted', () => {
      const result = get(
        checkMap(catalogData(definition({sort_mode: '', sort_direction: ''}))),
        'config_refinement_invalid',
      );
      expect(result.status).to.equal('failed');
      expect(result.findings[0].count).to.equal(2);
    });

    it('accepts blocked refinements and inherited child omission', () => {
      const data = catalogData(
        definition({category_id: 'root'}),
        definition({kind: 'blocked-refinement-definition', category_id: 'outlet'}),
      );
      data.catalogs[0].categoryIds = ['root', 'hats', 'outlet'];
      data.catalogs[0].categoryParents = new Map([
        ['hats', 'root'],
        ['outlet', 'root'],
      ]);
      const result = get(checkMap(data), 'config_refinement_invalid');
      expect(result.status).to.equal('passed');
      expect(result.description).to.contain('Required configuration, inheritance');
      // No rule declares an absent required facet to be a configuration defect.
      expect(result.findings).to.deep.equal([]);
    });

    it('does not read missing exported refinements as a missing configuration claim', () => {
      const result = get(checkMap(catalogData()), 'config_refinement_invalid');
      expect(result.status).to.equal('not_applicable');
      expect(result.findings).to.deep.equal([]);
    });

    it('uses the storefront catalog of the selected site', () => {
      const data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'other',
            source: 'other.xml',
            refinements: [definition({sort_direction: 'up'})],
          }),
          createCatalog({
            catalogId: 'ours',
            source: 'ours.xml',
            refinements: [definition({sort_direction: 'ascending'})],
          }),
        ],
        sites: [createSite({siteId: 'SiteUS', source: 'site.xml', catalogId: 'ours'})],
      });
      const result = get(
        checkMap(data, {siteId: 'SiteUS', catalogIds: ['other', 'ours']}),
        'config_refinement_invalid',
      );
      expect(result.status).to.equal('passed');
    });

    it('does not assess a missing selected storefront catalog or an unselected multicatalog scope', () => {
      let data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'other',
            source: 'other.xml',
            refinements: [definition({sort_direction: 'up'})],
          }),
        ],
        sites: [createSite({siteId: 'SiteUS', source: 'site.xml', catalogId: 'ours'})],
      });
      const result = get(checkMap(data, {siteId: 'SiteUS'}), 'config_refinement_invalid');
      expect(result.status).to.equal('not_assessed');
      expect(result.findings).to.deep.equal([]);
      data = createDataset({
        catalogs: [
          createCatalog({
            catalogId: 'other',
            source: 'other.xml',
            refinements: [definition({sort_direction: 'up'})],
          }),
          createCatalog({catalogId: 'ours', source: 'ours.xml'}),
        ],
      });
      expect(get(checkMap(data), 'config_refinement_invalid').status).to.equal('not_assessed');
    });

    it('reports an explicit invalid sort direction and an empty path', () => {
      const data = createDataset({
        searchDefinitions: [
          raw({
            kind: 'sorting-rule',
            rule_id: 'price-low',
            site_id: 'SiteUS',
            directions: ['up'],
            attribute_paths: [''],
          }),
        ],
      });
      const result = get(checkMap(data, {siteId: 'SiteUS'}), 'config_sort_invalid');
      expect(result.status).to.equal('failed');
      expect(result.findings[0].count).to.equal(2);
    });

    it('needs no product attribute definitions for builtin sorting paths', () => {
      const data = createDataset({
        searchDefinitions: [
          raw({
            kind: 'sorting-rule',
            rule_id: 'popular',
            site_id: 'SiteUS',
            directions: ['descending'],
            attribute_paths: [
              'product.activeData.revenueMonth',
              'product.availabilityModel.inStock',
              'sorting.text-relevance',
              'product.price',
              'sorting.predictive-sort',
            ],
          }),
        ],
      });
      const result = get(checkMap(data, {siteId: 'SiteUS'}), 'config_sort_invalid');
      expect(result.status).to.equal('passed');
      expect(result.findings).to.deep.equal([]);
    });

    it('excludes the sorting definitions of other sites', () => {
      const data = createDataset({
        searchDefinitions: [
          raw({kind: 'sorting-rule', rule_id: 'other', site_id: 'SiteCA', directions: ['up'], attribute_paths: ['']}),
          raw({
            kind: 'sorting-rule',
            rule_id: 'ours',
            site_id: 'SiteUS',
            directions: ['ascending'],
            attribute_paths: [],
          }),
        ],
      });
      expect(get(checkMap(data, {siteId: 'SiteUS'}), 'config_sort_invalid').status).to.equal('passed');
      data.searchDefinitions = data.searchDefinitions.slice(0, 1);
      expect(get(checkMap(data, {siteId: 'SiteUS'}), 'config_sort_invalid').status).to.equal('not_applicable');
    });

    it('creates no sorting corrections for an unknown site', () => {
      const data = createDataset({
        searchDefinitions: [raw({kind: 'sorting-rule', rule_id: 'r', directions: ['up']})],
      });
      const result = get(checkMap(data), 'config_sort_invalid');
      expect(result.status).to.equal('not_assessed');
      expect(result.findings).to.deep.equal([]);
      expect(get(checkMap(data, {siteId: 'SiteUS'}), 'config_sort_invalid').status).to.equal('failed');
    });

    it('needs an explicit site for a standalone file even with unrelated site metadata', () => {
      const data = createDataset({
        sites: [createSite({siteId: 'SiteUS', source: 'site.xml'})],
        searchDefinitions: [raw({kind: 'sorting-rule', rule_id: 'r', directions: ['up']})],
      });
      expect(get(checkMap(data), 'config_sort_invalid').status).to.equal('not_assessed');
    });

    it('keeps a site sorting defect visible next to global rules for an inferred site', () => {
      const data = createDataset({
        sites: [createSite({siteId: 'SiteUS', source: 'site.zip/sites/SiteUS/site.xml'})],
        searchDefinitions: [
          raw({kind: 'sorting-rule', scope: 'site', site_id: 'SiteUS', rule_id: 'site-rule', directions: ['up']}),
          raw({kind: 'sorting-rule', scope: 'global', rule_id: 'global-rule', directions: ['ascending']}),
        ],
      });
      const result = get(checkMap(data), 'config_sort_invalid');
      expect(result.status).to.equal('failed');
      expect(result.findings[0].count).to.equal(1);
      expect(result.findings[0].examples[0]).to.contain('site-rule');
      expect(result.missingInputs).to.deep.equal([]);
    });

    it('needs no redundant site requirement for valid site and global sorting rules', () => {
      const data = createDataset({
        sites: [createSite({siteId: 'SiteUS', source: 'site.zip/sites/SiteUS/site.xml'})],
        searchDefinitions: [
          raw({
            kind: 'sorting-rule',
            scope: 'site',
            site_id: 'SiteUS',
            rule_id: 'site-rule',
            directions: ['ascending'],
          }),
          raw({kind: 'sorting-rule', scope: 'global', rule_id: 'global-rule', directions: ['descending']}),
        ],
      });
      const result = get(checkMap(data), 'config_sort_invalid');
      expect(result.status).to.equal('passed');
      expect(result.findings).to.deep.equal([]);
      expect(result.missingInputs).to.deep.equal([]);
    });

    it('does not let a global export confirm an unscoped standalone sorting file', () => {
      const data = createDataset({
        sites: [createSite({siteId: 'SiteUS', source: 'site.xml'})],
        searchDefinitions: [
          raw({kind: 'sorting-rule', rule_id: 'standalone-rule', directions: ['up']}),
          raw({kind: 'sorting-rule', scope: 'global', rule_id: 'global-rule', directions: ['ascending']}),
        ],
      });
      const result = get(checkMap(data), 'config_sort_invalid');
      expect(result.status).to.equal('not_assessed');
      expect(result.findings).to.deep.equal([]);
      expect(result.missingInputs.some((gap) => gap.includes('standalone'))).to.equal(true);
    });

    it('preserves a site defect in a native single-site archive with a global sort file', async () => {
      const sorting = (ruleId: string, direction: string): string =>
        `<sort xmlns="${SORT_NAMESPACE}"><sorting-rule rule-id="${ruleId}">` +
        `<sorting-attributes><price><direction>${direction}</direction></price>` +
        '</sorting-attributes></sorting-rule></sort>';
      await withTempDirectory(async (directory) => {
        const file = path.join(directory, 'site.zip');
        fs.writeFileSync(
          file,
          buildZip([
            {name: 'site/sites/SiteUS/site.xml', data: '<site site-id="SiteUS"/>'},
            {name: 'site/sites/SiteUS/sort.xml', data: sorting('site-rule', 'sideways')},
            {name: 'site/sort.xml', data: sorting('global-rule', 'ascending')},
          ]),
        );
        const data = await loadInputs([file]);
        expect(data.inputErrors).to.deep.equal([]);
        expect(data.dataset.sites.map((site) => site.siteId)).to.deep.equal(['SiteUS']);
        expect(data.dataset.searchDefinitions.some((rule) => rule.scope === 'global')).to.equal(true);
        const result = get(checkMap(data.dataset), 'config_sort_invalid');
        expect(result.status).to.equal('failed');
        expect(result.findings[0].count).to.equal(1);
        expect(result.findings[0].examples[0]).to.contain('site-rule');
        expect(result.missingInputs).to.deep.equal([]);
      });
    });

    it('parses native XML catalog refinement and blocked definitions', async () => {
      const xml = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">
          <category category-id="root"><refinement-definitions>
            <refinement-definition type="attribute" attribute-id="color"><sort-mode>value-name</sort-mode><sort-direction>up</sort-direction></refinement-definition>
            <blocked-refinement-definition type="price"/>
          </refinement-definitions></category></catalog>`;
      await withTempDirectory(async (directory) => {
        const file = path.join(directory, 'catalog.xml');
        fs.writeFileSync(file, xml);
        const data = await loadInputs([file]);
        expect(data.inputErrors).to.deep.equal([]);
        expect(data.dataset.catalogs[0].refinements).to.have.length(2);
        const result = get(checkMap(data.dataset), 'config_refinement_invalid');
        expect(result.status).to.equal('failed');
        expect(result.findings[0].count).to.equal(1);
      });
    });

    it('keeps the site and nested values of a native site archive sort file', async () => {
      const xml = `<sort xmlns="${SORT_NAMESPACE}">
          <sorting-rule rule-id="r"><sorting-attributes>
            <text-relevance/><price><direction>ascending</direction></price>
            <attribute><attribute-path/><direction>sideways</direction></attribute>
          </sorting-attributes></sorting-rule></sort>`;
      await withTempDirectory(async (directory) => {
        const file = path.join(directory, 'site.zip');
        fs.writeFileSync(file, buildZip([{name: 'site/sites/SiteUS/sort.xml', data: xml}]));
        const data = await loadInputs([file]);
        expect(data.inputErrors).to.deep.equal([]);
        expect(data.dataset.searchDefinitions[0].site_id).to.equal('SiteUS');
        expect(data.dataset.searchDefinitions[0].attribute_paths).to.deep.equal(['']);
        const result = get(checkMap(data.dataset, {siteId: 'SiteUS'}), 'config_sort_invalid');
        expect(result.status).to.equal('failed');
        expect(result.findings[0].count).to.equal(2);
      });
    });
  });
});
