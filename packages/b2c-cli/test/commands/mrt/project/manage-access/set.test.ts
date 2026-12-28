/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import {Config, ux} from '@oclif/core';
import {MrtManageAccessError, type StorefrontManageAccess} from '@salesforce/b2c-tooling-sdk/operations/mrt';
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
    {
      confirmed = true,
      access = ACCESS,
      interactive = true,
      json = false,
      files = {},
    }: {
      confirmed?: boolean;
      access?: StorefrontManageAccess;
      interactive?: boolean;
      json?: boolean;
      files?: Record<string, string>;
    } = {},
  ) {
    const command: any = new MrtProjectManageAccessSet([], config);
    stubParse(command, {yes: false, ...flags}, {});
    await command.init();
    sinon.stub(command, 'requireMrtCredentials').returns(void 0);
    sinon.stub(command, 'getMrtAuth').returns(AUTH);
    sinon.stub(command, 'resolvedConfig').get(() => ({values: {mrtProject: 'sf', mrtOrigin: 'https://mrt.test'}}));
    sinon.stub(command, 'jsonEnabled').returns(json);
    const log = sinon.stub(ux, 'stdout');
    const stderr = sinon.stub(ux, 'stderr');
    const confirm = sinon.stub().resolves(confirmed);
    const get = sinon.stub().resolves(access);
    const set = sinon.stub().resolves();
    command.operations = {
      confirm,
      getStorefrontManageAccess: get,
      setStorefrontManageAccess: set,
      isInteractive: () => interactive,
      readFile: sinon.spy((path: string): string => {
        const name = path.split('/').pop()!;
        if (name in files) return files[name];
        throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), {code: 'ENOENT'});
      }),
    };
    return {command, log, stderr, confirm, get, set, readFile: command.operations.readFile as sinon.SinonSpy};
  }

  async function expectError(command: any, message: string): Promise<void> {
    try {
      await command.run();
      expect.fail('should have thrown');
    } catch (error) {
      expect((error as Error).message).to.include(message);
    }
  }

  it('shows environments and the before/after plan before confirming', async () => {
    const {command, log, confirm, get, set} = await createCommand({
      ui: 'b2c',
      scapi: 'true',
      'legacy-mrt-api': 'true',
    });

    await command.run();

    expect(get.firstCall.args).to.deep.equal([{projectSlug: 'sf', origin: 'https://mrt.test'}, AUTH]);
    const output = log.firstCall.args[0] as string;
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
    const applied = log.lastCall.args[0] as string;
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

  describe('--yes', () => {
    it('skips the prompt but still prints the plan and warnings before applying', async () => {
      const {command, log, confirm, set} = await createCommand(
        {'legacy-mrt-api': 'false', yes: true},
        {interactive: false, access: {...ACCESS, scapiEnabled: true}},
      );

      await command.run();

      expect(confirm.called).to.equal(false);
      const plan = log.firstCall.args[0] as string;
      expect(plan).to.include('  legacy-mrt-api: true -> false');
      expect(plan).to.include('[!] Direct MRT API access will be BLOCKED immediately');
      expect(log.firstCall.calledBefore(set.firstCall)).to.equal(true);
      expect(set.firstCall.args[0]).to.include({mrtApiEnabled: false});
      expect(log.lastCall.args[0]).to.match(/^Storefront "sf" permissions updated\./);
    });
  });

  describe('non-interactive', () => {
    it('fails after printing the plan instead of prompting when there is no TTY', async () => {
      const {command, log, confirm, set} = await createCommand({ui: 'b2c'}, {interactive: false});

      await expectError(command, 'no interactive terminal is available. Re-run with --yes');

      expect(log.firstCall.args[0]).to.include('  ui: mrt -> b2c');
      expect(confirm.called).to.equal(false);
      expect(set.called).to.equal(false);
    });

    it('does not fail when nothing would change', async () => {
      const {command, set} = await createCommand({ui: 'mrt'}, {interactive: false});

      const result = await command.run();

      expect(result.applied).to.equal(false);
      expect(set.called).to.equal(false);
    });
  });

  describe('--json', () => {
    it('returns the result without printing the plan or next steps', async () => {
      const {command, log, stderr, confirm, set} = await createCommand({scapi: 'true', yes: true}, {json: true});

      const result = await command.run();

      expect(confirm.called).to.equal(false);
      expect(set.calledOnce).to.equal(true);
      expect(log.called).to.equal(false);
      expect(stderr.called).to.equal(false);
      expect(result).to.deep.equal({
        project: 'sf',
        applied: true,
        ui: 'mrt',
        scapi: true,
        'legacy-mrt-api': true,
        changes: [
          {key: 'ui', from: 'mrt', to: 'mrt', changed: false},
          {key: 'scapi', from: false, to: true, changed: true},
          {key: 'legacy-mrt-api', from: true, to: true, changed: false},
        ],
        environments: ACCESS.environments,
        instances: ACCESS.instanceIds,
      });
    });

    it('requires --yes when there are changes', async () => {
      const {command, confirm, set} = await createCommand({scapi: 'true'}, {json: true});

      await expectError(command, 'Re-run with --yes to apply them in --json');

      expect(confirm.called).to.equal(false);
      expect(set.called).to.equal(false);
    });

    it('reports the current state with applied: false when the user declines', async () => {
      const {command, set} = await createCommand({ui: 'b2c'}, {confirmed: false});

      const result = await command.run();

      expect(set.called).to.equal(false);
      expect(result).to.include({applied: false, ui: 'mrt', scapi: false, 'legacy-mrt-api': true});
    });
  });

  describe('--body', () => {
    it('behaves the same as the equivalent flags', async () => {
      const viaFlags = await createCommand({ui: 'b2c', scapi: 'true', 'legacy-mrt-api': 'false'});
      await viaFlags.command.run();
      const flagsOutput = viaFlags.log.getCalls().map((c) => c.args[0]);
      const flagsWrite = viaFlags.set.firstCall.args;
      sinon.restore();

      const viaBody = await createCommand({body: '{"ui":"b2c","scapi":true,"legacy-mrt-api":false}'});
      await viaBody.command.run();

      expect(viaBody.set.firstCall.args).to.deep.equal(flagsWrite);
      expect(viaBody.log.getCalls().map((c) => c.args[0])).to.deep.equal(flagsOutput);
    });

    it('accepts a subset of keys and only writes what changes', async () => {
      const {command, set} = await createCommand({body: '{"scapi":true}', yes: true});

      await command.run();

      expect(set.firstCall.args[0]).to.deep.equal({
        projectSlug: 'sf',
        origin: 'https://mrt.test',
        uiManagedAt: undefined,
        scapiEnabled: true,
        mrtApiEnabled: undefined,
      });
    });

    it('rejects an invalid payload before calling the API', async () => {
      const {command, get} = await createCommand({body: '{"scapi":"yes"}'});

      await expectError(command, '"scapi" must be true or false');

      expect(get.called).to.equal(false);
    });

    it('rejects an empty object', async () => {
      const {command, get} = await createCommand({body: '{}'});

      await expectError(command, 'provide at least one of ui, scapi, legacy-mrt-api');

      expect(get.called).to.equal(false);
    });

    it('cannot be combined with value flags', async () => {
      const {command, get} = await createCommand({body: '{"scapi":true}', ui: 'b2c'});

      await expectError(command, 'Use only one of --body, --file, or --ui/--scapi/--legacy-mrt-api.');

      expect(get.called).to.equal(false);
    });
  });

  describe('--file', () => {
    const BODY = '{"ui":"b2c","scapi":true,"legacy-mrt-api":false}';

    it('behaves the same as the equivalent --body', async () => {
      const viaBody = await createCommand({body: BODY});
      await viaBody.command.run();
      const bodyOutput = viaBody.log.getCalls().map((c) => c.args[0]);
      const bodyWrite = viaBody.set.firstCall.args;
      sinon.restore();

      const viaFile = await createCommand({file: 'access.json'}, {files: {'access.json': BODY}});
      await viaFile.command.run();

      expect(viaFile.readFile.firstCall.args[0]).to.match(/\/access\.json$/);
      expect(viaFile.set.firstCall.args).to.deep.equal(bodyWrite);
      expect(viaFile.log.getCalls().map((c) => c.args[0])).to.deep.equal(bodyOutput);
    });

    it('accepts a subset of keys', async () => {
      const {command, set} = await createCommand(
        {file: 'access.json', yes: true},
        {files: {'access.json': '{"legacy-mrt-api":false}'}, access: {...ACCESS, scapiEnabled: true}},
      );

      await command.run();

      expect(set.firstCall.args[0]).to.include({
        uiManagedAt: undefined,
        scapiEnabled: undefined,
        mrtApiEnabled: false,
      });
    });

    it('names the file in validation errors', async () => {
      const {command, get} = await createCommand({file: 'access.json'}, {files: {'access.json': '{}'}});

      await expectError(command, 'Invalid --file access.json: provide at least one of ui, scapi, legacy-mrt-api');

      expect(get.called).to.equal(false);
    });

    it('rejects a file that is not valid JSON', async () => {
      const {command, get} = await createCommand({file: 'access.json'}, {files: {'access.json': 'ui=b2c'}});

      await expectError(command, 'Invalid --file access.json: not valid JSON');

      expect(get.called).to.equal(false);
    });

    it('reports a missing file', async () => {
      const {command, get} = await createCommand({file: 'missing.json'});

      await expectError(command, 'File not found:');

      expect(get.called).to.equal(false);
    });

    for (const [label, flags] of [
      ['--body', {body: BODY}],
      ['value flags', {scapi: 'true'}],
    ] as const) {
      it(`cannot be combined with ${label}`, async () => {
        const {command, get, readFile} = await createCommand(
          {file: 'access.json', ...flags},
          {files: {'access.json': BODY}},
        );

        await expectError(command, 'Use only one of --body, --file, or --ui/--scapi/--legacy-mrt-api.');

        expect(readFile.called).to.equal(false);
        expect(get.called).to.equal(false);
      });
    }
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

  describe('no write path', () => {
    it('rejects a change that turns off the last write path, before prompting or calling the API', async () => {
      const {command, log, confirm, set} = await createCommand({'legacy-mrt-api': 'false'});

      await expectError(
        command,
        'Cannot apply: the resulting state for storefront "sf" would be scapi=false (already false) and legacy-mrt-api=false.',
      );
      await expectError(command, 'neither the SCAPI MRT Admin API nor the direct MRT API could update it');
      expect(confirm.called).to.equal(false);
      expect(set.called).to.equal(false);
      expect(log.called).to.equal(false);
    });

    it('rejects turning both off at once, even with --yes and --json', async () => {
      const {command, set} = await createCommand(
        {scapi: 'false', 'legacy-mrt-api': 'false', yes: true},
        {access: {...ACCESS, scapiEnabled: true}, json: true},
      );

      await expectError(command, 'would be scapi=false and legacy-mrt-api=false.');
      expect(set.called).to.equal(false);
    });

    it('allows turning one off while the other stays on', async () => {
      const {command, set} = await createCommand(
        {scapi: 'false', yes: true},
        {access: {...ACCESS, scapiEnabled: true, mrtApiEnabled: true}},
      );

      await command.run();

      expect(set.firstCall.args[0]).to.include({scapiEnabled: false});
    });
  });

  describe('MRT rejections', () => {
    it('names the role from MRT on a permission error and states nothing was applied', async () => {
      const {command, log, set} = await createCommand({ui: 'b2c', yes: true});
      set.rejects(new MrtManageAccessError('sf', 403, 'Only project admins may set ui_managed_at.'));

      await expectError(
        command,
        'Permission denied updating manage-access for storefront "sf": Only project admins may set ui_managed_at.\nAsk a user with the required role to make this change, or request that role for your account. No changes were applied.',
      );
      expect(log.getCalls().some((c) => String(c.args[0]).includes('permissions updated'))).to.equal(false);
    });

    it('states nothing was applied on any other MRT rejection', async () => {
      const {command, set} = await createCommand({scapi: 'true', yes: true});
      set.rejects(new MrtManageAccessError('sf', 400, 'Some validation failed.'));

      await expectError(
        command,
        'Failed to update manage-access for storefront "sf": Some validation failed.\nThe update is all-or-nothing, so no changes were applied.',
      );
    });

    for (const status of [500, 502, 504]) {
      it(`does not claim nothing was applied on a ${status}, and says how to check`, async () => {
        const {command, set} = await createCommand({scapi: 'true', yes: true});
        set.rejects(new MrtManageAccessError('sf', status, `HTTP ${status}`));

        try {
          await command.run();
          expect.fail('should have thrown');
        } catch (error) {
          const {message} = error as Error;
          expect(message).to.include(`Failed to update manage-access for storefront "sf": HTTP ${status}`);
          expect(message).to.include('the update may or may not have been applied');
          expect(message).to.include('Run `b2c mrt project manage-access get -p sf` to check the current state');
          expect(message).not.to.include('no changes were applied');
        }
      });
    }

    it('leaves errors that did not come from an MRT response unchanged', async () => {
      const {command, set} = await createCommand({scapi: 'true', yes: true});
      set.rejects(new Error('fetch failed'));

      try {
        await command.run();
        expect.fail('should have thrown');
      } catch (error) {
        expect((error as Error).message).to.equal('fetch failed');
      }
    });
  });
});
