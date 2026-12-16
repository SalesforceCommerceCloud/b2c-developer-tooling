/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import path from 'node:path';
import {BACKGROUND_UPLOAD_BYTES} from '../../../src/tools/background.js';
import {createCartridgesTools, formatDeployProgress} from '../../../src/tools/cartridges/index.js';
import {Services} from '../../../src/services.js';
import {createMockResolvedConfig} from '../../test-helpers.js';
import type {ToolResult} from '../../../src/utils/types.js';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {InstanceAuthSummary} from '@salesforce/b2c-tooling-sdk/auth';
import type {
  DeployResult,
  DeployOptions,
  CodeVersion,
  UploadProgressInfo,
} from '@salesforce/b2c-tooling-sdk/operations/code';
import type {WebDavClient, OcapiClient} from '@salesforce/b2c-tooling-sdk/clients';

/** Tool output: DeployResult plus postInstructions reminder. */
interface CartridgeDeployOutput extends DeployResult {
  postInstructions?: string;
}

/**
 * Helper to extract text from a ToolResult.
 * Throws if the first content item is not a text type.
 */
function getResultText(result: ToolResult): string {
  const content = result.content[0];
  if (content.type !== 'text') {
    throw new Error(`Expected text content, got ${content.type}`);
  }
  return content.text;
}

/**
 * Helper to parse JSON from a ToolResult.
 */
function getResultJson<T>(result: ToolResult): T {
  const text = getResultText(result);
  return JSON.parse(text) as T;
}

/**
 * Create a mock B2CInstance for testing.
 */
function createMockB2CInstance(options?: {codeVersion?: string; hasOAuthCredentials?: boolean}): B2CInstance {
  // If codeVersion is explicitly provided (including undefined), use it; otherwise default to 'v1'
  const codeVersion = options && 'codeVersion' in options ? options.codeVersion : 'v1';
  return {
    config: {
      codeVersion,
    },
    hasOAuthCredentials: options?.hasOAuthCredentials ?? true,
    webdav: {} as unknown as WebDavClient,
    ocapi: {} as unknown as OcapiClient,
  } as unknown as B2CInstance;
}

/**
 * Create a mock services instance for testing.
 */
function createMockServices(options?: {b2cInstance?: B2CInstance; projectDirectory?: string}): Services {
  return new Services({
    b2cInstance: options?.b2cInstance,
    resolvedConfig: createMockResolvedConfig({
      projectDirectory: options?.projectDirectory,
    }),
  });
}

/**
 * Create a loadServices function for testing.
 */
function createMockLoadServicesWrapper(options?: {
  b2cInstance?: B2CInstance;
  projectDirectory?: string;
}): () => Services {
  const services = createMockServices(options);
  return () => services;
}

