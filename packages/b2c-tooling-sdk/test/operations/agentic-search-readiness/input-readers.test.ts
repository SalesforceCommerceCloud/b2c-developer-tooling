/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import JSZip from 'jszip';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import type {AttributeGroup} from '../../../src/operations/agentic-search-readiness/model.js';
import {buildZip, type TestZipMember} from './zip-test-helper.js';

const CATALOG = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">
 <header><image-settings><external-location><http-url>http://images.example.com/</http-url></external-location></image-settings></header>
 <category category-id="hats"><refinement-definitions><refinement-definition attribute-id="color"><display-name xml:lang="en_US">Color</display-name><type>string</type></refinement-definition></refinement-definitions></category>
 <product product-id="master"><display-name xml:lang="en_US">Hat</display-name>
  <short-description xml:lang="default">Good hat</short-description>
  <online-flag>true</online-flag><online-flag site-id="US">false</online-flag><searchable-flag>true</searchable-flag>
  <custom-attributes><custom-attribute attribute-id="color" xml:lang="en_US"><value>Red</value><value>Blue</value></custom-attribute></custom-attributes>
  <images><image-group view-type="large" xml:lang="en_US"><image path="hat.jpg"/></image-group></images>
  <variations><variants><variant product-id="variant"/></variants><variation-groups><variation-group product-id="group"/></variation-groups></variations>
  <category-assignment category-id="hats"/>
 </product>
 <product product-id="variant"><display-name>Child</display-name></product>
 <product product-id="set"><set-products><product product-id="reference-only"/></set-products></product>
 <category-assignment product-id="variant" category-id="hats"/>
