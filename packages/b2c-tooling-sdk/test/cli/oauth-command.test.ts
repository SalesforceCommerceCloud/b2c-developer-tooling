/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect} from 'chai';
import sinon from 'sinon';
import {Config, Parser} from '@oclif/core';
import {OAuthCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  ImplicitOAuthStrategy,
  OAuthStrategy,
  PkceOAuthStrategy,
  PkceWithImplicitFallbackStrategy,
  StatefulOAuthStrategy,
  initializeFileAuthSessionStore,
  saveAuthSession,
  clearAllAuthSessions,
  resetAuthSessionStoreForTesting,
} from '@salesforce/b2c-tooling-sdk/auth';
import {
  DEFAULT_PUBLIC_CLIENT_ID,
  LEGACY_IMPLICIT_PUBLIC_CLIENT_ID,
  getDefaultPublicClientId,
  getAccountManagerHostInfo,
  ACCOUNT_MANAGER_HOSTS,
  getLegacyImplicitPublicClientId,
} from '@salesforce/b2c-tooling-sdk';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import {stubParse} from '../helpers/stub-parse.js';

function makeJWT(payload: Record<string, unknown> = {}): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const header = Buffer.from(JSON.stringify({alg: 'HS256', typ: 'JWT'})).toString('base64');
  const body = Buffer.from(JSON.stringify({sub: 'test', exp, scope: 'sfcc.products', ...payload})).toString('base64');
  const sig = Buffer.from('sig').toString('base64');
  return `${header}.${body}.${sig}`;
}

function makeValidJWT(): string {
  return makeJWT();
}

function makeExpiredJWT(): string {
  return makeJWT({exp: Math.floor(Date.now() / 1000) - 120});
}

// Create a test command class (no default client ID)
class TestOAuthCommand extends OAuthCommand<typeof TestOAuthCommand> {
  static id = 'test:oauth';
  static description = 'Test OAuth command';

  async run(): Promise<void> {
    // Test implementation
  }

  // Expose protected methods for testing
  public testRequireOAuthCredentials() {
    return this.requireOAuthCredentials();
  }

  public testHasOAuthCredentials() {
    return this.hasOAuthCredentials();
  }

  public testGetOAuthStrategy() {
    return this.getOAuthStrategy();
  }

  public testRequireTenantId() {
    return this.requireTenantId();
  }

  public testGetOrganizationId() {
    return this.getOrganizationId();
  }
}

// Test command with default client ID (simulates AmCommand/OdsCommand behavior)
class TestOAuthCommandWithDefault extends OAuthCommand<typeof TestOAuthCommandWithDefault> {
  static id = 'test:oauth-default';
  static description = 'Test OAuth command with default client';

  async run(): Promise<void> {}

  protected override getDefaultClientId(method: 'user' | 'implicit' = 'user'): string {
    return method === 'implicit'
      ? getLegacyImplicitPublicClientId(this.accountManagerHost)
      : getDefaultPublicClientId(this.accountManagerHost);
  }

  public testHasOAuthCredentials() {
    return this.hasOAuthCredentials();
  }

  public testRequireOAuthCredentials() {
    return this.requireOAuthCredentials();
  }

  public testGetOAuthStrategy() {
    return this.getOAuthStrategy();
  }

  public testGetDefaultClientId(method: 'user' | 'implicit' = 'user') {
    return this.getDefaultClientId(method);
  }
}

