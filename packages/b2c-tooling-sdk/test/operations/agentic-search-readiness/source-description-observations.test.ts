/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {analyze, InputError, type ReportCheck} from '../../../src/operations/agentic-search-readiness/engine.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildZip} from './zip-test-helper.js';

const REPEATED = 'description_equals_name';
const PLACEHOLDER = 'content_placeholder';
const MEDIA = 'content_media_only';
const STARTED_AT = new Date(Date.UTC(2026, 10, 17));

describe('search-readiness source description observations', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function write(name: string, content: string): string {
    const file = path.join(root, name);
    fs.writeFileSync(file, content, 'utf8');
    return file;
  }

  function byId(checks: ReportCheck[]): Record<string, ReportCheck> {
    return Object.fromEntries(checks.map((check) => [check.error_code, check]));
  }

  async function assess(body: string): Promise<Record<string, ReportCheck>> {
    const file = write('catalog.xml', `<catalog catalog-id="source">${body}</catalog>`);
    const result = await analyze(await loadInputs([file]), {siteId: '', catalogIds: [], startedAt: STARTED_AT});
    return byId(result.checks);
  }

  it('reviews present patterns without required fields or locales', async () => {
    const checks = await assess(`
      <product product-id="repeat"><display-name xml:lang="en-US">Hat \u{1F600}</display-name>
        <short-description xml:lang="en-US">&lt;p&gt;Hat \u{1F600}&lt;/p&gt;</short-description></product>
      <product product-id="draft"><long-description xml:lang="fr-FR">TBD</long-description></product>
      <product product-id="media"><short-description>&lt;img src="details.jpg"&gt;</short-description></product>`);
    for (const key of [REPEATED, PLACEHOLDER, MEDIA]) {
      expect(checks[key].status, key).to.equal('review');
      expect(checks[key].findings[0].count, key).to.equal(1);
      expect(checks[key].findings[0].examples[0], key).to.include('source/');
      expect(checks[key].findings[0].examples[0], key).to.include('source input-1/catalog.xml');
      expect(checks[key].missing_inputs, key).to.deep.equal([]);
      expect(checks[key].description, key).to.equal(CHECK_DEFINITIONS.get(key)!.description);
    }
    expect(checks[PLACEHOLDER].findings[0].examples[0]).to.include('fr-fr');
    expect(checks['product_name_missing'].status).to.equal('failed');
    expect(checks['product_name_missing'].findings[0].examples).to.deep.equal(['draft', 'media']);
  });

  it('never uses a different locale or fallback for the repeated name', async () => {
    const checks = await assess(`<product product-id="p">
      <display-name xml:lang="x-default">Hat</display-name>
      <display-name xml:lang="fr-FR">Hat</display-name>
      <short-description xml:lang="en-US">Hat</short-description>
    </product>`);
    expect(checks[REPEATED].status).to.equal('not_applicable');
    expect(checks[REPEATED].findings).to.have.length(0);
    expect(checks[PLACEHOLDER].status).to.equal('passed');
  });

  it('treats absent descriptions as missing content but not as text-pattern findings', async () => {
    const checks = await assess('<product product-id="p"><display-name>Hat</display-name></product>');
    for (const key of [REPEATED, PLACEHOLDER, MEDIA]) {
      expect(checks[key].status, key).to.equal('not_applicable');
      expect(checks[key].findings, key).to.have.length(0);
    }
    for (const key of ['content_short_description_coverage', 'content_long_description_coverage']) {
      expect(checks[key].status, key).to.equal('failed');
      expect(checks[key].findings[0].examples, key).to.deep.equal(['p']);
    }
  });

  it('keeps a missing catalog unassessed instead of not applicable', async () => {
    const file = write('site.xml', '<site site-id="One"/>');
    const result = await analyze(await loadInputs([file]), {siteId: '', catalogIds: [], startedAt: STARTED_AT});
    const checks = byId(result.checks);
    for (const key of [REPEATED, PLACEHOLDER, MEDIA]) {
      expect(checks[key].status, key).to.equal('not_assessed');
      expect(checks[key].missing_inputs.length, key).to.be.greaterThan(0);
      expect(checks[key].findings, key).to.have.length(0);
    }
  });

  it('ignores variant omission but reviews an explicit variant placeholder', async () => {
    const checks = await assess(`
      <product product-id="parent"><display-name>Hat</display-name>
        <short-description>A lightweight cotton hat.</short-description>
        <variations><variants><variant product-id="plain"/><variant product-id="draft"/></variants></variations>
      </product>
      <product product-id="plain"/>
      <product product-id="draft"><short-description>TODO</short-description></product>`);
    expect(checks[PLACEHOLDER].status).to.equal('review');
    const examples = checks[PLACEHOLDER].findings[0].examples;
    expect(examples).to.have.length(1);
    expect(examples[0]).to.include('source/draft:');
    expect(checks['content_short_description_coverage'].findings).to.have.length(0);
  });

  it('does not flag descriptive Unicode or text plus media', async () => {
    const checks = await assess(`<product product-id="p"><display-name>Hat \u{1F600}</display-name>
      <short-description>Lightweight cotton \u{1F9F5} for summer.</short-description>
      <long-description>&lt;p&gt;Fits comfortably.&lt;/p&gt;&lt;img src="hat.jpg"&gt;</long-description>
    </product>`);
    for (const key of [REPEATED, PLACEHOLDER, MEDIA]) {
      expect(checks[key].status, key).to.equal('passed');
      expect(checks[key].findings, key).to.have.length(0);
    }
  });

  it('preserves local value provenance across multiple catalogs and sites', async () => {
    const archive = path.join(root, 'site.zip');
    fs.writeFileSync(
      archive,
      buildZip([
        {name: 'sites/One/site.xml', data: '<site site-id="One"/>'},
        {name: 'sites/Two/site.xml', data: '<site site-id="Two"/>'},
        {
          name: 'catalogs/first/catalog.xml',
          data: `<catalog catalog-id="first">
            <product product-id="shared"><short-description>TBD</short-description></product></catalog>`,
        },
        {
          name: 'catalogs/second/catalog.xml',
          data: `<catalog catalog-id="second">
            <product product-id="shared"><display-name>Hat</display-name>
              <short-description>Hat</short-description></product></catalog>`,
        },
      ]),
    );
    const result = await analyze(await loadInputs([archive]), {siteId: '', catalogIds: [], startedAt: STARTED_AT});
    const checks = byId(result.checks);
    expect(checks[REPEATED].status).to.equal('review');
    expect(checks[PLACEHOLDER].status).to.equal('review');
    expect(checks[REPEATED].findings[0].examples[0]).to.include('second/shared:');
    expect(checks[PLACEHOLDER].findings[0].examples[0]).to.include('first/shared:');
    expect(checks['product_name_missing'].status).to.equal('not_assessed');
    expect(result.site_id).to.equal(null);
  });

  it('still suppresses all product findings for an invalid input', async () => {
    const catalog = write(
      'catalog.xml',
      `<catalog catalog-id="source">
        <product product-id="p"><short-description>TBD</short-description></product></catalog>`,
    );
    const broken = write('broken.xml', '<catalog>');
    let raised: unknown;
    try {
      await analyze(await loadInputs([catalog, broken]), {siteId: '', catalogIds: [], startedAt: STARTED_AT});
    } catch (error) {
      raised = error;
    }
    expect(raised).to.be.instanceOf(InputError);
    expect((raised as InputError).errors[0].code).to.equal('invalid_xml');
  });

  it('does not let a conflicting cell hide an unambiguous other product', async () => {
    const checks = await assess(`
      <product product-id="conflict"><short-description>TBD</short-description>
        <short-description>Valid detail.</short-description></product>
      <product product-id="draft"><short-description>TODO</short-description></product>`);
    expect(checks[PLACEHOLDER].status).to.equal('review');
    expect(checks[PLACEHOLDER].findings[0].count).to.equal(1);
    expect(checks[PLACEHOLDER].findings[0].examples[0]).to.include('source/draft:');
    expect(checks[PLACEHOLDER].missing_inputs.length).to.be.greaterThan(0);
  });
});
