/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect} from 'chai';
import {afterEach, beforeEach} from 'mocha';
import sinon from 'sinon';
import {ux} from '@oclif/core';
import {OAuthStrategy} from '@salesforce/b2c-tooling-sdk/auth';
import {DEFAULT_PUBLIC_CLIENT_ID} from '@salesforce/b2c-tooling-sdk';
import AuthToken from '../../../src/commands/auth/token.js';
import {createIsolatedConfigHooks} from '../../helpers/test-setup.js';

describe('auth token', () => {
  const hooks = createIsolatedConfigHooks();

  beforeEach(hooks.beforeEach);

  afterEach(hooks.afterEach);

  function createCommand(args: string[] = []): any {
    return new AuthToken(args, hooks.getConfig());
  }

  describe('default-client', () => {
    let dir: string;
    let file: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'auth-token-default-client-'));
      file = join(dir, 'dw.json');
      writeFileSync(
        file,
        JSON.stringify({'client-id': 'project-client', 'client-secret': 'project-secret', 'default-client': true}),
      );
    });

    afterEach(() => {
      rmSync(dir, {recursive: true, force: true});
    });

    it('ignores dw.json default-client and returns the configured client token', async () => {
      const command = createCommand(['--config', file]);
      await command.init();
      expect(command.getOAuthStrategy()).to.be.instanceOf(OAuthStrategy);
    });

    it('returns a built-in client token with --default-client', async () => {
      const command = createCommand(['--default-client']);
      await command.init();
      expect(command.getOAuthStrategy().config.clientId).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    });
  });

  it('returns structured JSON in JSON mode', async () => {
    const command = createCommand();

    await command.init();

    sinon.stub(command, 'requireOAuthCredentials').returns(void 0);
    sinon.stub(command, 'jsonEnabled').returns(true);

    const strategy = {
      getTokenResponse: sinon.stub().resolves({
        accessToken: 'token123',
        expires: new Date('2025-01-01T00:00:00.000Z'),
        scopes: ['scope1'],
      }),
    };

    sinon.stub(command, 'getOAuthStrategy').returns(strategy);

    const result = await command.run();

    expect(strategy.getTokenResponse.calledOnce).to.be.true;
    expect(result).to.deep.equal({
      accessToken: 'token123',
      expires: new Date('2025-01-01T00:00:00.000Z').toISOString(),
      scopes: ['scope1'],
    });
  });

  it('prints raw token in non-JSON mode', async () => {
    const command = createCommand();

    await command.init();

    sinon.stub(command, 'requireOAuthCredentials').returns(void 0);
    sinon.stub(command, 'jsonEnabled').returns(false);

    const stdoutStub = sinon.stub(ux, 'stdout').returns(void 0 as any);

    const strategy = {
      getTokenResponse: sinon.stub().resolves({
        accessToken: 'token123',
        expires: new Date('2025-01-01T00:00:00.000Z'),
        scopes: [],
      }),
    };

    sinon.stub(command, 'getOAuthStrategy').returns(strategy);

    await command.run();

    expect(stdoutStub.calledOnceWithExactly('token123')).to.be.true;
  });
});
