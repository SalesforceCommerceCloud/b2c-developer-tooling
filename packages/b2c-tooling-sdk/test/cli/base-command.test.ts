/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import sinon from 'sinon';
import {Config} from '@oclif/core';
import {
  BaseCommand,
  ERROR_CODE,
  augmentDuplicateFlagError,
  classifyError,
  serializeErrorCause,
} from '@salesforce/b2c-tooling-sdk/cli';
import {globalMiddlewareRegistry} from '@salesforce/b2c-tooling-sdk/clients';
import {
  getAuthSessionBackend,
  InMemoryAuthSessionBackend,
  resetAuthSessionStoreForTesting,
  setAuthSessionBackend,
} from '@salesforce/b2c-tooling-sdk/auth';
import {preloadEnvFile, takePreloadedEnvFile, type ResolvedB2CConfig} from '@salesforce/b2c-tooling-sdk/config';
import {Telemetry} from '@salesforce/b2c-tooling-sdk/telemetry';
import {resetAgentContext} from '@salesforce/b2c-tooling-sdk/ux';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import {stubParse} from '../helpers/stub-parse.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Create a concrete test command class
class TestBaseCommand extends BaseCommand<typeof TestBaseCommand> {
  static id = 'test:base';
  static description = 'Test base command';

  async run(): Promise<void> {
    // Test implementation
  }

  // Expose protected methods for testing
  public testGetExtraParams() {
    return this.getExtraParams();
  }

  public testCatch(err: Error & {exitCode?: number}) {
    return this.catch(err);
  }

  public testFinally(err: Error | undefined) {
    return this.finally(err);
  }

  public getTelemetry() {
    return this.telemetry;
  }

  public getResolvedConfig() {
    return this.resolvedConfig;
  }

  public setResolvedConfig(config: typeof this.resolvedConfig) {
    this.resolvedConfig = config;
  }

  public testAddTelemetryContext() {
    return this.addTelemetryContext();
  }

  public testFlagOrConfig(flag: string | undefined, key: 'siteId') {
    return this.flagOrConfig(flag, key);
  }

  public testConfigDocsHint() {
    return this.configDocsHint();
  }

  public getEnvFile() {
    return this.envFile;
  }

  public testGetBaseConfigOptions() {
    return this.getBaseConfigOptions();
  }

  public testFindUserConfigDirectory(filename: string) {
    return this.findUserConfigDirectory(filename);
  }

  public testCollectPluginAuthSessionStore() {
    return this.collectPluginAuthSessionStore();
  }
}

