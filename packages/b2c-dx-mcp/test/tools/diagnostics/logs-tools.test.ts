/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import type {LogEntry, LogFile, TailLogsOptions} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {Services} from '../../../src/services.js';
import {ServerContext} from '../../../src/server-context.js';
import {createMockResolvedConfig} from '../../test-helpers.js';
import {createLogsListFilesTool} from '../../../src/tools/diagnostics/logs-list-files.js';
import {createLogsGetRecentTool} from '../../../src/tools/diagnostics/logs-get-recent.js';
import {createLogsWatchTool} from '../../../src/tools/diagnostics/logs-watch.js';
import {createLogsWatchPollTool} from '../../../src/tools/diagnostics/logs-watch-poll.js';
import type {ToolResult} from '../../../src/utils/index.js';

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

/** Tail result whose `done` stays pending until stopped, like a running `tailLogs`. */
function runningTail(stop: sinon.SinonStub = sinon.stub()) {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  stop.callsFake(async () => finish());
  return {stop, files: [], entries: [], done};
}

function makeFile(name: string, prefix = 'error'): LogFile {
  return {name, prefix, size: 100, lastModified: new Date('2026-01-01T00:00:00Z'), path: `/Logs/${name}`};
}

function makeEntry(opts: {file?: string; level?: string; message?: string; timestamp?: string} = {}): LogEntry {
  const message = opts.message ?? 'something went wrong';
  return {
    file: opts.file ?? 'error.log',
    level: opts.level ?? 'ERROR',
    message,
    raw: `[${opts.timestamp ?? '2026-05-11 10:00:00.000 GMT'}] ${opts.level ?? 'ERROR'} ${message}`,
    timestamp: opts.timestamp ?? '2026-05-11 10:00:00.000 GMT',
  };
}

function createMockB2CInstance(hostname = 'test.example.com'): B2CInstance {
  return {
    config: {hostname},
    webdav: {} as never,
    ocapi: {} as never,
  } as unknown as B2CInstance;
}

function createServices(b2cInstance: B2CInstance | undefined): Services {
  return new Services({
    b2cInstance,
    resolvedConfig: createMockResolvedConfig({hostname: b2cInstance?.config.hostname}),
  });
}

