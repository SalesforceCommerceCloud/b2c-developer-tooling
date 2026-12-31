/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {ux} from '@oclif/core';
import {afterEach, beforeEach} from 'mocha';
import sinon from 'sinon';
import AgenticSearchReadinessInspect from '../../../../src/commands/agentic-search/readiness/inspect.js';
import {createIsolatedConfigHooks, createTestCommand} from '../../../helpers/test-setup.js';
import {writeExports} from './fixtures.js';

describe('agentic-search readiness inspect', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let stdout: sinon.SinonStub;

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-agentic-search-readiness-'));
    stdout = sinon.stub(ux, 'stdout');
  });

  afterEach(() => {
    hooks.afterEach();
    process.exitCode = undefined;
    fs.rmSync(tmp, {recursive: true, force: true});
  });

  async function createCommand(argv: string[], flags: Record<string, unknown> = {}, json = false) {
    const command: any = await createTestCommand(AgenticSearchReadinessInspect, hooks.getConfig(), flags, {}, argv);
    sinon.stub(command, 'jsonEnabled').returns(json);
    return command;
  }

  function output(): string {
    return stdout.args.map((args) => String(args[0])).join('\n');
  }

  it('lists what the exports contain and what is still needed', async () => {
    const command = await createCommand([writeExports(tmp)]);

    await command.run();

    expect(output()).to.include('Files read: 4');
    expect(output()).to.include('storefront, 2 products, 1 category, 1 category assignment');
    expect(output()).to.include('usd, USD, parent base, 1 price entry');
    expect(output()).to.include('online, default in stock: false, 1 record');
    expect(output()).to.include('RefArch; catalog storefront; price books usd; inventory list online');
    expect(output()).to.include('Site RefArch: price book base (parent of usd) was not supplied.');
    expect(output()).to.include('No product attribute definitions were found.');
    expect(process.exitCode).to.equal(undefined);
  });

  it('returns the inventory in JSON mode', async () => {
    const command = await createCommand([writeExports(tmp)], {'site-id': 'RefArch'}, true);

    const inventory = await command.run();

    expect(inventory.catalogs).to.deep.equal([
      {
        catalogId: 'storefront',
        source: 'input-1/exports/catalogs/storefront.xml',
        productCount: 2,
        categoryCount: 1,
        categoryAssignmentCount: 1,
      },
    ]);
    expect(inventory.sites.map((site: any) => site.siteId)).to.deep.equal(['RefArch']);
    expect(inventory.inputErrors).to.deep.equal([]);
    expect(stdout.called).to.equal(false);
  });

  it('reports a site that is not in the exports', async () => {
    const command = await createCommand([writeExports(tmp)], {'site-id': 'Other'}, true);

    const inventory = await command.run();

    expect(inventory.gaps).to.include('Site Other is not in the supplied site settings.');
  });

  it('exits 2 when an export cannot be read', async () => {
    const file = path.join(tmp, 'broken.xml');
    fs.writeFileSync(file, '<catalog catalog-id="x"><product');
    const command = await createCommand([file]);

    await command.run();

    expect(output()).to.match(/Errors \(a review stops on these until they are corrected\):\n {2}\[invalid_xml\]/);
    expect(process.exitCode).to.equal(2);
  });
});
