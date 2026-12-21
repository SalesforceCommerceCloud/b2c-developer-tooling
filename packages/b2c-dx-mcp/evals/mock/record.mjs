/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Records real HTTP exchanges to model a mock scenario on.
 *
 *   node evals/mock/record.mjs <out.jsonl> <programs.mjs> [server args, e.g. --instance my-staging]
 *
 * `programs.mjs` default-exports an array of steps, run in order against the built server with
 * `SFCC_SAFETY_LEVEL=READ_ONLY`, so recording can't write:
 * - `{name, code, input?}`: a code-mode program, run through `scapi_execute`.
 * - `{name, tool, arguments?}`: any other tool call, e.g. `metrics_get` or `logs_search`, so the
 *   recording holds exactly the requests that tool sends.
 * The server loads the SCAPI toolset unless the server args include `--toolsets`. The output holds tenant data: keep it out of the repo, and copy only cleaned data into a
 * scenario.
 */
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';

const [outFile, programsFile, ...serverArgs] = process.argv.slice(2);
if (!outFile || !programsFile) {
  throw new Error('usage: node evals/mock/record.mjs <out.jsonl> <programs.mjs> [server args]');
}

const mockDir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.resolve(mockDir, '../../bin/run.js');
const {default: programs} = await import(pathToFileURL(path.resolve(programsFile)).href);

const client = new Client({name: 'b2c-eval-recorder', version: '0.0.0'});
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import',
      path.join(mockDir, 'preload.mjs'),
      entry,
      ...(serverArgs.includes('--toolsets') ? [] : ['--toolsets', 'SCAPI']),
      ...serverArgs,
    ],
    env: {
      ...process.env,
      EVAL_MOCK_RECORD: path.resolve(outFile),
      SFCC_SAFETY_LEVEL: 'READ_ONLY',
      SFCC_DISABLE_TELEMETRY: 'true',
    },
    stderr: 'inherit',
  }),
);

try {
  for (const program of programs) {
    const call = program.tool
      ? {name: program.tool, arguments: program.arguments ?? {}}
      : {name: 'scapi_execute', arguments: {skillRead: true, code: program.code, input: program.input}};
    // Steps run in order: each recording appends to the same file.
    // eslint-disable-next-line no-await-in-loop
    const result = await client.callTool(call, {timeout: 120_000});
    const text = result.content.map((c) => c.text ?? '').join('\n');
    console.log(`[${program.name}] ${result.isError ? 'error' : 'ok'}:\n${text}`);
  }
} finally {
  await client.close();
}
