/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {McpE2EClient} from './stdio-client.js';

interface PromptMessage {
  role: string;
  content: {type: string; text?: string; resource?: {uri: string; mimeType: string; text: string}};
}

describe('prompts over real stdio', function () {
  this.timeout(30_000);

  async function withClient(
    options: ConstructorParameters<typeof McpE2EClient>[0],
    run: (client: McpE2EClient) => Promise<void>,
  ) {
    const client = new McpE2EClient(options);
    await client.start();
    try {
      await run(client);
    } finally {
      await client.stop();
    }
  }

  it('advertises no prompts by default', async () => {
    await withClient({args: ['--tools', 'config_inspect']}, async (client) => {
      const capabilities = client.initializeResult?.capabilities as Record<string, unknown>;
      expect(capabilities).to.not.have.property('prompts');
      const response = await client.request('list', 'prompts/list');
      expect(response.error?.code).to.equal(-32_601);
    });
  });

  it('serves a selected prompt with the packaged skill embedded', async () => {
    await withClient({args: ['--tools', 'config_inspect'], env: {SFCC_PROMPTS: 'check-setup'}}, async (client) => {
      const capabilities = client.initializeResult?.capabilities as Record<string, unknown>;
      expect(capabilities).to.have.property('prompts');
      const {prompts} = (await client.call('prompts/list')) as {prompts: {name: string}[]};
      expect(prompts.map((prompt) => prompt.name)).to.deep.equal(['check-setup']);
      const {messages} = (await client.call('prompts/get', {
        name: 'check-setup',
        arguments: {goal: 'deploy code'},
      })) as {messages: PromptMessage[]};
      expect(messages[0].content.resource?.uri).to.equal('skill://mcp/b2c-mcp-config/SKILL.md');
      const skill = (await client.call('resources/read', {uri: 'skill://mcp/b2c-mcp-config/SKILL.md'})) as {
        contents: {text: string}[];
      };
      expect(messages[0].content.resource?.text).to.equal(skill.contents[0].text);
      expect(messages[1].content.text).to.include('to deploy code').and.include('config_inspect');
    });
  });

  it('does not serve a prompt whose tools are not enabled', async () => {
    await withClient({args: ['--tools', 'docs_search', '--prompts', 'check-setup']}, async (client) => {
      const capabilities = client.initializeResult?.capabilities as Record<string, unknown>;
      expect(capabilities).to.not.have.property('prompts');
    });
  });
});
