/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {McpE2EClient} from './stdio-client.js';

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

  it('serves nothing for --prompts all while no prompt ships', async () => {
    await withClient({args: ['--tools', 'config_inspect'], env: {SFCC_PROMPTS: 'all'}}, async (client) => {
      const capabilities = client.initializeResult?.capabilities as Record<string, unknown>;
      expect(capabilities).to.not.have.property('prompts');
    });
  });
});
