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
import SearchReport from '../../../src/commands/search/report.js';
import {createIsolatedConfigHooks, createTestCommand, expectError, stubJsonEnabled} from '../../helpers/test-setup.js';

const REPORT = {html: '<html></html>', files: ['scapi-lexical.json', 'scapi-semantic.json'], searches: 3, checks: 2};

describe('search report', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let cwd: string;
  let stdout: sinon.SinonStub;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-search-report-'));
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
    const cmd: any = await createTestCommand(SearchReport, hooks.getConfig(), {
      dir: '.',
      output: 'report.html',
      title: 'T',
      exclude: '^-24',
    });
    const calls: unknown[][] = [];
    cmd.operations = {
      buildSearchReport(...args: unknown[]) {
        calls.push(args);
        return REPORT;
      },
    };
    const result = await cmd.run();
    expect(calls).to.deep.equal([['.', {exclude: '^-24', title: 'T'}]]);
    expect(fs.readFileSync('report.html', 'utf8')).to.equal('<html></html>');
    expect(result).to.deep.equal({output: 'report.html', searches: 3, checks: 2, files: REPORT.files});
    expect(stdout.getCalls().map((c) => String(c.args[0]))).to.deep.equal(['Wrote report.html: 3 searches, 2 checks']);
  });

  it('writes the default file, prints nothing with --json, and reports errors', async () => {
    const cmd: any = await createTestCommand(SearchReport, hooks.getConfig(), {dir: '.'});
    cmd.operations = {buildSearchReport: () => REPORT};
    stubJsonEnabled(cmd, true);
    const result = await cmd.run();
    expect(result.output).to.equal('acs-report.html');
    expect(result).not.to.have.property('html');
    expect(fs.existsSync('acs-report.html')).to.equal(true);
    expect(stdout.called).to.equal(false);

    const empty: any = await createTestCommand(SearchReport, hooks.getConfig(), {dir: '.'});
    await expectError(() => empty.run(), 'No scapi-lexical*.json + scapi-semantic*.json pairs in .');
    const missing: any = await createTestCommand(SearchReport, hooks.getConfig(), {dir: 'none'});
    await expectError(() => missing.run(), 'none does not exist.');
  });
});
