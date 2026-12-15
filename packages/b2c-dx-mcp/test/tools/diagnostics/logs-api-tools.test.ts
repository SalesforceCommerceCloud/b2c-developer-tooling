/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {AuthStrategy} from '@salesforce/b2c-tooling-sdk/auth';
import type {LogsApiEntry} from '@salesforce/b2c-tooling-sdk/clients';
import {LogsApiRequestError, type LogEntry} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {Services} from '../../../src/services.js';
import {ServerContext} from '../../../src/server-context.js';
import {createMockResolvedConfig} from '../../test-helpers.js';
import {createDiagnosticsTools} from '../../../src/tools/diagnostics/index.js';
import {createLogsApiTools} from '../../../src/tools/diagnostics/logs-api-tools.js';
import {createLogsGetRecentTool} from '../../../src/tools/diagnostics/logs-get-recent.js';
import {createLogsWatchTool} from '../../../src/tools/diagnostics/logs-watch.js';
import type {McpTool, ToolResult} from '../../../src/utils/index.js';

function getResultJson<T>(result: ToolResult): T {
  const text = result.content[0];
  if (text?.type !== 'text') throw new Error('Expected text content');
  return JSON.parse(text.text) as T;
}

function getResultText(result: ToolResult): string {
  const text = result.content[0];
  if (text?.type !== 'text') throw new Error('Expected text content');
  return text.text;
}

const auth = {fetch: async () => new Response('{}')} as unknown as AuthStrategy;

function createInstance(withScapi: boolean): B2CInstance {
  return {
    config: {hostname: 'test.example.com'},
    scapiClientConfig: withScapi ? {shortCode: 'abc123', tenantId: 'zzxy_prd', auth} : undefined,
    webdav: {} as never,
    ocapi: {} as never,
  } as unknown as B2CInstance;
}

function createServices(b2cInstance: B2CInstance, values: Record<string, string> = {}): Services {
  const resolvedConfig = createMockResolvedConfig({hostname: 'test.example.com', ...values});
  resolvedConfig.hasOAuthConfig = () => true;
  resolvedConfig.createOAuth = () => auth;
  return new Services({b2cInstance, resolvedConfig});
}

function apiEntry(overrides: Partial<LogsApiEntry> = {}): LogsApiEntry {
  return {
    logEntryId: 'log_1',
    timestamp: 1_796_308_072_386,
    severity: 'error',
    category: 'custom.payments',
    message: 'payment failed',
    stackTraceId: 'st1',
    ...overrides,
  } as LogsApiEntry;
}

function apiLogEntry(message: string): LogEntry {
  return {file: 'custom.payments', level: 'ERROR', message, raw: `raw ${message}`, timestamp: 'now', source: 'api'};
}

function findTool(tools: McpTool[], name: string): McpTool {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`missing ${name}`);
  return tool;
}

