/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {z} from 'zod';
import {createToolAdapter, textResult, jsonResult, errorResult, attachResolution} from '../../src/tools/adapter.js';
import {Services} from '../../src/services.js';
import type {ToolExecutionContext} from '../../src/tools/adapter.js';
import type {ToolResult} from '../../src/utils/types.js';
import {InMemoryAuthSessionBackend, setAuthSessionBackend, type AuthStrategy} from '@salesforce/b2c-tooling-sdk/auth';
import {resolveConfig, type ConfigSourceInfo} from '@salesforce/b2c-tooling-sdk/config';
import {createMockResolvedConfig} from '../test-helpers.js';

// Create a mock services instance for testing
function createMockServices(options?: {mrtAuth?: AuthStrategy}): Services {
  return new Services({
    mrtConfig: options?.mrtAuth ? {auth: options.mrtAuth} : undefined,
    resolvedConfig: createMockResolvedConfig(),
  });
}

// Create a loadServices function for testing
function createMockLoadServices(options?: {mrtAuth?: AuthStrategy}): () => Services {
  const services = createMockServices(options);
  return () => services;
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

describe('tools/adapter', () => {
  it('preserves non-object structured results when adding resolution', () => {
    const resolution = {projectDirectory: {path: '/project', source: 'argument' as const}};
    for (const value of [null, 42, 'result', [{id: 'one'}]]) {
      const result = attachResolution({...jsonResult(value), structuredContent: value}, resolution);
      expect(result.structuredContent).to.deep.equal({value, resolution});
      expect(result.content).to.deep.equal(jsonResult(value).content);
    }
  });

  describe('textResult', () => {
    it('should create a text result with the provided message', () => {
      const result = textResult('Hello, world!');

      expect(result).to.deep.equal({
        content: [{type: 'text', text: 'Hello, world!'}],
      });
    });

    it('should not have isError property', () => {
      const result = textResult('Success');

      expect(result).to.not.have.property('isError');
    });
  });

  describe('errorResult', () => {
    it('should create an error result with the provided message', () => {
      const result = errorResult('Something went wrong');

      expect(result).to.deep.equal({
        content: [{type: 'text', text: 'Something went wrong'}],
        isError: true,
      });
    });

    it('should have isError set to true', () => {
      const result = errorResult('Error message');

      expect(result.isError).to.be.true;
    });
  });

  describe('jsonResult', () => {
    it('should create compact JSON by default', () => {
      const data = {name: 'test', value: 123};
      const result = jsonResult(data);

      expect(result).to.deep.equal({
        content: [{type: 'text', text: JSON.stringify(data)}],
      });
    });

    it('should respect custom indentation', () => {
      const data = {key: 'value'};
      const result = jsonResult(data, 4);

      expect(result).to.deep.equal({
        content: [{type: 'text', text: JSON.stringify(data, null, 4)}],
      });
    });

    it('should handle arrays', () => {
      const data = ['a', 'b', 'c'];
      const result = jsonResult(data);
      const text = getResultText(result);

      expect(text).to.equal('["a","b","c"]');
    });

    it('should handle nested objects', () => {
      const data = {outer: {inner: {value: true}}};
      const result = jsonResult(data);
      const text = getResultText(result);

      expect(text).to.include('"outer"');
      expect(text).to.include('"inner"');
    });

    it('should not have isError property', () => {
      const result = jsonResult({success: true});

      expect(result).to.not.have.property('isError');
    });
  });

  describe('createToolAdapter', () => {
    it('should create a tool with correct metadata', () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'test_tool',
          description: 'A test tool',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['CARTRIDGES'],
          requiresInstance: false,
          inputSchema: {
            message: z.string().describe('A message'),
          },
          execute: async () => 'result',
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      expect(tool.name).to.equal('test_tool');
      expect(tool.description).to.equal('A test tool');
      expect(tool.toolsets).to.deep.equal(['CARTRIDGES']);
    });

    it('should validate input using Zod schema', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'validator_tool',
          description: 'Validates input',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['CARTRIDGES'],
          requiresInstance: false,
          inputSchema: {
            name: z.string().min(1).describe('Name is required'),
            count: z.number().positive().describe('Count must be positive'),
          },
          execute: async (args: {name: string; count: number}) => `Received: ${args.name}, ${args.count}`,
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      // Test with valid input
      const validResult = await tool.handler({name: 'test', count: 5});
      expect(validResult.isError).to.be.undefined;
      expect(getResultText(validResult)).to.equal('Received: test, 5');

      // Test with missing required field
      const missingResult = await tool.handler({count: 5});
      expect(missingResult.isError).to.be.true;
      expect(getResultText(missingResult)).to.include('Invalid input');
      expect(getResultText(missingResult)).to.include('name');

      // Test with invalid type
      const invalidTypeResult = await tool.handler({name: 'test', count: 'not-a-number'});
      expect(invalidTypeResult.isError).to.be.true;
      expect(getResultText(invalidTypeResult)).to.include('Invalid input');
    });

    it('should return error for invalid input', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'strict_tool',
          description: 'Has strict validation',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['SCAPI'],
          requiresInstance: false,
          inputSchema: {
            email: z.string().email().describe('Must be a valid email'),
          },
          execute: async (args: {email: string}) => args.email,
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      const result = await tool.handler({email: 'not-an-email'});

      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Invalid input');
      expect(getResultText(result)).to.include('email');
    });

    it('should handle execution errors', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'error_tool',
          description: 'Throws an error',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['MRT'],
          requiresInstance: false,
          inputSchema: {},
          async execute() {
            throw new Error('Something bad happened');
          },
          formatOutput: () => textResult('This should not be reached'),
        },
        loadServices,
      );

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Execution error');
      expect(getResultText(result)).to.include('Something bad happened');
    });

    it('names the fix and the docs to read for a recognized permission failure', async () => {
      const tool = createToolAdapter(
        {
          name: 'webdav_error_tool',
          description: 'Throws a WebDAV refusal',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['MRT'],
          requiresInstance: false,
          inputSchema: {},
          async execute() {
            throw new Error('PROPFIND failed: 401 Unauthorized');
          },
          formatOutput: () => textResult('This should not be reached'),
        },
        createMockLoadServices(),
      );

      const text = getResultText(await tool.handler({}));
      expect(text).to.match(/^Execution error: PROPFIND failed: 401 Unauthorized\n\n/);
      expect(text).to.include('WebDAV Client Permissions');
      expect(text).to.include('docs_read({query: "guide-authentication", section: "webdav-access"})');
    });

    it('should handle thrown errors gracefully', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'string_error_tool',
          description: 'Throws an error with a custom message',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['PWAV3'],
          requiresInstance: false,
          inputSchema: {},
          async execute() {
            throw new Error('A custom error message');
          },
          formatOutput: () => textResult('This should not be reached'),
        },
        loadServices,
      );

      const result = await tool.handler({});

      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Execution error');
      expect(getResultText(result)).to.include('A custom error message');
    });

    it('should pass services to execute function', async () => {
      const loadServices = createMockLoadServices();
      let receivedServices: Services | undefined;

      const tool = createToolAdapter(
        {
          name: 'services_tool',
          description: 'Uses services',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['STOREFRONTNEXT'],
          requiresInstance: false,
          inputSchema: {},
          async execute(_args, context) {
            receivedServices = context.services;
            return 'done';
          },
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      await tool.handler({});

      const services = loadServices();
      expect(receivedServices).to.equal(services);
    });

    it('should inject and pass per-call project context to the services loader', async () => {
      const services = createMockServices();
      let receivedProjectContext: undefined | {projectDirectory?: string; configPath?: string; instanceName?: string};
      const loadServices = (projectContext?: {
        projectDirectory?: string;
        configPath?: string;
        instanceName?: string;
      }) => {
        receivedProjectContext = projectContext;
        return services;
      };

      const tool = createToolAdapter<{projectDirectory?: string; configPath?: string; instanceName?: string}, string>(
        {
          name: 'project_tool',
          description: 'Uses project context',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['CARTRIDGES'],
          usesConfigurationContext: true,
          inputSchema: {},
          execute: async () => 'done',
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      expect(tool.inputSchema).to.have.property('projectDirectory');
      expect(tool.inputSchema).to.have.property('configPath');
      expect(tool.inputSchema).to.have.property('instanceName');
      const result = await tool.handler({
        projectDirectory: '/workspace/storefront',
        configPath: '/workspace/config/dw.json',
        instanceName: 'sandbox',
      });

      expect(result.isError).to.be.undefined;
      expect(receivedProjectContext).to.deep.equal({
        projectDirectory: '/workspace/storefront',
        configPath: '/workspace/config/dw.json',
        instanceName: 'sandbox',
      });
    });

    it('should describe fallback precedence without exposing a path and attach compact resolution provenance', async () => {
      const sources: ConfigSourceInfo[] = [
        {
          fields: ['hostname', 'instanceName'],
          location: '/shared/dw.json',
          name: 'DwJsonSource',
          scope: 'global',
        },
      ];
      const config = {
        ...createMockResolvedConfig({
          hostname: 'sandbox.invalid',
          instanceName: 'sandbox',
          projectDirectory: '/server/project',
        }),
        sources,
      };
      const services = new Services({
        resolvedConfig: config,
        resolution: {
          projectDirectory: {path: '/server/project', source: 'config'},
          primaryConfiguration: {path: '/server/project/dw.json', source: 'projectDirectory'},
        },
      });
      const loadServices = () => services;
      const tool = createToolAdapter<Record<string, never>, {ok: boolean}>(
        {
          name: 'resolved_tool',
          description: 'Resolved tool',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['DIAGNOSTICS'],
          usesConfigurationContext: true,
          inputSchema: {},
          execute: async () => ({ok: true}),
          formatOutput: (output) => jsonResult(output),
        },
        loadServices,
      );

      expect(z.globalRegistry.get(tool.inputSchema.projectDirectory)?.description).to.include('server default');
      expect(z.globalRegistry.get(tool.inputSchema.projectDirectory)?.description).to.not.include('/server/project');
      for (const field of ['projectDirectory', 'configPath', 'instanceName']) {
        const fieldDescription = z.globalRegistry.get(tool.inputSchema[field])?.description ?? '';
        expect(fieldDescription, `${field} description`).to.not.equal('');
        expect(fieldDescription.length, `${field} description length`).to.be.at.most(120);
      }
      const result = await tool.handler({});
      const output = JSON.parse(getResultText(result)) as Record<string, unknown>;
      expect(output.resolution).to.deep.equal({
        configuration: {
          hostname: 'sandbox.invalid',
          instanceName: 'sandbox',
          path: '/shared/dw.json',
          source: 'globalDefault',
        },
        projectDirectory: {path: '/server/project', source: 'config'},
      });
      expect(result.structuredContent).to.have.property('resolution').that.deep.equals(output.resolution);
    });

    it('should support tools that do not require instance', async () => {
      const loadServices = createMockLoadServices();
      let contextReceived: ToolExecutionContext | undefined;

      const tool = createToolAdapter(
        {
          name: 'no_instance_tool',
          description: 'Does not need B2CInstance',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['PWAV3'],
          requiresInstance: false,
          inputSchema: {
            projectName: z.string().describe('Project name'),
          },
          async execute(args: {projectName: string}, context) {
            contextReceived = context;
            return `Created project: ${args.projectName}`;
          },
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      const result = await tool.handler({projectName: 'my-storefront'});

      expect(result.isError).to.be.undefined;
      expect(getResultText(result)).to.equal('Created project: my-storefront');
      expect(contextReceived).to.not.be.undefined;
      expect(contextReceived?.b2cInstance).to.be.undefined;
    });

    it('passes the call signal and progress reporter to execute', async () => {
      let contextReceived: ToolExecutionContext | undefined;
      const tool = createToolAdapter(
        {
          name: 'long_tool',
          description: 'Long-running tool',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['PWAV3'],
          requiresInstance: false,
          inputSchema: {},
          async execute(_args, context) {
            contextReceived = context;
            return 'ok';
          },
          formatOutput: (output) => textResult(output),
        },
        createMockLoadServices(),
      );
      const controller = new AbortController();
      const reportProgress = () => {};

      await tool.handler({}, {signal: controller.signal, reportProgress});

      expect(contextReceived?.signal).to.equal(controller.signal);
      expect(contextReceived?.reportProgress).to.equal(reportProgress);
    });

    it('should use jsonResult for complex output', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'json_output_tool',
          description: 'Returns JSON',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['SCAPI'],
          requiresInstance: false,
          inputSchema: {},
          execute: async () => ({
            status: 'success',
            items: [{id: 1}, {id: 2}],
          }),
          formatOutput: (output) => jsonResult(output),
        },
        loadServices,
      );

      const result = await tool.handler({});

      expect(result.isError).to.be.undefined;
      const parsed = JSON.parse(getResultText(result));
      expect(parsed.status).to.equal('success');
      expect(parsed.items).to.have.lengthOf(2);
    });

    it('should support multiple toolsets', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'multi_toolset_tool',
          description: 'Belongs to multiple toolsets',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['PWAV3', 'STOREFRONTNEXT'],
          requiresInstance: false,
          inputSchema: {},
          execute: async () => 'multi-toolset result',
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      expect(tool.toolsets).to.include('PWAV3');
      expect(tool.toolsets).to.include('STOREFRONTNEXT');
    });

    it('should handle optional schema fields', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'optional_fields_tool',
          description: 'Has optional fields',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['MRT'],
          requiresInstance: false,
          inputSchema: {
            required: z.string().describe('Required field'),
            optional: z.string().optional().describe('Optional field'),
          },
          execute: async (args: {required: string; optional?: string}) =>
            `required: ${args.required}, optional: ${args.optional || 'not provided'}`,
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      // Without optional field
      const result1 = await tool.handler({required: 'value'});
      expect(result1.isError).to.be.undefined;
      expect(getResultText(result1)).to.equal('required: value, optional: not provided');

      // With optional field
      const result2 = await tool.handler({required: 'value', optional: 'present'});
      expect(result2.isError).to.be.undefined;
      expect(getResultText(result2)).to.equal('required: value, optional: present');
    });

    it('should handle array schema fields', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'array_tool',
          description: 'Accepts array input',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['CARTRIDGES'],
          requiresInstance: false,
          inputSchema: {
            items: z.array(z.string()).describe('Array of strings'),
          },
          execute: async (args: {items: string[]}) => args.items.join(', '),
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      const result = await tool.handler({items: ['a', 'b', 'c']});

      expect(result.isError).to.be.undefined;
      expect(getResultText(result)).to.equal('a, b, c');
    });

    it('should provide detailed validation error messages', async () => {
      const loadServices = createMockLoadServices();

      const tool = createToolAdapter(
        {
          name: 'detailed_errors_tool',
          description: 'Provides detailed errors',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          toolsets: ['SCAPI'],
          requiresInstance: false,
          inputSchema: {
            name: z.string().min(3, 'Name must be at least 3 characters'),
            age: z.number().min(0, 'Age must be non-negative').max(150, 'Age must be at most 150'),
          },
          execute: async () => 'success',
          formatOutput: (output) => textResult(output),
        },
        loadServices,
      );

      // Test with too short name
      const result = await tool.handler({name: 'ab', age: 25});
      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Name must be at least 3 characters');
    });

    describe('requiresInstance', () => {
      it('should default requiresInstance to false', async () => {
        const loadServices = createMockLoadServices();
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'default_instance_tool',
            description: 'Default behavior',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['CARTRIDGES'],
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'result';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        // Default is now false, so tool should execute without instance
        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.b2cInstance).to.be.undefined;
      });

      it('should return error when B2C instance is not configured', async () => {
        // Services with no b2cInstance (resolution failed or not configured)
        const loadServices = createMockLoadServices();
        const tool = createToolAdapter(
          {
            name: 'bad_config_tool',
            description: 'Has bad config',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['CARTRIDGES'],
            requiresInstance: true,
            inputSchema: {},
            execute: async () => 'should not reach here',
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.true;
        expect(getResultText(result)).to.include('B2C instance error');
      });

      it('reports how the instance authenticated, including a browser sign-in', async () => {
        const sessions = new InMemoryAuthSessionBackend();
        setAuthSessionBackend(sessions);
        const config = await resolveConfig({hostname: 'my-sandbox.example.com'});
        const services = Services.fromResolvedConfig(config);
        const tool = createToolAdapter(
          {
            name: 'instance_auth_tool',
            description: 'Reports auth',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['CARTRIDGES'],
            requiresInstance: true,
            inputSchema: {},
            async execute() {
              // A browser sign-in during the call is reflected in the result.
              sessions.save({
                clientId: services.getInstanceAuth().webdav.clientId!,
                flow: 'pkce',
                accessToken: 'opaque',
                refreshToken: 'refresh',
                sub: 'dev@example.com',
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
              });
              return {ok: true};
            },
            formatOutput: (output) => jsonResult(output),
          },
          () => services,
        );

        const result = await tool.handler({});
        const output = JSON.parse(getResultText(result)) as {resolution: {auth: unknown}};
        expect(output.resolution.auth).to.deep.equal({
          ocapi: {method: 'none'},
          scapi: {method: 'none'},
          webdav: {method: 'browser-login', client: 'built-in', session: 'signed-in', user: 'dev@example.com'},
        });
      });
    });

    describe('requiresMrtAuth', () => {
      const ORIGINAL_ENV = {...process.env};

      afterEach(() => {
        // Restore original env
        process.env = {...ORIGINAL_ENV};
      });

      it('should default requiresMrtAuth to false', async () => {
        const loadServices = createMockLoadServices();
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'default_mrt_auth_tool',
            description: 'Default MRT auth behavior',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'result';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.mrtConfig?.auth).to.be.undefined;
      });

      it('should provide mrtConfig in context when auth is configured', async () => {
        // Use resolveConfig + Services.fromResolvedConfig (simulating what mcp.ts does)
        const config = await resolveConfig({mrtApiKey: 'test-api-key-12345'});
        const services = Services.fromResolvedConfig(config);
        const loadServices = () => services;
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'mrt_auth_success_tool',
            description: 'Uses MRT auth',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            requiresMrtAuth: true,
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'success';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.mrtConfig?.auth).to.not.be.undefined;
        // Verify auth has fetch method (AuthStrategy interface)
        expect(contextReceived?.mrtConfig?.auth).to.have.property('fetch');
      });

      it('should support cloudOrigin option in resolveConfig()', async () => {
        // resolveConfig() accepts cloudOrigin for environment-specific config
        // Note: oclif handles env var fallback for --api-key flag, so we pass mrtApiKey explicitly here
        const config = await resolveConfig(
          {mrtApiKey: 'staging-api-key'},
          {cloudOrigin: 'https://cloud-staging.mobify.com'},
        );
        const services = Services.fromResolvedConfig(config);
        const loadServices = () => services;
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'mrt_cloud_origin_tool',
            description: 'Tests cloud origin support',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            requiresMrtAuth: true,
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'success';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.mrtConfig?.auth).to.not.be.undefined;
        // Verify origin field is present in mrtConfig (may be undefined if not set)
        expect(contextReceived?.mrtConfig).to.have.property('origin');
      });

      it('should pass mrtOrigin through to mrtConfig.origin in context', async () => {
        // Test that mrtOrigin from config is passed through to context.mrtConfig.origin
        const config = await resolveConfig({
          mrtApiKey: 'test-api-key-12345',
          mrtOrigin: 'https://custom-cloud.mobify.com',
        });
        const services = Services.fromResolvedConfig(config);
        const loadServices = () => services;
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'mrt_origin_tool',
            description: 'Tests mrtOrigin passthrough',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            requiresMrtAuth: true,
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'success';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.mrtConfig?.auth).to.not.be.undefined;
        expect(contextReceived?.mrtConfig?.origin).to.equal('https://custom-cloud.mobify.com');
      });

      it('should support both requiresInstance and requiresMrtAuth being false', async () => {
        const loadServices = createMockLoadServices();
        let contextReceived: ToolExecutionContext | undefined;

        const tool = createToolAdapter(
          {
            name: 'no_auth_tool',
            description: 'Local tool without auth',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['PWAV3'],
            requiresInstance: false,
            requiresMrtAuth: false,
            inputSchema: {},
            async execute(_args, context) {
              contextReceived = context;
              return 'local operation';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.undefined;
        expect(contextReceived?.b2cInstance).to.be.undefined;
        expect(contextReceived?.mrtConfig?.auth).to.be.undefined;
        const services = loadServices();
        expect(contextReceived?.services).to.equal(services);
      });

      it('should return error when requiresMrtAuth is true but no auth configured', async () => {
        // No mrtConfig.auth provided to Services
        const loadServices = createMockLoadServices({});
        const tool = createToolAdapter(
          {
            name: 'mrt_no_auth_tool',
            description: 'Requires MRT auth but none configured',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            requiresMrtAuth: true,
            inputSchema: {},
            async execute() {
              return 'should not reach here';
            },
            formatOutput: (output) => textResult(output),
          },
          loadServices,
        );

        const result = await tool.handler({});

        expect(result.isError).to.be.true;
        expect(getResultText(result)).to.include('MRT auth error');
        expect(getResultText(result)).to.include('MRT API key required');
      });
    });

    describe('formatOutput variations', () => {
      it('should allow custom formatOutput logic', async () => {
        const loadServices = createMockLoadServices();

        interface Item {
          id: number;
          name: string;
        }

        const tool = createToolAdapter(
          {
            name: 'custom_format_tool',
            description: 'Has custom formatting',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['MRT'],
            requiresInstance: false,
            inputSchema: {
              items: z.array(z.object({id: z.number(), name: z.string()})),
            },
            execute: async (args: {items: Item[]}) => args.items,
            formatOutput(items: Item[]) {
              if (items.length === 0) {
                return textResult('No items found.');
              }
              const list = items.map((item) => `- ${item.id}: ${item.name}`).join('\n');
              return textResult(`Found ${items.length} items:\n${list}`);
            },
          },
          loadServices,
        );

        // Empty list
        const emptyResult = await tool.handler({items: []});
        expect(getResultText(emptyResult)).to.equal('No items found.');

        // With items
        const itemsResult = await tool.handler({
          items: [
            {id: 1, name: 'First'},
            {id: 2, name: 'Second'},
          ],
        });
        expect(getResultText(itemsResult)).to.include('Found 2 items:');
        expect(getResultText(itemsResult)).to.include('1: First');
        expect(getResultText(itemsResult)).to.include('2: Second');
      });

      it('should allow conditional error/success in formatOutput', async () => {
        const loadServices = createMockLoadServices();

        type OperationResult = {success: boolean; message: string};

        const tool = createToolAdapter<{operation: string}, OperationResult>(
          {
            name: 'conditional_format_tool',
            description: 'Conditionally formats output',
            effect: 'read',
            idempotent: true,
            openWorld: false,
            toolsets: ['SCAPI'],
            requiresInstance: false,
            inputSchema: {
              operation: z.string(),
            },
            async execute(args): Promise<OperationResult> {
              if (args.operation === 'fail') {
                return {success: false, message: 'Operation failed'};
              }
              return {success: true, message: 'Operation succeeded'};
            },
            formatOutput(result: OperationResult): ToolResult {
              if (!result.success) {
                return errorResult(result.message);
              }
              return textResult(result.message);
            },
          },
          loadServices,
        );

        const successResult = await tool.handler({operation: 'succeed'});
        expect(successResult.isError).to.be.undefined;
        expect(getResultText(successResult)).to.equal('Operation succeeded');

        const failResult = await tool.handler({operation: 'fail'});
        expect(failResult.isError).to.be.true;
        expect(getResultText(failResult)).to.equal('Operation failed');
      });
    });
  });
});
