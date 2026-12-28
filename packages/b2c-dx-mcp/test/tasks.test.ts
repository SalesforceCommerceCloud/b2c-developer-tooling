/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import {Client} from '@modelcontextprotocol/client';
import {InMemoryTransport} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {z} from 'zod';
import {B2CDxMcpServer} from '../src/server.js';
import {TASK_POLL_INTERVAL_MS, TASK_TTL_MS, TASKS_EXTENSION_ID, ToolTasks} from '../src/tasks.js';
import type {ToolContext} from '../src/utils/types.js';

const AnyResult = z.looseObject({});
type Wire = Record<string, unknown>;

interface Gate {
  open: () => void;
  wait: Promise<void>;
}

function gate(): Gate {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {open, wait};
}

describe('Tasks extension', () => {
  const handles: Array<{close(): Promise<void>}> = [];
  const clients: Client[] = [];
  let release: Gate;
  let seen: ToolContext | undefined;
  let aborted: boolean;

  async function connect(options: {declare: boolean; tasks?: boolean}): Promise<Client> {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    handles.push(
      serveStdio(
        () => {
          const server = new B2CDxMcpServer(
            {name: 'tasks-test', version: '1'},
            {capabilities: {tools: {}}, tasks: options.tasks ?? true},
          );
          server.addTool('import_tool', 'Test', {fail: z.boolean().optional()}, async (args, context) => {
            seen = context;
            context?.reportProgress?.('Validating');
            context?.continueAsTask?.('Job queued');
            context?.reportProgress?.('Job RUNNING (3s)');
            context?.signal?.addEventListener('abort', () => {
              aborted = true;
            });
            await release.wait;
            if (args.fail) throw new Error('Job failed');
            return {content: [{type: 'text', text: 'imported'}]};
          });
          server.addTool('quick_tool', 'Test', {}, async () => ({content: [{type: 'text', text: 'quick'}]}));
          return server;
        },
        {transport: serverTransport},
      ),
    );
    const client = new Client(
      {name: 'tasks-test', version: '1'},
      {
        versionNegotiation: {mode: {pin: '2026-07-28'}},
        capabilities: options.declare ? {extensions: {[TASKS_EXTENSION_ID]: {}}} : {},
      },
    );
    client.acceptResultType('tools/call', 'task');
    await client.connect(clientTransport);
    clients.push(client);
    return client;
  }

  const call = (client: Client, name: string, args: Wire = {}) =>
    client.request({method: 'tools/call', params: {name, arguments: args}}, AnyResult) as Promise<Wire>;
  const taskRequest = (client: Client, method: string, taskId: unknown) =>
    client.request({method, params: {taskId}}, AnyResult) as Promise<Wire>;

  async function settled(client: Client, taskId: unknown): Promise<Wire> {
    for (let i = 0; i < 100; i++) {
      // eslint-disable-next-line no-await-in-loop
      const task = await taskRequest(client, 'tasks/get', taskId);
      if (task.status !== 'working') return task;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    throw new Error('task did not settle');
  }

  beforeEach(() => {
    release = gate();
    seen = undefined;
    aborted = false;
  });

  afterEach(async () => {
    release.open();
    await Promise.all(clients.splice(0).map((client) => client.close()));
    await Promise.all(handles.splice(0).map((handle) => handle.close()));
  });

  it('advertises the extension only when enabled', async () => {
    const on = await connect({declare: true});
    expect(on.getServerCapabilities()?.extensions).to.have.property(TASKS_EXTENSION_ID);
    const off = await connect({declare: true, tasks: false});
    expect(off.getServerCapabilities()?.extensions ?? {}).to.not.have.property(TASKS_EXTENSION_ID);
    release.open();
    const result = await call(off, 'import_tool');
    expect(result.content).to.deep.equal([{type: 'text', text: 'imported'}]);
    expect(seen?.continueAsTask).to.equal(undefined);
  });

  it('answers with a task once the tool continues as one, then serves its status and result', async () => {
    const client = await connect({declare: true});
    const created = await call(client, 'import_tool');
    expect(created).to.include({resultType: 'task', status: 'working', ttlMs: TASK_TTL_MS});
    expect(created.pollIntervalMs).to.equal(TASK_POLL_INTERVAL_MS);
    expect(created.taskId).to.be.a('string').with.length.greaterThan(40);
    expect(created.createdAt).to.be.a('string');

    const working = await taskRequest(client, 'tasks/get', created.taskId);
    expect(working).to.include({status: 'working', statusMessage: 'Job RUNNING (3s)'});
    expect(working).to.not.have.property('result');

    release.open();
    const done = await settled(client, created.taskId);
    expect(done.status).to.equal('completed');
    expect(done.result).to.deep.include({content: [{type: 'text', text: 'imported'}]});
    expect(done.result).to.not.have.property('resultType');
  });

  it('reports a failing tool as a completed task with an error result', async () => {
    const client = await connect({declare: true});
    const created = await call(client, 'import_tool', {fail: true});
    release.open();
    const done = await settled(client, created.taskId);
    expect(done.status).to.equal('completed');
    expect(done.result).to.deep.include({content: [{type: 'text', text: 'Job failed'}], isError: true});
  });

  it('answers directly when the tool never continues as a task', async () => {
    const client = await connect({declare: true});
    const result = await call(client, 'quick_tool');
    expect(result).to.not.have.property('taskId');
    expect(result.content).to.deep.equal([{type: 'text', text: 'quick'}]);
  });

  it('cancels the work on tasks/cancel and acknowledges repeats', async () => {
    const client = await connect({declare: true});
    const created = await call(client, 'import_tool');
    expect(await taskRequest(client, 'tasks/cancel', created.taskId)).to.not.have.property('status');
    expect(aborted).to.equal(true);
    const task = await taskRequest(client, 'tasks/get', created.taskId);
    expect(task.status).to.equal('cancelled');
    release.open();
    await taskRequest(client, 'tasks/cancel', created.taskId);
    expect((await taskRequest(client, 'tasks/get', created.taskId)).status).to.equal('cancelled');
  });

  it('acknowledges tasks/update for a task that is not waiting on input', async () => {
    const client = await connect({declare: true});
    const created = await call(client, 'import_tool');
    const ack = await client.request(
      {method: 'tasks/update', params: {taskId: created.taskId, inputResponses: {stray: {action: 'accept'}}}},
      AnyResult,
    );
    expect(ack).to.not.have.property('status');
  });

  it('keeps a task while it works and for a TTL after it finishes', () => {
    const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    const tasks = new ToolTasks();
    const kept = (tasks as unknown as {tasks: Map<string, unknown>}).tasks;
    try {
      const abort = new AbortController();
      const record = tasks.create(abort);
      clock.tick(TASK_TTL_MS * 2);
      expect(kept.has(record.taskId), 'still working').to.equal(true);
      expect(abort.signal.aborted).to.equal(false);

      tasks.update(record, {status: 'completed', result: {content: []}});
      clock.tick(TASK_TTL_MS - 1);
      expect(kept.has(record.taskId), 'within the TTL after finishing').to.equal(true);
      clock.tick(1);
      expect(kept.has(record.taskId), 'after the TTL').to.equal(false);
    } finally {
      tasks.close();
      clock.restore();
    }
  });

  it('rejects unknown task ids', async () => {
    const client = await connect({declare: true});
    for (const method of ['tasks/get', 'tasks/cancel', 'tasks/update']) {
      // eslint-disable-next-line no-await-in-loop
      const error = await taskRequest(client, method, 'nope').catch((error_: unknown) => error_);
      expect(error, method).to.have.property('code', -32_602);
    }
  });

  it('waits for the result for clients that do not declare the extension', async () => {
    const client = await connect({declare: false});
    const pending = call(client, 'import_tool');
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(seen?.continueAsTask).to.equal(undefined);
    release.open();
    const result = await pending;
    expect(result).to.not.have.property('taskId');
    expect(result.content).to.deep.equal([{type: 'text', text: 'imported'}]);
  });

  it('refuses task methods from clients that do not declare the extension', async () => {
    const declaring = await connect({declare: true});
    const created = await call(declaring, 'import_tool');
    const other = await connect({declare: false});
    const error = await taskRequest(other, 'tasks/get', created.taskId).catch((error_: unknown) => error_);
    expect(error).to.have.property('code', -32_021);
  });
});
