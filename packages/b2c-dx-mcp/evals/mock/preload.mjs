/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Loaded into the MCP server with `node --import` by launch.mjs.
 *
 * - `EVAL_MOCK_RECORD=<file>`: pass requests through and append each exchange to the file as
 *   JSON lines (authorization headers and token bodies removed). Used to model scenarios on real
 *   responses; recordings contain tenant data, so keep them out of the repo.
 * - `EVAL_MOCK_SCENARIO=<name>`: answer every request from the scenario under `scenarios/`.
 *
 * Both replace `globalThis.fetch`, which the SDK uses for every request without a custom TLS
 * dispatcher (mock configurations never set one).
 */
import {appendFileSync} from 'node:fs';

const realFetch = globalThis.fetch;
const recordFile = process.env.EVAL_MOCK_RECORD;
const scenarioName = process.env.EVAL_MOCK_SCENARIO;

const SECRET_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-dw-client-id']);

function headerObject(headers) {
  const out = {};
  for (const [key, value] of headers) out[key] = SECRET_HEADERS.has(key) ? '[removed]' : value;
  return out;
}

function parseBody(text) {
  if (!text) return;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function record(input, init) {
  const request = new Request(input, init);
  const requestText = request.body ? await request.clone().text() : '';
  const response = await realFetch(request);
  const responseText = await response.clone().text();
  const isToken = /\/oauth2\/access_token|\/oauth2\/token/.test(request.url);
  appendFileSync(
    recordFile,
    `${JSON.stringify({
      method: request.method,
      url: request.url,
      requestHeaders: headerObject(request.headers),
      requestBody: isToken ? '[removed]' : parseBody(requestText),
      status: response.status,
      responseHeaders: headerObject(response.headers),
      responseBody: isToken ? '[removed]' : parseBody(responseText),
    })}\n`,
  );
  return response;
}

if (recordFile) {
  globalThis.fetch = record;
} else if (scenarioName) {
  const {createMockFetch} = await import('./mock-fetch.mjs');
  globalThis.fetch = await createMockFetch(scenarioName);
}
