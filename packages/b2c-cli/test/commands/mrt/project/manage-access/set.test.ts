/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import {Config} from '@oclif/core';
import type {StorefrontManageAccess} from '@salesforce/b2c-tooling-sdk/operations/mrt';
import MrtProjectManageAccessSet from '../../../../../src/commands/mrt/project/manage-access/set.js';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import {stubParse} from '../../../../helpers/stub-parse.js';

const AUTH = {fetch: () => Promise.reject(new Error('unexpected fetch'))};

const ACCESS: StorefrontManageAccess = {
  slug: 'sf',
  uiManagedAt: 'mrt',
  scapiEnabled: false,
  mrtApiEnabled: true,
  environments: [
    {slug: 'production', name: 'Production', instanceId: 'aaaa_prd', sites: []},
    {slug: 'staging', name: 'Staging', instanceId: 'aaaa_stg', sites: []},
    {slug: 'sandbox', name: 'Sandbox', instanceId: null, sites: []},
  ],
  instanceIds: ['aaaa_prd', 'aaaa_stg'],
};

describe('mrt project manage-access set', () => {
  let config: Config;

  beforeEach(async () => {
    isolateConfig();
    config = await Config.load();
  });

  afterEach(() => {
    sinon.restore();
    restoreConfig();
  });

  async function createCommand(
    flags: Record<string, unknown>,
    {confirmed = true, access = ACCESS}: {confirmed?: boolean; access?: StorefrontManageAccess} = {},
  ) {
    const command: any = new MrtProjectManageAccessSet([], config);
    stubParse(command, flags, {});
    await command.init();
    sinon.stub(command, 'requireMrtCredentials').returns(void 0);
    sinon.stub(command, 'getMrtAuth').returns(AUTH);
    sinon.stub(command, 'resolvedConfig').get(() => ({values: {mrtProject: 'sf', mrtOrigin: 'https://mrt.test'}}));
    const log = sinon.stub(command, 'log');
    const confirm = sinon.stub().resolves(confirmed);
    const get = sinon.stub().resolves(access);
    const set = sinon.stub().resolves();
    command.operations = {confirm, getStorefrontManageAccess: get, setStorefrontManageAccess: set};
    return {command, log, confirm, get, set};
  }

  it('shows environments and the before/after plan before confirming', async () => {
    const {command, log, confirm, get, set} = await createCommand({
      ui: 'b2c',
      scapi: 'true',
      'legacy-mrt-api': 'true',
    });

    await command.run();

    expect(get.firstCall.args).to.deep.equal([{projectSlug: 'sf', origin: 'https://mrt.test'}, AUTH]);
    const output: string = log.firstCall.args[0];
    expect(output).to.include('Resolving instances for "sf"... found 3 environments across 2 instances.');
    expect(output).to.include(
      'Environments:\n  production  aaaa_prd\n  staging     aaaa_stg\n  sandbox     (no B2C instance connected)',
    );
    expect(output).to.include('The following will change, across ALL environments/instances above:');
    expect(output).to.include('  ui: mrt -> b2c\n    [!] Runtime Admin becomes READ-ONLY');
    expect(output).to.include('  scapi: false -> true\n    [i] SCAPI MRT Admin API becomes available.');
    expect(output).to.match(/\n {2}legacy-mrt-api: true \(unchanged\)\n*$/);
    expect(log.firstCall.calledBefore(confirm.firstCall)).to.equal(true);
    expect(confirm.calledBefore(set)).to.equal(true);
  });

  it('writes only changed flags, in a single call, after confirmation', async () => {
    const {command, log, set} = await createCommand({ui: 'b2c', scapi: 'true', 'legacy-mrt-api': 'true'});

    await command.run();

    expect(set.calledOnce).to.equal(true);
    expect(set.firstCall.args[0]).to.deep.equal({
      projectSlug: 'sf',
      origin: 'https://mrt.test',
      uiManagedAt: 'b2c',
      scapiEnabled: true,
      mrtApiEnabled: undefined,
    });
    expect(set.firstCall.args[1]).to.equal(AUTH);
    const applied: string = log.lastCall.args[0];
    expect(applied).to.match(/^Storefront "sf" permissions updated\./);
    expect(applied).to.include('     - aaaa_prd\n     - aaaa_stg\n');
    expect(applied).to.include('  3. Create a SCAPI API client for this storefront:');
  });

  it('does not prompt or write when every requested value is unchanged', async () => {
    const {command, log, confirm, set} = await createCommand({ui: 'mrt', 'legacy-mrt-api': 'true'});

    await command.run();

    expect(confirm.called).to.equal(false);
    expect(set.called).to.equal(false);
    expect(log.firstCall.args[0]).to.include('Nothing to change.');
    expect(log.firstCall.args[0]).to.include(
      '  ui: mrt (unchanged)\n  scapi: false (unchanged)\n  legacy-mrt-api: true (unchanged)',
    );
  });

  it('warns when the result leaves no write path', async () => {
    const {command, log} = await createCommand({'legacy-mrt-api': 'false'});

    await command.run();

    expect(log.firstCall.args[0]).to.include('[!] No write path anywhere');
  });

  it('does not write when the user declines', async () => {
    const {command, log, set} = await createCommand({ui: 'b2c'}, {confirmed: false});

    await command.run();

    expect(set.called).to.equal(false);
    expect(log.lastCall.args[0]).to.equal('No changes applied.');
  });

  it('errors when no flags are provided', async () => {
    const {command, get, set} = await createCommand({});

    try {
      await command.run();
      expect.fail('should have thrown');
    } catch (error) {
      expect((error as Error).message).to.include('Nothing to change');
    }
    expect(get.called).to.equal(false);
    expect(set.called).to.equal(false);
  });

  it('propagates API errors without reporting success', async () => {
    const {command, log, set} = await createCommand({scapi: 'true'});
    set.rejects(new Error('Failed to update manage-access for sf: Permission denied'));

    try {
      await command.run();
      expect.fail('should have thrown');
    } catch (error) {
      expect((error as Error).message).to.include('Permission denied');
    }
    expect(log.getCalls().some((c) => String(c.args[0]).includes('permissions updated'))).to.equal(false);
  });
});
