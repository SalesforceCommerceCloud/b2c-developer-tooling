/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {analyze, InputError, RULES_VERSION} from '../../../src/operations/agentic-search-readiness/engine.js';
import {createDataset} from '../../../src/operations/agentic-search-readiness/model.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));

describe('operations/agentic-search-readiness/foundation-engine', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  async function assess(contents: string) {
    const source = path.join(root, 'catalog.xml');
    fs.writeFileSync(source, contents, 'utf8');
    return analyze(await loadInputs([source]), {startedAt: STARTED_AT, catalogIds: [], siteId: ''});
  }

  function checkById(result: Awaited<ReturnType<typeof assess>>, id: string) {
    return result.checks.find((check) => check.error_code === id)!;
  }

  describe('FoundationEngineTests', () => {
    it('catalog registration retains the existing contract and unique IDs', async () => {
      const result = await assess('<catalog catalog-id="master"><product product-id="p"/></catalog>');
      const ids = result.checks.map((check) => check.error_code);
      expect(ids).to.include('id_emoji');
      expect(ids).to.not.include('INPUT-001');
      expect(ids).to.have.length(new Set(ids).size);
      expect(runCatalogChecks(createDataset())).to.have.length(24);
    });

    it('emoji identifiers preserve each source occurrence', async () => {
      const result = await assess(
        '<catalog catalog-id="master"><product product-id="a\u{1F600}"/><product product-id="b\u{1F600}"/>' +
          '<product product-id="c\u{1F600}"/><product product-id="valid"/></catalog>',
      );
      const check = checkById(result, 'id_emoji');
      expect(check.error_code).to.equal('id_emoji');
      expect(check.status).to.equal('failed');
      expect(check.priority).to.equal('BLOCKING');
      expect(check.findings[0].count).to.equal(3);
      expect(check.findings[0].examples).to.have.length(3);
      expect(check.affected_scope!.affected_count).to.equal(3);
      expect(check.affected_scope!.assessed_count).to.equal(4);
    });

    it('identifier observations remain separate from duplicate definitions', async () => {
      const result = await assess(
        '<catalog catalog-id="master"><product product-id="STYLE RED"/>' +
          '<product product-id="色-é"/><product product-id="p😀"/></catalog>',
      );
      expect(result).to.not.have.property('input_errors');
      expect(checkById(result, 'id_duplicate').status).to.equal('passed');
      expect(result.assessment_complete).to.equal(true);
    });

    it('an empty native catalog leaves identifier checks unassessed', async () => {
      const result = await assess('<catalog catalog-id="master"/>');
      const empty = checkById(result, 'id_emoji');
      expect(empty.status).to.equal('not_assessed');
      expect(empty.findings).to.be.empty;
    });

    it('nested product references do not become empty definitions', async () => {
      const result = await assess(
        '<catalog xmlns="urn:sfcc:catalog" catalog-id="master">' +
          '<product product-id="set"><set-products><product/></set-products></product></catalog>',
      );
      expect(checkById(result, 'id_duplicate').status).to.equal('passed');
      expect(result.measurements.product_definitions).to.equal(1);
    });

    it('malformed input raises instead of returning product advice', async () => {
      let raised: unknown;
      try {
        await assess('<catalog catalog-id="master"><product');
      } catch (error) {
        raised = error;
      }
      expect(raised).to.be.instanceOf(InputError);
      expect((raised as InputError).errors[0].code).to.equal('invalid_xml');
    });

    it('the source hash and tool and schema versions are preserved', async () => {
      const content = '<catalog catalog-id="master"><product product-id="p"/></catalog>';
      const result = await assess(content);
      expect(result.schema_version).to.equal(2);
      expect(result.tool_version).to.equal(RULES_VERSION);
      expect(result.sources).to.have.length(1);
      expect(result.sources[0].sha256).to.equal(createHash('sha256').update(content).digest('hex'));
    });

    it('the baseline review completes without a required-checks policy', async () => {
      const result = await assess('<catalog catalog-id="master"><product product-id="p"/></catalog>');
      expect(result.assessment_complete).to.equal(true);
      expect(result.all_registered_checks_assessed).to.equal(false);
      expect(result.review_scope.incomplete_check_ids).to.deep.equal([]);
      expect(result).to.not.have.property('requirements');
    });
  });
});
