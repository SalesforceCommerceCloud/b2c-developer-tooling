/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {Client} from '@modelcontextprotocol/client';
import {InMemoryTransport} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {B2CDxMcpServer} from '../src/server.js';
import type {ToolContext} from '../src/utils/types.js';

for (const mode of ['legacy', '2026-07-28'] as const) {
  describe(`Tool progress notifications (${mode})`, () => {
    let client: Client;
    let handle: {close(): Promise<void>};
    let seen: ToolContext | undefined;

    beforeEach(async () => {
      seen = undefined;
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      handle = serveStdio(
        () => {
          const server = new B2CDxMcpServer({name: 'progress-test', version: '1'}, {capabilities: {tools: {}}});
          server.addTool('slow_tool', 'Test', {}, async (_args, context) => {
            seen = context;
            context?.reportProgress?.('Archiving');
            context?.reportProgress?.('Uploading');
            return {content: [{type: 'text', text: 'done'}]};
          });
          return server;
        },
        {transport: serverTransport},
      );
      client = new Client(
        {name: 'progress-test', version: '1'},
        {versionNegotiation: mode === 'legacy' ? {mode: 'legacy'} : {mode: {pin: mode}}},
      );
      await client.connect(clientTransport);
    });

    afterEach(async () => {
      await client.close();
      await handle.close();
    });

    it('sends increasing progress with each message when the client asks for it', async () => {
      const updates: Array<{message?: string; progress: number}> = [];
      await client.callTool(
        {name: 'slow_tool', arguments: {}},
        {onprogress: ({message, progress}) => updates.push({message, progress})},
      );
      expect(updates).to.deep.equal([
        {message: 'Archiving', progress: 1},
        {message: 'Uploading', progress: 2},
      ]);
      expect(seen?.signal).to.be.instanceOf(AbortSignal);
    });

    it('gives tools no reporter when the client did not send a progress token', async () => {
      await client.callTool({name: 'slow_tool', arguments: {}});
      expect(seen).to.not.equal(undefined);
      expect(seen?.reportProgress).to.equal(undefined);
    });
  });
}
