/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {analyze, InputError, prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import type {DatasetParsingResult} from '../../../src/operations/agentic-search-readiness/model.js';
import {SortingConfiguration} from '../../../src/operations/agentic-search-readiness/search-config-resolver.js';
import {analyzeSourceScope} from '../../../src/operations/agentic-search-readiness/source-scope.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));

describe('search-readiness dataset boundary', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function load(files: Record<string, string>): Promise<DatasetParsingResult> {
    const paths = Object.entries(files).map(([name, text]) => {
      const file = path.join(root, name);
      fs.writeFileSync(file, text, 'utf8');
      return file;
    });
    return loadInputs(paths);
  }

  it('hands every runner only the explicitly selected entities', async () => {
    const parsed = await load({
      'selected.xml': '<catalog catalog-id="selected"><product product-id="p\u{1F600}"/></catalog>',
      'other.xml': '<catalog catalog-id="other"><product product-id="other"/></catalog>',
      'site.xml': '<site site-id="US"><inventory-list>assigned</inventory-list><pricebook>assigned</pricebook></site>',
      'other-site.xml': '<site site-id="CA"/>',
      'inventory.xml': '<inventory><inventory-list><header list-id="unrelated"/></inventory-list></inventory>',
      'prices.xml':
        '<pricebooks><pricebook><header pricebook-id="unrelated"><currency>USD</currency></header></pricebook></pricebooks>',
      'sort.xml': '<sort><sorting-rule rule-id="standalone"/></sort>',
    });
    // Deviation: ES modules cannot be patched, so the runners are not wrapped. Every runner is called with
    // the dataset returned by prepareDataset, so its shape is asserted directly, and the analysis result
    // shows the same selection.
    const data = prepareDataset(parsed, {siteId: 'US', catalogIds: ['selected']});
    expect(data.selectedSiteId).to.equal('US');
    expect(data.selectedCatalogIds).to.deep.equal(['selected']);
    expect(data.catalogs.map((c) => c.catalogId)).to.deep.equal(['selected']);
    expect(data.sites.map((s) => s.siteId)).to.deep.equal(['US']);
    expect(data.inventories.map((i) => i.listId)).to.deep.equal(['unrelated']);
    expect(data.pricebooks.map((b) => b.pricebookId)).to.deep.equal(['unrelated']);
    expect(data.searchDefinitions.map((d) => d.rule_id)).to.deep.equal(['standalone']);
    expect(data.searchConfigSources).to.have.length(1);
    expect(data).to.not.have.property('inputErrors');
    expect(data).to.not.have.property('inputWarnings');
    expect(data).to.not.have.property('sources');

    const result = await analyze(parsed, {siteId: 'US', catalogIds: ['selected'], startedAt: STARTED_AT});
    expect(result.measurements.catalogs).to.equal(1);
    expect(result.measurements.inventory_lists).to.equal(1);
    const identifier = result.checks.find((c) => c.error_code === 'id_emoji')!;
    expect(identifier.status).to.equal('failed');
    expect(identifier.affected_scope!.catalog_ids).to.deep.equal(['selected']);
    expect(parsed.dataset.catalogs).to.have.length(2);
    expect(parsed.dataset.sites).to.have.length(2);
  });

  it('still prevents analysis for an unselected broken input', async () => {
    const parsed = await load({
      'selected.xml': '<catalog catalog-id="selected"/>',
      'broken.xml': '<catalog catalog-id="other">',
    });
    let raised: unknown;
    try {
      await analyze(parsed, {siteId: '', catalogIds: ['selected'], startedAt: STARTED_AT});
    } catch (error) {
      raised = error;
    }
    expect(raised).to.be.instanceOf(InputError);
    expect((raised as InputError).errors[0].code).to.equal('invalid_xml');
  });

  it('retains all supplied entities without a selection', async () => {
    const parsed = await load({
      'a.xml': '<catalog catalog-id="a"/>',
      'b.xml': '<catalog catalog-id="b"/>',
      'site.xml': '<site site-id="US"/>',
    });
    const data = prepareDataset(parsed, {siteId: '', catalogIds: []});
    expect(data.selectedCatalogIds).to.deep.equal(['a', 'b']);
    expect(data.catalogs.map((c) => c.catalogId)).to.deep.equal(['a', 'b']);
    expect(data.sites.map((s) => s.siteId)).to.deep.equal(['US']);
  });

  it('selects all catalogs automatically for a sole site with a catalog binding', async () => {
    const parsed = await load({
      'master.xml': '<catalog catalog-id="master"/>',
      'store.xml': '<catalog catalog-id="store"/>',
      'site.xml': '<site site-id="US"><site-catalog>store</site-catalog></site>',
    });
    const data = prepareDataset(parsed, {siteId: '', catalogIds: []});
    expect(data.selectedCatalogIds).to.deep.equal(['master', 'store']);
    expect(data.catalogs.map((c) => c.catalogId)).to.deep.equal(['master', 'store']);
  });

  it('lets an explicit catalog selection override the sole site automatic selection', async () => {
    const parsed = await load({
      'master.xml': '<catalog catalog-id="master"/>',
      'store.xml': '<catalog catalog-id="store"/>',
      'site.xml': '<site site-id="US"><site-catalog>store</site-catalog></site>',
    });
    const data = prepareDataset(parsed, {siteId: '', catalogIds: ['master']});
    expect(data.selectedCatalogIds).to.deep.equal(['master']);
    expect(data.catalogs.map((c) => c.catalogId)).to.deep.equal(['master']);
  });

  it('uses the sole exported site in the catalog runner without selection arguments', async () => {
    const parsed = await load({
      'catalog.xml':
        '<catalog catalog-id="store"><product product-id="p"><online-flag site-id="US">false</online-flag></product></catalog>',
      'site.xml': '<site site-id="US"><site-catalog>store</site-catalog></site>',
    });
    const dataset = prepareDataset(parsed, {siteId: '', catalogIds: []});
    const checks = Object.fromEntries(runCatalogChecks(dataset).map((check) => [check.errorCode, check]));
    expect(checks['product_name_missing'].status).to.equal('not_applicable');
    expect(checks['product_name_missing'].affectedScope!.assessedCount).to.equal(0);
    expect(analyzeSourceScope(dataset).family_count).to.equal(0);
  });

  it('has no scope gap for the default and explicit all-catalog selections', async () => {
    const parsed = await load({
      'a.xml': '<catalog catalog-id="a"><product product-id="a"/></catalog>',
      'b.xml': '<catalog catalog-id="b"><product product-id="b"/></catalog>',
    });
    for (const selection of [[], ['a', 'b']]) {
      const dataset = prepareDataset(parsed, {siteId: '', catalogIds: selection});
      const measurement = analyzeSourceScope(dataset);
      expect(measurement.family_count, selection.join()).to.equal(2);
      expect(
        measurement.missing_inputs.some((gap) => gap.includes('Select catalog_ids')),
        selection.join(),
      ).to.equal(false);
      const checks = Object.fromEntries(runCatalogChecks(dataset).map((check) => [check.errorCode, check]));
      expect(
        checks['product_name_missing'].missingInputs.includes(
          'Confirm which catalogs belong to this site when supplying exports from multiple catalogs.',
        ),
        selection.join(),
      ).to.equal(false);
    }
  });

  it('requires an explicit site for the unknown sorting scope instead of inferring it', async () => {
    const parsed = await load({
      'site.xml': '<site site-id="US"/>',
      'sort.xml': '<sort><sorting-rule rule-id="standalone"/></sort>',
    });
    for (const [selection, expectedState] of [
      ['', 'unknown'],
      ['US', 'known'],
    ]) {
      const dataset = prepareDataset(parsed, {siteId: selection, catalogIds: []});
      const sorting = new SortingConfiguration(dataset);
      expect(sorting.siteId, selection).to.equal('US');
      expect(sorting.lookup('sorting-rule', 'standalone', 'site').state, selection).to.equal(expectedState);
    }
  });
});
