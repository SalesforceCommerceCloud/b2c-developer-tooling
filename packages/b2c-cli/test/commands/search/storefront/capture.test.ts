/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import sinon from 'sinon';
import {ux} from '@oclif/core';
import type {
  CaptureStorefrontOptions,
  CaptureStorefrontResult,
  StorefrontCapture,
  StorefrontSearchResult,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import SearchStorefrontCapture from '../../../../src/commands/search/storefront/capture.js';
import {
  createIsolatedConfigHooks,
  createTestCommand,
  expectError,
  stubJsonEnabled,
} from '../../../helpers/test-setup.js';

const BASE = 'https://www.example.com';

function capture(results: StorefrontSearchResult[], sort?: string): StorefrontCapture {
  return {
    schemaVersion: 1,
    label: 'storefront',
    capturedAt: '2026-01-01T00:00:00.000Z',
    request: {source: 'storefront', baseUrl: BASE, searchPath: '/search', limit: 24, ...(sort && {sort})},
    results,
  };
}

const JAM: StorefrontSearchResult = {
  query: 'jam',
  url: `${BASE}/search?q=jam&sz=24`,
  status: 200,
  total: 12,
  hits: [{productId: 'jam-1'}] as StorefrontSearchResult['hits'],
  refinements: [],
};

describe('search storefront capture', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let cwd: string;
  let stdout: sinon.SinonStub;
  const savedPassword = process.env.SFCC_STOREFRONT_PASSWORD;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-storefront-'));
    cwd = process.cwd();
    process.chdir(tmp);
    fs.writeFileSync('queries.txt', 'jam\n# note\n\nnone\n');
    stdout = sinon.stub(ux, 'stdout');
    delete process.env.SFCC_STOREFRONT_PASSWORD;
  });

  afterEach(() => {
    sinon.restore();
    process.chdir(cwd);
    fs.rmSync(tmp, {recursive: true, force: true});
    hooks.afterEach();
    if (savedPassword === undefined) delete process.env.SFCC_STOREFRONT_PASSWORD;
    else process.env.SFCC_STOREFRONT_PASSWORD = savedPassword;
  });

  async function command(flags: Record<string, unknown>, result?: CaptureStorefrontResult) {
    const cmd: any = await createTestCommand(SearchStorefrontCapture, hooks.getConfig(), {
      'base-url': BASE,
      'queries-file': 'queries.txt',
      ...flags,
    });
    const calls: CaptureStorefrontOptions[] = [];
    cmd.operations = {
      loadPlaywright: () => ({launch: sinon.stub()}),
      async captureStorefront(options: CaptureStorefrontOptions) {
        calls.push(options);
        for (const {capture: c, order} of result?.captures ?? [])
          for (const r of c.results) options.onResult?.(order, r);
        return result;
      },
    };
    return {cmd, calls};
  }

  const printed = () => stdout.getCalls().map((c) => String(c.args[0]));

  it('writes one file per order and prints the same lines as the capture script', async () => {
    const none: StorefrontSearchResult = {...JAM, query: 'none', total: 0, hits: [], skipped: true};
    const {cmd, calls} = await command(
      {sorts: 'price-asc=price-low-to-high', output: 'sf.json', label: 'on'},
      {
        captures: [
          {capture: capture([JAM, {...JAM, query: 'none', total: 0, hits: []}])},
          {capture: capture([JAM, none], 'price-low-to-high'), order: {name: 'price-asc', sort: 'price-low-to-high'}},
        ],
      },
    );
    const result = await cmd.run();

    expect(calls[0]).to.deep.include({
      baseUrl: `${BASE}/`,
      queries: ['jam', 'none'],
      sorts: [{name: 'price-asc', sort: 'price-low-to-high'}],
      label: 'on',
      networkLog: false,
      selectors: {},
    });
    expect(calls[0].credentials).to.equal(undefined);
    expect(result.files).to.deep.equal([
      {file: 'sf.json', queries: 2, failed: 0},
      {file: 'sf-price-asc.json', queries: 2, failed: 0},
    ]);
    expect(JSON.parse(fs.readFileSync('sf-price-asc.json', 'utf8')).request.sort).to.equal('price-low-to-high');
    const lines = printed();
    expect(lines[0]).to.equal(
      `INFO: Capturing 2 storefront search page(s) on ${BASE}, plus 1 sort order(s) (price-low-to-high), 2 at a time...`,
    );
    expect(lines[1]).to.equal(`${'jam'.padEnd(48)} 200  total=12    hits=1   filters=0   top=jam-1`);
    expect(lines).to.include(
      `${'none [price-asc]'.padEnd(48)} 200  total=0     hits=0   filters=0   top=-  skipped: no results in the default order`,
    );
    expect(lines.slice(-2)).to.deep.equal(['Wrote sf.json', 'Wrote sf-price-asc.json']);
  });

  it('passes the login, the selector overrides and the sort sample', async () => {
    process.env.SFCC_STOREFRONT_PASSWORD = 'pw';
    fs.writeFileSync('sort.txt', 'JAM\n');
    const {cmd, calls} = await command(
      {
        'storefront-user': 'me',
        'tile-selector': '.tile',
        'sort-queries-file': 'sort.txt',
        sorts: 'top',
        concurrency: 1,
      },
      {captures: [{capture: capture([JAM])}, {capture: capture([JAM], 'top'), order: {name: 'top', sort: 'top'}}]},
    );
    await cmd.run();
    expect(calls[0]).to.deep.include({
      credentials: {username: 'me', password: 'pw'},
      selectors: {tile: '.tile'},
      sortQueries: ['JAM'],
    });
    expect(printed()[0]).to.include('(top) for 1 sample queries, 1 at a time...');
    expect(printed()).to.include('Wrote storefront-top.json (1 sample queries)');
  });

  it('writes the network log', async () => {
    const {cmd} = await command(
      {'network-log': 'net.json'},
      {
        captures: [{capture: capture([JAM])}],
        networkLog: {
          schemaVersion: 1,
          capturedAt: '',
          baseUrl: BASE,
          note: '',
          summary: {
            searchCalls: 1,
            queries: 1,
            requests: 3,
            scapiRequests: 1,
            cimulateRequests: 0,
            hosts: {a: {} as never, b: {} as never},
            firstPartyXhr: {},
            flagged: [],
          },
          queries: [],
        },
      },
    );
    const result = await cmd.run();
    expect(result.networkLog).to.equal('net.json');
    expect(fs.existsSync('net.json')).to.equal(true);
    expect(printed()).to.include('Wrote net.json: 3 browser requests, 1 to the Shopper API, 0 to Cimulate, 2 hosts');
  });

  it('fails when every search failed, after writing the file', async () => {
    const {cmd} = await command({}, {captures: [{capture: capture([{...JAM, error: 'HTTP 401', hits: []}])}]});
    await expectError(() => cmd.run(), 'Every storefront search failed.');
    expect(fs.existsSync('storefront.json')).to.equal(true);
  });

  it('rejects a login without a password, a query file without queries and bad sorts', async () => {
    await expectError(
      async () => (await command({'storefront-user': 'me'})).cmd.run(),
      'Set both SFCC_STOREFRONT_USER',
    );
    fs.writeFileSync('empty.txt', '# none\n');
    await expectError(
      async () => (await command({'queries-file': 'empty.txt'})).cmd.run(),
      'empty.txt has no queries.',
    );
    await expectError(async () => (await command({sorts: '=x'})).cmd.run(), '--sorts takes name=sortId pairs');
    await expectError(
      async () => (await command({'base-capture': 'x.json'})).cmd.run(),
      '--base-capture needs --sorts.',
    );
    await expectError(
      async () => (await command({'queries-file': 'missing.txt'})).cmd.run(),
      'Could not read missing.txt',
    );
  });

  it('prints no progress lines with --json', async () => {
    const {cmd} = await command({}, {captures: [{capture: capture([JAM])}]});
    stubJsonEnabled(cmd, true);
    const result = await cmd.run();
    expect(result.files).to.deep.equal([{file: 'storefront.json', queries: 1, failed: 0}]);
    expect(stdout.called).to.equal(false);
  });

  it('reports a missing Playwright', async () => {
    const {cmd} = await command({});
    cmd.operations.loadPlaywright = () => {
      throw new Error('Playwright is not installed in /x. Run there:');
    };
    await expectError(() => cmd.run(), 'Playwright is not installed');
  });
});
