/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {McpE2EClient} from './stdio-client.js';

const TASKS = 'io.modelcontextprotocol/tasks';

describe('tasks extension over real stdio', function () {
  this.timeout(30_000);

  async function extensions(env?: Record<string, string>): Promise<Record<string, unknown>> {
    const client = new McpE2EClient({args: ['--tools', 'config_inspect'], env});
    await client.start();
    try {
      const capabilities = client.initializeResult?.capabilities as {extensions?: Record<string, unknown>};
      return capabilities.extensions ?? {};
    } finally {
      await client.stop();
    }
  }

  it('advertises tasks by default', async () => {
    expect(await extensions()).to.have.property(TASKS);
  });

  it('does not advertise tasks with SFCC_DISABLE_TASKS', async () => {
    expect(await extensions({SFCC_DISABLE_TASKS: 'true'})).to.not.have.property(TASKS);
  });
});
