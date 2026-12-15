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
import SearchStorefrontApiSorts from '../../../../src/commands/search/storefront/api-sorts.js';
import SearchStorefrontAvailability from '../../../../src/commands/search/storefront/availability.js';
import SearchStorefrontLogSummary from '../../../../src/commands/search/storefront/log/summary.js';
import SearchStorefrontMatched from '../../../../src/commands/search/storefront/matched.js';
import SearchStorefrontMerge from '../../../../src/commands/search/storefront/merge.js';
import SearchStorefrontNotes from '../../../../src/commands/search/storefront/notes.js';
import SearchStorefrontSorts from '../../../../src/commands/search/storefront/sorts.js';
import {
  createIsolatedConfigHooks,
  createTestCommand,
  expectError,
  stubJsonEnabled,
} from '../../../helpers/test-setup.js';

const menu = (ids: Record<string, string>) => ({
  results: [{query: 'jam', sortingOptions: Object.keys(ids), sortingOptionLabels: ids}],
});

/** Replaces the guest token and the capture of a Shopper Search step command. */
function fakeApi(cmd: any, total = 4) {
  const requests: any[] = [];
  cmd.connectShopperSearch = async () => ({client: {}, organizationId: 'f_ecom_x', shortCode: 'sc', siteId: 'Site'});
  cmd.operations = {
    ...cmd.operations,
    async captureProductSearch(_client: unknown, options: any) {
      requests.push(options);
      return {
        schemaVersion: 1,
        request: {refine: options.refine},
        results: options.queries.map((query: string) => ({query, total, hits: []})),
      };
    },
  };
  return requests;
}