describe('tools/diagnostics Logs API', () => {
  let serverContext: ServerContext;

  beforeEach(() => {
    serverContext = new ServerContext();
  });

  afterEach(async () => {
    await serverContext.destroyAll();
  });

  describe('registration', () => {
    it('always registers the Logs API tools, noting the 27.1 release', () => {
      const services = createServices(createInstance(true));
      const tools = createDiagnosticsTools(() => services, serverContext);
      const names = tools.map((t) => t.name);
      expect(names).to.include.members(['logs_search', 'logs_get_entry', 'logs_stack_trace']);
      expect(tools.find((t) => t.name === 'logs_search')!.description).to.include('27.1');
    });

    it('lists source and API filter inputs on logs_get_recent', () => {
      const services = createServices(createInstance(true));
      const tool = createLogsGetRecentTool(() => services, serverContext);
      expect(Object.keys(tool.inputSchema)).to.include.members(['source', 'requestId', 'advanced']);
    });
  });

  describe('logs_get_recent', () => {
    it('reads the Logs API when configured and reports source', async () => {
      const services = createServices(createInstance(true));
      const api = sinon.stub().resolves({
        entries: [apiLogEntry('a')],
        unmappedPrefixes: ['custom-foo'],
        truncated: true,
        window: {from: new Date(), to: new Date(), clampedFrom: false},
      });
      const webdav = sinon.stub().resolves([]);
      const tool = createLogsGetRecentTool(() => services, serverContext, {
        getRecentApiLogs: api,
        getRecentLogs: webdav,
      });
      const json = getResultJson<Record<string, unknown>>(
        await tool.handler({prefixes: ['customerror', 'custom-foo'], level: ['ERROR'], search: 'boom', since: '2h'}),
      );
      expect(json.source).to.equal('api');
      expect(json.unmappedPrefixes).to.deep.equal(['custom-foo']);
      expect(json.truncated).to.equal(true);
      expect((json.entries as Array<Record<string, unknown>>)[0]).to.not.have.property('raw');
      expect(webdav.called).to.equal(false);
      const options = api.firstCall.args[1];
      expect(options.prefixes).to.deep.equal(['customerror', 'custom-foo']);
      expect(options.query).to.deep.equal({severity: ['ERROR'], keywords: 'boom'});
      expect(options.from).to.equal('2h');
    });

    it('searches every category with API-only filters and no prefixes', async () => {
      const services = createServices(createInstance(true));
      const api = sinon.stub().resolves({
        entries: [],
        unmappedPrefixes: [],
        truncated: false,
        window: {from: new Date(), to: new Date(), clampedFrom: false},
      });
      const tool = createLogsGetRecentTool(() => services, serverContext, {getRecentApiLogs: api});
      await tool.handler({requestId: ['r1'], excludeCategory: ['custom']});
      const options = api.firstCall.args[1];
      expect(options.prefixes).to.deep.equal([]);
      expect(options.query).to.deep.equal({filter: {requestId: ['r1']}, notFilter: {category: ['custom']}});
    });

    it('falls back to log files under auto when the API is unavailable', async () => {
      const services = createServices(createInstance(true));
      const error = new LogsApiRequestError('Forbidden: missing sfcc.logs', {status: 403});
      const tool = createLogsGetRecentTool(() => services, serverContext, {
        getRecentApiLogs: sinon.stub().rejects(error),
        getRecentLogs: sinon.stub().resolves([apiLogEntry('from file')]),
      });
      const json = getResultJson<Record<string, unknown>>(await tool.handler({}));
      expect(json.source).to.equal('webdav');
      expect(json.fallbackReason).to.contain('sfcc.logs');
    });

    it('uses log files without SCAPI config, and errors when the API is required', async () => {
      const services = createServices(createInstance(false));
      const tool = createLogsGetRecentTool(() => services, serverContext, {
        getRecentLogs: sinon.stub().resolves([apiLogEntry('x')]),
      });
      const json = getResultJson<Record<string, unknown>>(await tool.handler({}));
      expect(json.source).to.equal('webdav');
      expect(json.fallbackReason).to.contain('short code');

      const result = await tool.handler({requestId: ['r1']});
      expect(result.isError).to.equal(true);
    });

    it('rejects API-only filters with source webdav', async () => {
      const services = createServices(createInstance(true));
      const tool = createLogsGetRecentTool(() => services, serverContext);
      const result = await tool.handler({source: 'webdav', category: ['custom']});
      expect(result.isError).to.equal(true);
      expect(getResultText(result)).to.contain('need the Logs API');
    });
  });

  describe('logs_watch', () => {
    it('falls back to log files under auto when the probe fails', async () => {
      const services = createServices(createInstance(true));
      let finish!: () => void;
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const tailLogs = sinon.stub().resolves({stop: async () => finish(), files: [], entries: [], done});
      const tool = createLogsWatchTool(() => services, serverContext, {
        tailLogs,
        probeLogsApi: async () => 'missing scope',
      });
      const json = getResultJson<Record<string, unknown>>(await tool.handler({action: 'start'}));
      expect(json.source).to.equal('webdav');
      expect(json.fallback_reason).to.equal('missing scope');
      expect(tailLogs.calledOnce).to.equal(true);
    });
  });

  describe('logs_search / logs_get_entry / logs_stack_trace', () => {
    function tools(injections = {}) {
      const services = createServices(createInstance(true), {shortCode: 'abc123', tenantId: 'zzxy_prd'});
      return createLogsApiTools(() => services, serverContext, injections);
    }

    it('logs_search passes the query and window', async () => {
      const search = sinon.stub().resolves({
        entries: [apiEntry()],
        total: 1,
        totalIsApproximate: false,
        truncated: false,
        cappedWindows: [],
      });
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      expect(tool.toolsets).to.have.members(['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI']);
      const json = getResultJson<{count: number; entries: Array<Record<string, unknown>>; total: number}>(
        await tool.handler({keywords: 'timeout', level: ['error'], category: ['custom'], window: '2h', count: 5}),
      );
      expect(json.count).to.equal(1);
      expect(json.entries[0].stackTraceId).to.equal('st1');
      expect(json.entries[0]).to.not.have.property('raw');
      const [, query, options] = search.firstCall.args;
      expect(query).to.deep.equal({filter: {category: ['custom']}, severity: ['error'], keywords: 'timeout'});
      expect(options.maxEntries).to.equal(5);
      expect(options.to.getTime() - options.from.getTime()).to.equal(2 * 3_600_000);
    });

    it('logs_search returns the stack trace once, within maxMessageLength', async () => {
      const stackTrace = `TypeError: x is null\n${'\tat Product.js:65\n'.repeat(500)}`;
      const search = sinon.stub().resolves({
        entries: [apiEntry({message: 'Exception occurred', stackTrace})],
        total: 1,
        totalIsApproximate: false,
        truncated: false,
        cappedWindows: [],
      });
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      const json = getResultJson<{entries: Array<Record<string, unknown>>}>(
        await tool.handler({maxMessageLength: 100}),
      );
      const [entry] = json.entries;
      expect(entry).to.not.have.property('stackTrace');
      expect(entry.stackTraceId).to.equal('st1');
      expect(entry.message).to.have.length(100);
      expect(entry.message).to.contain('TypeError: x is null');
      expect(entry.truncatedChars).to.equal(`Exception occurred\n${stackTrace}`.length - 100);
    });

    it('logs_search reads again for fewer entries when a result would not fit', async () => {
      const big = (n: number) =>
        Array.from({length: n}, (_, i) =>
          apiEntry({logEntryId: `log_${i}`, message: `${i} `.padEnd(3000, 'x'), thread: 'T'.repeat(400)}),
        );
      const search = sinon.stub().callsFake(async (_ctx, _query, options: {maxEntries: number}) => ({
        entries: big(options.maxEntries),
        total: 500,
        totalIsApproximate: false,
        truncated: true,
        cappedWindows: [],
        nextCursor: `c${options.maxEntries}`,
      }));
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      const json = getResultJson<{count: number; hint: string; nextCursor: string}>(await tool.handler({count: 200}));
      expect(search.callCount).to.equal(2);
      const fitted = search.secondCall.args[2].maxEntries;
      expect(fitted).to.be.within(1, 199);
      expect(json.count).to.equal(fitted);
      expect(json.nextCursor).to.equal(`c${fitted}`);
      expect(json.hint).to.contain(`of the 200 entries asked for`);
    });

    it('logs_search pages with a cursor', async () => {
      const search = sinon.stub();
      search.onFirstCall().resolves({
        entries: [apiEntry()],
        from: new Date(0),
        to: new Date(3_600_000),
        total: 2,
        totalIsApproximate: false,
        truncated: true,
        cappedWindows: [],
        nextCursor: 'c1',
      });
      search.onSecondCall().resolves({
        entries: [apiEntry({message: 'older'})],
        from: new Date(0),
        to: new Date(3_600_000),
        total: 0,
        totalIsApproximate: false,
        truncated: false,
        cappedWindows: [],
      });
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      expect(Object.keys(tool.inputSchema)).to.include('cursor');
      const first = getResultJson<{hint: string; nextCursor: string}>(await tool.handler({level: ['error'], count: 1}));
      expect(first.nextCursor).to.equal('c1');
      expect(first.hint).to.contain('cursor');
      const second = getResultJson<{from: string; nextCursor?: string}>(
        await tool.handler({level: ['error'], count: 1, cursor: 'c1'}),
      );
      expect(search.secondCall.args[2]).to.include({cursor: 'c1', from: undefined, to: undefined});
      expect(second.nextCursor).to.equal(undefined);
      expect(second.from).to.equal(new Date(0).toISOString());

      const both = await tool.handler({cursor: 'c1', from: '2h'});
      expect(both.isError).to.equal(true);
    });

    it('logs_search errors without a short code', async () => {
      const services = createServices(createInstance(true), {tenantId: 'zzxy_prd'});
      const tool = findTool(
        createLogsApiTools(() => services, serverContext),
        'logs_search',
      );
      const result = await tool.handler({});
      expect(result.isError).to.equal(true);
      expect(getResultText(result)).to.contain('short code');
      expect(getResultText(result)).to.contain('skill://mcp/b2c-mcp-logs/SKILL.md');
      expect(result.structuredContent).to.deep.include({
        skillReferences: [{uri: 'skill://mcp/b2c-mcp-logs/SKILL.md', section: 'access'}],
      });
    });

    it('logs_search names the log file tools when the Logs API is unavailable', async () => {
      const search = sinon
        .stub()
        .rejects(new LogsApiRequestError('Logs API unavailable: Failed to get access token: 400', {status: 403}));
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      const result = await tool.handler({keywords: 'timeout'});
      expect(result.isError).to.equal(true);
      expect(getResultText(result)).to.contain('read log files with logs_get_recent or logs_list_files');
    });

    it('logs_search points query errors nowhere', async () => {
      const search = sinon.stub().rejects(new Error('Logs API request failed (400): unknown field "foo"'));
      const tool = findTool(tools({searchLogEntriesRange: search}), 'logs_search');
      const result = await tool.handler({advanced: 'foo:bar'});
      expect(result.isError).to.equal(true);
      expect(getResultText(result)).to.not.contain('skill://');
      expect(getResultText(result)).to.not.contain('logs_list_files');
    });

    it('logs_get_entry returns the full entry and rejects links', async () => {
      const get = sinon.stub().resolves(apiEntry({message: 'x'.repeat(5000)}));
      const tool = findTool(tools({getLogEntry: get}), 'logs_get_entry');
      const json = getResultJson<{message: string}>(await tool.handler({ref: 'log_1'}));
      expect(json.message).to.have.length(5000);
      expect(get.firstCall.args[1]).to.equal('log_1');

      const link = await tool.handler({ref: 'https://example.com/logcenter/search/idx/_doc/1'});
      expect(link.isError).to.equal(true);
      expect(getResultText(link)).to.contain('activityId');
    });

    it('logs_get_entry resolves the ref of a truncated logs_search entry', async () => {
      const search = sinon.stub().resolves({
        entries: [apiEntry({logEntryId: 'log_long', message: 'y'.repeat(3000)}), apiEntry({message: 'short'})],
        total: 2,
        totalIsApproximate: false,
        truncated: false,
        cappedWindows: [],
      });
      const get = sinon.stub().resolves(apiEntry({message: 'y'.repeat(3000)}));
      const all = tools({searchLogEntriesRange: search, getLogEntry: get});
      const json = getResultJson<{entries: Array<Record<string, unknown>>}>(
        await findTool(all, 'logs_search').handler({}),
      );
      expect(json.entries[0]).to.include({ref: 'e1'});
      expect(json.entries[0]).to.not.have.property('logEntryId');
      expect(json.entries[1]).to.not.have.any.keys('ref', 'logEntryId');

      await findTool(all, 'logs_get_entry').handler({ref: 'e1'});
      expect(get.firstCall.args[1]).to.equal('log_long');
      const unknown = await findTool(all, 'logs_get_entry').handler({ref: 'e99'});
      expect(unknown.isError).to.equal(true);
      expect(getResultText(unknown)).to.contain('Unknown ref');
    });

    it('logs_stack_trace reports capped windows', async () => {
      const stack = sinon.stub().resolves({
        entries: [apiEntry()],
        total: 20_000,
        totalIsApproximate: true,
        truncated: true,
        cappedWindows: [{from: new Date(0), to: new Date(1000)}],
      });
      const tool = findTool(tools({getStackTraceLogEntriesRange: stack}), 'logs_stack_trace');
      const json = getResultJson<{cappedWindows: unknown[]; hint: string}>(
        await tool.handler({stackTraceId: 'st1', from: '3d'}),
      );
      expect(stack.firstCall.args[1]).to.equal('st1');
      expect(json.cappedWindows).to.have.length(1);
      expect(json.hint).to.contain('10,000');
    });
  });
});
