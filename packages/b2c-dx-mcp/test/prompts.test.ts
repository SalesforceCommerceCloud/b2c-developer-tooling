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
import {PROMPTS, registerPrompts, type PromptRegistration} from '../src/prompts/index.js';
import type {McpPrompt} from '../src/utils/types.js';

const SKILL = 'skill://mcp/example/SKILL.md';

const samplePrompt: McpPrompt = {
  name: 'sample',
  title: 'Sample',
  description: 'A sample workflow.',
  arguments: {target: z.string().optional().describe('What to work on.')},
  tools: ['sample_tool'],
  skill: SKILL,
  instructions: ({target}) => `Do the sample workflow${target ? ` for ${target}` : ''}.`,
};

const plainPrompt: McpPrompt = {
  name: 'plain',
  title: 'Plain',
  description: 'No arguments or skill.',
  tools: [],
  instructions: () => 'Do the plain workflow.',
};

for (const mode of ['legacy', '2026-07-28'] as const) {
  describe(`MCP prompts (${mode})`, () => {
    let client: Client | undefined;
    let handle: undefined | {close(): Promise<void>};

    async function connect(registration: Partial<PromptRegistration>, prompts = [samplePrompt, plainPrompt]) {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      let registered: string[] = [];
      handle = serveStdio(
        () => {
          const server = new B2CDxMcpServer({name: 'prompts-test', version: '1'}, {capabilities: {tools: {}}});
          registered = registerPrompts(
            server,
            {
              toolNames: new Set(['sample_tool']),
              readSkill(uri) {
                if (uri !== SKILL) throw new Error('not served');
                return '# Example skill\n';
              },
              ...registration,
            },
            prompts,
          );
          return server;
        },
        {transport: serverTransport},
      );
      client = new Client(
        {name: 'prompts-test', version: '1'},
        {versionNegotiation: mode === 'legacy' ? {mode: 'legacy'} : {mode: {pin: mode}}},
      );
      await client.connect(clientTransport);
      return registered;
    }

    afterEach(async () => {
      await client?.close();
      await handle?.close();
      client = undefined;
      handle = undefined;
    });

    it('serves no prompts and no prompts capability unless prompts are selected', async () => {
      expect(await connect({})).to.deep.equal([]);
      expect(client!.getServerCapabilities()?.prompts).to.equal(undefined);
    });

    it('lists only selected prompts with their string arguments', async () => {
      expect(await connect({enabled: ['sample']})).to.deep.equal(['sample']);
      expect(client!.getServerCapabilities()?.prompts).to.not.equal(undefined);
      const {prompts} = await client!.listPrompts();
      expect(prompts.map(({name}) => name)).to.deep.equal(['sample']);
      expect(prompts[0]).to.include({title: 'Sample', description: 'A sample workflow.'});
      expect(prompts[0].arguments).to.deep.equal([{name: 'target', description: 'What to work on.', required: false}]);
    });

    it('embeds the skill ahead of instructions built from the arguments', async () => {
      await connect({enabled: ['all']});
      const result = await client!.getPrompt({name: 'sample', arguments: {target: 'checkout'}});
      expect(result.messages).to.deep.equal([
        {
          role: 'user',
          content: {type: 'resource', resource: {uri: SKILL, mimeType: 'text/markdown', text: '# Example skill\n'}},
        },
        {role: 'user', content: {type: 'text', text: 'Do the sample workflow for checkout.'}},
      ]);
      const plain = await client!.getPrompt({name: 'plain'});
      expect(plain.messages).to.deep.equal([{role: 'user', content: {type: 'text', text: 'Do the plain workflow.'}}]);
    });

    it('skips selected prompts whose tools or skill are unavailable, and unknown names', async () => {
      const registered = await connect({enabled: ['sample', 'plain', 'missing'], toolNames: new Set()});
      expect(registered).to.deep.equal(['plain']);
      await client?.close();
      await handle?.close();
      const unreadable = await connect({
        enabled: ['sample'],
        readSkill() {
          throw new Error('not served');
        },
      });
      expect(unreadable).to.deep.equal([]);
    });
  });
}

describe('bundled prompts', () => {
  it('have unique lowercase hyphenated names, string arguments, and an instruction', () => {
    const names = PROMPTS.map((prompt) => prompt.name);
    expect(new Set(names).size).to.equal(names.length);
    for (const prompt of PROMPTS) {
      expect(prompt.name).to.match(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
      expect(prompt.description.length, prompt.name).to.be.within(1, 160);
      // MCP sends prompt arguments as strings; every argument must accept one.
      const argNames = Object.keys(prompt.arguments ?? {});
      const parsed = z
        .object(prompt.arguments ?? {})
        .safeParse(Object.fromEntries(argNames.map((name) => [name, 'text'])));
      expect(parsed.success, prompt.name).to.equal(true);
      expect(prompt.instructions({})).to.be.a('string').and.not.empty;
      if (prompt.skill) expect(prompt.skill).to.match(/^skill:\/\/[^/]+\/[^/]+\/SKILL\.md$/);
    }
  });
});
