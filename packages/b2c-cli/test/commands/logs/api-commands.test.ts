/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {runCommand} from '@oclif/test';
import {expect} from 'chai';
import {createIsolatedEnvHooks} from '../../helpers/test-setup.js';

describe('logs Logs API commands', () => {
  const hooks = createIsolatedEnvHooks();

  beforeEach(hooks.beforeEach);

  afterEach(hooks.afterEach);

  for (const command of ['logs search', 'logs entry', 'logs stack-trace']) {
    it(`${command} shows help`, async () => {
      const {error, stdout} = await runCommand(`${command} --help`);
      expect(error).to.be.undefined;
      expect(stdout).to.include('CLOSED BETA');
    });
  }

  it('logs search needs SFCC_LOGS_API', async () => {
    delete process.env.SFCC_LOGS_API;
    const {error} = await runCommand('logs search --short-code abc --tenant-id zzxy_prd');
    expect(error?.message).to.include('SFCC_LOGS_API');
  });

  it('logs entry rejects LogCenter links', async () => {
    process.env.SFCC_LOGS_API = '1';
    const {error} = await runCommand('logs entry https://example.com/logcenter/search/idx/_doc/abc');
    expect(error?.message).to.include('--activity-id');
  });

  it('logs search takes --cursor instead of a range', async () => {
    process.env.SFCC_LOGS_API = '1';
    const {stdout} = await runCommand('logs search --help');
    expect(stdout).to.include('--cursor');
    const {error} = await runCommand('logs search --cursor abc --from 1d --short-code abc --tenant-id zzxy_prd');
    expect(error?.message).to.match(/cannot also be provided/);
  });

  it('logs get rejects Logs API filters without SFCC_LOGS_API', async () => {
    delete process.env.SFCC_LOGS_API;
    const {error} = await runCommand('logs get --server example.com --category custom');
    expect(error?.message).to.include('SFCC_LOGS_API');
  });
});
