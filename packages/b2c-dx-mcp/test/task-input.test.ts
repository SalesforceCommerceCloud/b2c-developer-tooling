/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {Client} from '@modelcontextprotocol/client';
import {InMemoryTransport} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {z} from 'zod';
import {B2CDxMcpServer} from '../src/server.js';
import {TASKS_EXTENSION_ID} from '../src/tasks.js';
import {openBrowserForTool, SIGNED_IN_NOTE} from '../src/utils/browser-login.js';
import {askToApproveRequest} from '../src/utils/safety-approval.js';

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

describe('Tasks extension input requests', () => {
  const LOGIN_URL = 'https://account.example.com/dwsso/oauth2/authorize?client_id=test';
  let client: Client;
  let handle: {close(): Promise<void>};
  /** One entry per browser login the tool started, in order. */
  let logins: Array<{cancelled?: string; finish: (token: string) => void}>;
  let foregroundLogin: boolean;
  let loginsPerCall: number;
  let aborted: boolean;
  /** Keep the tool running after it continues as a task, until `hold` opens. */
  let holdAfterTask: boolean;
  /** Throw after the sign-ins, as a failing unzip would. */
  let failAfterLogin: boolean;
  let hold: Gate;
  let reachedTask: Gate;

  /** Like a deploy: optionally signs in first, continues as a task, then signs in `loginsPerCall` times. */
  async function signIn(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const login = {
        cancelled: undefined as string | undefined,
        finish: resolve,
      };
      logins.push(login);
      void openBrowserForTool(LOGIN_URL, {
        cancel(reason) {
          login.cancelled = reason;
          reject(new Error(reason));
        },
      });
    });
  }

  async function connect(): Promise<void> {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    handle = serveStdio(
      () => {
        const server = new B2CDxMcpServer(
          {name: 'task-input-test', version: '1'},
          {capabilities: {tools: {}}, tasks: true},
        );
        server.addTool('deploy_tool', 'Test', {}, async (_args, context) => {
          context?.signal?.addEventListener('abort', () => {
            aborted = true;
          });
          const tokens: string[] = [];
          if (foregroundLogin) tokens.push(await signIn());
          context?.continueAsTask?.('Uploading');
          for (let i = 0; i < loginsPerCall; i++) {
            // eslint-disable-next-line no-await-in-loop
            tokens.push(await signIn());
          }
          if (failAfterLogin) throw new Error('Unzip failed');
          context?.reportProgress?.('Unzipping');
          if (holdAfterTask) {
            reachedTask.open();
            await hold.wait;
          }
          return {content: [{type: 'text', text: `deployed with ${tokens.join(', ') || 'no sign-in'}`}]};
        });
        // Like a deploy to staging: continues as a task, then a request needs the user's approval.
        server.addTool('approve_tool', 'Test', {}, async (_args, context) => {
          context?.continueAsTask?.('Uploading');
          const approved = await askToApproveRequest({
            action: 'confirm',
            reason: 'PUT /x needs approval: abcd_stg is a staging instance',
            operation: {type: 'http', method: 'PUT', path: '/x', url: 'https://staging.example.com/x'},
            source: 'instance-default',
          });
          return {content: [{type: 'text', text: approved ? 'uploaded' : 'not uploaded'}]};
        });
        return server;
      },
      {transport: serverTransport},
    );
    client = new Client(
      {name: 'task-input-test', version: '1'},
      {
        versionNegotiation: {mode: {pin: '2026-07-28'}},
        capabilities: {elicitation: {form: {}, url: {}}, extensions: {[TASKS_EXTENSION_ID]: {}}},
      },
    );
    client.acceptResultType('tools/call', 'task');
    await client.connect(clientTransport);
  }

  const call = () =>
    client.request({method: 'tools/call', params: {name: 'deploy_tool', arguments: {}}}, AnyResult) as Promise<Wire>;
  const get = (taskId: unknown) => client.request({method: 'tasks/get', params: {taskId}}, AnyResult) as Promise<Wire>;
  const update = (taskId: unknown, inputResponses: Wire) =>
    client.request({method: 'tasks/update', params: {taskId, inputResponses}}, AnyResult);

  async function until(taskId: unknown, status: string): Promise<Wire> {
    for (let i = 0; i < 200; i++) {
      // eslint-disable-next-line no-await-in-loop
      const task = await get(taskId);
      if (task.status === status) return task;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    throw new Error(`task did not reach ${status}`);
  }

  beforeEach(async () => {
    logins = [];
    foregroundLogin = false;
    loginsPerCall = 1;
    aborted = false;
    holdAfterTask = false;
    failAfterLogin = false;
    hold = gate();
    reachedTask = gate();
    await connect();
  });

  afterEach(async () => {
    hold.open();
    for (const login of logins) login.finish('late');
    await client.close();
    await handle.close();
  });

  it('asks for a sign-in inside the task and continues once the client answers', async () => {
    const created = await call();
    const waiting = await until(created.taskId, 'input_required');
    const requests = waiting.inputRequests as Record<string, {method: string; params: {mode: string; url: string}}>;
    expect(Object.keys(requests)).to.deep.equal(['account_manager_login-1']);
    expect(requests['account_manager_login-1']).to.deep.include({method: 'elicitation/create'});
    expect(requests['account_manager_login-1'].params).to.include({mode: 'url', url: LOGIN_URL});

    await update(created.taskId, {'account_manager_login-1': {action: 'accept'}});
    expect((await get(created.taskId)).status).to.equal('working');
    logins[0].finish('user-token');
    const done = await until(created.taskId, 'completed');
    expect(done.result).to.deep.include({
      content: [
        {type: 'text', text: 'deployed with user-token'},
        {type: 'text', text: SIGNED_IN_NOTE},
      ],
    });
  });

  for (const [action, text] of [
    ['accept', 'uploaded'],
    ['decline', 'not uploaded'],
  ] as const) {
    it(`asks for safety approval inside the task (${action})`, async () => {
      const created = (await client.request(
        {method: 'tools/call', params: {name: 'approve_tool', arguments: {}}},
        AnyResult,
      )) as Wire;
      const waiting = await until(created.taskId, 'input_required');
      const requests = waiting.inputRequests as Record<string, {params: {message: string; mode?: string}}>;
      expect(Object.keys(requests)).to.deep.equal(['safety_approval-1']);
      expect(requests['safety_approval-1'].params.message).to.include('staging instance');

      await update(created.taskId, {'safety_approval-1': {action}});
      const done = await until(created.taskId, 'completed');
      expect(done.result).to.deep.include({content: [{type: 'text', text}]});
    });
  }

  it('reports a tool that throws after a sign-in in the task as an error result', async () => {
    failAfterLogin = true;
    const created = await call();
    await until(created.taskId, 'input_required');
    await update(created.taskId, {'account_manager_login-1': {action: 'accept'}});
    logins[0].finish('user-token');
    const done = await until(created.taskId, 'completed');
    expect(done.result).to.deep.include({isError: true});
    expect(JSON.stringify(done.result)).to.include('Unzip failed');
  });

  it('ignores answers to keys it is not waiting on', async () => {
    const created = await call();
    await until(created.taskId, 'input_required');
    await update(created.taskId, {account_manager_login: {action: 'accept'}, stray: {action: 'accept'}});
    expect((await get(created.taskId)).status).to.equal('input_required');
  });

  it('asks for each sign-in in turn under a new key', async () => {
    loginsPerCall = 2;
    const created = await call();
    await until(created.taskId, 'input_required');
    await update(created.taskId, {'account_manager_login-1': {action: 'accept'}});
    logins[0].finish('webdav-token');
    const second = await until(created.taskId, 'input_required');
    expect(Object.keys(second.inputRequests as Wire)).to.deep.equal(['account_manager_login-2']);
    // A repeated answer to the first key does not satisfy the second.
    await update(created.taskId, {'account_manager_login-1': {action: 'accept'}});
    expect((await get(created.taskId)).status).to.equal('input_required');
    await update(created.taskId, {'account_manager_login-2': {action: 'accept'}});
    logins[1].finish('api-token');
    const done = await until(created.taskId, 'completed');
    expect((done.result as {content: unknown[]}).content[0]).to.deep.equal({
      type: 'text',
      text: 'deployed with webdav-token, api-token',
    });
  });

  it('stops a pending sign-in when the task is cancelled', async () => {
    const created = await call();
    await until(created.taskId, 'input_required');
    await client.request({method: 'tasks/cancel', params: {taskId: created.taskId}}, AnyResult);
    expect((await get(created.taskId)).status).to.equal('cancelled');
    expect(aborted).to.equal(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(logins[0].cancelled).to.be.a('string');
  });

  it('continues as a task on the retry when the sign-in finished before the retry arrived', async () => {
    foregroundLogin = true;
    loginsPerCall = 0;
    holdAfterTask = true;
    client.setRequestHandler('elicitation/create', async () => {
      // The redirect lands first; the tool passes the point where it continues as a task before the retry.
      logins[0].finish('user-token');
      await reachedTask.wait;
      return {action: 'accept'};
    });
    const created = await call();
    expect(created).to.include({resultType: 'task', statusMessage: 'Unzipping'});
    hold.open();
    const done = await until(created.taskId, 'completed');
    expect((done.result as {content: unknown[]}).content[0]).to.deep.equal({
      type: 'text',
      text: 'deployed with user-token',
    });
  });

  it('asks for a later sign-in from a task started on the retry', async () => {
    foregroundLogin = true;
    client.setRequestHandler('elicitation/create', async () => {
      // The first sign-in lands, and the tool continues as a task and starts the next one, before the retry.
      logins[0].finish('webdav-token');
      while (logins.length < 2) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => {
          setTimeout(resolve, 2);
        });
      }
      return {action: 'accept'};
    });
    const created = await call();
    expect(created).to.include({resultType: 'task'});
    const waiting = await until(created.taskId, 'input_required');
    expect(Object.keys(waiting.inputRequests as Wire)).to.deep.equal(['account_manager_login-1']);
    await update(created.taskId, {'account_manager_login-1': {action: 'accept'}});
    logins[1].finish('api-token');
    const done = await until(created.taskId, 'completed');
    expect((done.result as {content: unknown[]}).content[0]).to.deep.equal({
      type: 'text',
      text: 'deployed with webdav-token, api-token',
    });
  });

  it('signs in on the call, then lets the resumed call continue as a task', async () => {
    foregroundLogin = true;
    loginsPerCall = 0;
    client.setRequestHandler('elicitation/create', async () => {
      setTimeout(() => logins[0].finish('user-token'), 5);
      return {action: 'accept'};
    });
    const created = await call();
    expect(created).to.include({resultType: 'task'});
    const done = await until(created.taskId, 'completed');
    expect((done.result as {content: unknown[]}).content[0]).to.deep.equal({
      type: 'text',
      text: 'deployed with user-token',
    });
  });
});
