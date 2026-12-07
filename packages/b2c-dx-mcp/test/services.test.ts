/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {describe, it, beforeEach, afterEach} from 'mocha';
import {stub, restore} from 'sinon';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Services} from '../src/services.js';
import {openBrowserForTool} from '../src/utils/browser-login.js';
import {createMockResolvedConfig} from './test-helpers.js';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {AuthStrategy} from '@salesforce/b2c-tooling-sdk/auth';
import {toOrganizationId, type WebDavClient, type OcapiClient} from '@salesforce/b2c-tooling-sdk/clients';

describe('services', () => {
  let mockB2CInstance: B2CInstance;
  let mockOAuthStrategy: AuthStrategy;
  let tmpDir: string;

  beforeEach(() => {
    mockB2CInstance = {
      config: {codeVersion: 'version1'},
      webdav: {} as WebDavClient,
      ocapi: {} as OcapiClient,
    } as B2CInstance;

    mockOAuthStrategy = {
      fetch: stub().resolves({} as Response),
    } as unknown as AuthStrategy;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'services-test-'));
  });

  afterEach(() => {
    restore();
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  });

  describe('constructor', () => {
    it('should initialize with provided options', () => {
      const config = createMockResolvedConfig();
      const services = new Services({
        b2cInstance: mockB2CInstance,
        mrtConfig: {auth: mockOAuthStrategy, project: 'test-project'},
        resolvedConfig: config,
      });

      expect(services.b2cInstance).to.equal(mockB2CInstance);
      expect(services.mrtConfig.auth).to.equal(mockOAuthStrategy);
      expect(services.mrtConfig.project).to.equal('test-project');
    });

    it('should initialize with empty mrtConfig when not provided', () => {
      const config = createMockResolvedConfig();
      const services = new Services({
        resolvedConfig: config,
      });

      expect(services.mrtConfig).to.deep.equal({});
    });
  });

  describe('fromResolvedConfig', () => {
    it('should create Services with B2C instance when config has instance', () => {
      const config = createMockResolvedConfig();
      stub(config, 'hasB2CInstanceConfig').returns(true);
      stub(config, 'createB2CInstance').returns(mockB2CInstance);
      stub(config, 'hasMrtConfig').returns(false);

      const services = Services.fromResolvedConfig(config);

      expect(services.b2cInstance).to.equal(mockB2CInstance);
    });

    it('should let WebDAV tools fall back to the built-in client', () => {
      const config = createMockResolvedConfig();
      stub(config, 'hasB2CInstanceConfig').returns(true);
      const create = stub(config, 'createB2CInstance').returns(mockB2CInstance);
      stub(config, 'hasMrtConfig').returns(false);

      Services.fromResolvedConfig(config);

      expect(create.firstCall.args[0]).to.deep.equal({defaultWebDavClient: true, openBrowser: openBrowserForTool});
    });

    it('should create Services without B2C instance when config lacks instance', () => {
      const config = createMockResolvedConfig();
      stub(config, 'hasB2CInstanceConfig').returns(false);
      stub(config, 'hasMrtConfig').returns(false);

      const services = Services.fromResolvedConfig(config);

      expect(services.b2cInstance).to.be.undefined;
    });

    it('should create Services with MRT config when available', () => {
      const config = createMockResolvedConfig();
      stub(config, 'hasB2CInstanceConfig').returns(false);
      stub(config, 'hasMrtConfig').returns(true);
      stub(config, 'createMrtAuth').returns(mockOAuthStrategy);
      config.values.mrtProject = 'test-project';
      config.values.mrtEnvironment = 'staging';

      const services = Services.fromResolvedConfig(config);

      expect(services.mrtConfig.auth).to.equal(mockOAuthStrategy);
      expect(services.mrtConfig.project).to.equal('test-project');
      expect(services.mrtConfig.environment).to.equal('staging');
    });
  });

  describe('exists', () => {
    it('should return true for existing file', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});
      const testFile = path.join(tmpDir, 'test.txt');
      fs.writeFileSync(testFile, 'test');

      expect(services.exists(testFile)).to.be.true;
    });

    it('should return false for non-existing file', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.exists(path.join(tmpDir, 'nonexistent.txt'))).to.be.false;
    });
  });

  describe('getCustomApisClient', () => {
    it('should create a Custom APIs client wired to createOAuth and the right base URL', async () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(true);
      const createOAuthStub = stub(config, 'createOAuth').returns(mockOAuthStrategy);

      const services = new Services({resolvedConfig: config});
      const client = services.getCustomApisClient();

      // Client construction must consult the resolved config's OAuth factory
      // (rather than e.g. constructing a strategy from raw values directly).
      expect(createOAuthStub.calledOnce, 'createOAuth must be invoked exactly once').to.be.true;
      expect(createOAuthStub.firstCall.args).to.deep.equal([]);

      // Client must expose the openapi-fetch shape.
      expect(client.GET).to.be.a('function');
      expect(client.use).to.be.a('function');

      // Capture the resolved request URL via middleware to verify the base URL
      // is built from the configured shortCode and points at the Custom APIs path.
      const capturedUrls: string[] = [];
      client.use({
        async onRequest({request}) {
          capturedUrls.push(request.url);
          // Short-circuit so we don't actually hit the network.
          return new Response('{}', {status: 200, headers: {'content-type': 'application/json'}});
        },
      });
      await client.GET('/organizations/{organizationId}/endpoints', {
        params: {path: {organizationId: 'f_ecom_test_tenant'}},
      });
      expect(capturedUrls).to.have.lengthOf(1);
      expect(capturedUrls[0]).to.match(
        /^https:\/\/test-shortcode\.api\.commercecloud\.salesforce\.com\/dx\/custom-apis\/v1\//,
      );
    });

    it('should throw error when shortCode is missing', () => {
      const config = createMockResolvedConfig({tenantId: 'test_tenant'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getCustomApisClient()).to.throw('SCAPI short code required');
    });

    it('should throw error when tenantId is missing', () => {
      const config = createMockResolvedConfig({shortCode: 'test-shortcode'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getCustomApisClient()).to.throw('Tenant ID required');
    });

    it('should throw error when OAuth is missing', () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(false);
      const services = new Services({resolvedConfig: config});

      expect(() => services.getCustomApisClient()).to.throw('OAuth client ID required');
    });
  });

  describe('getCwd', () => {
    it('should return current working directory', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getCwd()).to.equal(process.cwd());
    });
  });

  describe('resolveWithProjectDirectory', () => {
    it('should return project directory when provided in config and no path arg', () => {
      const workingDir = '/path/to/project';
      const config = createMockResolvedConfig({projectDirectory: workingDir});
      const services = new Services({resolvedConfig: config});

      expect(services.resolveWithProjectDirectory()).to.equal(workingDir);
    });

    it('should fall back to process.cwd() when not provided and no path arg', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.resolveWithProjectDirectory()).to.equal(process.cwd());
    });

    it('should return project directory from fromResolvedConfig when provided in config and no path arg', () => {
      const projectDir = '/path/to/project';
      const config = createMockResolvedConfig({projectDirectory: projectDir});
      const services = Services.fromResolvedConfig(config);

      expect(services.resolveWithProjectDirectory()).to.equal(projectDir);
    });

    it('should fall back to process.cwd() from fromResolvedConfig when not provided in config and no path arg', () => {
      const config = createMockResolvedConfig();
      const services = Services.fromResolvedConfig(config);

      expect(services.resolveWithProjectDirectory()).to.equal(process.cwd());
    });

    it('should accept an absolute path inside the project directory', () => {
      const projectDir = path.resolve('/path/to/project');
      const config = createMockResolvedConfig({projectDirectory: projectDir});
      const services = new Services({resolvedConfig: config});

      expect(services.resolveWithProjectDirectory(path.join(projectDir, 'a', 'b.txt'))).to.equal(
        path.join(projectDir, 'a', 'b.txt'),
      );
      expect(services.resolveWithProjectDirectory('..dotted/name')).to.equal(path.resolve(projectDir, '..dotted/name'));
    });

    it('should reject paths that escape the project directory', () => {
      const config = createMockResolvedConfig({projectDirectory: '/path/to/project'});
      const services = new Services({resolvedConfig: config});

      for (const pathArg of ['/absolute/path', '../sibling/file.txt', 'a/../../b', '/path/to/project-other/x']) {
        expect(() => services.resolveWithProjectDirectory(pathArg), pathArg).to.throw(/within the project directory/);
      }
      expect(() => services.resolveWithProjectDirectory('../x', '/other/root')).to.throw(
        /within the project directory/,
      );
    });

    it('should resolve relative path relative to project directory', () => {
      const projectDir = '/path/to/project';
      const config = createMockResolvedConfig({projectDirectory: projectDir});
      const services = new Services({resolvedConfig: config});

      // Use path.resolve so the expectation matches the production code on both
      // POSIX (/path/to/project/subdir) and Windows (where path.resolve on a
      // rooted POSIX-style path produces a drive-prefixed, backslash-separated path).
      expect(services.resolveWithProjectDirectory('subdir')).to.equal(path.resolve(projectDir, 'subdir'));
    });

    it('should honor an explicit project-directory override argument', () => {
      const config = createMockResolvedConfig({projectDirectory: '/path/to/project'});
      const services = new Services({resolvedConfig: config});

      // Override wins over the configured project directory for path resolution.
      expect(services.resolveWithProjectDirectory('subdir', '/other/root')).to.equal(
        path.resolve('/other/root', 'subdir'),
      );
    });
  });

  describe('resolveProjectDirectory', () => {
    it('reports source "argument" when an override is provided', () => {
      const config = createMockResolvedConfig({projectDirectory: '/path/to/project'});
      const services = new Services({resolvedConfig: config});

      // Returned as-supplied (not re-resolved against cwd) so a POSIX-style
      // absolute path is not drive-prefixed on Windows.
      expect(services.resolveProjectDirectory('/override/root')).to.deep.equal({
        path: '/override/root',
        source: 'argument',
      });
    });

    it('reports source "config" when only the configured project directory is set', () => {
      const config = createMockResolvedConfig({projectDirectory: '/path/to/project'});
      const services = new Services({resolvedConfig: config});

      expect(services.resolveProjectDirectory()).to.deep.equal({
        path: '/path/to/project',
        source: 'config',
      });
    });

    it('reports source "cwd" when nothing is configured', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.resolveProjectDirectory()).to.deep.equal({
        path: process.cwd(),
        source: 'cwd',
      });
    });

    it('uses canonical resolution provenance when normalized config contains the implicit cwd', () => {
      const config = createMockResolvedConfig({projectDirectory: process.cwd(), workingDirectory: process.cwd()});
      const services = new Services({
        resolvedConfig: config,
        resolution: {projectDirectory: {path: process.cwd(), source: 'cwd'}},
      });

      expect(services.resolveProjectDirectory()).to.deep.equal({
        path: process.cwd(),
        source: 'cwd',
      });
    });
  });

  describe('getHomeDir', () => {
    it('should return home directory', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getHomeDir()).to.equal(os.homedir());
    });
  });

  describe('getMetricsClient', () => {
    it('should create a Metrics client wired to createOAuth and the right base URL', async () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(true);
      const createOAuthStub = stub(config, 'createOAuth').returns(mockOAuthStrategy);

      const services = new Services({resolvedConfig: config});
      const client = services.getMetricsClient();

      expect(createOAuthStub.calledOnce, 'createOAuth must be invoked exactly once').to.be.true;
      expect(createOAuthStub.firstCall.args).to.deep.equal([]);

      expect(client.GET).to.be.a('function');
      expect(client.use).to.be.a('function');

      const capturedUrls: string[] = [];
      client.use({
        async onRequest({request}) {
          capturedUrls.push(request.url);
          return new Response('{}', {status: 200, headers: {'content-type': 'application/json'}});
        },
      });
      await client.GET('/organizations/{organizationId}/metrics/overall', {
        params: {path: {organizationId: 'f_ecom_test_tenant'}},
      });
      expect(capturedUrls).to.have.lengthOf(1);
      expect(capturedUrls[0]).to.match(
        /^https:\/\/test-shortcode\.api\.commercecloud\.salesforce\.com\/observability\/metrics\/v1\//,
      );
    });

    it('should throw error when shortCode is missing', () => {
      const config = createMockResolvedConfig({tenantId: 'test_tenant'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getMetricsClient()).to.throw('SCAPI short code required');
    });

    it('should throw error when tenantId is missing', () => {
      const config = createMockResolvedConfig({shortCode: 'test-shortcode'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getMetricsClient()).to.throw('Tenant ID required');
    });

    it('should throw error when OAuth is missing', () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(false);
      const services = new Services({resolvedConfig: config});

      expect(() => services.getMetricsClient()).to.throw('OAuth client ID required');
    });
  });

  describe('getLogsApiContext', () => {
    it('uses the instance API client when there is one', () => {
      const config = createMockResolvedConfig({shortCode: 'test-shortcode', tenantId: 'test_tenant'});
      const createOAuthStub = stub(config, 'createOAuth');
      const b2cInstance = {
        scapiClientConfig: {shortCode: 'test-shortcode', tenantId: 'test_tenant', auth: mockOAuthStrategy},
      } as unknown as B2CInstance;
      const services = new Services({b2cInstance, resolvedConfig: config});

      expect(services.getLogsApiContext()).to.include({shortCode: 'test-shortcode', tenantId: 'test_tenant'});
      expect(createOAuthStub.called).to.equal(false);
    });

    it('never starts a browser sign-in with only a client ID', () => {
      const config = createMockResolvedConfig({
        clientId: 'public',
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(true);
      const createOAuthStub = stub(config, 'createOAuth');
      const services = new Services({resolvedConfig: config});

      expect(() => services.getLogsApiContext()).to.throw('logs_get_recent or logs_list_files');
      expect(createOAuthStub.called).to.equal(false);
    });

    it('allows only client credentials for a client with a secret', () => {
      const config = createMockResolvedConfig({
        clientId: 'client',
        clientSecret: 'secret',
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      const createOAuthStub = stub(config, 'createOAuth').returns(mockOAuthStrategy);
      const services = new Services({resolvedConfig: config});

      services.getLogsApiContext();
      expect(createOAuthStub.firstCall.args).to.deep.equal([{allowedMethods: ['client-credentials']}]);
    });
  });

  describe('getOrganizationId', () => {
    it('should return organization ID with f_ecom_ prefix', () => {
      const config = createMockResolvedConfig({tenantId: 'test_tenant'});
      const services = new Services({resolvedConfig: config});

      expect(services.getOrganizationId()).to.equal(toOrganizationId('test_tenant'));
    });

    it('should throw error when tenantId is missing', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(() => services.getOrganizationId()).to.throw('Tenant ID required');
    });

    it('points at the configuration guide and config_inspect when no configuration loaded', () => {
      const services = new Services({resolvedConfig: createMockResolvedConfig()});

      expect(() => services.getOrganizationId())
        .to.throw('No configuration was found')
        .with.property('message')
        .that.includes('Run "config_inspect"');
    });

    it('names the loaded source kinds when configuration lacks the value', () => {
      const config = createMockResolvedConfig();
      config.sources.push({name: 'DwJsonSource', location: '/secret/path/dw.json', fields: ['hostname']} as never);
      const services = new Services({resolvedConfig: config});

      expect(() => services.getOrganizationId())
        .to.throw('Configuration was loaded from dw.json, but it does not set this value')
        .with.property('message')
        .that.not.includes('/secret/path');
    });
  });

  describe('getPlatform', () => {
    it('should return OS platform', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getPlatform()).to.equal(os.platform());
    });
  });

  describe('getScapiSchemasClient', () => {
    it('should create a SCAPI Schemas client wired to createOAuth and the right base URL', async () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(true);
      const createOAuthStub = stub(config, 'createOAuth').returns(mockOAuthStrategy);

      const services = new Services({resolvedConfig: config});
      const client = services.getScapiSchemasClient();

      expect(createOAuthStub.calledOnce, 'createOAuth must be invoked exactly once').to.be.true;
      expect(createOAuthStub.firstCall.args).to.deep.equal([]);

      expect(client.GET).to.be.a('function');
      expect(client.use).to.be.a('function');

      const capturedUrls: string[] = [];
      client.use({
        async onRequest({request}) {
          capturedUrls.push(request.url);
          return new Response('{}', {status: 200, headers: {'content-type': 'application/json'}});
        },
      });
      await client.GET('/organizations/{organizationId}/schemas', {
        params: {path: {organizationId: 'f_ecom_test_tenant'}},
      });
      expect(capturedUrls).to.have.lengthOf(1);
      expect(capturedUrls[0]).to.match(
        /^https:\/\/test-shortcode\.api\.commercecloud\.salesforce\.com\/dx\/scapi-schemas\/v1\//,
      );
    });

    it('should throw error when shortCode is missing', () => {
      const config = createMockResolvedConfig({tenantId: 'test_tenant'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getScapiSchemasClient()).to.throw('SCAPI short code required');
    });

    it('should throw error when tenantId is missing', () => {
      const config = createMockResolvedConfig({shortCode: 'test-shortcode'});
      const services = new Services({resolvedConfig: config});

      expect(() => services.getScapiSchemasClient()).to.throw('Tenant ID required');
    });

    it('should throw error when OAuth is missing', () => {
      const config = createMockResolvedConfig({
        shortCode: 'test-shortcode',
        tenantId: 'test_tenant',
      });
      stub(config, 'hasOAuthConfig').returns(false);
      const services = new Services({resolvedConfig: config});

      expect(() => services.getScapiSchemasClient()).to.throw('OAuth client ID required');
    });
  });

  describe('getShortCode', () => {
    it('should return shortCode when configured', () => {
      const config = createMockResolvedConfig({shortCode: 'test-shortcode'});
      const services = new Services({resolvedConfig: config});

      expect(services.getShortCode()).to.equal('test-shortcode');
    });

    it('should return undefined when not configured', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getShortCode()).to.be.undefined;
    });
  });

  describe('getTenantId', () => {
    it('should return tenantId when configured', () => {
      const config = createMockResolvedConfig({tenantId: 'test_tenant'});
      const services = new Services({resolvedConfig: config});

      expect(services.getTenantId()).to.equal('test_tenant');
    });

    it('should return undefined when not configured', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getTenantId()).to.be.undefined;
    });
  });

  describe('getTmpDir', () => {
    it('should return temporary directory', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.getTmpDir()).to.equal(os.tmpdir());
    });
  });

  describe('getWebDavClient', () => {
    it('should return WebDAV client when B2C instance is available', () => {
      const config = createMockResolvedConfig();
      const services = new Services({
        b2cInstance: mockB2CInstance,
        resolvedConfig: config,
      });

      expect(services.getWebDavClient()).to.equal(mockB2CInstance.webdav);
    });

    it('should throw error when B2C instance is missing', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(() => services.getWebDavClient()).to.throw('B2C instance required');
    });
  });

  describe('joinPath', () => {
    it('should join path segments', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.joinPath('a', 'b', 'c')).to.equal(path.join('a', 'b', 'c'));
    });
  });

  describe('listDirectory', () => {
    it('should list directory contents', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});
      fs.writeFileSync(path.join(tmpDir, 'file1.txt'), 'test');
      fs.writeFileSync(path.join(tmpDir, 'file2.txt'), 'test');
      fs.mkdirSync(path.join(tmpDir, 'subdir'));

      const entries = services.listDirectory(tmpDir);

      expect(entries.length).to.be.greaterThan(0);
      const names = entries.map((e) => e.name);
      expect(names).to.include('file1.txt');
      expect(names).to.include('file2.txt');
      expect(names).to.include('subdir');
    });
  });

  describe('readFile', () => {
    it('should read file with default encoding', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});
      const testFile = path.join(tmpDir, 'test.txt');
      const content = 'test content';
      fs.writeFileSync(testFile, content);

      expect(services.readFile(testFile)).to.equal(content);
    });

    it('should read file with specified encoding', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});
      const testFile = path.join(tmpDir, 'test.txt');
      const content = 'test content';
      fs.writeFileSync(testFile, content);

      expect(services.readFile(testFile, 'utf8')).to.equal(content);
    });
  });

  describe('resolvePath', () => {
    it('should resolve path segments', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      expect(services.resolvePath('a', 'b', 'c')).to.equal(path.resolve('a', 'b', 'c'));
    });
  });

  describe('stat', () => {
    it('should return file stats', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});
      const testFile = path.join(tmpDir, 'test.txt');
      fs.writeFileSync(testFile, 'test');

      const stats = services.stat(testFile);

      expect(stats.isFile()).to.be.true;
      expect(stats.size).to.be.greaterThan(0);
    });

    it('should return directory stats', () => {
      const config = createMockResolvedConfig();
      const services = new Services({resolvedConfig: config});

      const stats = services.stat(tmpDir);

      expect(stats.isDirectory()).to.be.true;
    });
  });
});
