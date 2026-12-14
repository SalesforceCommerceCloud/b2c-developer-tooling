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
import {prepareDataset} from '../../../src/operations/agentic-search-readiness/engine.js';
import type {CheckResult} from '../../../src/operations/agentic-search-readiness/model.js';
import {runSearchConfigChecks} from '../../../src/operations/agentic-search-readiness/search-config-checks.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildZip} from './zip-test-helper.js';

function rule(ruleId = 'r', instructions = '<price/>'): string {
  return `<sorting-rule rule-id="${ruleId}"><sorting-attributes>${instructions}</sorting-attributes></sorting-rule>`;
}

function assignment(ruleId = 'r', context = 'site', categoryId = 'root'): string {
  return `<sorting-rule-assignment category-id="${categoryId}" rule-id="${ruleId}" rule-context="${context}"/>`;
}

interface AssessOptions {
  globalSort?: string;
  otherSite?: string;
  overlay?: string;
}

async function assess(sorting: null | string, options: AssessOptions = {}): Promise<Map<string, CheckResult>> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  try {
    const members = [{name: 'export/sites/US/site.xml', data: '<site site-id="US"/>'}];
    if (sorting !== null) members.push({name: 'export/sites/US/sort.xml', data: `<sort>${sorting}</sort>`});
    if (options.globalSort !== undefined) {
      members.push({name: 'export/sort.xml', data: `<sort>${options.globalSort}</sort>`});
    }
    if (options.otherSite !== undefined) {
      members.push({name: 'export/sites/CA/sort.xml', data: `<sort>${options.otherSite}</sort>`});
    }
    const first = path.join(directory, 'site.zip');
    fs.writeFileSync(first, buildZip(members));
    const paths = [first];
    if (options.overlay !== undefined) {
      const second = path.join(directory, 'overlay.zip');
      fs.writeFileSync(second, buildZip([{name: 'export/sites/US/sort.xml', data: `<sort>${options.overlay}</sort>`}]));
      paths.push(second);
    }
    const parsed = await loadInputs(paths);
    if (parsed.inputErrors.length > 0) throw new Error(JSON.stringify(parsed.inputErrors));
    const dataset = prepareDataset(parsed, {siteId: 'US', catalogIds: []});
    return new Map(runSearchConfigChecks(dataset).map((result) => [result.validationId, result]));
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

const REFERENCE = 'SRC-CONFIG-SORT-REFERENCE';

async function reference(sorting: null | string, options: AssessOptions = {}): Promise<CheckResult> {
  const result = (await assess(sorting, options)).get(REFERENCE);
  if (!result) throw new Error('Missing sorting reference check');
  return result;
}

describe('operations/agentic-search-readiness/effective-search-config', () => {
  describe('SortingReferenceTests', () => {
    it('neither registers nor reports requirement-only checks', async () => {
      const results = await assess(rule() + assignment());
      for (const key of ['SRC-CONFIG-FACET-REQUIRED', 'SRC-CONFIG-SORT-REQUIRED']) {
        expect(results.has(key)).to.equal(false);
        expect(CHECK_DEFINITIONS.has(key)).to.equal(false);
      }
    });

    it('passes supplied references without completeness confirmation', async () => {
      const result = await reference(rule() + assignment());
      expect(result.status).to.equal('passed');
      expect(result.missingInputs).to.deep.equal([]);
      expect(result.findings).to.deep.equal([]);
    });

    it('reports a missing target with its origin, context and export boundary', async () => {
      const result = await reference(assignment('absent'));
      expect(result.status).to.equal('failed');
      const example = result.findings[0].examples[0];
      for (const text of ['US', 'root', 'site', 'sorting-rule', 'absent', 'sort.xml']) {
        expect(example).to.contain(text);
      }
      expect(example).to.contain('not found in supplied exports');
      expect(result.description).to.equal(result.definition.description);
    });

    it('keeps a missing global export as a coverage gap', async () => {
      const result = await reference(rule() + assignment('r', 'global'));
      expect(result.status).to.equal('not_assessed');
      expect(result.findings).to.deep.equal([]);
      expect(result.missingInputs.some((gap) => gap.includes('global'))).to.equal(true);
    });

    it('leaves the target unresolved when the supplied global export is empty', async () => {
      const result = await reference(assignment('r', 'global'), {globalSort: ''});
      expect(result.status).to.equal('failed');
      expect(result.findings[0].examples[0]).to.contain('global sorting-rule');
    });

    it('does not let a site rule with the same ID replace a global rule', async () => {
      const result = await reference(rule('r', '<madeup/>') + assignment('r', 'global'), {globalSort: rule()});
      expect(result.status).to.equal('passed');
    });

    it('does not assess a missing site export', async () => {
      const result = await reference(null, {globalSort: rule()});
      expect(result.status).to.equal('not_assessed');
    });

    it('has no applicable references in an empty supplied site export', async () => {
      expect((await reference('')).status).to.equal('not_applicable');
    });

    it('keeps conflicting snapshots unknown', async () => {
      for (const overlay of [rule('r', '<text-relevance/>') + assignment(), '']) {
        const result = await reference(rule() + assignment(), {overlay});
        expect(result.status, overlay).to.equal('not_assessed');
        expect(result.findings, overlay).to.deep.equal([]);
      }
    });

    it('does not let another site supply a missing rule', async () => {
      const result = await reference(assignment(), {otherSite: rule()});
      expect(result.status).to.equal('failed');
    });

    it('checks options, campaigns and keyword assignments', async () => {
      for (const target of [
        '<sorting-options><sorting-option option-id="choice"><rule-id>r</rule-id></sorting-option></sorting-options>',
        '<keyword-search-sorting-rule-assignment rule-id="r"/>',
        '<sorting-rule-campaign-assignment category-id="root" rule-id="r"/>',
        '<keyword-search-sorting-rule-campaign-assignment rule-id="r"/>',
      ]) {
        expect((await reference(rule() + target)).status, target).to.equal('passed');
        expect((await reference(target)).status, target).to.equal('failed');
      }
    });

    it('resolves a dynamic attribute reference in its declared context', async () => {
      const dynamic = '<dynamic-attribute dynamic-attribute-id="score"/>';
      for (const context of ['site', 'global']) {
        const sorting = rule('r', `<dynamic-attribute dynamic-attribute-id="score" attribute-context="${context}"/>`);
        const result = await reference(sorting + (context === 'site' ? dynamic : ''), {
          globalSort: context === 'global' ? dynamic : undefined,
        });
        expect(result.status, context).to.equal('passed');
      }
      const result = await reference(rule('r', '<dynamic-attribute dynamic-attribute-id="missing"/>'));
      expect(result.status).to.equal('failed');
      expect(result.findings[0].examples[0]).to.contain('dynamic-attribute');
    });

    it('still fails an invalid global to site reference', async () => {
      const result = await reference('<dynamic-attribute dynamic-attribute-id="score"/>', {
        globalSort: rule('r', '<dynamic-attribute dynamic-attribute-id="score" attribute-context="site"/>'),
      });
      expect(result.status).to.equal('failed');
      expect(result.findings[0].examples[0]).to.contain('cannot reference site');
    });

    it('keeps a known unresolved reference when another export is missing', async () => {
      const result = await reference(assignment('missing') + assignment('global-missing', 'global', 'other'));
      expect(result.status).to.equal('failed');
      expect(result.findings[0].count).to.equal(1);
      expect(result.missingInputs.length).to.be.greaterThan(0);
    });

    it('treats a delete instruction as a coverage gap, not a missing target', async () => {
      const result = await reference('<sorting-rule rule-id="r" mode="delete"/>' + assignment());
      expect(result.status).to.equal('not_assessed');
      expect(result.findings).to.deep.equal([]);
    });

    it('treats deleted assignments as coverage gaps even when the target resolves', async () => {
      for (const target of ['', ' rule-id="r"']) {
        const result = await reference(rule() + `<sorting-rule-assignment category-id="root" mode="delete"${target}/>`);
        expect(result.status, target).to.equal('not_assessed');
        expect(result.findings, target).to.deep.equal([]);
      }
    });

    it('does not combine conflicting assignment snapshots', async () => {
      const rules = rule('a') + rule('b');
      for (const overlay of [rules + assignment('b'), rules]) {
        const result = await reference(rules + assignment('a'), {overlay});
        expect(result.status, overlay).to.equal('not_assessed');
        expect(result.missingInputs.length, overlay).to.be.greaterThan(0);
        expect(result.findings, overlay).to.deep.equal([]);
      }
    });

    it('treats conflicting assignments within one snapshot as unknown', async () => {
      for (const rules of [rule('a') + rule('b'), rule('a')]) {
        const result = await reference(rules + assignment('a') + assignment('b'));
        expect(result.status, rules).to.equal('not_assessed');
        expect(result.missingInputs.length, rules).to.be.greaterThan(0);
        expect(result.findings, rules).to.deep.equal([]);
      }
    });

    it('does not create conflicts from identical duplicate assignments', async () => {
      expect((await reference(rule() + assignment() + assignment())).status).to.equal('passed');
    });
  });
});
