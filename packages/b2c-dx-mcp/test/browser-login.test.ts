/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {Client} from '@modelcontextprotocol/client';
import {InMemoryTransport, type ElicitResult} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {B2CDxMcpServer} from '../src/server.js';
import {openBrowserForTool, SIGNED_IN_NOTE} from '../src/utils/browser-login.js';
import {askToApproveRequest} from '../src/utils/safety-approval.js';
import {ToolInteractions} from '../src/utils/tool-interactions.js';

const LOGIN_URL = 'https://account.example.com/dwsso/oauth2/authorize?client_id=test';
const API_LOGIN_URL = 'https://account.example.com/dwsso/oauth2/authorize?client_id=api';

/**
 * Registers a tool that, like a WebDAV call without a session, starts a browser
 * login and waits for the redirect before answering.
 */
function addLoginTool(server: B2CDxMcpServer) {
  const tool = {calls: 0, cancelled: undefined as string | undefined, redirect(_token: string) {}};
  const signIn = (url: string) =>
    new Promise<string>((resolve, reject) => {
      tool.redirect = resolve;
      void openBrowserForTool(url, {
        cancel(reason) {
          tool.cancelled = reason;
          reject(new Error(reason));
        },
      });
    });
  server.addTool('webdav_list', 'Test', {}, async () => {
    tool.calls++;
    const token = await signIn(LOGIN_URL);
    return {content: [{type: 'text', text: `listed with ${token}`}]};
  });
  // Like a deploy that reloads: WebDAV signs in, then the API client signs in separately.
  server.addTool('deploy_reload', 'Test', {}, async () => {
    tool.calls++;
    const tokens = [await signIn(LOGIN_URL), await signIn(API_LOGIN_URL)];
    return {content: [{type: 'text', text: `deployed with ${tokens.join(', ')}`}]};
  });
  return tool;
}

