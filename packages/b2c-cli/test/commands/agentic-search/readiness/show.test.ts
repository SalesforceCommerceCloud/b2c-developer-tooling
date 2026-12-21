/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {ux} from '@oclif/core';
import {afterEach, beforeEach} from 'mocha';
import sinon from 'sinon';
import AgenticSearchReadinessShow from '../../../../src/commands/agentic-search/readiness/show.js';
import {createIsolatedConfigHooks, createTestCommand} from '../../../helpers/test-setup.js';
import {reportCheck, sampleReport} from './fixtures.js';

describe('agentic-search readiness show', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let stdout: sinon.SinonStub;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-agentic-search-readiness-'));
    stdout = sinon.stub(ux, 'stdout');
    fs.writeFileSync(path.join(tmp, 'results.json'), JSON.stringify(sampleReport(), null, 2));
  });

  afterEach(() => {
    hooks.afterEach();
    fs.rmSync(tmp, {recursive: true, force: true});
  });

  async function createCommand(report: string, flags: Record<string, unknown> = {}, json = false) {
    const command: any = await createTestCommand(AgenticSearchReadinessShow, hooks.getConfig(), flags, {report}, [
      report,
    ]);
    sinon.stub(command, 'jsonEnabled').returns(json);
    return command;
  }

  function output(): string {
    return stdout.args.map((args) => String(args[0])).join('\n');
  }

  async function runExpectingFailure(command: any): Promise<Error & {exitCode?: number}> {
    let thrown: unknown;
    try {
      await command.run();
    } catch (error) {
      thrown = error;
    }
    expect(thrown, 'the command should fail').to.be.instanceOf(Error);
    expect((thrown as {exitCode?: number}).exitCode).to.equal(2);
    return thrown as Error & {exitCode?: number};
  }

  it('summarizes the report with blocking checks first', async () => {
    const command = await createCommand(tmp);

    await command.run();

    const text = output();
    expect(text).to.include('Export review report (rules 1.2.0, 2026-01-15T12:00:00+00:00)');
    expect(text).to.include('Site: RefArch');
    expect(text).to.include('Review: complete');
    expect(text).to.include('All 4 checks assessed: no');
    expect(text).to.include('Checks: 1 failed, 1 to review, 1 passed, 1 not assessed');
    expect(text).to.include('Files: 1 catalog, 1 site');
    expect(text).to.include('Flagged checks: 2');
    expect(text.indexOf('missing_image_url')).to.be.lessThan(text.indexOf('invalid_id_format'));
    expect(text).to.include('Product IDs with surrounding spaces (1 of 2 products checked (50%))');
    expect(text).to.include('Not assessed: 1');
    expect(text).to.include('      needs: Export the system object type extensions.');
    expect(text).to.include(`Full report: ${path.join(tmp, 'results.html')}`);
  });

  it('shows the details of one check', async () => {
    const command = await createCommand(path.join(tmp, 'results.json'), {check: 'invalid_id_format'});

    const check = await command.run();

    expect(check.error_code).to.equal('invalid_id_format');
    const text = output();
    expect(text).to.include('invalid_id_format: Product IDs with surrounding spaces');
    expect(text).to.include('Status: failed · WARNING');
    expect(text).to.include('Affected: 1 of 2 products checked (50%)');
    expect(text).to.include('  - hat-2 ');
    expect(text).to.include('What to do: ');
  });

  it('marks checks that partly ran', async () => {
    const report = sampleReport();
    report.checks[0].missing_inputs = ['Supply the inventory list.'];
    report.checks.push(
      reportCheck({
        error_code: 'variation_definition_invalid',
        status: 'not_assessed',
        title: 'Variation definitions',
        missing_inputs: [
          "Review product 'shirt-1' and provide the variation attribute definitions.",
          "Review product 'shirt-2' and provide the variation attribute definitions.",
        ],
      }),
    );
    report.review_scope.required_check_ids.push('variation_definition_invalid');
    fs.writeFileSync(path.join(tmp, 'results.json'), JSON.stringify(report));
    const command = await createCommand(tmp);

    await command.run();

    const text = output();
    expect(text).to.include('(1 of 2 products checked (50%)) [also 1 missing input; the rest was not verified]');
    expect(text).to.include(
      'Variation definitions [required for this review; stopped by 2 named items; how much else was compared is not reported]',
    );
    expect(text).to.include(
      "needs: Review product 'shirt-1' and provide the variation attribute definitions. (and 1 more)",
    );
    expect(text.indexOf('variation_definition_invalid')).to.be.lessThan(text.indexOf('attribute_type_mismatch'));
  });

  it('lists why a check was not assessed', async () => {
    const report = sampleReport();
    report.checks[3].missing_inputs = Array.from({length: 12}, (_, index) => `Review product 'p-${index}'.`);
    fs.writeFileSync(path.join(tmp, 'results.json'), JSON.stringify(report));
    const command = await createCommand(tmp, {check: 'attribute_type_mismatch'});

    await command.run();

    const text = output();
    expect(text).to.include('Status: not assessed · WARNING');
    expect(text).to.include("Why it was not assessed:\n  - Review product 'p-0'.");
    expect(text).to.include("  - Review product 'p-9'.\n  ...and 2 more missing inputs");
    expect(text).not.to.include("'p-10'");
    expect(text).to.include('12 of 12 missing inputs name specific items that stopped the check.');
  });

  it('returns the report in JSON mode', async () => {
    const command = await createCommand(tmp, {}, true);

    const report = await command.run();

    expect(report).to.deep.equal(sampleReport());
    expect(report.checks[0]).to.have.property('error_code', 'invalid_id_format');
    expect(JSON.stringify(report)).not.to.include('validation_id');
    expect(stdout.called).to.equal(false);
  });

  for (const errorCode of [
    'missing_image_url',
    'content_short_description_coverage',
    'content_long_description_coverage',
  ]) {
    it(`selects canonical error code ${errorCode} in JSON mode`, async () => {
      const report = sampleReport({checks: [reportCheck({error_code: errorCode})]});
      fs.writeFileSync(path.join(tmp, 'results.json'), JSON.stringify(report));
      const command = await createCommand(tmp, {check: errorCode}, true);

      const check = await command.run();

      expect(check.error_code).to.equal(errorCode);
      expect(check).not.to.have.property('validation_id');
      expect(stdout.called).to.equal(false);
    });
  }

  it('rejects legacy validation IDs instead of treating them as aliases', async () => {
    const command = await createCommand(tmp, {check: 'SRC-IMAGE-REQUIRED'});

    const failure = await runExpectingFailure(command);

    expect(failure.message).to.equal('The report has no check with error code SRC-IMAGE-REQUIRED.');
  });

  it('exits 2 for a check the report does not contain', async () => {
    const command = await createCommand(tmp, {check: 'unknown_check'});

    const failure = await runExpectingFailure(command);

    expect(failure.message).to.equal('The report has no check with error code unknown_check.');
  });

  it('exits 2 when the directory holds no report', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-agentic-search-readiness-empty-'));
    try {
      const command = await createCommand(empty);
      const failure = await runExpectingFailure(command);
      expect(failure.message).to.match(/^No readable results\.json at /);
    } finally {
      fs.rmSync(empty, {recursive: true, force: true});
    }
  });

  it('rejects a JSON file that is not a report', async () => {
    const file = path.join(tmp, 'other.json');
    fs.writeFileSync(file, '{"schema_version": 2}');
    const command = await createCommand(file);

    const failure = await runExpectingFailure(command);

    expect(failure.message).to.include('is not an export review report');
  });
});