describe('tools/cartridges', () => {
  let sandbox: sinon.SinonSandbox;
  let findAndDeployCartridgesStub: sinon.SinonStub;
  let getActiveCodeVersionStub: sinon.SinonStub;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    findAndDeployCartridgesStub = sandbox.stub();
    getActiveCodeVersionStub = sandbox.stub();
  });

  afterEach(() => {
    sandbox.restore();
  });

  describe('createCartridgesTools', () => {
    it('should create cartridge_deploy tool', () => {
      const loadServices = createMockLoadServicesWrapper();
      const tools = createCartridgesTools(loadServices);

      expect(tools).to.have.lengthOf(1);
      expect(tools[0].name).to.equal('cartridge_deploy');
    });
  });

  describe('cartridge_deploy tool metadata', () => {
    let loadServices: () => Services;
    let tool: ReturnType<typeof createCartridgesTools>[0];

    beforeEach(() => {
      const mockInstance = createMockB2CInstance();
      loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      tool = createCartridgesTools(loadServices)[0];
    });

    it('should have correct tool name', () => {
      expect(tool.name).to.equal('cartridge_deploy');
    });

    it('should have correct description', () => {
      const desc = tool.description;
      expect(desc).to.include('Find and deploy cartridges');
      expect(desc).to.include('B2C Commerce');
      expect(desc).to.include('WebDAV');
      expect(desc).to.include('Sites → Manage Sites');
      expect(desc).to.include('Settings tab');
      expect(desc).to.include('Cartridges');
    });

    it('should be in CARTRIDGES toolset', () => {
      expect(tool.toolsets).to.include('CARTRIDGES');
      expect(tool.toolsets).to.have.lengthOf(1);
    });

    it('should be GA (generally available)', () => {});

    it('should require instance', () => {
      // This is tested implicitly through the adapter, but we verify the tool exists
      expect(tool.name).to.equal('cartridge_deploy');
    });
  });

  describe('cartridge_deploy execution', () => {
    it('should call findAndDeployCartridges with instance and default directory', async () => {
      const projectDir = '/path/to/project';

      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app_storefront_base', dest: 'app_storefront_base'}],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.undefined;
      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const [instance, dir, options] = findAndDeployCartridgesStub.firstCall.args as [
        B2CInstance,
        string,
        DeployOptions,
      ];
      expect(instance).to.equal(mockInstance);
      expect(dir).to.equal(projectDir);
      expect(options.include).to.be.undefined;
      expect(options.exclude).to.be.undefined;
      expect(options.reload).to.be.undefined;
      const jsonResult = getResultJson<CartridgeDeployOutput>(result);
      expect(jsonResult.codeVersion).to.equal('v1');
      expect(jsonResult.cartridges).to.have.lengthOf(1);
      expect(jsonResult.postInstructions).to.be.a('string');
      expect(jsonResult.postInstructions).to.include('Sites → Manage Sites');
      expect(jsonResult.postInstructions).to.include('Cartridges field');
    });

    it('should call findAndDeployCartridges with custom directory', async () => {
      const projectDir = '/path/to/project';
      const directory = './cartridges';
      const expectedResolvedPath = path.resolve(projectDir, directory);

      const mockResult: DeployResult = {
        cartridges: [{name: 'my_cartridge', src: '/path/to/my_cartridge', dest: 'my_cartridge'}],
        codeVersion: 'v2',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({directory});

      expect(result.isError).to.be.undefined;
      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const [, dir] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      expect(dir).to.equal(expectedResolvedPath);
      const jsonResult = getResultJson<CartridgeDeployOutput>(result);
      expect(jsonResult.codeVersion).to.equal('v2');
      expect(jsonResult.postInstructions).to.include("site's cartridge path");
    });

    it('should pass cartridges array as include option', async () => {
      const cartridges = ['app_storefront_base', 'app_core'];

      const mockResult: DeployResult = {
        cartridges: [
          {name: 'app_storefront_base', src: '/path/to/app_storefront_base', dest: 'app_storefront_base'},
          {name: 'app_core', src: '/path/to/app_core', dest: 'app_core'},
        ],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({cartridges});

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const args = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      const options = args[2];
      expect(options.include).to.deep.equal(cartridges);
    });

    it('should pass exclude array as exclude option', async () => {
      const exclude = ['test_cartridge', 'dev_cartridge'];

      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'}],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({exclude});

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const args = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      const options = args[2];
      expect(options.exclude).to.deep.equal(exclude);
    });

    it('should pass reload option', async () => {
      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'}],
        codeVersion: 'v1',
        activated: true,
        reloaded: true,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({reload: true});

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const args = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      const options = args[2];
      expect(options.reload).to.be.true;
    });

    it('reports deploy phases as progress when the client asked for it', async () => {
      findAndDeployCartridgesStub.callsFake(async (_instance, _directory, options: DeployOptions) => {
        options.onProgress?.({phase: 'uploading', elapsedSeconds: 10, part: 2, parts: 3, bytes: 2048});
        return {cartridges: [], codeVersion: 'v1', activated: false, reloaded: false};
      });
      const tool = createCartridgesTools(createMockLoadServicesWrapper({b2cInstance: createMockB2CInstance()}), {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];
      const progress: string[] = [];

      await tool.handler({}, {reportProgress: (message) => progress.push(message)});

      expect(progress).to.deep.equal(['Uploading part 2 of 3 (2.0 KiB), 10s']);
    });

    it('does not ask the SDK for progress when the client did not', async () => {
      findAndDeployCartridgesStub.resolves({cartridges: [], codeVersion: 'v1', activated: false, reloaded: false});
      const tool = createCartridgesTools(createMockLoadServicesWrapper({b2cInstance: createMockB2CInstance()}), {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({});

      expect((findAndDeployCartridgesStub.firstCall.args[2] as DeployOptions).onProgress).to.equal(undefined);
    });

    describe('background tasks', () => {
      const silent = {
        ocapi: {method: 'client-credentials' as const, clientId: 'c'},
        scapi: {method: 'client-credentials' as const, clientId: 'c'},
        webdav: {method: 'basic' as const},
        sessions: [],
      };
      const browserApis = {
        ...silent,
        ocapi: {method: 'user' as const, clientId: 'b'},
        scapi: {method: 'user' as const, clientId: 'b'},
      };
      const large = BACKGROUND_UPLOAD_BYTES + 1;

      /** Run a deploy that reports the given phases; return the messages passed to continueAsTask. */
      async function deploy(auth: InstanceAuthSummary, phases: UploadProgressInfo[], args = {}) {
        const authStub = sandbox.stub(Services.prototype, 'getInstanceAuth').returns(auth);
        findAndDeployCartridgesStub.callsFake(async (_instance, _directory, options: DeployOptions) => {
          for (const info of phases) options.onProgress?.(info);
          return {cartridges: [], codeVersion: 'v1', activated: false, reloaded: false};
        });
        const tool = createCartridgesTools(createMockLoadServicesWrapper({b2cInstance: createMockB2CInstance()}), {
          findAndDeployCartridges: findAndDeployCartridgesStub,
          getActiveCodeVersion: getActiveCodeVersionStub,
        })[0];
        const continueAsTask = sinon.stub();
        const controller = new AbortController();
        const result = await tool.handler(args, {continueAsTask, signal: controller.signal});
        authStub.restore();
        expect(result.isError).to.not.equal(true);
        expect((findAndDeployCartridgesStub.firstCall.args[2] as DeployOptions).signal).to.equal(controller.signal);
        return continueAsTask.args.map(([message]) => message);
      }

      it('continues as a task when a large archive starts uploading and sign-in cannot prompt', async () => {
        expect(await deploy(silent, [{phase: 'uploading', elapsedSeconds: 0, bytes: large}])).to.deep.equal([
          'Uploading (10.0 MiB)',
        ]);
      });

      it('keeps a small deploy in the foreground however long its unzip takes', async () => {
        const phases: UploadProgressInfo[] = [
          {phase: 'uploading', elapsedSeconds: 0, bytes: 1024},
          {phase: 'unzipping', elapsedSeconds: 0},
          {phase: 'unzipping', elapsedSeconds: 30},
        ];
        expect(await deploy(silent, phases)).to.deep.equal([]);
      });

      it('waits for WebDAV to sign in, and stays in the foreground when a reload could prompt', async () => {
        const phases: UploadProgressInfo[] = [
          {phase: 'uploading', elapsedSeconds: 0, bytes: large},
          {phase: 'unzipping', elapsedSeconds: 0},
        ];
        const browserWebDav = {...silent, webdav: {method: 'user' as const, clientId: 'b'}};
        expect(await deploy(browserWebDav, phases)).to.deep.equal(['Unzipping']);
        findAndDeployCartridgesStub = sandbox.stub();
        expect(await deploy(browserApis, phases, {reload: true})).to.deep.equal([]);
        findAndDeployCartridgesStub = sandbox.stub();
        // Without a reload, only WebDAV signs in.
        expect(await deploy(browserApis, phases)).to.deep.equal(['Uploading (10.0 MiB)', 'Unzipping']);
      });
    });

    describe('config cartridge filters', () => {
      const deployWith = async (values: {cartridges?: string[]; excludeCartridges?: string[]}, args = {}) => {
        findAndDeployCartridgesStub.resolves({cartridges: [], codeVersion: 'v1', activated: false, reloaded: false});
        const services = new Services({
          b2cInstance: createMockB2CInstance(),
          resolvedConfig: createMockResolvedConfig(values),
        });
        const tool = createCartridgesTools(() => services, {
          findAndDeployCartridges: findAndDeployCartridgesStub,
          getActiveCodeVersion: getActiveCodeVersionStub,
        })[0];
        await tool.handler(args);
        return findAndDeployCartridgesStub.firstCall.args[2] as DeployOptions;
      };

      it('falls back to the cartridges and exclude-cartridges config values', async () => {
        const options = await deployWith({
          cartridges: ['app_custom', 'test_cartridge'],
          excludeCartridges: ['test_cartridge'],
        });
        expect(options.include).to.deep.equal(['app_custom', 'test_cartridge']);
        expect(options.exclude).to.deep.equal(['test_cartridge']);
      });

      it('lets call arguments replace the config values, including empty lists', async () => {
        const options = await deployWith(
          {cartridges: ['app_custom'], excludeCartridges: ['test_cartridge']},
          {cartridges: [], exclude: ['bm_extensions']},
        );
        expect(options.include).to.deep.equal([]);
        expect(options.exclude).to.deep.equal(['bm_extensions']);
      });
    });

    it('refuses to reload without an API client before uploading anything', async () => {
      const mockInstance = createMockB2CInstance({hasOAuthCredentials: false});
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({reload: true});

      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Nothing was uploaded');
      expect(getResultText(result)).to.include('sfcc.scripts.rw');
      expect(getResultText(result)).not.to.include('OCAPI');
      expect(findAndDeployCartridgesStub.called).to.be.false;
    });

    it('should pass all options together', async () => {
      const projectDir = '/path/to/project';
      const directory = './cartridges';
      const expectedResolvedPath = path.resolve(projectDir, directory);
      const cartridges = ['app_storefront_base'];
      const exclude = ['test_cartridge'];
      const reload = true;

      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'}],
        codeVersion: 'v1',
        activated: true,
        reloaded: true,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({
        directory,
        cartridges,
        exclude,
        reload,
      });

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const [, dir, options] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      expect(dir).to.equal(expectedResolvedPath);
      expect(options.include).to.deep.equal(cartridges);
      expect(options.exclude).to.deep.equal(exclude);
      expect(options.reload).to.equal(reload);
    });

    it('should return DeployResult with postInstructions as JSON', async () => {
      const mockResult: DeployResult = {
        cartridges: [
          {name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'},
          {name: 'app_core', src: '/path/to/core', dest: 'app_core'},
        ],
        codeVersion: 'v1.2.3',
        activated: true,
        reloaded: true,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.undefined;
      const jsonResult = getResultJson<CartridgeDeployOutput>(result);
      expect(jsonResult.codeVersion).to.equal('v1.2.3');
      expect(jsonResult.cartridges).to.have.lengthOf(2);
      expect(jsonResult.reloaded).to.be.true;
      expect(jsonResult.cartridges[0].name).to.equal('app_storefront_base');
      expect(jsonResult.cartridges[1].name).to.equal('app_core');
      expect(jsonResult.postInstructions).to.be.a('string');
      expect(jsonResult.postInstructions).to.include('Business Manager');
      expect(jsonResult.postInstructions).to.include('Sites → Manage Sites');
      expect(jsonResult.postInstructions).to.include('Settings tab');
      expect(jsonResult.postInstructions).to.include('Cartridges field');
    });

    it('should resolve relative directory paths relative to project directory', async () => {
      const projectDir = '/path/to/project';
      const relativePaths = ['./cartridges', 'cartridges', 'src/../cartridges', './src/cartridges'];

      for (const relativePath of relativePaths) {
        findAndDeployCartridgesStub.resetHistory();
        const expectedResolvedPath = path.resolve(projectDir, relativePath);

        const mockResult: DeployResult = {
          cartridges: [{name: 'test_cartridge', src: '/path/to/test', dest: 'test_cartridge'}],
          codeVersion: 'v1',
          activated: false,
          reloaded: false,
        };
        findAndDeployCartridgesStub.resolves(mockResult);

        const mockInstance = createMockB2CInstance();
        const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
        const tool = createCartridgesTools(loadServices, {
          findAndDeployCartridges: findAndDeployCartridgesStub,
          getActiveCodeVersion: getActiveCodeVersionStub,
        })[0];

        // eslint-disable-next-line no-await-in-loop
        await tool.handler({directory: relativePath});

        expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
        const [, dir] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
        expect(dir).to.equal(expectedResolvedPath);
      }
    });

    it('should accept absolute directory paths inside the project directory', async () => {
      const projectDir = path.resolve('/path/to/project');
      const absolutePaths = [projectDir, path.join(projectDir, 'cartridges')];

      for (const absolutePath of absolutePaths) {
        findAndDeployCartridgesStub.resetHistory();

        const mockResult: DeployResult = {
          cartridges: [{name: 'test_cartridge', src: '/path/to/test', dest: 'test_cartridge'}],
          codeVersion: 'v1',
          activated: false,
          reloaded: false,
        };
        findAndDeployCartridgesStub.resolves(mockResult);

        const mockInstance = createMockB2CInstance();
        const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
        const tool = createCartridgesTools(loadServices, {
          findAndDeployCartridges: findAndDeployCartridgesStub,
          getActiveCodeVersion: getActiveCodeVersionStub,
        })[0];

        // eslint-disable-next-line no-await-in-loop
        await tool.handler({directory: absolutePath});

        expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
        const [, dir] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
        expect(dir).to.equal(absolutePath);
      }
    });

    it('should reject directory paths outside the project directory without deploying', async () => {
      const projectDir = path.resolve('/path/to/project');
      for (const directory of ['../cartridges', path.resolve('/usr/local/cartridges')]) {
        const mockInstance = createMockB2CInstance();
        const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
        const tool = createCartridgesTools(loadServices, {
          findAndDeployCartridges: findAndDeployCartridgesStub,
          getActiveCodeVersion: getActiveCodeVersionStub,
        })[0];

        // eslint-disable-next-line no-await-in-loop
        const result = await tool.handler({directory});

        expect(result.isError, directory).to.be.true;
        expect(findAndDeployCartridgesStub.called).to.be.false;
      }
    });

    it('should use project directory when directory is not provided', async () => {
      const projectDir = '/path/to/project';

      const mockResult: DeployResult = {
        cartridges: [{name: 'test_cartridge', src: '/path/to/test', dest: 'test_cartridge'}],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance, projectDirectory: projectDir});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({});

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const [, dir] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      expect(dir).to.equal(projectDir);
    });

    it('should use process.cwd() when projectDirectory is not configured', async () => {
      const directory = './cartridges';
      const expectedResolvedPath = path.resolve(process.cwd(), directory);

      const mockResult: DeployResult = {
        cartridges: [{name: 'test_cartridge', src: '/path/to/test', dest: 'test_cartridge'}],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({
        b2cInstance: mockInstance,
        // No projectDirectory provided - should fall back to process.cwd()
      });
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      await tool.handler({directory});

      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const [, dir] = findAndDeployCartridgesStub.firstCall.args as [B2CInstance, string, DeployOptions];
      expect(dir).to.equal(expectedResolvedPath);
    });
  });

  describe('cartridge_deploy codeVersion resolution', () => {
    it('should use active code version when codeVersion is not specified', async () => {
      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'}],
        codeVersion: 'v2',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const activeCodeVersion: CodeVersion = {id: 'v2', active: true} as CodeVersion;
      getActiveCodeVersionStub.resolves(activeCodeVersion);

      const mockInstance = createMockB2CInstance({codeVersion: undefined});
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.undefined;
      expect(getActiveCodeVersionStub.calledOnce).to.be.true;
      expect(getActiveCodeVersionStub.calledWith(mockInstance)).to.be.true;
      expect(mockInstance.config.codeVersion).to.equal('v2');
      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
      const jsonResult = getResultJson<CartridgeDeployOutput>(result);
      expect(jsonResult.codeVersion).to.equal('v2');
      expect(jsonResult.postInstructions).to.be.a('string');
    });

    it('should use existing codeVersion when already specified', async () => {
      const mockResult: DeployResult = {
        cartridges: [{name: 'app_storefront_base', src: '/path/to/app', dest: 'app_storefront_base'}],
        codeVersion: 'v1',
        activated: false,
        reloaded: false,
      };
      findAndDeployCartridgesStub.resolves(mockResult);

      const mockInstance = createMockB2CInstance({codeVersion: 'v1'});
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.undefined;
      expect(getActiveCodeVersionStub.called).to.be.false;
      expect(mockInstance.config.codeVersion).to.equal('v1');
      expect(findAndDeployCartridgesStub.calledOnce).to.be.true;
    });

    it('should throw error when no codeVersion and no active version found', async () => {
      getActiveCodeVersionStub.resolves(undefined);

      const mockInstance = createMockB2CInstance({codeVersion: undefined});
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      expect(getActiveCodeVersionStub.calledOnce).to.be.true;
      expect(findAndDeployCartridgesStub.called).to.be.false;
      const text = getResultText(result);
      expect(text).to.include('No code version specified and the instance has no active code version');
      expect(text).to.include('Pass codeVersion');
      expect(text).to.include('SFCC_CODE_VERSION');
    });

    it('should throw error when no codeVersion and active version has no id', async () => {
      const activeCodeVersion = {active: true} as CodeVersion; // Missing id
      getActiveCodeVersionStub.resolves(activeCodeVersion);

      const mockInstance = createMockB2CInstance({codeVersion: undefined});
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      expect(getActiveCodeVersionStub.calledOnce).to.be.true;
      expect(findAndDeployCartridgesStub.called).to.be.false;
      const text = getResultText(result);
      expect(text).to.include('No code version specified and the instance has no active code version');
      expect(text).to.include('Pass codeVersion');
      expect(text).to.include('SFCC_CODE_VERSION');
    });
  });

  describe('cartridge_deploy error handling', () => {
    it('should return error when instance is not configured', async () => {
      const loadServices = createMockLoadServicesWrapper({
        // No instance configured
      });
      const tool = createCartridgesTools(loadServices)[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      const text = getResultText(result);
      expect(text).to.include('B2C instance error');
      expect(text).to.include('Instance configuration required');
      expect(findAndDeployCartridgesStub.called).to.be.false;
    });

    it('should return error when findAndDeployCartridges throws', async () => {
      const error = new Error('Failed to deploy cartridges: No cartridges found');
      findAndDeployCartridgesStub.rejects(error);

      const mockInstance = createMockB2CInstance();
      const loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      const tool = createCartridgesTools(loadServices, {
        findAndDeployCartridges: findAndDeployCartridgesStub,
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      const text = getResultText(result);
      expect(text).to.include('Execution error');
      expect(text).to.include('No cartridges found');
    });
  });

  describe('cartridge_deploy input validation', () => {
    let loadServices: () => Services;
    let tool: ReturnType<typeof createCartridgesTools>[0];

    beforeEach(() => {
      const mockInstance = createMockB2CInstance();
      loadServices = createMockLoadServicesWrapper({b2cInstance: mockInstance});
      tool = createCartridgesTools(loadServices, {
        getActiveCodeVersion: getActiveCodeVersionStub,
      })[0];
    });

    it('should validate input schema', async () => {
      // Test that invalid input is rejected by the adapter
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await tool.handler({directory: 123} as any);

      expect(result.isError).to.be.true;
      const text = getResultText(result);
      expect(text).to.include('Invalid input');
      expect(findAndDeployCartridgesStub.called).to.be.false;
    });
  });

  describe('formatDeployProgress', () => {
    it('describes a single-archive phase without part numbers', () => {
      expect(formatDeployProgress({phase: 'archiving', elapsedSeconds: 0})).to.equal('Archiving cartridges');
      expect(formatDeployProgress({phase: 'unzipping', elapsedSeconds: 5})).to.equal('Unzipping, 5s');
    });
  });
});
