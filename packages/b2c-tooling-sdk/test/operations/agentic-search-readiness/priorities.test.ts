/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {
  CheckResult,
  createAffectedScope,
  type AffectedScope,
  type CheckResultJson,
  type CheckStatus,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {GROUPS} from '../../../src/operations/agentic-search-readiness/priorities.js';
import {findingRows, renderHtml} from '../../../src/operations/agentic-search-readiness/reporting.js';

const STATUSES: CheckStatus[] = ['failed', 'review', 'passed', 'partial', 'not_assessed', 'not_applicable'];

function definitionOf(key: string) {
  const definition = CHECK_DEFINITIONS.get(key);
  if (!definition) throw new Error(`Unknown check ${key}`);
  return definition;
}

function check(key: string, status: CheckStatus = 'failed', scope?: Partial<AffectedScope>): CheckResult {
  return new CheckResult({
    definition: definitionOf(key),
    status,
    description: 'Observed',
    affectedScope: scope ? createAffectedScope(scope) : null,
  });
}

describe('operations/agentic-search-readiness/priorities', () => {
  describe('PriorityTests', () => {
    it('names the report groups in display order', () => {
      expect(GROUPS.map(([key]) => key)).to.deep.equal([
        'exports',
        'product_setup',
        'product_information',
        'search_and_selling',
      ]);
    });

    it('requires a failed blocking definition for a blocking priority', () => {
      for (const blocking of [false, true]) {
        for (const status of STATUSES) {
          const result = new CheckResult({
            definition: {...definitionOf('missing_id'), blocking},
            status,
            description: 'Observed',
          });
          const expected = blocking && status === 'failed' ? 'BLOCKING' : 'WARNING';
          const label = `blocking=${blocking} status=${status}`;
          expect(result.priority, label).to.equal(expected);
          expect(result.toJson().priority, label).to.equal(expected);
          expect(result.toJson(), label).to.not.have.property('severity');
        }
      }
    });

    it('exports only the active review metadata as advice', () => {
      for (const status of STATUSES) {
        const advice = check('missing_id', status).toJson().customer_advice;
        expect(new Set(Object.keys(advice)), status).to.deep.equal(
          new Set(['importance', 'potential_impact', 'action_kind']),
        );
      }
    });

    it('groups the report and orders findings by top-level group', () => {
      const checks: CheckResultJson[] = [
        check('id_duplicate', 'review').toJson(),
        check('missing_id', 'review').toJson(),
      ];
      checks[0].group = 'search_and_selling';
      checks[1].group = 'product_information';

      const result = {checks};
      expect(findingRows(result).map((row) => row.error_code)).to.deep.equal(['missing_id', 'id_duplicate']);
      const output = renderHtml(result);
      expect(output).to.contain('<h3>Improve product information</h3>');
      expect(output).to.contain('<h3>Review search and selling settings</h3>');
      expect(output).to.not.contain('<h3>Review product setup</h3>');
    });

    it('resolves status overrides in check properties without changing the policy', () => {
      const cases: Array<[string, CheckStatus, null | string, string]> = [
        ['flag_online_invalid_bool', 'failed', 'Medium', 'check_in_bm'],
        ['flag_online_invalid_bool', 'passed', 'Medium', 'check_in_bm'],
        ['flag_online_invalid_bool', 'review', 'Medium', 'review_in_bm'],
        ['flag_online_invalid_bool', 'not_assessed', null, 'provide_information'],
        ['flag_online_invalid_bool', 'partial', null, 'provide_information'],
        ['flag_online_invalid_bool', 'not_applicable', null, 'none'],
        ['id_duplicate', 'review', 'High', 'verify_exports'],
        ['id_duplicate', 'not_assessed', null, 'provide_information'],
        ['id_duplicate', 'not_applicable', null, 'none'],
        ['missing_id', 'failed', 'High', 'review_in_bm'],
      ];
      for (const [key, status, importance, actionKind] of cases) {
        const result = check(key, status);
        const policy = result.reviewPolicy;
        const label = `${key} ${status}`;
        expect(result.importance, label).to.equal(importance);
        expect(result.actionKind, label).to.equal(actionKind);
        const advice = result.toJson().customer_advice;
        expect(advice.importance, label).to.equal(importance);
        expect(advice.action_kind, label).to.equal(actionKind);
        expect(result.reviewPolicy, label).to.equal(policy);
      }
      expect(definitionOf('flag_online_invalid_bool').reviewPolicy.actionKind).to.equal('check_in_bm');
      expect(definitionOf('flag_online_invalid_bool').reviewPolicy.importance).to.equal('Medium');
    });

    it('keeps inventory urgency separate from training quality', () => {
      const advice = check('inventory_empty_blackout').toJson().customer_advice;
      expect(advice.importance).to.equal('High');
      expect(advice.potential_impact).to.not.contain('training');
      for (const key of ['variation_group_mismatch', 'variation_value_invalid', 'missing_image_url']) {
        const json = check(key).toJson();
        expect(json.customer_advice.action_kind, key).to.equal('review_in_bm');
        expect(renderHtml({checks: [json]}), key).to.contain('<small>Review</small>');
      }
    });

    it('does not request an automatic rename for identifier review signals', () => {
      for (const key of ['id_whitespace', 'id_non_ascii']) {
        const advice = check(key, 'review').toJson().customer_advice;
        expect(advice.importance, key).to.equal('Medium');
        expect(advice.action_kind, key).to.equal('review_in_bm');
      }
    });

    it('calls for a Salesforce configuration review of image compatibility', () => {
      const advice = check('image_missing_extension', 'review').toJson().customer_advice;
      expect(advice.potential_impact).to.contain('Salesforce');
    });

    it('carries canonical titles to the report for existing and new checks', () => {
      for (const key of ['missing_id', 'description_equals_name', 'content_media_only', 'content_placeholder']) {
        const definition = {...definitionOf(key), title: `Canonical title for ${key}`};
        const json = new CheckResult({
          definition,
          status: 'review',
          description: 'Explicit source observation.',
        }).toJson();
        expect(json.title, key).to.equal(definition.title);
        expect(renderHtml({checks: [json]}), key).to.contain(definition.title);
      }
    });

    it('keeps a repeated description at low review importance even at large scale', () => {
      const advice = check('description_equals_name', 'review', {
        unit: 'products',
        affectedCount: 100_000,
        assessedCount: 100_000,
        percentage: 100,
      }).toJson().customer_advice;
      expect(advice.importance).to.equal('Low');
      expect(advice.action_kind).to.equal('review_in_bm');
    });

    it('does not turn unknown evidence into a high priority data problem', () => {
      const advice = check('product_name_missing', 'not_assessed').toJson().customer_advice;
      expect(advice.importance).to.equal(null);
      expect(advice.action_kind).to.equal('provide_information');
    });

    it('does not let review status erase verification first', () => {
      const advice = check('id_duplicate', 'review').toJson().customer_advice;
      expect(advice.action_kind).to.equal('verify_exports');
    });

    it('gives blocking identifier findings their Business Manager review steps', () => {
      for (const key of ['missing_id', 'invalid_id_format', 'id_emoji', 'id_control_char']) {
        const json = check(key).toJson();
        expect(json.customer_advice.action_kind, key).to.equal('review_in_bm');
        const row = findingRows({checks: [json]})[0];
        expect(row.priority, key).to.equal('BLOCKING');
        expect(row.recommendation, key).to.equal(definitionOf(key).recommendation);
      }
    });

    it('keeps intentional schedules reviewable', () => {
      const advice = check('activation_timing_excluded', 'review').toJson().customer_advice;
      expect(advice.importance).to.equal('Low');
      expect(advice.action_kind).to.equal('review_in_bm');
    });
  });
});
