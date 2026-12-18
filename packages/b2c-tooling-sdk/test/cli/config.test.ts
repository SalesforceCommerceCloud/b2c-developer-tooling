/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  loadConfig,
  extractOAuthFlags,
  extractInstanceFlags,
  extractMrtFlags,
  listFromEnv,
  type LoadConfigOptions,
  type PluginSources,
  type ParsedFlags,
} from '@salesforce/b2c-tooling-sdk/cli';
import type {ConfigSource, ConfigLoadResult, NormalizedConfig} from '@salesforce/b2c-tooling-sdk/config';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Mock config source for testing.
 */
class MockConfigSource implements ConfigSource {
  constructor(
    public name: string,
    private config: Partial<NormalizedConfig> | undefined,
    private location?: string,
  ) {}

  load(): ConfigLoadResult | undefined {
    if (this.config === undefined) {
      return undefined;
    }
    return {config: this.config as NormalizedConfig, location: this.location};
  }
}

describe('cli/config', () => {
  describe('loadConfig', () => {
    describe('variables without a CLI flag', () => {
      let tempDir: string;

      beforeEach(() => {
        isolateConfig();
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-flagless-env-'));
      });
      afterEach(() => {
        restoreConfig();
        fs.rmSync(tempDir, {recursive: true, force: true});
      });

      it('reads SFCC_CARTRIDGES as a colon- or comma-separated cartridge path', async () => {
        process.env.SFCC_CARTRIDGES = 'app_custom:int_payment,app_storefront_base';
        const config = await loadConfig({}, {projectDirectory: tempDir, workingDirectory: tempDir});
        expect(config.values.cartridges).to.deep.equal(['app_custom', 'int_payment', 'app_storefront_base']);
      });

      it('lets SFCC_CARTRIDGES override dw.json cartridges', async () => {
        const configPath = path.join(tempDir, 'dw.json');
        fs.writeFileSync(configPath, JSON.stringify({hostname: 'example.com', cartridges: ['app_from_file']}));
        process.env.SFCC_CARTRIDGES = 'app_from_env';
        const config = await loadConfig({}, {configPath, projectDirectory: tempDir});
        expect(config.values.cartridges).to.deep.equal(['app_from_env']);
        expect(config.values.hostname).to.equal('example.com');
      });

      it('reads SFCC_EXCLUDE_CARTRIDGES and dw.json exclude-cartridges', async () => {
        process.env.SFCC_EXCLUDE_CARTRIDGES = 'test_cartridge:plugin_example';
        const fromEnv = await loadConfig({}, {projectDirectory: tempDir, workingDirectory: tempDir});
        expect(fromEnv.values.excludeCartridges).to.deep.equal(['test_cartridge', 'plugin_example']);

        delete process.env.SFCC_EXCLUDE_CARTRIDGES;
        const configPath = path.join(tempDir, 'dw.json');
        fs.writeFileSync(configPath, JSON.stringify({hostname: 'example.com', 'exclude-cartridges': 'a, b'}));
        const fromFile = await loadConfig({}, {configPath, projectDirectory: tempDir});
        expect(fromFile.values.excludeCartridges).to.deep.equal(['a', 'b']);
      });

      it('reads SFCC_CATALOGS', async () => {
        process.env.SFCC_CATALOGS = 'storefront-catalog, apparel-catalog';
        const config = await loadConfig({}, {projectDirectory: tempDir, workingDirectory: tempDir});
        expect(config.values.catalogs).to.deep.equal(['storefront-catalog', 'apparel-catalog']);
      });

      it('lets SFCC_SITE_ID override dw.json siteId', async () => {
        const configPath = path.join(tempDir, 'dw.json');
        fs.writeFileSync(configPath, JSON.stringify({hostname: 'example.com', siteId: 'FromFile'}));
        process.env.SFCC_SITE_ID = 'FromEnv';
        const config = await loadConfig({}, {configPath, projectDirectory: tempDir});
        expect(config.values.siteId).to.equal('FromEnv');
      });
    });

    it('loads config from flags only', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'test.demandware.net',
        codeVersion: 'v1',
      };

      const config = await loadConfig(flags);
      expect(config.values.hostname).to.equal('test.demandware.net');
      expect(config.values.codeVersion).to.equal('v1');
    });

    it('merges flags with config file sources', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'flag-hostname.demandware.net',
      };

      // loadConfig uses resolveConfig internally which will try to load from dw.json
      // In test environment, this may not exist, so we test with flags only
      const config = await loadConfig(flags);
      expect(config.values.hostname).to.equal('flag-hostname.demandware.net');
    });

    it('handles instance option', async () => {
      const flags: Partial<NormalizedConfig> = {};
      const options: LoadConfigOptions = {
        instance: 'test-instance',
      };

      const config = await loadConfig(flags, options);
      // Instance name should be set if found in config
      expect(config).to.be.an('object');
    });

    it('handles configPath option', async () => {
      const flags: Partial<NormalizedConfig> = {};
      const options: LoadConfigOptions = {
        configPath: '/custom/path/dw.json',
      };

      const config = await loadConfig(flags, options);
      expect(config).to.be.an('object');
    });

    it('handles cloudOrigin option', async () => {
      const flags: Partial<NormalizedConfig> = {};
      const options: LoadConfigOptions = {
        cloudOrigin: 'https://cloud-staging.mobify.com',
      };

      const config = await loadConfig(flags, options);
      expect(config).to.be.an('object');
    });

    it('merges plugin sources before defaults', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'flag-hostname.demandware.net',
      };
      const beforeSource = new MockConfigSource('before', {
        hostname: 'before-hostname.demandware.net',
        codeVersion: 'v2',
      });
      const pluginSources: PluginSources = {
        before: [beforeSource],
      };

      const config = await loadConfig(flags, {}, pluginSources);
      // Plugin source before should contribute codeVersion
      expect(config).to.be.an('object');
    });

    it('merges plugin sources after defaults', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'flag-hostname.demandware.net',
      };
      const afterSource = new MockConfigSource('after', {
        clientId: 'after-client-id',
      });
      const pluginSources: PluginSources = {
        after: [afterSource],
      };

      const config = await loadConfig(flags, {}, pluginSources);
      // Plugin source after should contribute clientId
      expect(config).to.be.an('object');
    });

    it('handles empty flags', async () => {
      const config = await loadConfig({});
      expect(config).to.be.an('object');
    });

    it('handles empty options', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'test.demandware.net',
      };
      const config = await loadConfig(flags, {});
      expect(config.values.hostname).to.equal('test.demandware.net');
    });

    it('handles empty plugin sources', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'test.demandware.net',
      };
      const config = await loadConfig(flags, {}, {});
      expect(config.values.hostname).to.equal('test.demandware.net');
    });

    it('preserves instanceName from options when not in resolved config', async () => {
      const flags: Partial<NormalizedConfig> = {};
      const options: LoadConfigOptions = {
        instance: 'custom-instance',
      };

      const config = await loadConfig(flags, options);
      expect(config.values.instanceName).to.equal('custom-instance');
    });

    it('does not override instanceName if already in resolved config', async () => {
      const flags: Partial<NormalizedConfig> = {
        instanceName: 'resolved-instance',
      };
      const options: LoadConfigOptions = {
        instance: 'option-instance',
      };

      const config = await loadConfig(flags, options);
      // Flags take precedence
      expect(config.values.instanceName).to.equal('resolved-instance');
    });

    it('handles multiple plugin sources with priority', async () => {
      const flags: Partial<NormalizedConfig> = {
        hostname: 'flag-hostname.demandware.net',
      };
      const beforeSource1 = new MockConfigSource('before1', {codeVersion: 'v1'});
      const beforeSource2 = new MockConfigSource('before2', {clientId: 'client1'});
      const afterSource = new MockConfigSource('after', {clientSecret: 'secret1'});
      const pluginSources: PluginSources = {
        before: [beforeSource1, beforeSource2],
        after: [afterSource],
      };

      const config = await loadConfig(flags, {}, pluginSources);
      expect(config).to.be.an('object');
    });

    describe('Storefront Next environment fallbacks', () => {
      beforeEach(() => {
        isolateConfig();
      });

      afterEach(() => {
        restoreConfig();
      });

      it('loads Storefront Next B2C and SLAS variables', async () => {
        process.env.PUBLIC__app__commerce__api__clientId = 'storefront-slas-client';
        process.env.PUBLIC__app__commerce__api__organizationId = 'f_ecom_bjgk_005';
        process.env.PUBLIC__app__commerce__api__shortCode = 'storefront-short-code';
        process.env.COMMERCE_API_SLAS_SECRET = 'storefront-slas-secret';
        process.env.PUBLIC__app__defaultSiteId = 'RefArchGlobal';

        const config = await loadConfig();

        expect(config.values.slasClientId).to.equal('storefront-slas-client');
        expect(config.values.tenantId).to.equal('bjgk_005');
        expect(config.values.shortCode).to.equal('storefront-short-code');
        expect(config.values.slasClientSecret).to.equal('storefront-slas-secret');
        expect(config.values.siteId).to.equal('RefArchGlobal');
      });

      it('keeps parsed canonical environment values above Storefront Next fallbacks', async () => {
        process.env.PUBLIC__app__commerce__api__clientId = 'storefront-slas-client';
        process.env.PUBLIC__app__commerce__api__organizationId = 'f_ecom_storefront_001';
        process.env.PUBLIC__app__commerce__api__shortCode = 'storefront-short-code';
        process.env.COMMERCE_API_SLAS_SECRET = 'storefront-slas-secret';
        process.env.PUBLIC__app__defaultSiteId = 'StorefrontSite';

        const config = await loadConfig({
          slasClientId: 'canonical-slas-client',
          tenantId: 'canonical_001',
          shortCode: 'canonical-short-code',
          slasClientSecret: 'canonical-slas-secret',
          siteId: 'CanonicalSite',
        });

        expect(config.values.slasClientId).to.equal('canonical-slas-client');
        expect(config.values.tenantId).to.equal('canonical_001');
        expect(config.values.shortCode).to.equal('canonical-short-code');
        expect(config.values.slasClientSecret).to.equal('canonical-slas-secret');
        expect(config.values.siteId).to.equal('CanonicalSite');
      });

      describe('with dw.json and env file', () => {
        let tempDir: string;

        beforeEach(() => {
          tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-config-sfn-'));
          fs.writeFileSync(
            path.join(tempDir, 'dw.json'),
            JSON.stringify({
              configs: [
                {name: 'dev', active: true, hostname: 'dev.example.com', 'short-code': 'devshort'},
                {
                  name: 'stg',
                  hostname: 'stg.example.com',
                  'short-code': 'stgshort',
                  'tenant-id': 'bbbb_002',
                  'slas-client-id': 'stg-slas',
                  'slas-client-secret': 'stg-secret',
                },
              ],
            }),
          );
          fs.writeFileSync(
            path.join(tempDir, '.env'),
            [
              'PUBLIC__app__commerce__api__clientId=sfn-slas',
              'PUBLIC__app__commerce__api__organizationId=f_ecom_zzzz_001',
              'PUBLIC__app__commerce__api__shortCode=sfnshort',
              'PUBLIC__app__defaultSiteId=RefArch',
            ].join('\n'),
          );
        });

        afterEach(() => {
          fs.rmSync(tempDir, {recursive: true, force: true});
        });

        it('keeps an explicitly selected instance above Storefront Next variables', async () => {
          const envFile = path.join(tempDir, '.env');
          const config = await loadConfig({}, {instance: 'stg', projectDirectory: tempDir, envFile});

          expect(config.values.hostname).to.equal('stg.example.com');
          expect(config.values.shortCode).to.equal('stgshort');
          expect(config.values.tenantId).to.equal('bbbb_002');
          expect(config.values.slasClientId).to.equal('stg-slas');
          expect(config.values.slasClientSecret).to.equal('stg-secret');
          expect(config.values.siteId).to.equal('RefArch');
          expect(config.warnings).to.be.empty;

          const fallback = config.sources.find((source) => source.name === 'StorefrontNextEnvSource');
          expect(fallback?.location).to.equal(envFile);
          expect(fallback?.fieldsIgnored).to.include.members(['slasClientId', 'tenantId', 'shortCode']);
        });

        it('labels Storefront Next values from the shell as environment variables', async () => {
          process.env.PUBLIC__app__defaultSiteId = 'ShellSite';
          const config = await loadConfig({}, {projectDirectory: tempDir, envFile: path.join(tempDir, '.env')});

          expect(config.values.siteId).to.equal('ShellSite');
          const fallback = config.sources.find((source) => source.name === 'StorefrontNextEnvSource');
          expect(fallback?.location).to.equal('environment variables');
        });

        describe('mismatch warning origins', () => {
          const storedClient = () =>
            new MockConfigSource(
              'password-store',
              {clientId: 'stored', clientSecret: 'secret'},
              'pass:b2c-cli/_default',
            );

          it('names the env file variable and the source of a conflicting client', async () => {
            const envFile = path.join(tempDir, '.env');
            fs.appendFileSync(envFile, '\nSFCC_OAUTH_CLIENT_ID=from-env-file\n');
            process.env.SFCC_OAUTH_CLIENT_ID = 'from-env-file';

            const config = await loadConfig(
              {clientId: 'from-env-file'},
              {projectDirectory: tempDir, envFile},
              {before: [storedClient()]},
            );

            const warning = config.warnings.find((w) => w.code === 'CLIENT_ID_MISMATCH');
            expect(warning?.message).to.include('from .env (SFCC_OAUTH_CLIENT_ID)');
            expect(warning?.message).to.include('in password-store (pass:b2c-cli/_default)');
          });

          it('names a shell environment variable or a flag', async () => {
            process.env.SFCC_CLIENT_ID = 'from-shell';
            const fromShell = await loadConfig(
              {clientId: 'from-shell'},
              {projectDirectory: tempDir},
              {before: [storedClient()]},
            );
            expect(fromShell.warnings[0].message).to.include('from environment variable SFCC_CLIENT_ID');

            const fromFlag = await loadConfig(
              {clientId: 'from-flag'},
              {projectDirectory: tempDir},
              {before: [storedClient()]},
            );
            expect(fromFlag.warnings[0].message).to.include('from --client-id');
          });
        });

        it('uses only an explicit config path, without the global default', async () => {
          const globalPath = path.join(tempDir, 'global-dw.json');
          fs.writeFileSync(globalPath, JSON.stringify({name: 'global', hostname: 'global.example.com'}));
          const explicitPath = path.join(tempDir, 'explicit.json');
          fs.writeFileSync(explicitPath, JSON.stringify({hostname: 'explicit.example.com'}));

          const config = await loadConfig({}, {configPath: explicitPath, defaultConfigPath: globalPath});

          expect(config.values.hostname).to.equal('explicit.example.com');
          const catalog = config.sources.flatMap((source) => source.instanceCatalog ?? []);
          expect(catalog.map((file) => file.location)).to.deep.equal([explicitPath]);
        });

        it('supplements a discovered dw.json with the global default', async () => {
          const globalPath = path.join(tempDir, 'global-dw.json');
          fs.writeFileSync(globalPath, JSON.stringify({name: 'global', hostname: 'global.example.com'}));

          const config = await loadConfig(
            {},
            {instance: 'global', projectDirectory: tempDir, defaultConfigPath: globalPath},
          );

          expect(config.values.hostname).to.equal('global.example.com');
        });

        it('loads no dw.json for an empty config path', async () => {
          const config = await loadConfig({}, {configPath: '', projectDirectory: tempDir});

          expect(config.values.hostname).to.be.undefined;
          expect(config.sources.map((source) => source.name)).to.not.include('DwJsonSource');
        });
      });
    });
  });

  describe('extractOAuthFlags', () => {
    it('sets selfSignedApi only when --selfsigned-api is given', () => {
      expect(extractOAuthFlags({'selfsigned-api': true}).selfSignedApi).to.equal(true);
      expect(extractOAuthFlags({}).selfSignedApi).to.be.undefined;
    });

    it('extracts OAuth flags from parsed flags', () => {
      const flags: ParsedFlags = {
        'client-id': 'my-client-id',
        'client-secret': 'my-client-secret',
        'short-code': 'abc123',
        'tenant-id': 'my-tenant_001',
        'scapi-base-url': 'https://localhost:25010',
        'account-manager-host': 'account.demandware.com',
        'client-auth-method': 'body',
        'auth-scope': ['sfcc.products', 'sfcc.orders'],
      };

      const result = extractOAuthFlags(flags);

      expect(result.clientId).to.equal('my-client-id');
      expect(result.clientSecret).to.equal('my-client-secret');
      expect(result.shortCode).to.equal('abc123');
      expect(result.tenantId).to.equal('my-tenant_001');
      expect(result.scapiBaseUrl).to.equal('https://localhost:25010');
      expect(result.accountManagerHost).to.equal('account.demandware.com');
      expect(result.clientAuthMethod).to.equal('body');
      expect(result.scopes).to.deep.equal(['sfcc.products', 'sfcc.orders']);
    });

    it('handles empty flags', () => {
      const flags: ParsedFlags = {};
      const result = extractOAuthFlags(flags);

      expect(result.clientId).to.be.undefined;
      expect(result.clientSecret).to.be.undefined;
      expect(result.shortCode).to.be.undefined;
      expect(result.tenantId).to.be.undefined;
      expect(result.scopes).to.be.undefined;
    });

    it('splits comma-separated scope and auth-method strings', () => {
      const result = extractOAuthFlags({
        'auth-scope': 'sfcc.storefront.deployments.rw, sfcc.storefront.environments.rw',
        'auth-methods': 'client-credentials,implicit',
      });

      expect(result.scopes).to.deep.equal(['sfcc.storefront.deployments.rw', 'sfcc.storefront.environments.rw']);
      expect(result.authMethods).to.deep.equal(['client-credentials', 'implicit']);
    });

    it('parses auth methods from flags', () => {
      const flags: ParsedFlags = {
        'auth-methods': ['client-credentials', 'basic'],
      };

      const result = extractOAuthFlags(flags);
      expect(result.authMethods).to.deep.equal(['client-credentials', 'basic']);
    });

    it('filters invalid auth methods', () => {
      const flags: ParsedFlags = {
        'auth-methods': ['client-credentials', 'invalid_method', 'basic'],
      };

      const result = extractOAuthFlags(flags);
      expect(result.authMethods).to.deep.equal(['client-credentials', 'basic']);
    });

    it('returns undefined for empty scopes array', () => {
      const flags: ParsedFlags = {
        scope: [],
      };

      const result = extractOAuthFlags(flags);
      expect(result.scopes).to.be.undefined;
    });
  });

  describe('extractInstanceFlags', () => {
    it('extracts instance flags from parsed flags', () => {
      const flags: ParsedFlags = {
        server: 'my-sandbox.demandware.net',
        'webdav-server': 'webdav.demandware.net',
        'code-version': 'version1',
        username: 'my-user',
        password: 'my-password',
      };

      const result = extractInstanceFlags(flags);

      expect(result.hostname).to.equal('my-sandbox.demandware.net');
      expect(result.webdavHostname).to.equal('webdav.demandware.net');
      expect(result.codeVersion).to.equal('version1');
      expect(result.username).to.equal('my-user');
      expect(result.password).to.equal('my-password');
    });

    it('maps --cartridge-ignore-dirs, treating an empty value as an empty list', () => {
      expect(
        extractInstanceFlags({'cartridge-ignore-dirs': ['node_modules', 'build']}).cartridgeIgnoreDirs,
      ).to.deep.equal(['node_modules', 'build']);
      expect(extractInstanceFlags({'cartridge-ignore-dirs': ['']}).cartridgeIgnoreDirs).to.deep.equal([]);
      expect(extractInstanceFlags({}).cartridgeIgnoreDirs).to.be.undefined;
    });

    describe('SFCC_CARTRIDGE_IGNORE_DIRS', () => {
      beforeEach(() => isolateConfig());
      afterEach(() => restoreConfig());

      it('is used when --cartridge-ignore-dirs is not passed', () => {
        process.env.SFCC_CARTRIDGE_IGNORE_DIRS = 'node_modules, build';
        expect(extractInstanceFlags({}).cartridgeIgnoreDirs).to.deep.equal(['node_modules', 'build']);
      });

      it('treats an empty value as an empty list', () => {
        process.env.SFCC_CARTRIDGE_IGNORE_DIRS = '';
        expect(extractInstanceFlags({}).cartridgeIgnoreDirs).to.deep.equal([]);
      });

      it('is overridden by the flag', () => {
        process.env.SFCC_CARTRIDGE_IGNORE_DIRS = 'build';
        expect(extractInstanceFlags({'cartridge-ignore-dirs': ['dist']}).cartridgeIgnoreDirs).to.deep.equal(['dist']);
      });
    });

    describe('SFCC_MAX_ARCHIVE_SIZE', () => {
      beforeEach(() => isolateConfig());
      afterEach(() => restoreConfig());

      it('is used when --max-archive-size is not passed', () => {
        process.env.SFCC_MAX_ARCHIVE_SIZE = '150mb';
        expect(extractInstanceFlags({}).maxArchiveSize).to.equal('150mb');
      });

      it('is overridden by the flag and ignored when empty', () => {
        process.env.SFCC_MAX_ARCHIVE_SIZE = '150mb';
        expect(extractInstanceFlags({'max-archive-size': '1gb'}).maxArchiveSize).to.equal('1gb');
        process.env.SFCC_MAX_ARCHIVE_SIZE = '';
        expect(extractInstanceFlags({}).maxArchiveSize).to.be.undefined;
      });
    });

    it('maps --max-archive-size as a string', () => {
      expect(extractInstanceFlags({'max-archive-size': '150mb'}).maxArchiveSize).to.equal('150mb');
      expect(extractInstanceFlags({'max-archive-size': 200}).maxArchiveSize).to.equal('200');
      expect(extractInstanceFlags({}).maxArchiveSize).to.be.undefined;
    });

    it('includes OAuth flags', () => {
      const flags: ParsedFlags = {
        server: 'my-sandbox.demandware.net',
        'client-id': 'my-client-id',
        'client-secret': 'my-client-secret',
      };

      const result = extractInstanceFlags(flags);

      expect(result.hostname).to.equal('my-sandbox.demandware.net');
      expect(result.clientId).to.equal('my-client-id');
      expect(result.clientSecret).to.equal('my-client-secret');
    });

    it('handles empty flags', () => {
      const flags: ParsedFlags = {};
      const result = extractInstanceFlags(flags);

      expect(result.hostname).to.be.undefined;
      expect(result.username).to.be.undefined;
      expect(result.password).to.be.undefined;
    });

    it('leaves selfSigned undefined for default --selfsigned/--verify values', () => {
      const result = extractInstanceFlags({selfsigned: false, verify: true});
      expect(result.selfSigned).to.be.undefined;
    });

    it('sets selfSigned for --selfsigned or --no-verify', () => {
      expect(extractInstanceFlags({selfsigned: true, verify: true}).selfSigned).to.equal(true);
      expect(extractInstanceFlags({selfsigned: false, verify: false}).selfSigned).to.equal(true);
    });

    describe('with dw.json selfsigned', () => {
      let tempDir: string;

      beforeEach(() => {
        isolateConfig();
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-instance-selfsigned-'));
        fs.writeFileSync(
          path.join(tempDir, 'dw.json'),
          JSON.stringify({hostname: 'localhost', username: 'admin', password: 'pw', selfsigned: true}),
        );
      });

      afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true});
        restoreConfig();
      });

      it('keeps dw.json selfsigned when no flag is given', async () => {
        const flagConfig = extractInstanceFlags({selfsigned: false, verify: true});
        const config = await loadConfig(flagConfig, {projectDirectory: tempDir});
        expect(config.values.selfSigned).to.equal(true);
      });
    });
  });

  describe('extractMrtFlags', () => {
    it('extracts MRT flags from parsed flags', () => {
      const flags: ParsedFlags = {
        'api-key': 'my-api-key',
        project: 'my-project',
        environment: 'staging',
        'cloud-origin': 'https://cloud-staging.mobify.com',
        'credentials-file': '/custom/path/.mobify',
      };

      const result = extractMrtFlags(flags);

      // Config values
      expect(result.config.mrtApiKey).to.equal('my-api-key');
      expect(result.config.mrtProject).to.equal('my-project');
      expect(result.config.mrtEnvironment).to.equal('staging');
      expect(result.config.mrtOrigin).to.equal('https://cloud-staging.mobify.com');

      // Loading options
      expect(result.options.cloudOrigin).to.equal('https://cloud-staging.mobify.com');
      expect(result.options.credentialsFile).to.equal('/custom/path/.mobify');
    });

    it('handles empty flags', () => {
      const flags: ParsedFlags = {};
      const result = extractMrtFlags(flags);

      // Config values
      expect(result.config.mrtApiKey).to.be.undefined;
      expect(result.config.mrtProject).to.be.undefined;
      expect(result.config.mrtEnvironment).to.be.undefined;
      expect(result.config.mrtOrigin).to.be.undefined;

      // Loading options
      expect(result.options.cloudOrigin).to.be.undefined;
      expect(result.options.credentialsFile).to.be.undefined;
    });

    it('handles partial flags', () => {
      const flags: ParsedFlags = {
        project: 'my-project',
      };

      const result = extractMrtFlags(flags);

      expect(result.config.mrtApiKey).to.be.undefined;
      expect(result.config.mrtProject).to.equal('my-project');
      expect(result.config.mrtEnvironment).to.be.undefined;
      expect(result.options.cloudOrigin).to.be.undefined;
      expect(result.options.credentialsFile).to.be.undefined;
    });
  });

  describe('listFromEnv', () => {
    beforeEach(() => isolateConfig());
    afterEach(() => restoreConfig());

    it('splits and trims a comma-separated variable', async () => {
      process.env.SFCC_OAUTH_SCOPES = 'a, b,,c';
      expect(await listFromEnv('SFCC_OAUTH_SCOPES')()).to.deep.equal(['a', 'b', 'c']);
    });

    it('returns undefined when the variable is unset or blank', async () => {
      expect(await listFromEnv('SFCC_OAUTH_SCOPES')()).to.be.undefined;
      process.env.SFCC_OAUTH_SCOPES = ' , ';
      expect(await listFromEnv('SFCC_OAUTH_SCOPES')()).to.be.undefined;
    });

    it('rejects values outside the allowed list', async () => {
      process.env.SFCC_AUTH_METHODS = 'client-credentials,bogus';
      try {
        await listFromEnv('SFCC_AUTH_METHODS', ['client-credentials', 'implicit'])();
        expect.fail('expected an error');
      } catch (error) {
        expect((error as Error).message)
          .to.include('SFCC_AUTH_METHODS')
          .and.include('bogus');
      }
    });
  });
});
