/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {inspectExports} from '../../../src/operations/agentic-search-readiness/inspect.js';
import {buildZip} from './zip-test-helper.js';

const CATALOG = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">
 <category category-id="shoes"/>
 <product product-id="P"><display-name xml:lang="en-US">Trail shoe</display-name></product>
 <category-assignment product-id="P" category-id="shoes"/>
</catalog>`;
const INVENTORY = `<inventory xmlns="http://www.demandware.com/xml/impex/inventory/2007-05-31"><inventory-list>
 <header list-id="stock"><default-instock>false</default-instock></header>
 <records><record product-id="P"><allocation>0</allocation><perpetual>false</perpetual></record></records>
</inventory-list></inventory>`;
const PRICES = `<pricebooks xmlns="http://www.demandware.com/xml/impex/pricebook/2006-10-31">
 <pricebook><header pricebook-id="usd"><currency>USD</currency><parent>base</parent></header>
  <price-tables><price-table product-id="P"><amount quantity="1">10</amount></price-table></price-tables></pricebook>
</pricebooks>`;
const SITE = `<preferences xmlns="http://www.demandware.com/xml/impex/preferences/2007-03-31"><standard-preferences><all-instances>
 <preference preference-id="SiteCatalog">store</preference>
 <preference preference-id="SiteInventoryList">stock</preference>
 <preference preference-id="SitePriceBooks"><value>usd</value></preference>
 <preference preference-id="SiteLocales">en_US</preference>
</all-instances></standard-preferences></preferences>`;

describe('operations/agentic-search-readiness/inspect', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function write(name: string, body: string): string {
    const file = path.join(root, name);
    fs.writeFileSync(file, body);
    return file;
  }

  function siteArchive(...sites: string[]): string {
    const file = path.join(root, 'site.zip');
    fs.writeFileSync(file, buildZip(sites.map((site) => ({name: `sites/${site}/preferences.xml`, data: SITE}))));
    return file;
  }

  it('lists the catalogs, price books, inventory lists and site settings that were supplied', async () => {
    const inputs = [
      siteArchive('US'),
      write('catalog.xml', CATALOG),
      write('inventory.xml', INVENTORY),
      write('pricebooks.xml', PRICES),
    ];
    const inventory = await inspectExports(inputs);
    expect(inventory.inputErrors).to.deep.equal([]);
    expect(inventory.sources).to.have.length(4);
    expect(inventory.catalogs).to.have.length(1);
    expect(inventory.catalogs[0]).to.include({
      catalogId: 'store',
      productCount: 1,
      categoryCount: 1,
      categoryAssignmentCount: 1,
    });
    expect(inventory.pricebooks).to.have.length(1);
    expect(inventory.pricebooks[0]).to.include({pricebookId: 'usd', currency: 'USD', parentId: 'base', entryCount: 1});
    expect(inventory.inventoryLists).to.have.length(1);
    expect(inventory.inventoryLists[0]).to.include({listId: 'stock', defaultInstock: 'false', recordCount: 1});
    expect(inventory.sites).to.have.length(1);
    expect(inventory.sites[0]).to.include({siteId: 'US', catalogId: 'store', inventoryListId: 'stock'});
    expect(inventory.sites[0].pricebookIds).to.deep.equal(['usd']);
    expect(inventory.sites[0].locales).to.deep.equal(['en-us']);
  });

  it('lists the exports that the sites reference but that were not supplied', async () => {
    const inventory = await inspectExports([siteArchive('US')]);
    expect(inventory.gaps).to.include('Site US: the assigned catalog store was not supplied.');
    expect(inventory.gaps).to.include('Site US: price book usd (assigned) was not supplied.');
    expect(inventory.gaps).to.include('Site US: the assigned inventory list stock was not supplied.');
    expect(inventory.gaps.some((gap) => gap.startsWith('No product attribute definitions'))).to.equal(true);
  });

  it('asks for a missing parent price book in the inheritance chain', async () => {
    const inventory = await inspectExports([siteArchive('US'), write('pricebooks.xml', PRICES)]);
    expect(inventory.gaps).to.include('Site US: price book base (parent of usd) was not supplied.');
    expect(inventory.gaps).to.not.include('Site US: price book usd (assigned) was not supplied.');
  });

  it('asks for site settings when none were supplied', async () => {
    const inventory = await inspectExports([write('catalog.xml', CATALOG)]);
    expect(inventory.sites).to.deep.equal([]);
    expect(inventory.gaps[0]).to.include('No site settings were found');
  });

  it('compares only the selected site and reports one that is not in the settings', async () => {
    const archive = siteArchive('US', 'CA');
    const both = await inspectExports([archive]);
    expect(both.sites.map((site) => site.siteId)).to.have.members(['US', 'CA']);
    expect(both.gaps.filter((gap) => gap.includes('the assigned catalog store was not supplied'))).to.have.length(2);

    const one = await inspectExports([archive], {siteId: 'US'});
    expect(one.gaps.filter((gap) => gap.includes('the assigned catalog store was not supplied'))).to.have.length(1);

    const unknown = await inspectExports([archive], {siteId: 'XX'});
    expect(unknown.gaps).to.include('Site XX is not in the supplied site settings.');
  });

  it('asks for the master catalogs when no supplied catalog defines products', async () => {
    const inventory = await inspectExports([write('catalog.xml', '<catalog catalog-id="store"/>')]);
    expect(inventory.gaps.some((gap) => gap.startsWith('No supplied catalog defines products'))).to.equal(true);
  });

  it('reports unreadable input as input errors without throwing, and leaves the inputs unchanged', async () => {
    const broken = write('broken.xml', '<catalog>');
    const before = createHash('sha256').update(fs.readFileSync(broken)).digest('hex');
    const inventory = await inspectExports([broken, path.join(root, 'missing.xml')]);
    expect(inventory.inputErrors.map((error) => error.code)).to.include('invalid_xml');
    expect(inventory.inputErrors.some((error) => error.source.includes('missing.xml'))).to.equal(true);
    expect(createHash('sha256').update(fs.readFileSync(broken)).digest('hex')).to.equal(before);
    expect(fs.readdirSync(root).sort()).to.deep.equal(['broken.xml']);
  });

  it('applies the file limit', async () => {
    const inputs = [write('a.xml', CATALOG), write('b.xml', '<catalog catalog-id="two"/>')];
    const inventory = await inspectExports(inputs, {maxFiles: 1});
    expect(inventory.inputErrors.some((error) => /file-count limit/i.test(error.detail))).to.equal(true);
  });
});
