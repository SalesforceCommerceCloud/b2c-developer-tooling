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
import {Config} from '@oclif/core';
import {InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import type {B2COperationContext, B2COperationResult, B2COperationType} from '@salesforce/b2c-tooling-sdk/cli';
import {PkceWithImplicitFallbackStrategy} from '@salesforce/b2c-tooling-sdk/auth';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import {stubParse} from '../helpers/stub-parse.js';

// Create a test command class
class TestInstanceCommand extends InstanceCommand<typeof TestInstanceCommand> {
  static id = 'test:instance';
  static description = 'Test instance command';

  public oauthStrategyCalls = 0;

  async run(): Promise<void> {
    // Test implementation
  }

  // Expose protected methods for testing
  public testRequireServer() {
    return this.requireServer();
  }

  public testRequireCodeVersion() {
    return this.requireCodeVersion();
  }

  public testRequireWebDavCredentials() {
    return this.requireWebDavCredentials();
  }

  public testInstance() {
    return this.instance;
  }

  public testResolvedConfig() {
    return this.resolvedConfig;
  }

  public testCreateContext(operationType: B2COperationType, metadata: Record<string, string | number | boolean>) {
    return this.createContext(operationType, metadata);
  }

  public testRunBeforeHooks(context: B2COperationContext) {
    return this.runBeforeHooks(context);
  }

  public testRunAfterHooks(context: B2COperationContext, result: B2COperationResult) {
    return this.runAfterHooks(context, result);
  }

  protected override getOAuthStrategy(): PkceWithImplicitFallbackStrategy {
    this.oauthStrategyCalls++;
    return new PkceWithImplicitFallbackStrategy({clientId: 'pkce-client', persistSession: false});
  }
}

class DefaultWebDavCommand extends TestInstanceCommand {
  static id = 'test:default-webdav';

  public testHasOAuthCredentials() {
    return this.hasOAuthCredentials();
  }

  public testHasWebDavCredentials() {
    return this.hasWebDavCredentials();
  }

  protected override supportsDefaultWebDavClient(): boolean {
    return true;
  }
}

describe('cli/instance-command', () => {
  let config: Config;
  let command: TestInstanceCommand;

  beforeEach(async () => {
    isolateConfig();
    config = await Config.load();
    command = new TestInstanceCommand([], config);
  });

  afterEach(() => {
    sinon.restore();
    restoreConfig();
  });

  describe('requireServer', () => {
    it('throws error when no server', async () => {
      stubParse(command);

      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireServer();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('does not throw when server is set', async () => {
      stubParse(command, {server: 'test.demandware.net'});

      await command.init();
      // Should not throw
      command.testRequireServer();
    });
  });

  describe('requireCodeVersion', () => {
    it('throws error when no code version', async () => {
      stubParse(command);

      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireCodeVersion();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('does not throw when code version is set', async () => {
      stubParse(command, {'code-version': 'v1'});

      await command.init();
      // Should not throw
      command.testRequireCodeVersion();
    });
  });

  describe('requireWebDavCredentials', () => {
    it('throws error when no credentials', async () => {
      stubParse(command);

      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        command.testRequireWebDavCredentials();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('does not throw when credentials are set', async () => {
      stubParse(command, {username: 'user', password: 'pass'});

      await command.init();
      // Should not throw
      command.testRequireWebDavCredentials();
    });
  });

  describe('instance', () => {
    it('throws error when no server', async () => {
      stubParse(command);

      await command.init();
      try {
        command.testInstance();
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).to.be.an('error');
      }
    });

    it('creates instance when server is set', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client'});

      await command.init();
      const instance = command.testInstance();
      expect(instance).to.be.an('object');
    });

    it('creates instance lazily', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client'});

      await command.init();
      const instance1 = command.testInstance();
      const instance2 = command.testInstance();
      // Should return same instance
      expect(instance1).to.equal(instance2);
    });

    it('injects the command PKCE resolver lazily for OCAPI', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client', 'user-auth': true});

      await command.init();
      const instance = command.testInstance();
      expect(command.oauthStrategyCalls).to.equal(0);

      void instance.ocapi;
      expect(command.oauthStrategyCalls).to.equal(1);

      void instance.ocapi;
      expect(command.oauthStrategyCalls).to.equal(1);
    });
  });

  describe('default WebDAV client', () => {
    it('is not offered to commands that do not opt in', async () => {
      stubParse(command, {server: 'test.demandware.net'});
      await command.init();
      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));
      expect(() => command.testRequireWebDavCredentials()).to.throw('Expected error');
      expect(errorStub.called).to.be.true;
    });

    it('satisfies WebDAV credentials for opted-in commands and logs in as a user', async () => {
      const webdavCommand = new DefaultWebDavCommand([], config);
      stubParse(webdavCommand, {server: 'test.demandware.net'});
      await webdavCommand.init();

      expect(webdavCommand.testHasWebDavCredentials()).to.equal(true);
      const instance = webdavCommand.testInstance();
      void instance.webdav;
      expect(instance.webdavUsesUserAuth).to.equal(true);
      // The command's OCAPI resolver is not involved in the WebDAV fallback.
      expect(webdavCommand.oauthStrategyCalls).to.equal(0);
    });

    it('is not used when auth methods exclude user', async () => {
      const webdavCommand = new DefaultWebDavCommand([], config);
      stubParse(webdavCommand, {server: 'test.demandware.net', 'auth-methods': ['client-credentials']});
      await webdavCommand.init();
      expect(webdavCommand.testHasWebDavCredentials()).to.equal(false);
    });
  });

  describe('--default-client', () => {
    it('uses the built-in client for WebDAV instead of configured Basic auth and API client', async () => {
      const webdavCommand = new DefaultWebDavCommand([], config);
      stubParse(webdavCommand, {
        server: 'test.demandware.net',
        username: 'bm-user',
        password: 'access-key',
        'client-id': 'project-client',
        'client-secret': 'project-secret',
        'default-client': true,
      });
      await webdavCommand.init();

      const instance = webdavCommand.testInstance();
      void instance.webdav;
      expect(instance.webdavUsesUserAuth).to.equal(true);
      expect(webdavCommand.oauthStrategyCalls).to.equal(0);
    });

    it('keeps the configured client credentials for OCAPI and SCAPI', async () => {
      stubParse(command, {
        server: 'test.demandware.net',
        'client-id': 'project-client',
        'client-secret': 'project-secret',
        'default-client': true,
      });
      await command.init();

      const instance = command.testInstance();
      void instance.webdav;
      expect(instance.webdavUsesUserAuth).to.equal(true);
      void instance.ocapi;
      expect(command.oauthStrategyCalls).to.equal(1);
    });

    it('signs in to WebDAV with the built-in client in commands that also call OCAPI or SCAPI', async () => {
      stubParse(command, {server: 'test.demandware.net', 'default-client': true});
      await command.init();

      const instance = command.testInstance();
      void instance.webdav;
      expect(instance.webdavUsesUserAuth).to.equal(true);
    });

    it('lets client-credentials commands report API access', async () => {
      const webdavCommand = new DefaultWebDavCommand([], config);
      stubParse(webdavCommand, {
        server: 'test.demandware.net',
        'client-id': 'project-client',
        'client-secret': 'project-secret',
        'default-client': true,
      });
      await webdavCommand.init();
      expect(webdavCommand.testHasOAuthCredentials()).to.equal(true);
    });

    it('fails clearly when OCAPI or SCAPI is called without client credentials or JWT', async () => {
      stubParse(command, {
        server: 'test.demandware.net',
        'client-id': 'project-client',
        'default-client': true,
      });
      await command.init();

      const instance = command.testInstance();
      expect(() => instance.ocapi).to.throw(/can't access/);
      expect(command.oauthStrategyCalls).to.equal(0);
    });

    it('does not use browser sign-in with the configured client for API calls', async () => {
      stubParse(command, {
        server: 'test.demandware.net',
        'client-id': 'project-client',
        'client-secret': 'project-secret',
        'auth-methods': ['user', 'client-credentials'],
        'default-client': true,
      });
      await command.init();
      expect(command.testResolvedConfig().values.authMethods).to.deep.equal(['client-credentials']);
    });

    it('allows client flags on the command line', async () => {
      const cliCommand = new TestInstanceCommand(
        ['--default-client', '--client-id', 'project-client', '--client-secret', 'project-secret'],
        config,
      );
      stubParse(cliCommand, {
        server: 'test.demandware.net',
        'client-id': 'project-client',
        'client-secret': 'project-secret',
        'default-client': true,
      });
      await cliCommand.init();
      expect(cliCommand.testResolvedConfig().values.clientId).to.equal('project-client');
    });

    it('is read from dw.json', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-default-client-'));
      try {
        const file = path.join(dir, 'dw.json');
        fs.writeFileSync(
          file,
          JSON.stringify({
            hostname: 'test.demandware.net',
            'client-id': 'project-client',
            'client-secret': 'project-secret',
            'default-client': true,
          }),
        );
        stubParse(command, {config: file});
        await command.init();

        const instance = command.testInstance();
        void instance.webdav;
        expect(instance.webdavUsesUserAuth).to.equal(true);
        void instance.ocapi;
        expect(command.oauthStrategyCalls).to.equal(1);
      } finally {
        fs.rmSync(dir, {recursive: true, force: true});
      }
    });
  });

  describe('createContext', () => {
    it('creates operation context', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client'});

      await command.init();
      const context = command.testCreateContext('job:run', {jobId: 'test-job'});
      expect(context.operationType).to.equal('job:run');
      expect(context.metadata.jobId).to.equal('test-job');
      expect(context.instance).to.be.an('object');
    });
  });

  describe('runBeforeHooks', () => {
    it('returns empty result when no lifecycle runner', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client'});

      await command.init();
      const context = command.testCreateContext('job:run', {});
      const result = await command.testRunBeforeHooks(context);
      expect(result).to.deep.equal({});
    });
  });

  describe('runAfterHooks', () => {
    it('does nothing when no lifecycle runner', async () => {
      stubParse(command, {server: 'test.demandware.net', 'client-id': 'test-client'});

      await command.init();
      const context = command.testCreateContext('job:run', {});
      const result = {success: true, duration: 100};
      // Should not throw
      await command.testRunAfterHooks(context, result);
    });
  });
});