for (const mode of ['legacy', '2026-07-28'] as const) {
  describe(`Browser login URL elicitation (${mode})`, () => {
    let client: Client;
    let handle: {close(): Promise<void>};

    // Serve like the stdio command does, so the connection negotiates either era.
    async function connect(capabilities: Record<string, unknown>) {
      const tool = {current: undefined as ReturnType<typeof addLoginTool> | undefined};
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      handle = serveStdio(
        () => {
          const server = new B2CDxMcpServer({name: 'login-test', version: '1'}, {capabilities: {tools: {}}});
          tool.current = addLoginTool(server);
          return server;
        },
        {transport: serverTransport},
      );
      client = new Client(
        {name: 'login-test', version: '1'},
        {versionNegotiation: mode === 'legacy' ? {mode: 'legacy'} : {mode: {pin: mode}}, capabilities},
      );
      await client.connect(clientTransport);
      return {
        get calls() {
          return tool.current!.calls;
        },
        get cancelled() {
          return tool.current!.cancelled;
        },
        redirect: (token: string) => tool.current!.redirect(token),
      };
    }

    afterEach(async () => {
      await client.close();
      await handle.close();
    });

    it('asks the client to open the login URL and finishes the original call', async () => {
      const tool = await connect({elicitation: {url: {}}});
      const prompts: Array<{message: string; mode?: string; url?: string}> = [];
      client.setRequestHandler('elicitation/create', async (request): Promise<ElicitResult> => {
        prompts.push(request.params as {message: string; mode?: string; url?: string});
        // The user opens the URL and signs in; the redirect reaches the server's loopback.
        setTimeout(() => tool.redirect('user-token'), 10);
        return {action: 'accept'};
      });

      const result = await client.callTool({name: 'webdav_list', arguments: {}});

      expect(result.content).to.deep.equal([
        {type: 'text', text: 'listed with user-token'},
        {type: 'text', text: SIGNED_IN_NOTE},
      ]);
      expect(prompts).to.have.length(1);
      expect(prompts[0].mode).to.equal('url');
      expect(prompts[0].url).to.equal(LOGIN_URL);
      expect(prompts[0].message).to.include('Account Manager');
      expect(tool.calls).to.equal(1);
    });

    it('asks several questions in one call: two approvals, then a login', async () => {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      let redirect!: (token: string) => void;
      handle = serveStdio(
        () => {
          const server = new B2CDxMcpServer({name: 'approval-test', version: '1'}, {capabilities: {tools: {}}});
          server.addTool('write_twice', 'Test', {}, async () => {
            const evaluation = (path: string, rule: object) => ({
              action: 'confirm' as const,
              reason: `PUT ${path} needs approval`,
              operation: {type: 'http' as const, method: 'PUT', path, url: `https://staging.example.com${path}`},
              rule: {action: 'confirm' as const, ...rule},
            });
            const first = await askToApproveRequest(evaluation('/a', {path: '/a'}));
            const second = await askToApproveRequest(evaluation('/b', {path: '/b'}));
            const token = await new Promise<string>((resolve, reject) => {
              redirect = resolve;
              void openBrowserForTool(LOGIN_URL, {cancel: (reason) => reject(new Error(reason))});
            });
            return {content: [{type: 'text', text: `${first} ${second} ${token}`}]};
          });
          return server;
        },
        {transport: serverTransport},
      );
      client = new Client(
        {name: 'approval-test', version: '1'},
        {
          versionNegotiation: mode === 'legacy' ? {mode: 'legacy'} : {mode: {pin: mode}},
          capabilities: {elicitation: {form: {}, url: {}}},
        },
      );
      await client.connect(clientTransport);
      const prompts: Array<{message: string; mode?: string}> = [];
      client.setRequestHandler('elicitation/create', async (request): Promise<ElicitResult> => {
        const params = request.params as {message: string; mode?: string};
        prompts.push(params);
        if (params.mode === 'url') {
          setTimeout(() => redirect('user-token'), 10);
          return {action: 'accept'};
        }
        return {action: params.message.includes('/b') ? 'decline' : 'accept'};
      });

      const result = await client.callTool({name: 'write_twice', arguments: {}});

      expect(result.content).to.deep.equal([
        {type: 'text', text: 'true false user-token'},
        {type: 'text', text: SIGNED_IN_NOTE},
      ]);
      expect(prompts.map((prompt) => prompt.mode ?? 'form')).to.deep.equal(['form', 'form', 'url']);
      expect(prompts[0].message).to.include('PUT /a');
      expect(prompts[0].message).to.include('staging.example.com');
    });

    it('asks for each login a call starts, one after another', async () => {
      const tool = await connect({elicitation: {url: {}}});
      const urls: string[] = [];
      client.setRequestHandler('elicitation/create', async (request): Promise<ElicitResult> => {
        const {url} = request.params as {url: string};
        urls.push(url);
        setTimeout(() => tool.redirect(url === LOGIN_URL ? 'webdav-token' : 'api-token'), 10);
        return {action: 'accept'};
      });

      const result = await client.callTool({name: 'deploy_reload', arguments: {}});

      expect(urls).to.deep.equal([LOGIN_URL, API_LOGIN_URL]);
      expect(result.content).to.deep.equal([
        {type: 'text', text: 'deployed with webdav-token, api-token'},
        {type: 'text', text: SIGNED_IN_NOTE},
      ]);
      expect(tool.calls).to.equal(1);
    });

    it('cancels the login when the user declines', async () => {
      const tool = await connect({elicitation: {url: {}}});
      client.setRequestHandler('elicitation/create', async () => ({action: 'decline'}));

      const result = await client.callTool({name: 'webdav_list', arguments: {}});

      expect(result.isError).to.equal(true);
      expect(JSON.stringify(result.content)).to.include('Account Manager login declined.');
      expect(tool.cancelled).to.equal('Account Manager login declined.');
      expect(tool.calls).to.equal(1);
    });
  });
}

describe('ToolInteractions', () => {
  it('passes through results of calls that never ask anything', async () => {
    const interactions = new ToolInteractions();
    const result = await interactions.run({form: true, url: true}, async () => ({
      content: [{type: 'text', text: 'ok'}],
    }));
    expect(result).to.deep.equal({content: [{type: 'text', text: 'ok'}]});
  });

  it('rejects unknown continuations without running anything', async () => {
    const interactions = new ToolInteractions();
    expect(interactions.isContinuation('interaction.unknown')).to.equal(true);
    expect(interactions.isContinuation('scapi-state')).to.equal(false);
    const result = await interactions.resume('interaction.unknown');
    expect(result.isError).to.equal(true);
  });
});