describe('cli/base-command', () => {
  let config: Config;
  let command: TestBaseCommand;

  beforeEach(async () => {
    isolateConfig();
    config = await Config.load();
    command = new TestBaseCommand([], config);
  });

  afterEach(() => {
    sinon.restore();
    restoreConfig();
    // Clean up the global middleware registry between tests
    globalMiddlewareRegistry.clear();
  });

  describe('env file loading', () => {
    let tempDir: string;

    beforeEach(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-command-dotenv-'));
      fs.writeFileSync(path.join(tempDir, '.env'), 'SFCC_CODE_VERSION=from-default\nSFCC_CONFIG=dw.custom.json\n');
      fs.writeFileSync(path.join(tempDir, '.env.staging'), 'SFCC_CODE_VERSION=from-staging\nSFCC_DOTENV_FILE=.env\n');
      delete process.env.SFCC_DOTENV_FILE;
      delete process.env.SFCC_CONFIG;
    });

    afterEach(() => {
      delete process.env.SFCC_CODE_VERSION;
      fs.rmSync(tempDir, {recursive: true, force: true});
    });

    it('loads <project-directory>/.env by default', async () => {
      const cmd = new TestBaseCommand(['--project-directory', tempDir], config);
      stubParse(cmd);

      await cmd.init();

      expect(process.env.SFCC_CODE_VERSION).to.equal('from-default');
      expect(process.env.SFCC_CONFIG).to.equal(path.join(tempDir, 'dw.custom.json'));
      expect(cmd.getEnvFile()).to.deep.equal({
        path: path.join(tempDir, '.env'),
        keys: ['SFCC_CODE_VERSION', 'SFCC_CONFIG'],
      });
      expect(cmd.testGetBaseConfigOptions().envFile).to.equal(path.join(tempDir, '.env'));
    });

    it('replaces .env with --dotenv-file and ignores SFCC_DOTENV_FILE inside it', async () => {
      const cmd = new TestBaseCommand([`--dotenv-file=${path.join(tempDir, '.env.staging')}`], config);
      stubParse(cmd);

      await cmd.init();

      expect(process.env.SFCC_CODE_VERSION).to.equal('from-staging');
      expect(cmd.getEnvFile()?.keys).to.deep.equal(['SFCC_CODE_VERSION']);
    });

    it('loads no env file for an empty --dotenv-file', async () => {
      const cmd = new TestBaseCommand(['--project-directory', tempDir, '--dotenv-file', ''], config);
      stubParse(cmd);

      await cmd.init();

      expect(process.env.SFCC_CODE_VERSION).to.be.undefined;
      expect(cmd.getEnvFile()).to.be.undefined;
    });

    it('does not override shell variables', async () => {
      process.env.SFCC_CODE_VERSION = 'from-shell';
      const cmd = new TestBaseCommand(['--project-directory', tempDir], config);
      stubParse(cmd);

      await cmd.init();

      expect(process.env.SFCC_CODE_VERSION).to.equal('from-shell');
      expect(cmd.getEnvFile()?.keys).to.not.include('SFCC_CODE_VERSION');
    });

    it('keeps provenance for variables applied by the executable preload', async () => {
      const argv = ['--project-directory', tempDir];
      preloadEnvFile(argv);
      const cmd = new TestBaseCommand(argv, config);
      stubParse(cmd);

      await cmd.init();

      expect(process.env.SFCC_CODE_VERSION).to.equal('from-default');
      expect(cmd.getEnvFile()?.keys).to.deep.equal(['SFCC_CODE_VERSION', 'SFCC_CONFIG']);
      expect(takePreloadedEnvFile()).to.be.undefined;
    });

    it('defers a missing explicit env file from the preload to the command', () => {
      expect(() => preloadEnvFile(['--dotenv-file', path.join(tempDir, 'missing.env')])).to.not.throw();
      expect(takePreloadedEnvFile()).to.be.undefined;
    });

    it('fails for a missing explicit env file', async () => {
      const cmd = new TestBaseCommand(['--dotenv-file', path.join(tempDir, 'missing.env')], config);
      stubParse(cmd);

      try {
        await cmd.init();
        expect.fail('Expected init to fail');
      } catch (error) {
        expect((error as Error).message).to.include('missing.env');
      }
    });

    it('maps an empty SFCC_CONFIG to no dw.json', async () => {
      process.env.SFCC_CONFIG = '';
      const cmd = new TestBaseCommand([], config);
      stubParse(cmd);

      await cmd.init();

      expect(cmd.testGetBaseConfigOptions().configPath).to.equal('');
    });
  });

  describe('user config directory', () => {
    let ownDirectory: string;
    let sharedDirectory: string;

    beforeEach(() => {
      ownDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-cli-config-'));
      sharedDirectory = path.join(process.env.B2C_CONFIG_DIR!, 'b2c');
      fs.mkdirSync(sharedDirectory, {recursive: true});
      config.configDir = ownDirectory;
      config.dirname = 'sfnext';
    });

    afterEach(() => {
      fs.rmSync(ownDirectory, {recursive: true, force: true});
    });

    it('falls back to the shared b2c directory for other CLIs', () => {
      fs.writeFileSync(path.join(sharedDirectory, 'settings.json'), '{}');
      expect(command.testFindUserConfigDirectory('settings.json')).to.equal(sharedDirectory);
    });

    it("prefers the CLI's own directory when the file exists there", () => {
      fs.writeFileSync(path.join(sharedDirectory, 'safety.json'), '{}');
      fs.writeFileSync(path.join(ownDirectory, 'safety.json'), '{}');
      expect(command.testFindUserConfigDirectory('safety.json')).to.equal(ownDirectory);
    });

    it("uses the CLI's own directory when neither has the file", () => {
      expect(command.testFindUserConfigDirectory('settings.json')).to.equal(ownDirectory);
    });

    it('never falls back for the b2c CLI', () => {
      config.dirname = 'b2c';
      fs.writeFileSync(path.join(sharedDirectory, 'settings.json'), '{}');
      expect(command.testFindUserConfigDirectory('settings.json')).to.equal(ownDirectory);
    });

    it('reads defaultConfigPath from the shared settings', async () => {
      const dwJson = path.join(sharedDirectory, 'dw.json');
      fs.writeFileSync(path.join(sharedDirectory, 'settings.json'), JSON.stringify({defaultConfigPath: dwJson}));
      stubParse(command);
      await command.init();
      expect(command.testGetBaseConfigOptions().defaultConfigPath).to.equal(dwJson);
    });
  });

  describe('production and staging safety defaults', () => {
    const saved: Record<string, string | undefined> = {};
    const setEnv = (values: Record<string, string | undefined>) => {
      for (const [name, value] of Object.entries(values)) {
        if (!(name in saved)) saved[name] = process.env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      resetAgentContext();
    };
    const send = async (method: string) => {
      const [middleware] = globalMiddlewareRegistry.getMiddleware('ocapi');
      if (!middleware) return 'no-middleware';
      try {
        await middleware.onRequest!({
          request: new Request('https://production-eu01-acme.demandware.net/s/-/dw/data/v24_5/products/p1', {method}),
        } as never);
        return 'sent';
      } catch (error) {
        return (error as Error).name;
      }
    };

    let tempDir: string;
    const useInstance = (hostname: string, tenantId: string) => {
      const file = path.join(tempDir, 'dw.json');
      fs.writeFileSync(file, JSON.stringify({hostname, 'tenant-id': tenantId}));
    };

    beforeEach(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-command-safety-'));
      useInstance('production-eu01-acme.demandware.net', 'abcd_prd');
    });

    afterEach(() => {
      fs.rmSync(tempDir, {recursive: true, force: true});
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
        delete saved[name];
      }
      resetAgentContext();
    });

    it('applies the production default when an AI agent runs the CLI', async () => {
      setEnv({SFCC_AGENT: 'test-agent'});
      stubParse(command, {config: path.join(tempDir, 'dw.json')});
      await command.init();
      expect(await send('PATCH')).to.equal('SafetyBlockedError');
      expect(await send('GET')).to.equal('sent');
    });

    it('keeps scripts, CI/CD and terminal users on their own settings', async () => {
      setEnv({SFCC_AGENT: ''});
      stubParse(command, {config: path.join(tempDir, 'dw.json')});
      await command.init();
      expect(await send('PATCH')).to.equal('no-middleware');
    });

    it('lets SFCC_SAFETY_LEVEL opt an agent out of the default', async () => {
      setEnv({SFCC_AGENT: 'test-agent', SFCC_SAFETY_LEVEL: 'NONE'});
      stubParse(command, {config: path.join(tempDir, 'dw.json')});
      await command.init();
      expect(await send('PATCH')).to.equal('no-middleware');
    });

    it('tells agents why a staging change cannot be approved', async () => {
      setEnv({SFCC_AGENT: 'test-agent'});
      useInstance('staging-eu01-acme.demandware.net', 'abcd_stg');
      stubParse(command, {config: path.join(tempDir, 'dw.json')});
      await command.init();
      const [middleware] = globalMiddlewareRegistry.getMiddleware('ocapi');
      const error = await Promise.resolve(
        middleware!.onRequest!({
          request: new Request('https://staging-eu01-acme.demandware.net/s/-/dw/data/v24_5/products/p1', {
            method: 'PATCH',
          }),
        } as never),
      ).catch((error_: unknown) => error_ as Error);
      expect((error as Error).name).to.equal('SafetyConfirmationRequired');
      const thrown = await command.testCatch(error as Error).catch((error_: unknown) => error_ as Error);
      expect((thrown as Error).message).to.include('cannot ask for approval while an AI agent runs it');
    });
  });

  describe('getExtraParams', () => {
    it('returns undefined when no extra params', async () => {
      stubParse(command);

      await command.init();
      const params = command.testGetExtraParams();
      expect(params).to.be.undefined;
    });

    it('parses extra-query flag', async () => {
      stubParse(command, {'extra-query': '{"debug":"true"}'});

      await command.init();
      const params = command.testGetExtraParams();
      expect(params?.query).to.deep.equal({debug: 'true'});
    });

    it('parses extra-body flag', async () => {
      stubParse(command, {'extra-body': '{"_internal":true}'});

      await command.init();
      const params = command.testGetExtraParams();
      expect(params?.body).to.deep.equal({_internal: true});
    });

    it('parses both extra-query and extra-body', async () => {
      stubParse(command, {
        'extra-query': '{"debug":"true"}',
        'extra-body': '{"_internal":true}',
      });

      await command.init();
      const params = command.testGetExtraParams();
      expect(params?.query).to.deep.equal({debug: 'true'});
      expect(params?.body).to.deep.equal({_internal: true});
    });

    it('throws error for invalid JSON in extra-query', async () => {
      stubParse(command, {'extra-query': 'invalid-json'});

      // Stub error before init() because registerExtraParamsMiddleware calls getExtraParams()
      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        await command.init();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('throws error for invalid JSON in extra-body', async () => {
      stubParse(command, {'extra-body': 'invalid-json'});

      // Stub error before init() because registerExtraParamsMiddleware calls getExtraParams()
      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        await command.init();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('parses extra-headers flag', async () => {
      stubParse(command, {'extra-headers': '{"X-Custom-Header":"value"}'});

      await command.init();
      const params = command.testGetExtraParams();
      expect(params?.headers).to.deep.equal({'X-Custom-Header': 'value'});
    });

    it('parses extra-query, extra-body, and extra-headers together', async () => {
      stubParse(command, {
        'extra-query': '{"debug":"true"}',
        'extra-body': '{"_internal":true}',
        'extra-headers': '{"X-Custom":"value"}',
      });

      await command.init();
      const params = command.testGetExtraParams();
      expect(params?.query).to.deep.equal({debug: 'true'});
      expect(params?.body).to.deep.equal({_internal: true});
      expect(params?.headers).to.deep.equal({'X-Custom': 'value'});
    });

    it('throws error for invalid JSON in extra-headers', async () => {
      stubParse(command, {'extra-headers': 'invalid-json'});

      // Stub error before init() because registerExtraParamsMiddleware calls getExtraParams()
      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      try {
        await command.init();
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });
  });

  describe('catch', () => {
    it('handles errors with exit code', async () => {
      stubParse(command, {json: false});

      await command.init();

      const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

      const error = new Error('Test error') as Error & {exitCode?: number};
      error.exitCode = 2;

      try {
        await command.testCatch(error);
      } catch {
        // Expected
      }

      expect(errorStub.called).to.be.true;
    });

    it('outputs JSON error in JSON mode', async () => {
      stubParse(command, {json: true});

      await command.init();

      // Mock jsonEnabled to return true
      sinon.stub(command, 'jsonEnabled').returns(true);

      let writtenData = '';
      sinon.stub(process.stderr, 'write').callsFake((chunk: string | Uint8Array) => {
        writtenData += chunk.toString();
        return true;
      });

      const exitStub = sinon.stub(process, 'exit').throws(new Error('Exit called'));

      const error = new Error('Test error');

      try {
        await command.testCatch(error);
      } catch {
        // Expected
      }

      // In JSON mode, error should be written to stderr as JSON
      expect(writtenData).to.include('error');
      expect(writtenData).to.include('Test error');
      expect(exitStub.calledWith(1)).to.be.true;

      // Cleanup handled by sinon.restore() in afterEach
    });
  });

  describe('telemetry', () => {
    let telemetryStartStub: sinon.SinonStub;
    let telemetryStopStub: sinon.SinonStub;
    let telemetryFlushStub: sinon.SinonStub;
    let telemetrySendEventStub: sinon.SinonStub;
    let telemetrySendExceptionStub: sinon.SinonStub;

    beforeEach(() => {
      // Stub Telemetry prototype methods
      telemetryStartStub = sinon.stub(Telemetry.prototype, 'start').resolves();
      telemetryStopStub = sinon.stub(Telemetry.prototype, 'stop').resolves();
      telemetryFlushStub = sinon.stub(Telemetry.prototype, 'flush').resolves();
      telemetrySendEventStub = sinon.stub(Telemetry.prototype, 'sendEvent');
      telemetrySendExceptionStub = sinon.stub(Telemetry.prototype, 'sendException');
    });

    describe('Telemetry.isDisabled()', () => {
      let originalSfDisable: string | undefined;
      let originalSfccDisable: string | undefined;

      beforeEach(() => {
        originalSfDisable = process.env.SF_DISABLE_TELEMETRY;
        originalSfccDisable = process.env.SFCC_DISABLE_TELEMETRY;
        delete process.env.SF_DISABLE_TELEMETRY;
        delete process.env.SFCC_DISABLE_TELEMETRY;
      });

      afterEach(() => {
        if (originalSfDisable !== undefined) {
          process.env.SF_DISABLE_TELEMETRY = originalSfDisable;
        } else {
          delete process.env.SF_DISABLE_TELEMETRY;
        }
        if (originalSfccDisable !== undefined) {
          process.env.SFCC_DISABLE_TELEMETRY = originalSfccDisable;
        } else {
          delete process.env.SFCC_DISABLE_TELEMETRY;
        }
      });

      it('returns false when no disable env vars are set', () => {
        expect(Telemetry.isDisabled()).to.be.false;
      });

      it('returns true when SF_DISABLE_TELEMETRY=true', () => {
        process.env.SF_DISABLE_TELEMETRY = 'true';
        expect(Telemetry.isDisabled()).to.be.true;
      });

      it('returns true when SFCC_DISABLE_TELEMETRY=true', () => {
        process.env.SFCC_DISABLE_TELEMETRY = 'true';
        expect(Telemetry.isDisabled()).to.be.true;
      });

      it('returns false when SF_DISABLE_TELEMETRY=false', () => {
        process.env.SF_DISABLE_TELEMETRY = 'false';
        expect(Telemetry.isDisabled()).to.be.false;
      });
    });

    describe('Telemetry.getConnectionString()', () => {
      let originalSfDisable: string | undefined;
      let originalAppInsightsKey: string | undefined;
      let originalSfccDisable: string | undefined;

      beforeEach(() => {
        originalSfDisable = process.env.SF_DISABLE_TELEMETRY;
        originalSfccDisable = process.env.SFCC_DISABLE_TELEMETRY;
        originalAppInsightsKey = process.env.SFCC_APP_INSIGHTS_KEY;
        delete process.env.SF_DISABLE_TELEMETRY;
        delete process.env.SFCC_DISABLE_TELEMETRY;
        delete process.env.SFCC_APP_INSIGHTS_KEY;
      });

      afterEach(() => {
        if (originalSfccDisable !== undefined) process.env.SFCC_DISABLE_TELEMETRY = originalSfccDisable;
        else delete process.env.SFCC_DISABLE_TELEMETRY;
        if (originalSfDisable !== undefined) {
          process.env.SF_DISABLE_TELEMETRY = originalSfDisable;
        } else {
          delete process.env.SF_DISABLE_TELEMETRY;
        }
        if (originalAppInsightsKey !== undefined) {
          process.env.SFCC_APP_INSIGHTS_KEY = originalAppInsightsKey;
        } else {
          delete process.env.SFCC_APP_INSIGHTS_KEY;
        }
      });

      it('returns undefined when telemetry is disabled', () => {
        process.env.SF_DISABLE_TELEMETRY = 'true';
        expect(Telemetry.getConnectionString('default-key')).to.be.undefined;
      });

      it('returns project default when no env override', () => {
        expect(Telemetry.getConnectionString('default-key')).to.equal('default-key');
      });

      it('returns env override when SFCC_APP_INSIGHTS_KEY is set', () => {
        process.env.SFCC_APP_INSIGHTS_KEY = 'env-override';
        expect(Telemetry.getConnectionString('default-key')).to.equal('env-override');
      });

      it('returns undefined when no project default and no env override', () => {
        expect(Telemetry.getConnectionString()).to.be.undefined;
      });
    });

    describe('auto-initialization from pjson', () => {
      let originalSfDisable: string | undefined;
      let originalSfccDisable: string | undefined;

      beforeEach(() => {
        originalSfDisable = process.env.SF_DISABLE_TELEMETRY;
        originalSfccDisable = process.env.SFCC_DISABLE_TELEMETRY;
        delete process.env.SF_DISABLE_TELEMETRY;
        delete process.env.SFCC_DISABLE_TELEMETRY;
      });

      afterEach(() => {
        if (originalSfDisable !== undefined) {
          process.env.SF_DISABLE_TELEMETRY = originalSfDisable;
        } else {
          delete process.env.SF_DISABLE_TELEMETRY;
        }
        if (originalSfccDisable !== undefined) {
          process.env.SFCC_DISABLE_TELEMETRY = originalSfccDisable;
        } else {
          delete process.env.SFCC_DISABLE_TELEMETRY;
        }
      });

      it('initializes telemetry when pjson has connectionString', async () => {
        // Mock the pjson to include telemetry config
        sinon.stub(config, 'pjson').value({
          ...config.pjson,
          oclif: {
            ...(config.pjson.oclif || {}),
            telemetry: {connectionString: 'test-key'},
          },
        });

        const cmd = new TestBaseCommand([], config);
        stubParse(cmd);

        await cmd.init();

        expect(telemetryStartStub.called).to.be.true;
        expect(telemetrySendEventStub.calledWith('COMMAND_START')).to.be.true;
        expect(cmd.getTelemetry()).to.not.be.undefined;
      });

      it('does not initialize telemetry when pjson has no connectionString', async () => {
        // Use default config without telemetry
        stubParse(command);

        await command.init();

        // With no connectionString in pjson, telemetry should not be initialized
        // (unless there's an env override, which we've cleared)
        expect(command.getTelemetry()).to.be.undefined;
      });

      it('does not initialize telemetry when SF_DISABLE_TELEMETRY=true', async () => {
        process.env.SF_DISABLE_TELEMETRY = 'true';

        // Mock the pjson to include telemetry config
        sinon.stub(config, 'pjson').value({
          ...config.pjson,
          oclif: {
            ...(config.pjson.oclif || {}),
            telemetry: {connectionString: 'test-key'},
          },
        });

        const cmd = new TestBaseCommand([], config);
        stubParse(cmd);

        await cmd.init();

        expect(cmd.getTelemetry()).to.be.undefined;
      });
    });

    describe('catch() exception tracking', () => {
      it('sends exception and COMMAND_ERROR to telemetry when telemetry is initialized', async () => {
        // Create a telemetry instance and attach it to the command
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;

        stubParse(command, {json: false});
        await command.init();

        const errorStub = sinon.stub(command, 'error').throws(new Error('Expected error'));

        const error = new Error('Test error') as Error & {exitCode?: number};
        error.exitCode = 2;

        try {
          await command.testCatch(error);
        } catch {
          // Expected
        }

        expect(telemetrySendExceptionStub.called).to.be.true;
        expect(telemetrySendEventStub.calledWith('COMMAND_ERROR')).to.be.true;
        expect(telemetryFlushStub.called).to.be.true;
        expect(telemetryStopStub.called).to.be.true;
        expect(errorStub.called).to.be.true;
      });

      it('includes exitCode and command in exception and COMMAND_ERROR attributes', async () => {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;

        stubParse(command, {json: false});
        await command.init();

        sinon.stub(command, 'error').throws(new Error('Expected error'));

        const error = new Error('Test error') as Error & {exitCode?: number};
        error.exitCode = 42;

        try {
          await command.testCatch(error);
        } catch {
          // Expected
        }

        expect(telemetrySendExceptionStub.called).to.be.true;
        const [sentError, attributes] = telemetrySendExceptionStub.firstCall.args;
        expect(sentError).to.equal(error);
        expect(attributes.exitCode).to.equal(42);
        expect(attributes.command).to.equal('test:base');

        const commandErrorCall = telemetrySendEventStub.getCalls().find((c) => c.args[0] === 'COMMAND_ERROR');
        expect(commandErrorCall).to.not.be.undefined;
        expect(commandErrorCall!.args[1]).to.include({
          command: 'test:base',
          exitCode: 42,
          errorMessage: 'Test error',
          // A plain Error has no classification code, so it is a genuine runtime error.
          errorCategory: 'runtime',
        });
      });

      it('classifies a VALIDATION-coded error as a validation category in COMMAND_ERROR', async () => {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;

        stubParse(command, {json: false});
        await command.init();

        sinon.stub(command, 'error').throws(new Error('Expected error'));

        const error = new Error('tenant-id is required.') as Error & {code?: string; exitCode?: number};
        error.code = ERROR_CODE.VALIDATION;
        error.exitCode = 1;

        try {
          await command.testCatch(error);
        } catch {
          // Expected
        }

        const commandErrorCall = telemetrySendEventStub.getCalls().find((c) => c.args[0] === 'COMMAND_ERROR');
        expect(commandErrorCall).to.not.be.undefined;
        expect(commandErrorCall!.args[1]).to.include({errorCategory: 'validation'});
      });
    });

    describe('classifyError()', () => {
      it('returns "validation" for a VALIDATION-coded error', () => {
        const err = Object.assign(new Error('x'), {code: ERROR_CODE.VALIDATION});
        expect(classifyError(err)).to.equal('validation');
      });

      it('returns "guardrail" for a GUARDRAIL-coded error', () => {
        const err = Object.assign(new Error('x'), {code: ERROR_CODE.GUARDRAIL});
        expect(classifyError(err)).to.equal('guardrail');
      });

      it('returns "guardrail" for a SafetyBlockedError by name', () => {
        const err = new Error('blocked');
        err.name = 'SafetyBlockedError';
        expect(classifyError(err)).to.equal('guardrail');
      });

      it('returns "runtime" for a plain error', () => {
        expect(classifyError(new Error('boom'))).to.equal('runtime');
      });

      it('returns "runtime" for non-error values', () => {
        expect(classifyError(undefined)).to.equal('runtime');
        expect(classifyError('a string')).to.equal('runtime');
      });
    });

    describe('serializeErrorCause()', () => {
      it('preserves an object cause so --json nests it instead of "[object Object]"', () => {
        const cause = {title: 'Conflict', detail: "Environment can't be deleted while it is 'building'."};
        expect(serializeErrorCause(cause)).to.deep.equal(cause);
      });

      it('renders an Error cause as {name, message}', () => {
        const cause = new TypeError('boom');
        expect(serializeErrorCause(cause)).to.deep.equal({name: 'TypeError', message: 'boom'});
      });

      it('redacts access tokens in API response bodies', () => {
        const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJl-_x';
        const cause = {title: 'Invalid Access Token', detail: 'The access token is invalid.', accessToken: jwt};
        expect(serializeErrorCause(cause)).to.deep.equal({...cause, accessToken: 'REDACTED'});
      });

      it('stringifies primitive causes', () => {
        expect(serializeErrorCause('plain string')).to.equal('plain string');
        expect(serializeErrorCause(42)).to.equal('42');
      });
    });

    describe('augmentDuplicateFlagError()', () => {
      const projectFlag = {char: 'p', aliases: ['storefront'], charAliases: ['s']};

      it('lists every long and short form for an aliased flag', () => {
        const out = augmentDuplicateFlagError('Flag --project can only be specified once', {project: projectFlag});
        expect(out).to.equal(
          'Flag --project can only be specified once (--project, --storefront, -p, -s all refer to the same flag)',
        );
      });

      it('handles a flag with only charAliases (no long aliases)', () => {
        const out = augmentDuplicateFlagError('Flag --env can only be specified once', {
          env: {char: 'e', charAliases: ['t']},
        });
        expect(out).to.equal('Flag --env can only be specified once (--env, -e, -t all refer to the same flag)');
      });

      it('leaves the message unchanged when the flag has no aliases', () => {
        const msg = 'Flag --name can only be specified once';
        expect(augmentDuplicateFlagError(msg, {name: {char: 'n'}})).to.equal(msg);
      });

      it('leaves the message unchanged for an unrelated error', () => {
        const msg = 'Some other error';
        expect(augmentDuplicateFlagError(msg, {project: projectFlag})).to.equal(msg);
      });

      it('leaves the message unchanged when the flag is not found', () => {
        const msg = 'Flag --unknown can only be specified once';
        expect(augmentDuplicateFlagError(msg, {project: projectFlag})).to.equal(msg);
      });
    });

    describe('configDocsHint()', () => {
      it('returns a docs link when no config source loaded', () => {
        command.setResolvedConfig({sources: []} as unknown as ReturnType<typeof command.getResolvedConfig>);
        const hint = command.testConfigDocsHint();
        expect(hint).to.include('configuration.html');
        expect(hint).to.include('No configuration was found');
        expect(hint).to.include('setup inspect');
      });

      it('names the loaded sources without paths when a config source contributed', () => {
        command.setResolvedConfig({
          sources: [
            {name: 'DwJsonSource', location: '/home/user/project/dw.json'},
            {name: 'SandboxHostname'},
            {name: 'StorefrontNextEnvSource', location: 'environment variables'},
          ],
        } as unknown as ReturnType<typeof command.getResolvedConfig>);
        const hint = command.testConfigDocsHint();
        expect(hint).to.include('loaded from dw.json, Storefront Next environment variables, but it does not set');
        expect(hint).to.include('setup inspect');
        expect(hint).to.not.include('/home/user');
        expect(hint).to.not.include('SandboxHostname');
      });

      it('returns empty string when resolvedConfig is unset', () => {
        command.setResolvedConfig(undefined as unknown as ReturnType<typeof command.getResolvedConfig>);
        expect(command.testConfigDocsHint()).to.equal('');
      });
    });

    describe('addTelemetryContext', () => {
      let telemetryAddAttributesStub: sinon.SinonStub;

      beforeEach(() => {
        telemetryAddAttributesStub = sinon.stub(Telemetry.prototype, 'addAttributes');
      });

      function setupTelemetry(cmd: TestBaseCommand): void {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (cmd as unknown as {telemetry: Telemetry}).telemetry = telemetry;
      }

      function setResolvedConfig(
        cmd: TestBaseCommand,
        values: Record<string, string | undefined>,
        sources: {name: string; fields: string[]}[] = [],
      ): void {
        cmd.setResolvedConfig({
          values: values as unknown as ReturnType<TestBaseCommand['getResolvedConfig']>['values'],
          sources: sources as unknown as ReturnType<TestBaseCommand['getResolvedConfig']>['sources'],
          warnings: [],
          hasB2CInstanceConfig: () => false,
          hasMrtConfig: () => false,
          hasOAuthConfig: () => false,
          hasBasicAuthConfig: () => false,
          createB2CInstance: () => {
            throw new Error('not implemented');
          },
          createBasicAuth: () => {
            throw new Error('not implemented');
          },
          createOAuth: () => {
            throw new Error('not implemented');
          },
          createMrtAuth: () => {
            throw new Error('not implemented');
          },
          createWebDavAuth: () => {
            throw new Error('not implemented');
          },
        });
      }

      it('adds realm and tenantId from tenantId config', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'zzpq_019'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.realm).to.equal('zzpq');
        expect(attrs.tenantId).to.equal('zzpq_019');
      });

      it('extracts realm from hostname when no tenantId', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {hostname: 'zzpq-019.dx.commercecloud.salesforce.com'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.realm).to.equal('zzpq');
        expect(attrs.hostname).to.equal('zzpq-019.dx.commercecloud.salesforce.com');
        expect(attrs.tenantId).to.be.undefined;
      });

      it('adds shortCode when available', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'zzpq_019', shortCode: 'kv7kzm78'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.shortCode).to.equal('kv7kzm78');
      });

      it('adds hostname when available', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'zzpq_019', hostname: 'zzpq-019.dx.commercecloud.salesforce.com'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.hostname).to.equal('zzpq-019.dx.commercecloud.salesforce.com');
      });

      it('adds clientId when available', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'zzpq_019', clientId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.clientId).to.equal('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      });

      it('adds mrtProject when available', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {mrtProject: 'my-storefront'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.mrtProject).to.equal('my-storefront');
      });

      it('adds configSources from resolved sources', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'zzpq_019'}, [
          {name: 'flags', fields: ['tenantId']},
          {name: 'dw.json', fields: ['hostname']},
        ]);

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.configSources).to.equal('flags, dw.json');
      });

      it('does not call addAttributes when no context available', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.called).to.be.false;
      });

      it('handles f_ecom_ prefixed tenantId', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'f_ecom_zzpq_019'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.realm).to.equal('zzpq');
        expect(attrs.tenantId).to.equal('f_ecom_zzpq_019');
      });

      it('handles unparseable tenantId (sets tenantId but not realm)', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        setResolvedConfig(command, {tenantId: 'some-custom-id-format'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.calledOnce).to.be.true;
        const attrs = telemetryAddAttributesStub.firstCall.args[0];
        expect(attrs.tenantId).to.equal('some-custom-id-format');
        expect(attrs.realm).to.be.undefined;
      });

      it('skips telemetry attribute attachment when resolvedConfig has unexpected shape', async () => {
        stubParse(command);
        await command.init();
        setupTelemetry(command);
        // Force a broken resolvedConfig to simulate unexpected runtime state
        command.setResolvedConfig(null as unknown as ReturnType<typeof command.getResolvedConfig>);
        telemetryAddAttributesStub.resetHistory();

        expect(() => command.testAddTelemetryContext()).to.not.throw();
        // Telemetry must not record any attributes when config is malformed
        expect(telemetryAddAttributesStub.called).to.be.false;
      });

      it('does nothing when telemetry is not initialized', async () => {
        stubParse(command);
        await command.init();
        setResolvedConfig(command, {tenantId: 'zzpq_019'});

        command.testAddTelemetryContext();

        expect(telemetryAddAttributesStub.called).to.be.false;
      });
    });

    describe('finally() success tracking', () => {
      it('sends COMMAND_SUCCESS when no error occurred', async () => {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;

        stubParse(command);
        await command.init();

        await command.testFinally(undefined);

        expect(telemetrySendEventStub.calledWith('COMMAND_SUCCESS')).to.be.true;
        expect(telemetryStopStub.called).to.be.true;
      });

      it('does not send COMMAND_SUCCESS when error occurred', async () => {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;

        stubParse(command);
        await command.init();

        // Reset the stubs to clear any calls from init
        telemetrySendEventStub.resetHistory();

        await command.testFinally(new Error('Some error'));

        expect(telemetrySendEventStub.calledWith('COMMAND_SUCCESS')).to.be.false;
      });

      it('includes duration in COMMAND_SUCCESS attributes', async () => {
        const telemetry = new Telemetry({project: 'test', appInsightsKey: 'test-key'});
        (command as unknown as {telemetry: Telemetry}).telemetry = telemetry;
        // Simulate that command started 100ms ago
        (command as unknown as {commandStartTime: number}).commandStartTime = Date.now() - 100;

        stubParse(command);
        await command.init();

        // Reset after init to check only finally's sendEvent call
        telemetrySendEventStub.resetHistory();

        await command.testFinally(undefined);

        expect(telemetrySendEventStub.calledWith('COMMAND_SUCCESS')).to.be.true;
        const [, attributes] = telemetrySendEventStub.firstCall.args;
        expect(attributes.duration).to.be.a('number');
        expect(attributes.duration).to.be.at.least(100);
      });
    });
  });
  describe('flagOrConfig', () => {
    it('prefers the flag value over config', () => {
      command.setResolvedConfig({values: {siteId: 'FromConfig'}} as unknown as ResolvedB2CConfig);
      expect(command.testFlagOrConfig('FromFlag', 'siteId')).to.equal('FromFlag');
    });

    it('falls back to config when the flag is unset', () => {
      command.setResolvedConfig({values: {siteId: 'FromConfig'}} as unknown as ResolvedB2CConfig);
      expect(command.testFlagOrConfig(undefined, 'siteId')).to.equal('FromConfig');
    });

    it('returns undefined when neither is set', () => {
      command.setResolvedConfig({values: {}} as unknown as ResolvedB2CConfig);
      expect(command.testFlagOrConfig(undefined, 'siteId')).to.be.undefined;
    });
  });

  describe('collectPluginAuthSessionStore', () => {
    let savedSkip: string | undefined;

    beforeEach(() => {
      savedSkip = process.env.B2C_SKIP_PLUGIN_HOOKS;
      delete process.env.B2C_SKIP_PLUGIN_HOOKS;
      resetAuthSessionStoreForTesting();
    });

    afterEach(() => {
      if (savedSkip === undefined) delete process.env.B2C_SKIP_PLUGIN_HOOKS;
      else process.env.B2C_SKIP_PLUGIN_HOOKS = savedSkip;
      resetAuthSessionStoreForTesting();
    });

    function stubHook(successes: Array<{plugin: string; result: unknown}>, failures: string[] = []) {
      sinon.stub(config, 'runHook').resolves({
        successes: successes.map((s) => ({plugin: {name: s.plugin}, result: s.result})),
        failures: failures.map((name) => ({plugin: {name}, error: new Error('boom')})),
      } as never);
    }

    it('installs the backend returned by a plugin', async () => {
      stubParse(command);
      await command.init();
      const backend = new InMemoryAuthSessionBackend();
      stubHook([{plugin: 'keychain-plugin', result: {backend}}]);

      await command.testCollectPluginAuthSessionStore();

      expect(getAuthSessionBackend()).to.equal(backend);
    });

    it('keeps the current backend when plugins return no backend', async () => {
      stubParse(command);
      await command.init();
      const current = new InMemoryAuthSessionBackend();
      setAuthSessionBackend(current);
      stubHook([{plugin: 'other-plugin', result: {}}], ['broken-plugin']);

      await command.testCollectPluginAuthSessionStore();

      expect(getAuthSessionBackend()).to.equal(current);
    });

    it('uses the first plugin by name and warns about the others', async () => {
      stubParse(command);
      await command.init();
      const first = new InMemoryAuthSessionBackend();
      const second = new InMemoryAuthSessionBackend();
      stubHook([
        {plugin: 'z-plugin', result: {backend: second}},
        {plugin: 'a-plugin', result: {backend: first}},
      ]);
      const warn = sinon.stub(command['logger'], 'warn');

      await command.testCollectPluginAuthSessionStore();

      expect(getAuthSessionBackend()).to.equal(first);
      expect(warn.calledOnce).to.be.true;
      expect(String(warn.firstCall.args[0])).to.match(
        /z-plugin also provides an auth session store; using the one from a-plugin/,
      );
    });
  });

  describe('auth session flush', () => {
    afterEach(() => resetAuthSessionStoreForTesting());

    it('flushes the auth session store in finally()', async () => {
      stubParse(command);
      await command.init();
      const backend = new InMemoryAuthSessionBackend();
      const flush = sinon.stub().resolves();
      Object.assign(backend, {flush});
      setAuthSessionBackend(backend);

      await command.testFinally(undefined);

      expect(flush.calledOnce).to.be.true;
    });
  });
});