</catalog>`);
const INVENTORY = Buffer.from(
  '<inventory xmlns="http://www.demandware.com/xml/impex/inventory/2007-05-31"><inventory-list><header list-id="online"><default-instock>false</default-instock></header><records><record product-id="variant"><allocation>0</allocation><perpetual>false</perpetual></record></records></inventory-list></inventory>',
);
const PRICEBOOK = Buffer.from(
  '<pricebooks><pricebook><header pricebook-id="usd"><currency>USD</currency><parent>base</parent><online-flag>true</online-flag></header><price-tables><price-table product-id="variant"><online-from>2026-01-01T00:00:00Z</online-from><amount quantity="1">12.50</amount><amount quantity="2">11</amount></price-table></price-tables></pricebook></pricebooks>',
);

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

describe('operations/agentic-search-readiness/input-readers', () => {
  describe('XmlInputTests', () => {
    let root: string;

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
    });

    afterEach(() => {
      fs.rmSync(root, {recursive: true, force: true});
    });

    function write(name: string, content: Buffer | string): string {
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, content);
      return target;
    }

    /** Writes site-export.zip. A member whose data is a raw member object is written as is. */
    function archive(members: Array<[string, Buffer | TestZipMember]>): string {
      const target = path.join(root, 'site-export.zip');
      fs.writeFileSync(
        target,
        buildZip(members.map(([name, content]) => (Buffer.isBuffer(content) ? {name, data: content} : content))),
      );
      return target;
    }

    it('native catalog keeps definitions, locales and relationships', async () => {
      const data = await loadInputs([write('catalog.xml', CATALOG)]);
      expect(data.inputErrors).to.deep.equal([]);
      const catalog = data.dataset.catalogs[0];
      expect(catalog.products.map((p) => p.productId)).to.deep.equal(['master', 'variant', 'set']);
      const master = catalog.products[0];
      expect(master.names).to.deep.equal(new Map([['en-us', 'Hat']]));
      expect(master.shortDescriptions).to.deep.equal(new Map([['default', 'Good hat']]));
      expect(master.online).to.deep.equal(
        new Map([
          ['default', 'true'],
          ['US', 'false'],
        ]),
      );
      expect(master.customAttributes.get('color')!.get('en-us')).to.deep.equal(['Red', 'Blue']);
      expect(master.images).to.deep.equal([{path: 'hat.jpg', view_type: 'large', locale: 'en-us'}]);
      expect(master.variants).to.deep.equal(['variant']);
      expect(master.variationGroups).to.deep.equal(['group']);
      expect(catalog.products.at(-1)!.setProducts).to.deep.equal(['reference-only']);
      expect(catalog.assignments).to.deep.equal([
        ['master', 'hats'],
        ['variant', 'hats'],
      ]);
      expect(catalog.refinements[0].attribute_id).to.equal('color');
      expect(catalog.imageSettings.get('http-url')).to.equal('http://images.example.com/');
      expect(data.sources[0].sha256).to.equal(sha256(CATALOG));
      expect(data.sources[0].bytes).to.equal(CATALOG.length);
      expect(JSON.stringify(data.sources)).to.not.include(root);
    });

    it('native catalog uses an XML source', async () => {
      const data = await loadInputs([write('catalog.xml', CATALOG)]);
      expect(data.dataset.catalogs[0].source).to.deep.equal({path: 'input-1/catalog.xml', inputFormat: 'bm_xml'});
    });

    it('custom attribute records preserve typed site and locale occurrences', async () => {
      const content = `<catalog catalog-id="store"><product product-id="p"><custom-attributes>
            <custom-attribute attribute-id="color">red</custom-attribute>
            <custom-attribute attribute-id="color" site-id="US" xml:lang="en_US"><value>blue</value><value>green</value></custom-attribute>
            <custom-attribute attribute-id="color" site-id="US" xml:lang="en_US">yellow</custom-attribute>
            </custom-attributes></product></catalog>`;
      const data = await loadInputs([write('catalog.xml', content)]);
      expect(data.inputErrors).to.deep.equal([]);
      const records = data.dataset.catalogs[0].products[0].customAttributeRecords;
      expect(records.map((record) => [record.attributeId, record.locale, record.siteId, record.values])).to.deep.equal([
        ['color', 'default', 'default', ['red']],
        ['color', 'en-us', 'US', ['blue', 'green']],
        ['color', 'en-us', 'US', ['yellow']],
      ]);
    });

    it('attribute groups parse to typed groups and references', async () => {
      const groups = `<attribute-group group-id="details">
            <attribute attribute-id="material"/>
            <attribute attribute-id="name" system="TRUE"/>
            <attribute attribute-id="online" system="1"/>
            <attribute attribute-id="custom" system="false"/>
            <display-name>Details</display-name>
            </attribute-group><attribute-group/><attribute-group group-id=""/>`;
      const inputs: Array<[string, string]> = [
        [
          'metadata.xml',
          `<metadata><type-extension type-id="Product"><group-definitions>${groups}</group-definitions></type-extension></metadata>`,
        ],
        [
          'catalog.xml',
          `<catalog catalog-id="store"><category category-id="leaf"><attribute-groups>${groups}</attribute-groups></category></catalog>`,
        ],
      ];
      for (const [name, content] of inputs) {
        const data = await loadInputs([write(name, content)]);
        expect(data.inputErrors, name).to.deep.equal([]);
        const parsed: AttributeGroup[] =
          name === 'metadata.xml'
            ? data.dataset.productAttributeGroups
            : data.dataset.catalogs[0].attributeGroups.get('leaf')!;
        expect(parsed.map((row) => row.groupId)).to.deep.equal(['details', '', '']);
        expect(parsed[0].source).to.equal(`input-1/${name}`);
        expect(parsed[0].attributes.map((reference) => [reference.attributeId, reference.system])).to.deep.equal([
          ['material', false],
          ['name', true],
          ['online', true],
          ['custom', false],
        ]);
        // Each group owns its list of references.
        expect(parsed[1].attributes).to.deep.equal([]);
        parsed[1].attributes.push(parsed[0].attributes[0]);
        expect(parsed[2].attributes).to.deep.equal([]);
      }
    });

    it('gzip hashes and parses decompressed XML', async () => {
      const data = await loadInputs([write('catalog.xml.gz', gzipSync(CATALOG))]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs[0].catalogId).to.equal('store');
      expect(data.sources[0].sha256).to.equal(sha256(CATALOG));
    });

    it('CSV files are unsupported without parsing', async () => {
      for (const [name, content] of [
        ['catalog.csv', Buffer.from('ID,name\np,Hat\n')],
        ['catalog.csv.gz', gzipSync('ID,name\np,Hat\n')],
      ] as const) {
        const data = await loadInputs([write(name, content)]);
        expect(data.dataset.catalogs, name).to.deep.equal([]);
        expect(data.sources, name).to.deep.equal([]);
        expect(data.inputWarnings[0].code, name).to.equal('unsupported_file');
      }
    });

    it('directory ignores CSV alongside XML', async () => {
      write('bundle/catalog.xml', CATALOG);
      write('bundle/catalog.csv', 'ID,name\nother,Other\n');
      write('bundle/catalog.csv.gz', 'not gzip');
      const data = await loadInputs([path.join(root, 'bundle')], {maxFiles: 1});
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      expect(data.sources).to.have.length(1);
      expect(data.dataset.catalogs[0].catalogId).to.equal('store');
    });

    it('archive ignores CSV alongside XML', async () => {
      const zip = archive([
        ['catalog.xml', CATALOG],
        ['catalog.csv', Buffer.from('ID,name\nother,Other\n')],
        ['catalog.csv.gz', Buffer.from('not gzip')],
      ]);
      const data = await loadInputs([zip], {maxFiles: 1});
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      expect(data.sources).to.have.length(1);
    });

    it('a CSV-only directory or archive has no supported inputs', async () => {
      write('bundle/catalog.csv', 'ID,name\np,Hat\n');
      const zip = archive([['catalog.csv', Buffer.from('ID,name\np,Hat\n')]]);
      for (const target of [path.join(root, 'bundle'), zip]) {
        const data = await loadInputs([target]);
        expect(data.inputErrors.length, target).to.be.greaterThan(0);
        expect(data.dataset.catalogs, target).to.deep.equal([]);
        expect(data.sources, target).to.deep.equal([]);
      }
    });

    it('site archive merges only explicit settings and does not extract', async () => {
      const site =
        '<site><site-catalog>store</site-catalog><inventory-list>online</inventory-list><price-books><price-book>usd</price-book></price-books></site>';
      const prefs =
        '<preferences><standard-preferences><all-instances><preference preference-id="SiteCatalog">store</preference><preference preference-id="SiteLocales">en_US:fr-CA:default</preference><preference preference-id="DefaultLocale">en_US</preference></all-instances></standard-preferences></preferences>';
      const zip = archive([
        ['sites/US/site.xml', Buffer.from(site)],
        ['sites/US/preferences.xml', Buffer.from(prefs)],
        ['catalogs/store.xml', CATALOG],
        ['inventory/online.xml', INVENTORY],
        ['pricebooks/usd.xml', PRICEBOOK],
      ]);
      const before = fs.readdirSync(root).sort();
      const data = await loadInputs([zip]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(fs.readdirSync(root).sort()).to.deep.equal(before);
      expect(data.dataset.sites).to.have.length(1);
      const parsedSite = data.dataset.sites[0];
      expect([parsedSite.siteId, parsedSite.catalogId, parsedSite.inventoryListId]).to.deep.equal([
        'US',
        'store',
        'online',
      ]);
      expect(parsedSite.pricebookIds).to.deep.equal(['usd']);
      expect(parsedSite.locales).to.deep.equal(['en-us', 'fr-ca', 'default']);
      expect(parsedSite.defaultLocale).to.equal('en-us');
      expect(data.dataset.inventories[0].records[0].allocation).to.equal('0');
      expect(data.dataset.inventories[0].records[0]).to.not.have.property('ats');
      expect(data.dataset.pricebooks[0].pricebookId).to.equal('usd');
      expect(data.dataset.pricebooks[0].entries.map((entry) => entry.amount)).to.deep.equal(['12.50', '11']);
      expect(data.dataset.pricebooks[0].entries[0].online_from).to.equal('2026-01-01T00:00:00Z');
    });

    it('directory loads native inventory without requiring ats', async () => {
      write('bundle/catalogs/store.xml', CATALOG);
      write('bundle/inventory/online.xml', INVENTORY);
      const data = await loadInputs([path.join(root, 'bundle')]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      expect(data.dataset.inventories[0].defaultInstock).to.equal('false');
      expect(data.dataset.inventories[0].records[0].perpetual).to.equal('false');
    });

    it('price representations, optional quantity and header dates are preserved', async () => {
      const xml = `<pricebooks><pricebook><header pricebook-id="sale"><currency>USD</currency>
          <online-from>2026-01-01T00:00:00Z</online-from><online-to>2026-12-31T23:59:59Z</online-to></header>
          <price-tables><price-table product-id="percent"><percentage quantity="1">10</percentage></price-table>
          <price-table product-id="amount"><amount>12.50</amount></price-table>
          <price-table product-id="percent-no-quantity"><percentage>20</percentage></price-table>
          <price-table product-id="unknown"/></price-tables></pricebook></pricebooks>`;
      const data = await loadInputs([write('prices.xml', xml)]);
      expect(data.inputErrors).to.deep.equal([]);
      const book = data.dataset.pricebooks[0];
      expect(book.onlineFrom).to.equal('2026-01-01T00:00:00Z');
      expect(book.onlineTo).to.equal('2026-12-31T23:59:59Z');
      const entries = new Map(book.entries.map((entry) => [entry.product_id, entry]));
      expect(entries.get('percent')!.price_kind).to.equal('percentage');
      expect(entries.get('percent')!.percentage).to.equal('10');
      expect(entries.get('percent')).to.not.have.property('amount');
      expect(entries.get('amount')!.price_kind).to.equal('amount');
      expect(entries.get('amount')!.amount).to.equal('12.50');
      expect(entries.get('amount')!.quantity).to.equal('');
      expect(entries.get('percent-no-quantity')!.quantity).to.equal('');
      expect(entries.get('unknown')!.price_kind).to.equal('unknown');
      expect(entries.get('unknown')).to.not.have.property('amount');
      expect(entries.get('unknown')).to.not.have.property('percentage');
    });

    it('does not publish a partial catalog after a parse failure', async () => {
      const broken = '<catalog catalog-id="bad"><product product-id="good"/></catalog>trailing';
      const data = await loadInputs([write('broken.xml', broken)]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.deep.equal([]);
      expect(data.sources[0].valid).to.equal(false);
    });

    it('rejects DTDs and entities in UTF-8, UTF-16 and UTF-32', async () => {
      const xml =
        '<?xml version="1.0"?><!DOCTYPE catalog [<!ENTITY a "x">]><catalog catalog-id="x"><product product-id="&a;"/></catalog>';
      const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
      const utf32 = Buffer.alloc(4 + [...xml].length * 4);
      utf32.writeUInt32LE(0x0000_feff, 0);
      [...xml].forEach((char, index) => utf32.writeUInt32LE(char.codePointAt(0)!, 4 + index * 4));
      const encodings: Array<[string, Buffer]> = [
        ['utf-8', Buffer.from(xml)],
        ['utf-16', utf16],
        ['utf-32', utf32],
      ];
      for (const [encoding, bytes] of encodings) {
        const data = await loadInputs([write(`entity-${encoding}.xml`, bytes)]);
        expect(data.inputErrors.length, encoding).to.be.greaterThan(0);
        expect(data.dataset.catalogs, encoding).to.deep.equal([]);
        expect(data.inputErrors[0].detail, encoding).to.include('declarations');
      }
    });

    it('rejects traversal, absolute and backslash ZIP paths', async () => {
      for (const name of ['../outside.xml', '/outside.xml', 'C:/outside.xml', 'a\\outside.xml']) {
        const data = await loadInputs([archive([[name, CATALOG]])]);
        expect(data.inputErrors.length, name).to.be.greaterThan(0);
        expect(data.dataset.catalogs, name).to.deep.equal([]);
        expect(data.inputErrors[0].detail, name).to.include('unsafe');
      }
    });

    it('rejects archive symbolic links', async () => {
      // A Unix symbolic link: host system 3, mode in the high 16 bits of the external attributes.
      const link: TestZipMember = {
        name: 'catalog.xml',
        data: 'target.xml',
        versionMadeBy: 3 << 8,
        externalAttr: 0o120_777 << 16,
      };
      const data = await loadInputs([archive([['catalog.xml', link]])]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.inputErrors[0].detail).to.include('symbolic-link');
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('uses the last member when archive paths normalize to the same name', async () => {
      const zip = archive([
        ['a.xml', Buffer.from('<catalog catalog-id="first"/>')],
        ['./a.xml', Buffer.from('<catalog catalog-id="last"/>')],
      ]);
      const data = await loadInputs([zip], {maxFiles: 1});
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs.map((catalog) => catalog.catalogId)).to.deep.equal(['last']);
      expect(data.sources.map((source) => source.source)).to.deep.equal(['input-1/site-export.zip/a.xml']);
    });

    it('reads stored XML and deflated gzip members generated by JSZip', async () => {
      const zip = new JSZip();
      zip.file('catalog.xml', CATALOG, {compression: 'STORE'});
      zip.file('inventory.xml.gz', gzipSync(INVENTORY), {compression: 'DEFLATE'});
      const data = await loadInputs([write('generated.zip', await zip.generateAsync({type: 'nodebuffer'}))]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs[0].catalogId).to.equal('store');
      expect(data.dataset.inventories[0].listId).to.equal('online');
      expect(data.sources.map((source) => source.sha256)).to.deep.equal([sha256(CATALOG), sha256(INVENTORY)]);
    });

    it('reports invalid, encrypted and unsupported archives as input errors', async () => {
      const inputs = [
        Buffer.from('not a zip file'),
        buildZip([{name: 'catalog.xml', data: CATALOG, flags: 1}]),
        buildZip([{name: 'catalog.xml', data: CATALOG, method: 12}]),
      ];
      for (const bytes of inputs) {
        const data = await loadInputs([write('invalid.zip', bytes)]);
        expect(data.inputErrors).to.have.length(1);
        expect(data.inputErrors[0].code).to.equal('input_error');
        expect(data.dataset.catalogs).to.deep.equal([]);
      }
    });

    it('reports member decompression failures without publishing a partial catalog', async () => {
      const zip = archive([['catalog.xml', {name: 'catalog.xml', data: CATALOG, fileSize: CATALOG.length + 1}]]);
      const data = await loadInputs([zip]);
      expect(data.inputErrors).to.have.length(1);
      expect(data.inputErrors[0].code).to.equal('invalid_xml');
      expect(data.sources[0].valid).to.equal(false);
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('reads XML without enabling archive-wide CRC verification', async () => {
      const zip = archive([
        ['catalog.xml', {name: 'catalog.xml', data: CATALOG, crc: 0}],
        ['ignored.txt', {name: 'ignored.txt', data: 'ignored', crc: 0}],
      ]);
      const data = await loadInputs([zip]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs[0].catalogId).to.equal('store');
      expect(data.sources[0].sha256).to.equal(sha256(CATALOG));
    });

    it('enforces the shared byte budget while streaming ZIP and nested gzip members', async () => {
      const content = Buffer.from(`<catalog catalog-id="large">${' '.repeat(200_000)}</catalog>`);
      for (const name of ['catalog.xml', 'catalog.xml.gz']) {
        const zip = archive([[name, name.endsWith('.gz') ? gzipSync(content) : content]]);
        const data = await loadInputs([zip, write('later.xml', CATALOG)], {maxBytes: 1000});
        expect(data.inputErrors).to.have.length(1);
        expect(data.inputErrors[0].detail).to.include('byte limit');
        expect(data.sources).to.have.length(1);
        expect(data.sources[0].valid).to.equal(false);
        expect(data.sources[0].bytes).to.be.lessThan(content.length);
        expect(data.dataset.catalogs).to.deep.equal([]);
      }
    });

    it('rejects directory symbolic links without reading them', async () => {
      const target = write('elsewhere/catalog.xml', CATALOG);
      const folder = path.join(root, 'bundle');
      fs.mkdirSync(folder);
      fs.symlinkSync(path.dirname(target), path.join(folder, 'linked'), 'dir');
      const data = await loadInputs([folder]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('an unreadable descendant directory is an input error', function () {
      // Python patches os.walk; here a real directory is made unreadable. Permissions do not bind the superuser.
      if (process.platform === 'win32' || process.getuid?.() === 0) this.skip();
      write('bundle/catalog.xml', CATALOG);
      const restricted = path.join(root, 'bundle', 'restricted');
      fs.mkdirSync(restricted);
      fs.chmodSync(restricted, 0o000);
      return loadInputs([path.join(root, 'bundle')]).then(
        (data) => {
          fs.chmodSync(restricted, 0o755);
          expect(data.dataset.catalogs).to.have.length(1);
          expect(data.inputErrors).to.deep.equal([
            {
              source: 'input-1/bundle/restricted',
              code: 'unreadable_directory',
              detail: 'Cannot read this directory: Permission denied',
            },
          ]);
          expect(JSON.stringify(data.inputErrors)).to.not.include(root);
        },
        (error) => {
          fs.chmodSync(restricted, 0o755);
          throw error;
        },
      );
    });

    it('enforces the gzip byte budget and the ZIP file budget', async () => {
      const compressed = write('catalog.xml.gz', gzipSync(CATALOG));
      let data = await loadInputs([compressed], {maxBytes: 64});
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.deep.equal([]);
      const zip = archive([
        ['one.xml', CATALOG],
        ['two.xml', CATALOG],
      ]);
      data = await loadInputs([zip], {maxFiles: 1});
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('rejects a repeated input instead of counting products twice', async () => {
      const target = write('catalog.xml', CATALOG);
      const data = await loadInputs([target, target]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.have.length(1);
    });

    it('unsupported XML is an explicit warning', async () => {
      const data = await loadInputs([write('other.xml', '<something><product product-id="x"/></something>')]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.deep.equal([]);
      expect(data.inputWarnings[0].code).to.equal('unsupported_xml');
    });

    it('an unused library body does not block catalog assessment', async () => {
      // Real site backups may contain invalid character references in a content library. That file cannot affect
      // product checks because the reader does not support libraries in the first place.
      const library = Buffer.from(`<library>${' '.repeat(20_000)}<body>&#0;</body></library>`);
      const zip = archive([
        ['catalogs/store/catalog.xml', CATALOG],
        ['sites/US/library/library.xml', library],
      ]);
      const data = await loadInputs([zip]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      const warning = data.inputWarnings.find((w) => w.code === 'unsupported_xml')!;
      expect(warning.detail).to.include('body was not validated');
      const source = data.sources.find((s) => s.kind === 'library')!;
      expect(source.bytes).to.equal(library.length);
      expect(source.sha256).to.equal(sha256(library));
    });

    it('unused XML still counts toward the shared byte limit', async () => {
      const data = await loadInputs([write('library.xml', `<library>${' '.repeat(40_000)}</library>`)], {
        maxBytes: 20_000,
      });
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.inputErrors[0].detail).to.include('byte limit');
    });

    it('the unused XML drain still rejects declarations', async () => {
      const xml = `<library>${' '.repeat(20_000)}<!ENTITY unsafe "value"></library>`;
      const data = await loadInputs([write('library.xml', xml)]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.inputErrors[0].detail).to.include('entity declarations');
    });

    it('an invalid character reference in a supported catalog still blocks', async () => {
      const bad = Buffer.from(CATALOG.toString().replace('Good hat', 'Invalid &#0; description'));
      const data = await loadInputs([write('catalog.xml', bad)]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.inputErrors[0].code).to.equal('invalid_xml');
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('a pre-processed export is not interpreted as a native catalog', async () => {
      const xml =
        '<catalog site="US" export-type="full"><product product-id="p"><product-type>master</product-type></product></catalog>';
      const data = await loadInputs([write('processed-catalog.xml', xml)]);
      expect(data.dataset.catalogs).to.deep.equal([]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.inputErrors[0].detail).to.include('Export the original catalog from Business Manager');
    });

    it('macOS resource forks are ignored in archives and directories', async () => {
      const zip = archive([
        ['catalogs/catalog.xml', CATALOG],
        ['__MACOSX/catalogs/._catalog.xml', Buffer.from('not XML')],
        ['catalogs/._catalog.xml', Buffer.from('not XML')],
      ]);
      let data = await loadInputs([zip]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      expect(data.sources).to.have.length(1);
      write('bundle/catalog.xml', CATALOG);
      write('bundle/._catalog.xml', 'not XML');
      write('bundle/__MACOSX/._catalog.xml', 'not XML');
      data = await loadInputs([path.join(root, 'bundle')]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs).to.have.length(1);
      expect(data.sources).to.have.length(1);
    });

    it('a resource fork name does not bypass archive path validation', async () => {
      const zip = archive([
        ['catalog.xml', CATALOG],
        ['__MACOSX/../._catalog.xml', Buffer.from('not XML')],
      ]);
      const data = await loadInputs([zip]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.catalogs).to.deep.equal([]);
    });

    it('site identity and assignment are not invented', async () => {
      let data = await loadInputs([
        write(
          'preferences.xml',
          '<preferences><preference preference-id="SiteLocales">en_US</preference></preferences>',
        ),
      ]);
      expect(data.dataset.sites).to.deep.equal([]);
      expect(data.inputWarnings[0].code).to.equal('site_scope_unknown');
      data = await loadInputs([write('site.xml', '<site site-id="US"/>')]);
      expect(data.dataset.sites[0].catalogId).to.equal('');
      expect(data.dataset.sites[0].inventoryListId).to.equal('');
      expect(data.dataset.sites[0].locales).to.deep.equal([]);
    });

    it('conflicting site preferences are visible', async () => {
      write('bundle/sites/US/site.xml', '<site><site-catalog>one</site-catalog></site>');
      write(
        'bundle/sites/US/preferences.xml',
        '<preferences><preference preference-id="SiteCatalog">two</preference></preferences>',
      );
      const data = await loadInputs([path.join(root, 'bundle')]);
      expect(data.inputErrors.length).to.be.greaterThan(0);
      expect(data.dataset.sites[0].catalogId).to.equal('');
    });

    it('native standard preferences keep inventory and the default locale', async () => {
      const xml = `<preferences site-id="US"><standard-preferences><all-instances>
          <preference preference-id="SiteCatalog">store</preference>
          <preference preference-id="SiteInventoryList">online</preference>
          <preference preference-id="SitePriceBooks"><value>sale</value><value>regular</value></preference>
          <preference preference-id="SiteLocales"><value>default</value><value>en_US</value></preference>
          <preference preference-id="SiteDefaultLocale">default</preference>
        </all-instances><development/><staging/><production/></standard-preferences>
        <custom-preferences><all-instances>
          <preference preference-id="SiteCatalog">custom-not-a-site-assignment</preference>
          <preference preference-id="SiteInventoryList">custom-not-stock</preference>
          <preference preference-id="SiteLocales">fr_FR</preference>
          <preference preference-id="SitePriceBooks"><value>custom-not-a-pricebook</value></preference>
        </all-instances></custom-preferences></preferences>`;
      const data = await loadInputs([write('sites/US/preferences.xml', xml)]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.inputWarnings).to.deep.equal([]);
      const site = data.dataset.sites[0];
      expect(site.catalogId).to.equal('store');
      expect(site.inventoryListId).to.equal('online');
      expect(site.pricebookIds).to.deep.equal(['sale', 'regular']);
      expect(site.locales).to.deep.equal(['default', 'en-us']);
      expect(site.defaultLocale).to.equal('default');
      expect(site.preferences.get('SiteCatalog')).to.equal('store');
    });

    it('native instance differences are unknown, not last-section-wins', async () => {
      const xml = `<preferences site-id="US"><standard-preferences><all-instances>
          <preference preference-id="SiteCatalog">common</preference>
          <preference preference-id="SiteInventoryList">common-stock</preference>
          <preference preference-id="SitePriceBooks"><value>common-price</value></preference>
          <preference preference-id="SiteLocales">default</preference>
          <preference preference-id="SiteDefaultLocale">default</preference>
        </all-instances><production>
          <preference preference-id="SiteCatalog">prod</preference>
          <preference preference-id="SiteInventoryList">prod-stock</preference>
          <preference preference-id="SitePriceBooks"><value>prod-price</value></preference>
          <preference preference-id="SiteLocales">en_US</preference>
          <preference preference-id="SiteDefaultLocale">en_US</preference>
        </production></standard-preferences></preferences>`;
      const data = await loadInputs([write('sites/US/preferences.xml', xml)]);
      expect(data.inputErrors).to.deep.equal([]);
      const site = data.dataset.sites[0];
      expect([site.catalogId, site.inventoryListId, site.locales, site.defaultLocale]).to.deep.equal(['', '', [], '']);
      expect(site.pricebookIds).to.deep.equal([]);
      expect(new Set(site.unresolvedSettings)).to.deep.equal(
        new Set(['catalog_id', 'inventory_list_id', 'locales', 'default_locale', 'pricebook_ids']),
      );
      expect(data.inputWarnings).to.have.length(5);
      expect(data.inputWarnings.every((w) => w.code === 'site_instance_scope_unknown')).to.equal(true);
      expect(data.inputWarnings[0].detail).to.include('intended Business Manager instance');
    });

    it('instance ambiguity survives merging other site files', async () => {
      const ambiguous = `<preferences site-id="US"><standard-preferences><all-instances>
          <preference preference-id="SiteCatalog">common</preference>
          <preference preference-id="SiteInventoryList">common-stock</preference>
          <preference preference-id="SitePriceBooks"><value>common-price</value></preference>
          <preference preference-id="SiteLocales">default</preference>
        </all-instances><staging>
          <preference preference-id="SiteCatalog">staging</preference>
          <preference preference-id="SiteInventoryList">staging-stock</preference>
          <preference preference-id="SitePriceBooks"><value>staging-price</value></preference>
          <preference preference-id="SiteLocales">en_US</preference>
        </staging></standard-preferences></preferences>`;
      const direct = `<site site-id="US"><site-catalog>common</site-catalog><inventory-list>common-stock</inventory-list>
          <price-books><price-book>common-price</price-book></price-books>
          <preference preference-id="SiteLocales">default</preference></site>`;
      const first = write('one/sites/US/preferences.xml', ambiguous);
      const second = write('two/sites/US/site.xml', direct);
      for (const paths of [
        [first, second],
        [second, first],
      ]) {
        const data = await loadInputs(paths);
        expect(data.inputErrors).to.deep.equal([]);
        const site = data.dataset.sites[0];
        expect([site.catalogId, site.inventoryListId, site.locales]).to.deep.equal(['', '', []]);
        expect(site.pricebookIds).to.deep.equal([]);
        expect(new Set(site.unresolvedSettings)).to.deep.equal(
          new Set(['catalog_id', 'inventory_list_id', 'locales', 'pricebook_ids']),
        );
      }
    });

    it('explicit empty instance preferences do not keep baseline assignments', async () => {
      const xml = `<preferences site-id="US"><standard-preferences><all-instances>
          <preference preference-id="SiteCatalog">common</preference>
          <preference preference-id="SiteInventoryList">common-stock</preference>
          <preference preference-id="SiteDefaultLocale">default</preference>
        </all-instances><production>
          <preference preference-id="SiteCatalog"/>
          <preference preference-id="SiteInventoryList"/>
          <preference preference-id="SiteDefaultLocale"/>
        </production></standard-preferences></preferences>`;
      let data = await loadInputs([write('sites/US/preferences.xml', xml)]);
      expect(data.inputErrors).to.deep.equal([]);
      const site = data.dataset.sites[0];
      expect([site.catalogId, site.inventoryListId, site.defaultLocale]).to.deep.equal(['', '', '']);
      expect(new Set(site.unresolvedSettings)).to.deep.equal(
        new Set(['catalog_id', 'inventory_list_id', 'default_locale']),
      );
      const empty = `<preferences site-id="US"><standard-preferences><all-instances>
          <preference preference-id="SiteDefaultLocale"/>
        </all-instances></standard-preferences></preferences>`;
      data = await loadInputs([write('sites/US/empty.xml', empty)]);
      expect(data.dataset.sites[0].defaultLocale).to.equal('');
      expect(data.dataset.sites[0].unresolvedSettings).to.deep.equal([]);
    });
  });
});