describe('cli/oauth-command', () => {
  let config: Config;
  let command: TestOAuthCommand;
  let testDir: string;

  before(() => {
    testDir = mkdtempSync(join(tmpdir(), 'b2c-oauth-cmd-test-'));
    initializeFileAuthSessionStore(testDir);
  });

  after(() => {
    resetAuthSessionStoreForTesting();
    rmSync(testDir, {recursive: true, force: true});
  });

  beforeEach(async () => {
    clearAllAuthSessions();
    isolateConfig();
    config = await Config.load();
    command = new TestOAuthCommand([], config);
  });

  afterEach(() => {
    sinon.restore();
    restoreConfig();
    clearAllAuthSessions();
  });

  describe('comma-separated list env vars', () => {
    it('parses SFCC_OAUTH_SCOPES and SFCC_AUTH_METHODS into arrays', async () => {
      process.env.SFCC_OAUTH_SCOPES = 'sfcc.storefront.deployments.rw,sfcc.storefront.environments.rw';
      process.env.SFCC_AUTH_METHODS = 'client-credentials,implicit';

      const {flags} = await Parser.parse([], {flags: OAuthCommand.baseFlags});

      expect(flags['auth-scope']).to.deep.equal(['sfcc.storefront.deployments.rw', 'sfcc.storefront.environments.rw']);
      expect(flags['auth-methods']).to.deep.equal(['client-credentials', 'implicit']);
    });

    it('prefers explicit flags over the env vars', async () => {
      process.env.SFCC_OAUTH_SCOPES = 'from-env';

      const {flags} = await Parser.parse(['--auth-scope', 'a,b'], {flags: OAuthCommand.baseFlags});

      expect(flags['auth-scope']).to.deep.equal(['a', 'b']);
    });
  });

  describe('requireOAuthCredentials', () => {
    it('throws error when no credentials', async () => {
      stubParse(command);

      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireOAuthCredentials();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
      // Classified as a validation error so analytics can exclude it from reliability metrics.
      const opts = errorStub.firstCall.args[1] as {code?: string} | undefined;
      expect(opts?.code).to.equal('VALIDATION');
    });

    it('does not throw when clientId is set', async () => {
      stubParse(command, {'client-id': 'test-client'});

      await command.init();
      // Should not throw
      command.testRequireOAuthCredentials();
    });
  });

  describe('--user-auth flag', () => {
    it('should force PKCE user auth method when --user-auth is set', async () => {
      stubParse(command, {
        'client-id': 'test-client',
        'client-secret': 'test-secret',
        'user-auth': true,
      });

      await command.init();

      // With --user-auth, even though client-secret is provided,
      // user auth (PKCE) should be used. The default 'user' strategy is the
      // transitional PKCE→implicit fallback wrapper.
      const strategy = command.testGetOAuthStrategy();
      expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
    });

    it('should use client-credentials when --user-auth is not set and secret is provided', async () => {
      stubParse(command, {
        'client-id': 'test-client',
        'client-secret': 'test-secret',
        'user-auth': false,
      });

      await command.init();

      // Without --user-auth, client-credentials should be used when secret is available
      const strategy = command.testGetOAuthStrategy();
      expect(strategy).to.not.be.instanceOf(PkceOAuthStrategy);
      expect(strategy).to.not.be.instanceOf(ImplicitOAuthStrategy);
    });
  });

  describe('--default-client', () => {
    it('ignores a client ID and secret from env or config and uses browser sign-in', async () => {
      const commandWithDefault = new TestOAuthCommandWithDefault([], config);
      // Parsed flag values stand in for env-sourced values: they are not on the command line.
      stubParse(commandWithDefault, {'client-id': 'env-client', 'client-secret': 'env-secret', 'default-client': true});
      await commandWithDefault.init();

      const strategy = commandWithDefault.testGetOAuthStrategy();
      expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
      const pkceConfig = (strategy as unknown as {config: {clientId: string}}).config;
      expect(pkceConfig.clientId).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    });

    it('rejects a client ID given on the command line', async () => {
      const commandWithDefault = new TestOAuthCommandWithDefault(
        ['--default-client', '--client-id', 'cli-client'],
        config,
      );
      stubParse(commandWithDefault, {'client-id': 'cli-client', 'default-client': true});

      try {
        await commandWithDefault.init();
        expect.fail('Should have thrown');
      } catch (error) {
        expect((error as Error).message).to.include('--client-id cannot also be provided when using --default-client');
      }
    });

    it('keeps the configured client credentials in commands whose API rejects the built-in client', async () => {
      stubParse(command, {'client-id': 'env-client', 'client-secret': 'env-secret', 'default-client': true});
      await command.init();

      expect(command.testHasOAuthCredentials()).to.be.true;
      expect(command.testGetOAuthStrategy()).to.be.instanceOf(OAuthStrategy);
    });

    it('fails clearly in those commands without client credentials or JWT', async () => {
      stubParse(command, {'client-id': 'env-client', 'default-client': true});
      await command.init();

      expect(command.testHasOAuthCredentials()).to.be.false;
      expect(() => command.testGetOAuthStrategy()).to.throw(/can't access/);
    });

    it('uses the built-in client for the Account Manager host', async () => {
      const commandWithDefault = new TestOAuthCommandWithDefault([], config);
      stubParse(commandWithDefault, {
        'client-id': 'env-client',
        'account-manager-host': 'account.example.com',
        'default-client': true,
      });
      await commandWithDefault.init();

      const strategy = commandWithDefault.testGetOAuthStrategy();
      const pkceConfig = (strategy as unknown as {config: {clientId: string; accountManagerHost: string}}).config;
      expect(pkceConfig.clientId).to.equal(getDefaultPublicClientId('account.example.com'));
      expect(pkceConfig.accountManagerHost).to.equal('account.example.com');
    });

    describe('in dw.json', () => {
      let dir: string;
      let file: string;

      beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'oauth-default-client-'));
        file = join(dir, 'dw.json');
        writeFileSync(
          file,
          JSON.stringify({'client-id': 'project-client', 'client-secret': 'project-secret', 'default-client': true}),
        );
      });

      afterEach(() => {
        rmSync(dir, {recursive: true, force: true});
      });

      it('signs in with the built-in client where the API accepts it', async () => {
        const commandWithDefault = new TestOAuthCommandWithDefault([], config);
        stubParse(commandWithDefault, {config: file});
        await commandWithDefault.init();

        const strategy = commandWithDefault.testGetOAuthStrategy();
        expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
        expect((strategy as unknown as {config: {clientId: string}}).config.clientId).to.equal(
          DEFAULT_PUBLIC_CLIENT_ID,
        );
      });

      it('gives way to a client on the command line', async () => {
        const commandWithDefault = new TestOAuthCommandWithDefault(['--client-id', 'cli-client'], config);
        stubParse(commandWithDefault, {config: file, 'client-id': 'cli-client'});
        await commandWithDefault.init();

        const strategy = commandWithDefault.testGetOAuthStrategy();
        expect((strategy as unknown as {config: {clientId: string}}).config.clientId).to.equal('cli-client');
      });

      it('keeps the configured client credentials elsewhere', async () => {
        stubParse(command, {config: file});
        await command.init();

        expect(command.testGetOAuthStrategy()).to.be.instanceOf(OAuthStrategy);
      });
    });
  });

  describe('implicit flow deprecation', () => {
    it('returns ImplicitOAuthStrategy when --auth-methods implicit is selected', async () => {
      stubParse(command, {
        'client-id': 'test-client',
        'auth-methods': ['implicit'],
      });

      await command.init();
      sinon.stub(command, 'warn');

      const strategy = command.testGetOAuthStrategy();
      expect(strategy).to.be.instanceOf(ImplicitOAuthStrategy);
    });

    it('emits a deprecation WARN suggesting PKCE / public client when implicit is used', async () => {
      stubParse(command, {
        'client-id': 'test-client',
        'auth-methods': ['implicit'],
      });

      await command.init();
      const warnStub = sinon.stub(command, 'warn');

      command.testGetOAuthStrategy();

      expect(warnStub.calledOnce).to.be.true;
      const message = warnStub.firstCall.args[0] as string;
      expect(message).to.include('implicit flow is deprecated');
      expect(message).to.include('public OAuth client');
      expect(message).to.include('--user-auth');
      expect(message).to.include(
        'https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/authentication.html#implicit-flow-deprecation',
      );
    });

    it('does not emit the implicit deprecation WARN for PKCE / user auth', async () => {
      stubParse(command, {
        'client-id': 'test-client',
        'user-auth': true,
      });

      await command.init();
      const warnStub = sinon.stub(command, 'warn');

      command.testGetOAuthStrategy();

      const implicitWarnings = warnStub
        .getCalls()
        .filter((call) => typeof call.args[0] === 'string' && (call.args[0] as string).includes('implicit flow'));
      expect(implicitWarnings).to.have.length(0);
    });
  });

  describe('requireTenantId', () => {
    it('returns tenant ID as-is when no f_ecom_ prefix', async () => {
      stubParse(command, {'client-id': 'test-client', 'tenant-id': 'abcd_001'});
      await command.init();

      expect(command.testRequireTenantId()).to.equal('abcd_001');
    });

    it('strips f_ecom_ prefix from tenant ID', async () => {
      stubParse(command, {'client-id': 'test-client', 'tenant-id': 'f_ecom_abcd_001'});
      await command.init();

      expect(command.testRequireTenantId()).to.equal('abcd_001');
    });

    it('throws error when no tenant ID provided', async () => {
      stubParse(command);
      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireTenantId();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
      const opts = errorStub.firstCall.args[1] as {code?: string} | undefined;
      expect(opts?.code).to.equal('VALIDATION');
    });

    it('appends a docs-link hint when no config source contributed', async () => {
      // With no flags/env/dw.json, no config source loads — point the user at the guide.
      stubParse(command);
      await command.init();

      // Establish the "no sources" precondition deterministically. A developer
      // machine may have real Managed Runtime credentials on disk, which
      // MobifySource loads from its default path regardless of the test harness's
      // MRT_CREDENTIALS_FILE override; that contributes a config source and
      // (correctly) suppresses the hint, so relying on ambient state would make
      // this pass only on a credential-free box.
      (command as unknown as {resolvedConfig: {values: Record<string, unknown>; sources: unknown[]}}).resolvedConfig = {
        values: {},
        sources: [],
      };

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireTenantId();
      } catch {
        // Expected
      }

      const message = errorStub.firstCall.args[0] as string;
      expect(message).to.include('tenant-id is required');
      expect(message).to.include('No configuration was found');
      expect(message).to.include('guide/configuration.html');
    });
  });

  describe('getOrganizationId', () => {
    it('returns f_ecom-prefixed org ID from tenant', async () => {
      stubParse(command, {'client-id': 'test-client', 'tenant-id': 'zzxy_prd'});
      await command.init();

      expect(command.testGetOrganizationId()).to.equal('f_ecom_zzxy_prd');
    });

    it('throws when tenant ID missing', async () => {
      stubParse(command, {'client-id': 'test-client'});
      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testGetOrganizationId();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });
  });

  describe('getDefaultClientId', () => {
    it('returns undefined by default (no fallback)', async () => {
      stubParse(command);
      await command.init();

      expect(command.testHasOAuthCredentials()).to.be.false;
    });

    describe('with default client ID override', () => {
      let commandWithDefault: TestOAuthCommandWithDefault;

      beforeEach(async () => {
        commandWithDefault = new TestOAuthCommandWithDefault([], config);
      });

      it('hasOAuthCredentials returns true even without explicit clientId', async () => {
        stubParse(commandWithDefault);
        await commandWithDefault.init();

        expect(commandWithDefault.testHasOAuthCredentials()).to.be.true;
      });

      it('requireOAuthCredentials does not throw without explicit clientId', async () => {
        stubParse(commandWithDefault);
        await commandWithDefault.init();

        // Should not throw because default client is available
        commandWithDefault.testRequireOAuthCredentials();
      });

      it('getOAuthStrategy returns the PKCE user strategy using default client', async () => {
        stubParse(commandWithDefault);
        await commandWithDefault.init();

        const strategy = commandWithDefault.testGetOAuthStrategy();
        expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
      });

      it('uses the legacy built-in client when implicit is explicitly selected', async () => {
        stubParse(commandWithDefault, {'auth-methods': ['implicit']});
        await commandWithDefault.init();
        sinon.stub(commandWithDefault, 'warn');

        const strategy = commandWithDefault.testGetOAuthStrategy();
        expect(strategy).to.be.instanceOf(ImplicitOAuthStrategy);
        const implicitConfig = (strategy as unknown as {config: {clientId: string}}).config;
        expect(implicitConfig.clientId).to.equal(LEGACY_IMPLICIT_PUBLIC_CLIENT_ID);
      });

      it('uses explicit clientId over default when provided', async () => {
        stubParse(commandWithDefault, {'client-id': 'explicit-client'});
        await commandWithDefault.init();

        const strategy = commandWithDefault.testGetOAuthStrategy();
        expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
      });

      it('uses client-credentials when both clientId and clientSecret are provided', async () => {
        stubParse(commandWithDefault, {'client-id': 'explicit-client', 'client-secret': 'secret'});
        await commandWithDefault.init();

        const strategy = commandWithDefault.testGetOAuthStrategy();
        // client-credentials has higher priority than user (PKCE) in the default auth methods
        expect(strategy).to.not.be.instanceOf(PkceOAuthStrategy);
        expect(strategy).to.not.be.instanceOf(ImplicitOAuthStrategy);
      });

      it('uses pod5 default client ID when account-manager-host is account-pod5.demandware.net', async () => {
        stubParse(commandWithDefault, {'account-manager-host': 'account-pod5.demandware.net'});
        await commandWithDefault.init();

        expect(commandWithDefault.testGetDefaultClientId()).to.equal('3f41a930-b2bb-42c9-907d-f06a33c85849');
        expect(commandWithDefault.testGetDefaultClientId('implicit')).to.equal('c44527fe-66ff-4455-9eec-7287b2c66485');
      });
    });
  });

  describe('getDefaultPublicClientId', () => {
    it('returns standard default for default host', () => {
      expect(getDefaultPublicClientId('account.demandware.com')).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    });

    it('returns pod5 client ID for account-pod5.demandware.net', () => {
      expect(getDefaultPublicClientId('account-pod5.demandware.net')).to.equal('3f41a930-b2bb-42c9-907d-f06a33c85849');
    });

    it('returns standard default when host is undefined', () => {
      expect(getDefaultPublicClientId(undefined)).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    });

    it('reads the client ID from the Account Manager host table', () => {
      for (const entry of ACCOUNT_MANAGER_HOSTS) {
        expect(getDefaultPublicClientId(entry.host)).to.equal(entry.publicClientId);
        expect(getAccountManagerHostInfo(entry.host)).to.equal(entry);
        expect(entry.redirectUris.length).to.be.greaterThan(0);
        expect(entry.defaultScopes).to.include.members(['roles', 'tenantFilter']);
      }
      expect(getAccountManagerHostInfo()?.publicClientId).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
      expect(getAccountManagerHostInfo('some-other-host.example.com')).to.equal(undefined);
      expect(Object.isFrozen(ACCOUNT_MANAGER_HOSTS)).to.equal(true);
    });

    it('returns standard default for unknown hosts', () => {
      expect(getDefaultPublicClientId('some-other-host.example.com')).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    });

    it('returns the legacy built-in client only through the implicit helper', () => {
      expect(getLegacyImplicitPublicClientId('account.demandware.com')).to.equal(LEGACY_IMPLICIT_PUBLIC_CLIENT_ID);
      expect(getLegacyImplicitPublicClientId('account-pod5.demandware.net')).to.equal(
        'c44527fe-66ff-4455-9eec-7287b2c66485',
      );
    });
  });

  describe('stored client-credentials sessions', () => {
    it('reuses an unambiguous PKCE session without requiring clientId again', async () => {
      saveAuthSession({
        clientId: 'stored-pkce-client',
        flow: 'pkce',
        accessToken: makeValidJWT(),
        refreshToken: 'stored-refresh-token',
      });
      const cmd = new TestOAuthCommand([], config);
      stubParse(cmd);
      await cmd.init();

      const strategy = cmd.testGetOAuthStrategy();
      expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
      const strategyConfig = (strategy as unknown as {config: {clientId: string}}).config;
      expect(strategyConfig.clientId).to.equal('stored-pkce-client');
    });

    it('hasOAuthCredentials returns true when a session exists for the configured clientId', async () => {
      saveAuthSession({
        clientId: 'stored-client',
        flow: 'client-credentials',
        accessToken: makeValidJWT(),
        refreshToken: null,
      });
      const cmd = new TestOAuthCommand(['--client-id', 'stored-client'], config);
      stubParse(cmd, {'client-id': 'stored-client'});
      await cmd.init();

      expect(cmd.testHasOAuthCredentials()).to.be.true;
    });

    it('returns StatefulOAuthStrategy for a valid stored client-credentials session', async () => {
      const token = makeValidJWT();
      saveAuthSession({
        clientId: 'stored-client',
        flow: 'client-credentials',
        accessToken: token,
        refreshToken: null,
      });
      const cmd = new TestOAuthCommand(['--client-id', 'stored-client'], config);
      stubParse(cmd, {'client-id': 'stored-client'});
      await cmd.init();

      const strategy = cmd.testGetOAuthStrategy();
      expect(strategy).to.be.instanceOf(StatefulOAuthStrategy);
      const tokenResponse = await (strategy as StatefulOAuthStrategy).getTokenResponse();
      expect(tokenResponse.accessToken).to.equal(token);
    });

    it('does not use a stored session when a DIFFERENT client ID is configured', async () => {
      // The store is keyed by clientId: a session saved under 'stored-client' must
      // not be picked up when the command resolves a different configured client.
      saveAuthSession({
        clientId: 'stored-client',
        flow: 'client-credentials',
        accessToken: makeValidJWT(),
        refreshToken: null,
      });
      const commandWithDefault = new TestOAuthCommandWithDefault([], config);
      stubParse(commandWithDefault, {'client-id': 'configured-client'});
      await commandWithDefault.init();

      const strategy = commandWithDefault.testGetOAuthStrategy();
      // findAuthSession('configured-client') is null, so the stored 'stored-client'
      // session is ignored and we fall through to the default user/PKCE strategy.
      expect(strategy).to.not.be.instanceOf(StatefulOAuthStrategy);
      expect(strategy).to.be.instanceOf(PkceWithImplicitFallbackStrategy);
    });

    it('warns and falls back to stateless when stored client-credentials token is expired', async () => {
      saveAuthSession({
        clientId: 'stored-client',
        flow: 'client-credentials',
        accessToken: makeExpiredJWT(),
        refreshToken: null,
      });
      const cmd = new TestOAuthCommand(['--client-id', 'stored-client', '--client-secret', 's'], config);
      stubParse(cmd, {'client-id': 'stored-client', 'client-secret': 's'});
      await cmd.init();

      const warnStub = sinon.stub(cmd, 'warn');
      const strategy = cmd.testGetOAuthStrategy();

      expect(strategy).to.not.be.instanceOf(StatefulOAuthStrategy);
      expect(warnStub.calledOnce).to.be.true;
      expect(warnStub.firstCall.args[0]).to.include('auth client');
    });

    it('warns and skips valid client-credentials session when --client-secret is passed', async () => {
      saveAuthSession({
        clientId: 'stored-client',
        flow: 'client-credentials',
        accessToken: makeValidJWT(),
        refreshToken: null,
      });
      const cmd = new TestOAuthCommand(['--client-id', 'stored-client', '--client-secret', 's'], config);
      stubParse(cmd, {'client-id': 'stored-client', 'client-secret': 's'});
      await cmd.init();

      const warnStub = sinon.stub(cmd, 'warn');
      const strategy = cmd.testGetOAuthStrategy();

      expect(strategy).to.not.be.instanceOf(StatefulOAuthStrategy);
      expect(warnStub.calledOnce).to.be.true;
      expect(warnStub.firstCall.args[0]).to.include('--client-secret');
    });

    it('does not gate on stored sessions of other flows (PKCE/implicit hydrate themselves)', async () => {
      // A stored PKCE session should not pre-empt normal flow resolution; the
      // PKCE strategy will hydrate from it directly.
      saveAuthSession({
        clientId: 'pkce-client',
        flow: 'pkce',
        accessToken: makeValidJWT(),
        refreshToken: 'rt',
      });
      const cmd = new TestOAuthCommand(['--client-id', 'pkce-client', '--client-secret', 's'], config);
      stubParse(cmd, {'client-id': 'pkce-client', 'client-secret': 's'});
      await cmd.init();

      const warnStub = sinon.stub(cmd, 'warn');
      const strategy = cmd.testGetOAuthStrategy();

      expect(strategy).to.not.be.instanceOf(StatefulOAuthStrategy);
      // No warning — PKCE sessions don't trigger the client-credentials gate.
      expect(warnStub.called).to.be.false;
    });
  });
});
