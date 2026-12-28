/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sinon from 'sinon';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {analyze, InputError} from '../../../src/operations/agentic-search-readiness/engine.js';
import {CheckResult, type CheckStatus} from '../../../src/operations/agentic-search-readiness/model.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));
const NO_SCOPE: {siteId: string; catalogIds: string[]; startedAt: Date} = {
  siteId: '',
  catalogIds: [],
  startedAt: STARTED_AT,
};

describe('operations/agentic-search-readiness/review-scope', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function write(name: string, body: string): string {
    const file = path.join(root, name);
    fs.writeFileSync(file, body, 'utf8');
    return file;
  }

  async function review(files: string[], options = NO_SCOPE) {
    return analyze(await loadInputs(files), options);
  }

  type Result = Awaited<ReturnType<typeof review>>;

  function checkById(result: Result, id: string) {
    return result.checks.find((check) => check.error_code === id)!;
  }

  describe('ReviewScopeTests', () => {
    for (const [status, required] of [
      ['partial', true],
      ['partial', false],
    ] as const) {
      it(`counts ${status} results with gaps as incomplete ${required ? 'required' : 'optional'} coverage`, async () => {
        const file = write('catalog.xml', '<catalog catalog-id="store"><product product-id="sku"/></catalog>');
        const target = required ? 'missing_id' : 'variation_definition_invalid';
        const original = CheckResult.prototype.toJson;
        const serialize = sinon.stub(CheckResult.prototype, 'toJson').callsFake(function (this: CheckResult) {
          const result = original.call(this);
          return {
            ...result,
            status: (result.error_code === target ? status : 'passed') as CheckStatus,
            findings: result.error_code === target && status !== 'partial' ? [{count: 1, examples: ['sku']}] : [],
            missing_inputs: result.error_code === target ? ['Supply remaining source units.'] : [],
            affected_scope: {
              ...result.affected_scope,
              assessed_count: 1,
              affected_count: result.error_code === target && status !== 'partial' ? 1 : 0,
            },
          };
        });
        try {
          const result = await review([file]);
          expect(result.counts[status]).to.equal(1);
          expect(result.all_registered_checks_assessed).to.equal(false);
          expect(result.assessment_complete).to.equal(!required);
          expect(result.review_scope.incomplete_check_ids).to.deep.equal(required ? [target] : []);
          expect(result.review_scope.optional_unassessed_count).to.equal(required ? 0 : 1);
        } finally {
          serialize.restore();
        }
      });
    }

    it('a missing reference is not required for the source review', async () => {
      const file = write(
        'catalog.xml',
        '<catalog catalog-id="store"><product product-id="sku"><variations><variants><variant product-id="omitted"/></variants></variations></product></catalog>',
      );
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.review_scope.required_check_ids).to.not.include('variant_definition_missing');
      const check = checkById(result, 'variant_definition_missing');
      expect(check.status).to.equal('failed');
      expect(check.findings[0].examples).to.deep.equal(['store/sku: variant omitted']);
      expect(check.missing_inputs).to.deep.equal([]);
    });

    it('an inventory-only review does not require a catalog export', async () => {
      const file = write(
        'inventory.xml',
        '<inventory><inventory-list><header list-id="online"/><records/></inventory-list></inventory>',
      );
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.review_scope.scope_gaps).to.deep.equal([]);
    });

    it('a standard review can finish with optional checks unassessed', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="store"><product product-id="sku"/></catalog>');
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.all_registered_checks_assessed).to.equal(false);
      expect(result.review_scope.optional_unassessed_count).to.be.greaterThan(0);
      expect(result.review_scope.incomplete_check_ids).to.deep.equal([]);
      const missingName = checkById(result, 'product_name_missing');
      expect(missingName.status).to.equal('failed');
      expect(missingName.findings[0].examples).to.deep.equal(['sku']);
    });

    it('a completed review can still contain a blocking finding', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="store"><product product-id=" padded "/></catalog>');
      const result = await review([file]);
      expect(result.assessment_complete).to.equal(true);
      const check = checkById(result, 'invalid_id_format');
      expect([check.status, check.priority]).to.deep.equal(['failed', 'BLOCKING']);
    });

    it('invalid input cannot be completed by hiding optional checks', async () => {
      const file = write('broken.xml', '<catalog><product>');
      let raised: unknown;
      try {
        await review([file]);
      } catch (error) {
        raised = error;
      }
      expect(raised).to.be.instanceOf(InputError);
      expect((raised as InputError).errors[0].code).to.equal('invalid_xml');
    });

    it('a catalog review does not require inventory', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="store"><product product-id="sku"/></catalog>');
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.review_scope.scope_gaps).to.deep.equal([]);
    });

    it('a catalog review does not require price books', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="store"><product product-id="sku"/></catalog>');
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.review_scope.scope_gaps).to.deep.equal([]);
      expect(result.review_scope.required_check_ids).to.not.include('price_parent_missing');
    });

    it('a missing price book parent does not prevent the source review', async () => {
      const file = write(
        'prices.xml',
        '<pricebooks><pricebook><header pricebook-id="usd"><currency>USD</currency><parent>omitted</parent></header><price-tables/></pricebook></pricebooks>',
      );
      const result = await review([file]);
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.review_scope.required_check_ids).to.not.include('price_parent_missing');
      const check = checkById(result, 'price_parent_missing');
      expect(check.status).to.equal('failed');
      expect(check.priority).to.equal('WARNING');
      expect(check.findings[0].examples).to.deep.equal(['usd: parent omitted']);
    });

    it('an optional partial observation keeps findings and coverage gaps', async () => {
      const file = write(
        'catalog.xml',
        `<catalog catalog-id="store">
          <product product-id="known"><long-description>TBD</long-description></product>
          <product product-id="conflict"><long-description>One</long-description><long-description>Two</long-description></product>
        </catalog>`,
      );
      const result = await review([file]);
      const check = checkById(result, 'content_placeholder');
      expect(check.status).to.equal('review');
      expect(check.findings).to.not.be.empty;
      expect(check.missing_inputs).to.not.be.empty;
      expect(result.assessment_complete).to.equal(true);
      expect(result.review_scope.required_check_ids).to.not.include(check.error_code);
    });

    it('the default multi-catalog scope can complete', async () => {
      const files = ['one', 'two'].map((name) =>
        write(`${name}.xml`, `<catalog catalog-id="${name}"><product product-id="sku"/></catalog>`),
      );
      const result = await review(files);
      expect(result.assessment_complete).to.equal(true);
      expect(result.review_scope.scope_gaps).to.deep.equal([]);
    });

    it('extra shared master families are a coverage note', async () => {
      const files = [
        write('site.xml', '<site site-id="Site"><site-catalog>store</site-catalog></site>'),
        write(
          'master.xml',
          '<catalog catalog-id="master"><product product-id="sku"/><product product-id="other-brand"/></catalog>',
        ),
        write('store.xml', '<catalog catalog-id="store"><product product-id="sku"/></catalog>'),
      ];
      const result = await review(files, {startedAt: STARTED_AT, catalogIds: ['master', 'store'], siteId: 'Site'});
      expect(result.assessment_complete, JSON.stringify(result.review_scope)).to.equal(true);
      expect(result.measurements.source_scope.unconfirmed_site_family_count).to.equal(1);
      expect(result.input_warnings.some((warning) => warning.code === 'site_membership_unconfirmed')).to.equal(true);
    });

    it('only established failed identity rules are blocking', () => {
      const priority = (id: string, status: 'failed' | 'not_assessed') =>
        new CheckResult({definition: CHECK_DEFINITIONS.get(id)!, status, description: 'Observed'}).toJson().priority;
      for (const key of ['id_whitespace', 'id_non_ascii', 'image_missing_extension', 'id_duplicate']) {
        expect(priority(key, 'failed'), key).to.equal('WARNING');
      }
      expect(priority('missing_id', 'failed')).to.equal('BLOCKING');
      expect(priority('missing_id', 'not_assessed')).to.equal('WARNING');
    });
  });
});
