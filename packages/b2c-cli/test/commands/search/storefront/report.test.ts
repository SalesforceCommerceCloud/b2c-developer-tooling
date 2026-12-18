/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import sinon from 'sinon';
import {ux} from '@oclif/core';
import SearchStorefrontReport from '../../../../src/commands/search/storefront/report.js';
import {
  createIsolatedConfigHooks,
  createTestCommand,
  expectError,
  stubJsonEnabled,
} from '../../../helpers/test-setup.js';

const REPORT = {
  html: '<html></html>',
  files: ['storefront-acs-on.json'],
  searches: 3,
  orders: 1,
  missing: ['Storefront · ACS off'],
  problems: {high: 0, medium: 1, info: 2},
};

describe('search storefront report', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let cwd: string;
  let stdout: sinon.SinonStub;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sf-report-'));
    cwd = process.cwd();
    process.chdir(tmp);
    stdout = sinon.stub(ux, 'stdout');
  });

  afterEach(() => {
    sinon.restore();
    process.chdir(cwd);
    fs.rmSync(tmp, {recursive: true, force: true});
    hooks.afterEach();
  });

  it('passes the options, writes the HTML, and prints what it covers', async () => {
    const cmd: any = await createTestCommand(SearchStorefrontReport, hooks.getConfig(), {
      dir: '.',
      output: 'report.html',
      title: 'T',
      'api-suffix': '-48',
      'no-api': true,
      'sample-queries-file': 'samples.txt',
    });
    const calls: unknown[][] = [];
    cmd.operations = {
      buildStorefrontReport(...args: unknown[]) {
        calls.push(args);
        return REPORT;
      },
    };
    const result = await cmd.run();
    expect(calls).to.deep.equal([['.', {apiSuffix: '-48', noApi: true, sampleQueriesFile: 'samples.txt', title: 'T'}]]);
    expect(fs.readFileSync('report.html', 'utf8')).to.equal('<html></html>');
    const {html: _html, ...covered} = REPORT;
    expect(result).to.deep.equal({output: 'report.html', ...covered});
    expect(stdout.getCalls().map((c) => String(c.args[0]))).to.deep.equal([
      'Wrote report.html: 3 searches, 1 orders; not captured yet: Storefront · ACS off',
    ]);
  });

  it('writes the default file, prints nothing with --json, and reports errors', async () => {
    const cmd: any = await createTestCommand(SearchStorefrontReport, hooks.getConfig(), {dir: '.'});
    cmd.operations = {buildStorefrontReport: () => ({...REPORT, missing: []})};
    stubJsonEnabled(cmd, true);
    const result = await cmd.run();
    expect(result.output).to.equal('storefront-acs-report.html');
    expect(result).not.to.have.property('html');
    expect(fs.existsSync('storefront-acs-report.html')).to.equal(true);
    expect(stdout.called).to.equal(false);

    const empty: any = await createTestCommand(SearchStorefrontReport, hooks.getConfig(), {dir: '.'});
    await expectError(() => empty.run(), 'No storefront-acs-*.json or scapi-*-24*.json captures in .');
    const missing: any = await createTestCommand(SearchStorefrontReport, hooks.getConfig(), {dir: 'none'});
    await expectError(() => missing.run(), 'none does not exist.');
  });
});