describe('tools/diagnostics/logs', () => {
  let serverContext: ServerContext;
  let b2cInstance: B2CInstance;
  let loadServices: () => Services;

  beforeEach(() => {
    serverContext = new ServerContext();
    b2cInstance = createMockB2CInstance();
    const services = createServices(b2cInstance);
    loadServices = () => services;
  });

  afterEach(async () => {
    await serverContext.destroyAll();
  });

  describe('logs_list_files', () => {
    it('exposes correct metadata', () => {
      const tool = createLogsListFilesTool(loadServices, serverContext);
      expect(tool.name).to.equal('logs_list_files');
      expect(tool.toolsets).to.have.members(['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI']);
    });

    it('calls listLogFiles and returns count', async () => {
      const stub = sinon.stub().resolves([makeFile('error-1.log'), makeFile('error-2.log')]);
      const tool = createLogsListFilesTool(loadServices, serverContext, {listLogFiles: stub});
      const result = await tool.handler({prefixes: ['error'], sort_by: 'date'});
      const json = getResultJson<{count: number; files: LogFile[]}>(result);
      expect(json.count).to.equal(2);
      expect(stub.firstCall.args[1]).to.deep.include({prefixes: ['error'], sortBy: 'date', sortOrder: 'desc'});
    });

    it('limits the files and still summarizes every prefix', async () => {
      const files = [
        ...Array.from({length: 60}, (_, i) => makeFile(`error-${i}.log`)),
        ...Array.from({length: 5}, (_, i) => makeFile(`custom-erp-${i}.log`, 'custom-erp')),
      ];
      const tool = createLogsListFilesTool(loadServices, serverContext, {listLogFiles: sinon.stub().resolves(files)});
      const json = getResultJson<{
        count: number;
        files: LogFile[];
        hint: string;
        prefixes: Array<{files: number; prefix: string}>;
        total: number;
      }>(await tool.handler({}));
      expect(json.count).to.equal(50);
      expect(json.total).to.equal(65);
      expect(json.hint).to.contain('15 more files');
      expect(json.prefixes.map((p) => [p.prefix, p.files])).to.deep.equal([
        ['custom-erp', 5],
        ['error', 60],
      ]);
    });
  });

  describe('logs_get_recent', () => {
    it('returns entries trimmed to count', async () => {
      const entries = [makeEntry({message: 'a'}), makeEntry({message: 'b'}), makeEntry({message: 'c'})];
      const stub = sinon.stub().resolves(entries);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: stub});
      const result = await tool.handler({count: 2});
      const json = getResultJson<{count: number; entries: LogEntry[]}>(result);
      expect(json.count).to.equal(2);
      expect(json.entries.map((e) => e.message)).to.deep.equal(['a', 'b']);
    });

    it('applies level and search filters client-side', async () => {
      const stub = sinon
        .stub()
        .resolves([
          makeEntry({level: 'ERROR', message: 'OrderMgr failed'}),
          makeEntry({level: 'WARN', message: 'OrderMgr slow'}),
          makeEntry({level: 'ERROR', message: 'PaymentMgr failed'}),
        ]);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: stub});
      const result = await tool.handler({level: ['ERROR'], search: 'OrderMgr'});
      const json = getResultJson<{count: number; entries: LogEntry[]}>(result);
      expect(json.count).to.equal(1);
      expect(json.entries[0].message).to.equal('OrderMgr failed');
    });

    it('omits raw and truncates long messages', async () => {
      const stub = sinon.stub().resolves([makeEntry({message: 'x'.repeat(30)}), makeEntry({message: 'short'})]);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: stub});
      const result = await tool.handler({maxMessageLength: 10});
      const json = getResultJson<{entries: Array<{message: string; raw?: string; truncatedChars?: number}>}>(result);
      expect(json.entries[0]).to.not.have.property('raw');
      expect(json.entries[0].message).to.equal('x'.repeat(10));
      expect(json.entries[0].truncatedChars).to.equal(20);
      expect(json.entries[1].message).to.equal('short');
      expect(json.entries[1]).to.not.have.property('truncatedChars');
    });

    it('keeps full messages when maxMessageLength is 0', async () => {
      const stub = sinon.stub().resolves([makeEntry({message: 'x'.repeat(5000)})]);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: stub});
      const result = await tool.handler({maxMessageLength: 0});
      const json = getResultJson<{entries: Array<{message: string}>}>(result);
      expect(json.entries[0].message).to.have.length(5000);
    });

    it('parses --since', async () => {
      const future = new Date(Date.now() + 60_000);
      const stub = sinon
        .stub()
        .resolves([
          makeEntry({timestamp: future.toISOString().replace('T', ' ').replace('Z', ' GMT').slice(0, 23) + ' GMT'}),
        ]);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: stub});
      const result = await tool.handler({since: '5m'});
      expect(result.isError).to.be.undefined;
    });

    it('lists custom logger files the prefixes skipped when nothing is found', async () => {
      const listStub = sinon
        .stub()
        .resolves([
          makeFile('error-1.log'),
          makeFile('custom-PimTaxImport-blade1-20260101.log', 'custom-PimTaxImport'),
          makeFile('custom-Payment-blade1-20260101.log', 'custom-Payment'),
        ]);
      const tool = createLogsGetRecentTool(loadServices, serverContext, {
        getRecentLogs: sinon.stub().resolves([]),
        listLogFiles: listStub,
      });
      const result = await tool.handler({prefixes: ['error', 'custom-Payment']});
      const json = getResultJson<{count: number; unreadCustomLogs?: string[]; hint?: string}>(result);
      expect(json.count).to.equal(0);
      expect(json.unreadCustomLogs).to.deep.equal(['custom-PimTaxImport']);
      expect(json.hint).to.include('custom-');
    });

    it('omits the custom log hint when entries are found or listing fails', async () => {
      const found = createLogsGetRecentTool(loadServices, serverContext, {
        getRecentLogs: sinon.stub().resolves([makeEntry()]),
        listLogFiles: sinon.stub().rejects(new Error('should not be called')),
      });
      expect(getResultJson<object>(await found.handler({}))).to.not.have.property('unreadCustomLogs');

      const failing = createLogsGetRecentTool(loadServices, serverContext, {
        getRecentLogs: sinon.stub().resolves([]),
        listLogFiles: sinon.stub().rejects(new Error('401')),
      });
      const result = await failing.handler({});
      expect(result.isError).to.be.undefined;
      const json = getResultJson<{count: number}>(result);
      expect(json.count).to.equal(0);
      expect(json).to.not.have.property('unreadCustomLogs');
    });

    it('errors on invalid since', async () => {
      const tool = createLogsGetRecentTool(loadServices, serverContext, {getRecentLogs: sinon.stub().resolves([])});
      const result = await tool.handler({since: 'nonsense'});
      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('Invalid since value: "nonsense"');
    });
  });

  describe('logs_watch(action: start) / poll / stop / list', () => {
    /* eslint-disable camelcase */
    it('logs_watch(action: start) returns watch id and rejects duplicate', async () => {
      const options: TailLogsOptions[] = [];
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        options.push(opts);
        return Promise.resolve(runningTail());
      });

      const tool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const result = await tool.handler({action: 'start', prefixes: ['error']});
      expect(result.isError).to.be.undefined;
      const json = getResultJson<{hostname: string; watch_id: string}>(result);
      expect(json.hostname).to.equal('test.example.com');
      expect(json.watch_id).to.match(/^[\da-f-]{36}$/);

      const dup = await tool.handler({action: 'start'});
      expect(dup.isError).to.be.true;
      expect(getResultText(dup)).to.include('already exists');
    });

    it('start → tail emits entry → poll returns it', async () => {
      let onEntry: ((e: LogEntry) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onEntry = opts.onEntry;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const startRes = await startTool.handler({action: 'start'});
      const {watch_id} = getResultJson<{watch_id: string}>(startRes);

      // Simulate the tail emitting an entry
      onEntry!(makeEntry({message: 'boom'}));

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const pollRes = await pollTool.handler({watch_id, timeout_ms: 500, max_entries: 50});
      const json = getResultJson<{entries: LogEntry[]; truncated: boolean}>(pollRes);
      expect(json.entries).to.have.lengthOf(1);
      expect(json.entries[0].message).to.equal('boom');
      expect(json.truncated).to.be.false;
    });

    it('poll blocks until entry arrives within timeout', async () => {
      let onEntry: ((e: LogEntry) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onEntry = opts.onEntry;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const pollPromise = pollTool.handler({watch_id, timeout_ms: 5000});

      setTimeout(() => onEntry!(makeEntry({message: 'late'})), 25);

      const pollRes = await pollPromise;
      const json = getResultJson<{entries: LogEntry[]}>(pollRes);
      expect(json.entries.map((e) => e.message)).to.deep.equal(['late']);
    });

    it('poll shortens waits over 60 seconds', async () => {
      const startTool = createLogsWatchTool(loadServices, serverContext, {
        tailLogs: sinon.stub().resolves(runningTail()),
      });
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));
      const {watch} = serverContext.logWatches.getWatchOrThrow(watch_id);
      const original = watch.poll.bind(watch);
      // Record the requested wait, then return at once.
      const poll = sinon.stub(watch, 'poll').callsFake((options) => original({...options, timeoutMs: 0}));

      await createLogsWatchPollTool(loadServices, serverContext).handler({watch_id, timeout_ms: 600_000});

      expect(poll.firstCall.args[0]?.timeoutMs).to.equal(60_000);
    });

    it('poll respects max_entries and reports truncated', async () => {
      let onEntry: ((e: LogEntry) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onEntry = opts.onEntry;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      onEntry!(makeEntry({message: 'a'}));
      onEntry!(makeEntry({message: 'b'}));
      onEntry!(makeEntry({message: 'c'}));

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const pollRes = await pollTool.handler({watch_id, max_entries: 2, timeout_ms: 0});
      const json = getResultJson<{entries: LogEntry[]; truncated: boolean}>(pollRes);
      expect(json.entries).to.have.lengthOf(2);
      expect(json.truncated).to.be.true;
    });

    it('start filters by level and search', async () => {
      let onEntry: ((e: LogEntry) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onEntry = opts.onEntry;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(
        await startTool.handler({action: 'start', level: ['ERROR'], search: 'OrderMgr'}),
      );

      onEntry!(makeEntry({level: 'WARN', message: 'OrderMgr slow'})); // dropped (level)
      onEntry!(makeEntry({level: 'ERROR', message: 'PaymentMgr failed'})); // dropped (search)
      onEntry!(makeEntry({level: 'ERROR', message: 'OrderMgr failed'})); // kept

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const pollRes = await pollTool.handler({watch_id, timeout_ms: 0});
      const json = getResultJson<{entries: LogEntry[]}>(pollRes);
      expect(json.entries).to.have.lengthOf(1);
      expect(json.entries[0].message).to.equal('OrderMgr failed');
    });

    it('logs_watch(action: stop) calls stop and removes the watch', async () => {
      const stop = sinon.stub().resolves();
      const tailLogsStub = sinon.stub().resolves(runningTail(stop));
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      const stopTool = createLogsWatchTool(loadServices, serverContext);
      const result = await stopTool.handler({action: 'stop', watch_id});
      expect(result.isError).to.be.undefined;
      expect(stop.calledOnce).to.be.true;
      expect(serverContext.logWatches.getWatch(watch_id)).to.be.undefined;
    });

    it('logs_watch(action: stop) is idempotent (second stop returns success, not error)', async () => {
      const stop = sinon.stub().resolves();
      const tailLogsStub = sinon.stub().resolves(runningTail(stop));
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      const stopTool = createLogsWatchTool(loadServices, serverContext);
      const first = await stopTool.handler({action: 'stop', watch_id});
      expect(first.isError).to.be.undefined;

      // Second stop on an already-removed watch must NOT throw — the tool
      // documents idempotency, so it returns a success payload with stopped_at.
      const second = await stopTool.handler({action: 'stop', watch_id});
      expect(second.isError).to.be.undefined;
      const json = getResultJson<{stopped_at: string; total_entries_seen: number; watch_id: string}>(second);
      expect(json.watch_id).to.equal(watch_id);
      expect(json.stopped_at).to.be.a('string');
      expect(stop.calledOnce).to.be.true; // underlying tail stopped only once
    });

    it('logs_watch(action: start) defaults last_entries to 0 (captures only new entries)', async () => {
      const options: TailLogsOptions[] = [];
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        options.push(opts);
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      await startTool.handler({action: 'start'});
      expect(options[0].lastEntries).to.equal(0);

      // Explicit value is still honored.
      await serverContext.logWatches.destroyAll();
      await startTool.handler({action: 'start', last_entries: 5});
      expect(options[1].lastEntries).to.equal(5);
    });

    it('poll surfaces errors and files_rotated, then drains them', async () => {
      let onError: ((e: Error) => void) | undefined;
      let onFileRotated: ((f: LogFile) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onError = opts.onError;
        onFileRotated = opts.onFileRotated;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      onError!(new Error('tail blew up'));
      onFileRotated!(makeFile('error-rotated.log'));

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const first = getResultJson<{
        errors: Array<{at: string; message: string}>;
        files_rotated: LogFile[];
      }>(await pollTool.handler({watch_id, timeout_ms: 0}));
      expect(first.errors.map((e) => e.message)).to.deep.equal(['tail blew up']);
      expect(first.errors[0].at).to.be.a('string');
      expect(first.files_rotated.map((f) => f.name)).to.deep.equal(['error-rotated.log']);

      // Drained — a subsequent poll does not re-report them.
      const second = getResultJson<{errors: unknown[]; files_rotated: unknown[]}>(
        await pollTool.handler({watch_id, timeout_ms: 0}),
      );
      expect(second.errors).to.deep.equal([]);
      expect(second.files_rotated).to.deep.equal([]);
    });

    it('poll reports dropped_entries once then resets to 0', async () => {
      let onEntry: ((e: LogEntry) => void) | undefined;
      const tailLogsStub = sinon.stub().callsFake((_inst: B2CInstance, opts: TailLogsOptions) => {
        onEntry = opts.onEntry;
        return Promise.resolve(runningTail());
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub, bufferCap: 2});
      const {watch_id} = getResultJson<{watch_id: string}>(await startTool.handler({action: 'start'}));

      // Overflow the buffer cap to force eviction.
      onEntry!(makeEntry({message: 'a'}));
      onEntry!(makeEntry({message: 'b'}));
      onEntry!(makeEntry({message: 'c'})); // evicts 'a'

      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const first = getResultJson<{dropped_entries: number}>(await pollTool.handler({watch_id, timeout_ms: 0}));
      expect(first.dropped_entries).to.equal(1);

      const second = getResultJson<{dropped_entries: number}>(await pollTool.handler({watch_id, timeout_ms: 0}));
      expect(second.dropped_entries).to.equal(0);
    });

    it('logs_watch(action: start) stops the orphaned tail if registration loses a hostname race', async () => {
      // Simulate a concurrent start winning the race DURING the tailLogs await:
      // the stub registers a competing watch for the same hostname before it
      // resolves, so the early findByHostname check passes but registerWatch
      // then throws — and the just-started tail must be stopped, not orphaned.
      const racedStop = sinon.stub().resolves();
      const tailLogsStub = sinon.stub().callsFake(() => {
        serverContext.logWatches.registerWatch({
          hostname: 'test.example.com',
          watch: {
            poll: sinon.stub(),
            info: sinon.stub().returns({lastActivityAt: Date.now()}),
            stop: sinon.stub().resolves(),
          } as never,
        });
        return Promise.resolve({stop: racedStop, files: [], entries: [], done: Promise.resolve()});
      });
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      const result = await startTool.handler({action: 'start'});

      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('already exists');
      // The orphaned tail from the losing start must have been stopped.
      expect(racedStop.calledOnce).to.be.true;
    });

    it('logs_watch(action: list) returns active watches', async () => {
      const tailLogsStub = sinon
        .stub()
        .resolves({stop: sinon.stub().resolves(), files: [], entries: [], done: Promise.resolve()});
      const startTool = createLogsWatchTool(loadServices, serverContext, {tailLogs: tailLogsStub});
      await startTool.handler({action: 'start', prefixes: ['error']});

      const listTool = createLogsWatchTool(loadServices, serverContext);
      const result = await listTool.handler({action: 'list'});
      const json = getResultJson<{
        watches: Array<{
          hostname: string;
          prefixes: string[];
          resolution?: {projectDirectory: {source: string}};
          watch_id: string;
        }>;
      }>(result);
      expect(json.watches).to.have.lengthOf(1);
      expect(json.watches[0].hostname).to.equal('test.example.com');
      expect(json.watches[0].prefixes).to.deep.equal(['error']);
      expect(json.watches[0].resolution?.projectDirectory.source).to.equal('cwd');
    });

    it('errors when registry is missing', async () => {
      const pollTool = createLogsWatchPollTool(loadServices, undefined);
      const result = await pollTool.handler({watch_id: 'x'});
      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('not available');
    });

    it('errors on unknown watch_id', async () => {
      const pollTool = createLogsWatchPollTool(loadServices, serverContext);
      const result = await pollTool.handler({watch_id: 'nope'});
      expect(result.isError).to.be.true;
      expect(getResultText(result)).to.include('No log watch found');
    });
  });
});
