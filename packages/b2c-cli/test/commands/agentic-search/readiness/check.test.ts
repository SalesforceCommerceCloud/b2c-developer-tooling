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
import {InputError} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';
import AgenticSearchReadinessCheck from '../../../../src/commands/agentic-search/readiness/check.js';
import {createIsolatedConfigHooks, createTestCommand} from '../../../helpers/test-setup.js';
import {reportCheck, sampleReport, writeExports} from './fixtures.js';

describe('agentic-search readiness check', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let stdout: sinon.SinonStub;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-agentic-search-readiness-'));
    stdout = sinon.stub(ux, 'stdout');
  });

  afterEach(() => {
    hooks.afterEach();
    process.exitCode = undefined;
    fs.rmSync(tmp, {recursive: true, force: true});
  });

  async function createCommand(argv: string[], flags: Record<string, unknown> = {}, json = false) {
    const command: any = await createTestCommand(AgenticSearchReadinessCheck, hooks.getConfig(), flags, {}, argv);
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

  it('passes the paths and flags to the review', async () => {
    const command = await createCommand(['a.xml', 'b.zip'], {
      'site-id': 'RefArch',
      'catalog-id': ['storefront', 'master'],
      output: 'out',
      'max-bytes': 1000,
      'max-files': 5,
    });
    const review = sinon
      .stub(command.operations, 'reviewExports')
      .resolves({reportDirectory: 'out', report: sampleReport()});

    await command.run();

    expect(review.firstCall.args).to.deep.equal([
      ['a.xml', 'b.zip'],
      {siteId: 'RefArch', catalogIds: ['storefront', 'master'], output: 'out', maxBytes: 1000, maxFiles: 5},
    ]);
  });

  it('summarizes a completed review and exits 1 when checks are flagged', async () => {
    const command = await createCommand(['exports']);
    sinon.stub(command.operations, 'reviewExports').resolves({reportDirectory: 'out/r1', report: sampleReport()});

    await command.run();

    expect(output()).to.include('Export review completed with 2 flagged checks.');
    expect(output()).to.include('1 additional check was not assessed');
    expect(output()).to.include(`Open this file in your browser:\n${path.join('out/r1', 'results.html')}`);
    expect(output()).to.include('agentic-search readiness show out/r1');
    expect(output()).to.include('No findings is not a launch approval.');
    expect(process.exitCode).to.equal(1);
  });

  it('lists the next steps of an incomplete review', async () => {
    const report = sampleReport({
      assessment_complete: false,
      review_scope: {
        ...sampleReport().review_scope,
        incomplete_check_ids: ['inventory_duplicate_records'],
        scope_gaps: ['Select one site from the site-export archive', 'Line\u001Bbreak'],
      },
    });
    const command = await createCommand(['exports']);
    sinon.stub(command.operations, 'reviewExports').resolves({reportDirectory: 'out', report});

    await command.run();

    expect(output()).to.include('Export review is incomplete; 2 flagged checks remain visible in the report.');
    expect(output()).to.include('1 check in this review needs more information.');
    expect(output()).to.include('Next step: Select one site from the site-export archive');
    expect(output()).to.include('Next step: Line?break');
  });

  it('returns the report directory and report in JSON mode', async () => {
    const report = sampleReport({checks: [reportCheck({error_code: 'missing_id'})], counts: {passed: 1}});
    const command = await createCommand(['exports'], {}, true);
    sinon.stub(command.operations, 'reviewExports').resolves({reportDirectory: 'out', report});

    const result = await command.run();

    expect(result).to.deep.equal({reportDirectory: 'out', report});
    expect(stdout.called).to.equal(false);
    expect(process.exitCode).to.equal(undefined);
  });

  it('exits 2 with each input problem when the review cannot run', async () => {
    const command = await createCommand(['exports']);
    sinon.stub(command.operations, 'reviewExports').rejects(
      new InputError([
        {source: 'assessment settings', code: 'site_scope_missing', detail: 'The selected site is not represented.'},
        {source: 'bad\u0007name.xml', code: '', detail: 'Unreadable.'},
      ]),
    );

    const failure = await runExpectingFailure(command);

    expect(failure.message).to.equal(
      [
        'Cannot run export review:',
        '  [site_scope_missing] assessment settings: The selected site is not represented.',
        '  [input_error] bad?name.xml: Unreadable.',
        'No report was generated. Correct the input problems and rerun.',
      ].join('\n'),
    );
  });

  it('exits 2 when the report cannot be written', async () => {
    const command = await createCommand(['exports']);
    sinon.stub(command.operations, 'reviewExports').rejects(new Error('EEXIST: file already exists, mkdir out'));

    const failure = await runExpectingFailure(command);

    expect(failure.message).to.match(/^Could not complete this review: EEXIST/);
  });

  it('reviews real exports and writes the report', async () => {
    const exports = writeExports(tmp);
    const reportDirectory = path.join(tmp, 'report');
    const command = await createCommand([exports], {'site-id': 'RefArch', output: reportDirectory}, true);

    const result = await command.run();

    expect(result.reportDirectory).to.equal(reportDirectory);
    expect(fs.readdirSync(reportDirectory)).to.include.members(['results.html', 'results.json', 'checks.csv']);
    const written = JSON.parse(fs.readFileSync(path.join(reportDirectory, 'results.json'), 'utf8'));
    expect(written).to.deep.equal(result.report);
    expect(written.site_id).to.equal('RefArch');
    expect(written.checks).to.have.length(59);
    expect(JSON.stringify(written)).not.to.include('validation_id');
    expect(written.checks.every((check: any) => typeof check.error_code === 'string')).to.equal(true);
    const csvHeader = fs.readFileSync(path.join(reportDirectory, 'checks.csv'), 'utf8').split('\n')[0].split(',');
    expect(csvHeader).to.include('error_code');
    expect(csvHeader).not.to.include('validation_id');
    const whitespace = written.checks.find((check: any) => check.error_code === 'invalid_id_format');
    expect(whitespace.status).to.equal('failed');
    expect(process.exitCode).to.equal(1);
  });

  it('writes the default report under the exports directory', async () => {
    const exports = writeExports(tmp);
    const command = await createCommand([exports], {'site-id': 'RefArch'}, true);

    const result = await command.run();

    expect(path.dirname(result.reportDirectory)).to.equal(path.join(exports, 'reports'));
    expect(path.basename(result.reportDirectory)).to.match(/^\d{8}-\d{6}-[\da-f]{6}$/);
  });
});