describe('search storefront steps', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let stdout: sinon.SinonStub;
  const write = (name: string, value: unknown) =>
    fs.writeFileSync(path.join(tmp, name), typeof value === 'string' ? value : JSON.stringify(value));
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(tmp, name), 'utf8'));
  const printed = () => stdout.getCalls().map((c) => c.args[0]);

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sf-steps-'));
    stdout = sinon.stub(ux, 'stdout');
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(tmp, {recursive: true, force: true});
    hooks.afterEach();
  });

  it('sorts plans the storefront sorts, matches the API IDs, and writes the plan', async () => {
    write('probe-acs-on.json', menu({'best-match': 'Most Relevant', 'new-in': 'New'}));
    write('scapi-semantic-24.json', menu({'best-match': 'Best'}));
    write('storefront-sort-queries-on.txt', 'gift for a cook\n');
    const cmd: any = await createTestCommand(SearchStorefrontSorts, hooks.getConfig(), {
      dir: tmp,
      phase: 'on',
      'api-capture': 'scapi-semantic-24.json',
    });
    const result = await cmd.run();
    expect(result.sortsFlag).to.equal('sort-best-match=best-match,sort-new-in=new-in');
    expect(result.warnings).to.deep.equal(['SCAPI · ACS offers no "New" sort (new-in); skipped.']);
    expect(read('sort-plan.json').on.options[0].scapiId).to.equal('best-match');
    expect(printed()).to.include('--sorts sort-best-match=best-match,sort-new-in=new-in');
  });

  it('sorts fails with ACS off while the page lists the ACS sort IDs', async () => {
    write('probe-acs-off.json', menu({'price-asc': 'Price (low to high)'}));
    write('scapi-semantic-24.json', menu({'price-asc': 'Price (low to high)'}));
    const cmd: any = await createTestCommand(SearchStorefrontSorts, hooks.getConfig(), {
      dir: tmp,
      phase: 'off',
      'acs-capture': 'scapi-semantic-24.json',
    });
    await expectError(() => cmd.run(), 'still lists the ACS options (price-asc)');
  });

  it('merge joins the two passes', async () => {
    write('storefront-acs-on-logged.json', {results: [{query: 'b'}]});
    write('storefront-acs-on-rest.json', {results: [{query: 'a'}]});
    write('queries.txt', 'a\nb\n');
    const cmd: any = await createTestCommand(SearchStorefrontMerge, hooks.getConfig(), {
      dir: tmp,
      phase: 'on',
      'queries-file': path.join(tmp, 'queries.txt'),
    });
    expect((await cmd.run()).written).to.deep.equal(['storefront-acs-on.json']);
    expect(read('storefront-acs-on.json').results.map((r: any) => r.query)).to.deep.equal(['a', 'b']);
  });

  it('log summary says to continue without the log when there is none', async () => {
    write('queries.txt', 'a\n');
    const cmd: any = await createTestCommand(SearchStorefrontLogSummary, hooks.getConfig(), {
      dir: tmp,
      phase: 'off',
      'queries-file': path.join(tmp, 'queries.txt'),
      'logged-queries-file': path.join(tmp, 'queries.txt'),
    });
    await cmd.run();
    expect(printed()[0]).to.match(/^ {2}Continuing without the server log/);
  });

  it('matched skips without ACS request payloads, and connects to nothing', async () => {
    write('queries.txt', 'a\n');
    const cmd: any = await createTestCommand(SearchStorefrontMatched, hooks.getConfig(), {
      dir: tmp,
      'queries-file': path.join(tmp, 'queries.txt'),
      'logged-queries-file': path.join(tmp, 'queries.txt'),
      limit: '24',
    });
    const requests = fakeApi(cmd);
    const result = await cmd.run();
    expect(result.lines).to.deep.equal(['  No storefront search parameters found; skipped.']);
    expect(requests).to.have.length(0);
  });

  it('matched reads the parameters from the storefront pages and asks native search with ACS off', async () => {
    write('queries.txt', 'jam\ntea\n');
    write('storefront-acs-off.json', {
      results: [
        {query: 'jam', searchParams: {added: {srule: 'best-match'}, addedRefinements: ['isRecipe=false']}},
        {query: 'tea'},
      ],
    });
    const cmd: any = await createTestCommand(SearchStorefrontMatched, hooks.getConfig(), {
      dir: tmp,
      'queries-file': path.join(tmp, 'queries.txt'),
      phase: 'off',
      limit: '24',
    });
    const requests = fakeApi(cmd);
    stubJsonEnabled(cmd, true);
    const result = await cmd.run();
    expect(requests.map((r) => [r.searchMode, r.limit, r.sort, r.refine, r.queries])).to.deep.equal([
      ['lexical', 24, 'best-match', ['c_isRecipe=false'], ['jam', 'tea']],
    ]);
    expect(result.written).to.deep.equal(['scapi-lexical-matched.json']);
  });

  it('availability compares the totals with the site locale and currency', async () => {
    write('storefront-acs-on.json', {results: [{query: 'jam', total: 4}]});
    const cmd: any = await createTestCommand(SearchStorefrontAvailability, hooks.getConfig(), {
      dir: tmp,
      limit: '24',
      locale: 'en_US',
      currency: 'USD',
    });
    const requests = fakeApi(cmd);
    stubJsonEnabled(cmd, true);
    const result = await cmd.run();
    expect(requests.map((r) => [r.label, r.limit, r.locale, r.currency, r.siteId])).to.deep.equal([
      ['API · all products', 1, 'en_US', 'USD', 'Site'],
      ['API · orderable only', 1, 'en_US', 'USD', 'Site'],
    ]);
    expect(result.orderableOnly).to.equal(undefined);
    expect(result.lines.at(-1)).to.match(/Every product found is orderable/);
  });

  it('api-sorts captures each sort with an API ID on the sort searches', async () => {
    write('sort-plan.json', {
      on: {
        queries: ['gift'],
        options: [
          {name: 'sort-a', id: 'a', scapiId: 'a-api'},
          {name: 'sort-b', id: 'b'},
        ],
      },
    });
    write('storefront-sort-queries-on.txt', 'gift\n');
    const cmd: any = await createTestCommand(SearchStorefrontApiSorts, hooks.getConfig(), {dir: tmp, limit: '24'});
    const requests = fakeApi(cmd);
    const result = await cmd.run();
    expect(result.written).to.deep.equal(['scapi-semantic-24-sort-a.json']);
    expect(requests.map((r) => [r.queries, r.sort, r.limit, r.label])).to.deep.equal([
      [['gift'], 'a-api', 24, 'SCAPI · ACS'],
    ]);
  });

  it('api-sorts needs a sort plan with API IDs', async () => {
    const cmd: any = await createTestCommand(SearchStorefrontApiSorts, hooks.getConfig(), {dir: tmp, limit: '24'});
    await expectError(() => cmd.run(), 'has an API ID');
  });

  it('notes prints the failed searches and what was applied', async () => {
    write('storefront-acs-off.json', {results: [{query: 'jam', error: 'timeout'}]});
    const cmd: any = await createTestCommand(SearchStorefrontNotes, hooks.getConfig(), {
      dir: tmp,
      phase: 'off',
      limit: '24',
      'storefront-only': false,
    });
    const result = await cmd.run();
    expect(result.failures).to.equal(1);
    expect(result.api).to.equal(undefined);
    expect(printed().join('\n')).to.include('1 failed: jam');
  });
});
