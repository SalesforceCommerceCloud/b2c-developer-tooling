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
import SearchStorefrontRun, {StorefrontRunStop} from '../../../../src/commands/search/storefront/run.js';
import {createIsolatedConfigHooks, createTestCommand} from '../../../helpers/test-setup.js';

const ENV = [
  'SFCC_STOREFRONT_USER',
  'SFCC_STOREFRONT_PASSWORD',
  'SFCC_TENANT_ID',
  'SFCC_SHORTCODE',
  'SFCC_SITE_ID',
  'SFCC_SLAS_CLIENT_ID',
  'SFCC_SLAS_CLIENT_SECRET',
  'SFCC_USERNAME',
  'SFCC_PASSWORD',
];

const argValue = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};

/** A storefront page for each query: two tiles, a filter, and the sort menu of the phase. */
const page = (query: string, sortingOptionLabels: Record<string, string>) => ({
  query,
  total: 2,
  hits: [{productId: 'p1'}, {productId: 'p2'}],
  refinements: [{attributeId: 'color'}],
  sortingOptions: Object.keys(sortingOptionLabels),
  sortingOptionLabels,
});

describe('search storefront run', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let cwd: string;
  let savedEnv: Record<string, string | undefined>;
  let stdout: sinon.SinonStub;
  const printed = () => stdout.getCalls().map((c) => c.args[0] as string);
  const steps = () =>
    printed()
      .filter((l) => l.startsWith('\n== '))
      .map((l) => l.slice(4).split('.')[0]);

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sf-run-cmd-'));
    cwd = process.cwd();
    process.chdir(tmp);
    savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    for (const k of ENV) delete process.env[k];
    stdout = sinon.stub(ux, 'stdout');
    sinon.stub(ux, 'stderr');
  });

  afterEach(() => {
    sinon.restore();
    process.chdir(cwd);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmp, {recursive: true, force: true});
    hooks.afterEach();
  });

  /** The run with every operation replaced. Returns the step commands it ran. */
  async function runCommand(flags: Record<string, unknown>, options: {serving?: string[]} = {}) {
    const calls: Array<{argv: string[]; id: string}> = [];
    const apiRequests: any[] = [];
    let status = 0;
    const cmd: any = await createTestCommand(SearchStorefrontRun, hooks.getConfig(), flags);
    cmd.operations = {
      ...cmd.operations,
      isInteractive: () => false,
      loadPlaywright: () => ({}),
      async sleep() {},
      createPrompt: () => ({
        ask: async () => '',
        close() {},
      }),
      getGuestToken: async () => ({access_token: 'token'}),
      async checkSearchModes() {
        const state = options.serving?.[status++] ?? 'serving';
        return {agenticCommerceSearch: state, siteDefault: 'semantic', warnings: [], probes: [{status: 200}]};
      },
      async captureProductSearch(_client: unknown, request: any) {
        apiRequests.push(request);
        return {
          request: {},
          results: request.queries.map((query: string) => page(query, {'best-match': 'Best Matches'})),
        };
      },
      async runCommand(id: string, argv: string[]) {
        calls.push({id, argv});
        if (id !== 'search:storefront:capture') return {};
        const output = argValue(argv, '--output')!;
        const queries = fs.readFileSync(argValue(argv, '--queries-file')!, 'utf8').split('\n').filter(Boolean);
        // ACS on: the ACS sort menu; ACS off: the native one.
        const menu = output.includes('acs-off')
          ? {PriceLowtoHigh: 'Price Low To High'}
          : {'best-match': 'Best Matches', 'price-asc': 'Price (low to high)'};
        fs.writeFileSync(output, JSON.stringify({results: queries.map((q) => page(q, menu))}));
        for (const s of (argValue(argv, '--sorts') ?? '').split(',').filter(Boolean))
          fs.writeFileSync(
            output.replace('.json', `-${s.split('=')[0]}.json`),
            JSON.stringify({results: queries.map((q) => page(q, menu))}),
          );
        return {};
      },
    };
    await cmd.run();
    return {calls, apiRequests};
  }

  const storefrontOnly = {
    'base-url': 'https://shop.example.com/x',
    query: ['jam', 'gift for a cook', 'warm hiking jacket'],
    'storefront-only': true,
    yes: true,
  };

  it('runs one storefront-only phase in the steps of the script', async () => {
    const {calls} = await runCommand({...storefrontOnly, phase: 'on'});
    expect(steps()).not.to.include('7e');
    expect(steps()).to.deep.equal(['1', '2', '3', '4', '5', '5b', '7', '7a', '7b', '8']);
    expect(calls.map((c) => [c.id, argValue(c.argv, '--output')])).to.deep.equal([
      ['search:storefront:capture', 'probe-acs-on.json'],
      ['search:storefront:capture', 'storefront-acs-on.json'],
      ['search:storefront:capture', 'storefront-acs-on.json'],
      ['search:storefront:report', 'storefront-acs-report.html'],
    ]);
    const [probe, pass, sorts, report] = calls.map((c) => c.argv);
    expect(probe.slice(0, 4)).to.deep.equal(['--base-url', 'https://shop.example.com', '--limit', '24']);
    expect(pass).to.include('--skip-third-party');
    expect(argValue(sorts, '--sorts')).to.equal('sort-best-match=best-match,sort-price-asc=price-asc');
    expect(argValue(sorts, '--base-capture')).to.equal('storefront-acs-on.json');
    expect(report).to.include('--no-api');
    expect(report).to.include('--api-suffix=-24');
    expect(fs.readFileSync('storefront-queries.txt', 'utf8')).to.equal('jam\ngift for a cook\nwarm hiking jacket\n');
    expect(JSON.parse(fs.readFileSync('sort-plan.json', 'utf8')).on.queries).to.deep.equal([
      'gift for a cook',
      'warm hiking jacket',
    ]);
    expect(printed().join('\n')).to.include('Phase 1 done. Next: turn Agentic Commerce Search off in');
  });

  it('runs both phases with the API, waiting for each ACS switch', async () => {
    const {calls, apiRequests} = await runCommand(
      {
        ...storefrontOnly,
        'storefront-only': false,
        'tenant-id': 'abcd_prd',
        'short-code': 'sc',
        'site-id': 'Site',
        'slas-client-id': 'client',
        'slas-client-type': 'public',
      },
      // phase on check, the wait for off, phase off check, the wait for on
      {serving: ['serving', 'serving', 'not-serving', 'not-serving', 'serving']},
    );
    expect(steps()).to.deep.equal([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7e',
      '7f',
      '6b',
      '5b',
      '7',
      '7a',
      '7b',
      '7c',
      '8',
      '3a',
      '3',
      '4',
      '5',
      '7e',
      '5b',
      '7',
      '7a',
      '7b',
      '8',
      '9',
    ]);
    expect(fs.existsSync('scapi-semantic-24.json')).to.equal(true);
    expect(fs.existsSync('scapi-lexical-24.json')).to.equal(true);
    expect(fs.existsSync('scapi-semantic-24-sort-best-match.json')).to.equal(true);
    expect(apiRequests.map((r) => [r.searchMode, r.label]).slice(0, 2)).to.have.deep.members([
      ['semantic', 'SCAPI · ACS'],
      ['lexical', 'SCAPI · Native'],
    ]);
    expect(apiRequests[0]).to.include({organizationId: 'f_ecom_abcd_prd', siteId: 'Site', shortCode: 'sc'});
    const off = calls.find(
      (c) => argValue(c.argv, '--output') === 'storefront-acs-off.json' && c.argv.includes('--sorts'),
    );
    expect(argValue(off!.argv, '--sorts')).to.equal('native-price-asc=PriceLowtoHigh');
    expect(calls.filter((c) => c.id === 'search:storefront:report')).to.have.length(2);
    expect(fs.existsSync('dw.json')).to.equal(false);
    const text = printed().join('\n');
    expect(text).to.include('Agentic Commerce Search is serving again.');
    expect(text).to.include('Report: storefront-acs-report.html');
    // Without the server log and without page parameters, the matched captures are skipped.
    expect(text).to.include('No storefront search parameters found; skipped.');
  });

  it('stops when ACS is not serving for phase on', async () => {
    const error = await runCommand(
      {
        ...storefrontOnly,
        'storefront-only': false,
        phase: 'on',
        'tenant-id': 'abcd_prd',
        'short-code': 'sc',
        'site-id': 'Site',
        'slas-client-id': 'client',
        'slas-client-type': 'public',
      },
      {serving: ['not-serving']},
    ).catch((error_: unknown) => error_);
    expect(error).to.be.instanceOf(StorefrontRunStop);
    expect((error as Error).message).to.match(/^ACS is not serving this site/);
  });

  it('passes the storefront login to the capture, and wants both its parts', async () => {
    process.env.SFCC_STOREFRONT_PASSWORD = 'set-in-the-environment';
    const {calls} = await runCommand({...storefrontOnly, phase: 'on', 'storefront-user': 'shopper'});
    expect(
      calls.every((c) => c.id !== 'search:storefront:capture' || argValue(c.argv, '--storefront-user') === 'shopper'),
    ).to.equal(true);
    expect(calls.flatMap((c) => c.argv).join(' ')).not.to.include('set-in-the-environment');
    delete process.env.SFCC_STOREFRONT_PASSWORD;
    const error = await runCommand({...storefrontOnly, 'storefront-user': 'shopper'}).catch(
      (error_: unknown) => error_,
    );
    expect((error as StorefrontRunStop).exitCode).to.equal(2);
    expect((error as Error).message).to.match(/^SFCC_STOREFRONT_PASSWORD is not set\. Set both SFCC_STOREFRONT_USER/);
  });

  it('stops on a login variable that is set but empty', async () => {
    process.env.SFCC_STOREFRONT_PASSWORD = '  ';
    process.env.SFCC_SLAS_CLIENT_SECRET = '';
    try {
      const error = await runCommand({...storefrontOnly, 'storefront-user': 'shopper'}).catch(
        (error_: unknown) => error_,
      );
      expect((error as StorefrontRunStop).exitCode).to.equal(2);
      expect((error as Error).message).to.match(
        /^SFCC_STOREFRONT_PASSWORD, SFCC_SLAS_CLIENT_SECRET are set but empty \(was Enter pressed/,
      );
    } finally {
      delete process.env.SFCC_STOREFRONT_PASSWORD;
      delete process.env.SFCC_SLAS_CLIENT_SECRET;
    }
  });

  it('runs storefront only when no SCAPI settings are configured', async () => {
    const {calls} = await runCommand({...storefrontOnly, 'storefront-only': false, phase: 'on'});
    expect(calls.find((c) => c.id === 'search:storefront:report')!.argv).to.include('--no-api');
    expect(printed().join('\n')).to.include('Storefront only: ACS on and off');
  });

  it('wants the SLAS client secret in the shell for a private client', async () => {
    const scapi = {
      ...storefrontOnly,
      'storefront-only': false,
      'tenant-id': 'abcd_prd',
      'short-code': 'sc',
      'site-id': 'Site',
      'slas-client-id': 'client',
    };
    let error = await runCommand(scapi).catch((error_: unknown) => error_);
    expect((error as Error).message).to.equal(
      'Set SFCC_SLAS_CLIENT_SECRET for a private SLAS client, or pass --slas-client-type public.',
    );
    error = await runCommand({...scapi, 'slas-client-type': 'private'}).catch((error_: unknown) => error_);
    expect((error as StorefrontRunStop).exitCode).to.equal(2);
    expect((error as Error).message).to.match(/^The SLAS client is private: set SFCC_SLAS_CLIENT_SECRET in your shell/);
  });

  it('names the SCAPI settings that are missing', async () => {
    const error = await runCommand({
      ...storefrontOnly,
      'storefront-only': false,
      'tenant-id': 'abcd_prd',
      'site-id': 'Site',
    }).catch((error_: unknown) => error_);
    expect((error as StorefrontRunStop).exitCode).to.equal(2);
    expect((error as Error).message).to.match(/^Missing --short-code, --slas-client-id\./);
  });

  it('needs the configured instance to read the server log', async () => {
    const error = await runCommand({...storefrontOnly, 'server-log': true}).catch((error_: unknown) => error_);
    expect((error as StorefrontRunStop).exitCode).to.equal(2);
    expect((error as Error).message).to.match(/^--server-log needs the instance/);
  });

  it('reads the server log with the WebDAV access key from the shell', async () => {
    const error = await runCommand({...storefrontOnly, 'server-log': true, server: 'dev.example.com'}).catch(
      (error_: unknown) => error_,
    );
    expect((error as StorefrontRunStop).exitCode).to.equal(2);
    expect((error as Error).message).to.match(/^--server-log: set SFCC_USERNAME and SFCC_PASSWORD/);
  });

  it('wants the queries inline or in a file, not both', async () => {
    const error = await runCommand({...storefrontOnly, 'queries-file': 'q.txt'}).catch((error_: unknown) => error_);
    expect((error as Error).message).to.equal('Give the queries inline (--query) or in --queries-file, not both.');
  });
});
