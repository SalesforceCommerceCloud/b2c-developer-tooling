/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {
  analyze,
  InputError,
  prepareDataset,
  RULES_VERSION,
  type ReadinessResult,
} from '../../../src/operations/agentic-search-readiness/engine.js';
import {createDataset, createParsingResult} from '../../../src/operations/agentic-search-readiness/model.js';
import {renderHtml} from '../../../src/operations/agentic-search-readiness/reporting.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildZip} from './zip-test-helper.js';

const CATALOG = `<?xml version="1.0" encoding="UTF-8"?>
<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="master">
  <product product-id="parent"><display-name xml:lang="en-US">Hat 😀</display-name>
    <short-description xml:lang="en-US">A lightweight cotton hat.</short-description>
    <images><image-group view-type="large"><image path="hat.jpg"/></image-group></images>
    <variations><variants><variant product-id="sku-1"/></variants></variations>
  </product>
  <product product-id="sku-1"><online-flag>true</online-flag></product>
</catalog>`;
const STOREFRONT = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">
  <category category-id="hats"/>
  <category-assignment category-id="hats" product-id="parent"/>
</catalog>`;
const INVENTORY = `<inventory xmlns="http://www.demandware.com/xml/impex/inventory/2007-05-31">
  <inventory-list><header list-id="unrelated"><default-instock>false</default-instock></header><records/></inventory-list>
  <inventory-list><header list-id="online"><default-instock>false</default-instock></header>
    <records><record product-id="sku-1"><allocation>0</allocation><perpetual>false</perpetual></record></records>
  </inventory-list>
</inventory>`;
const PRICEBOOKS = `<pricebooks xmlns="http://www.demandware.com/xml/impex/pricebook/2006-10-31">
  <pricebook><header pricebook-id="sale"><currency>USD</currency><parent>base</parent></header><price-tables/></pricebook>
  <pricebook><header pricebook-id="base"><currency>USD</currency></header><price-tables>
    <price-table product-id="sku-1"><online-from>2026-01-01T00:00:00Z</online-from><online-to>2027-01-01T00:00:00Z</online-to><amount quantity="1">0</amount></price-table>
  </price-tables></pricebook>
</pricebooks>`;
const SITE = `<site xmlns="http://www.demandware.com/xml/impex/site/2007-04-30" site-id="SiteUS">
  <site-catalog>store</site-catalog><inventory-list>online</inventory-list>
  <pricebooks><pricebook>sale</pricebook></pricebooks>
</site>`;

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));
const NO_SCOPE = {siteId: '', catalogIds: [], startedAt: STARTED_AT};

type CheckRow = ReadinessResult['checks'][number];

function byId(result: ReadinessResult): Record<string, CheckRow> {
  return Object.fromEntries(result.checks.map((check) => [check.error_code, check]));
}

async function expectInputError(promise: Promise<unknown>): Promise<InputError> {
  try {
    await promise;
  } catch (error) {
    expect(error).to.be.instanceOf(InputError);
    return error as InputError;
  }
  throw new Error('Expected an InputError');
}

describe('operations/agentic-search-readiness/native-engine', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function write(filename: string, text: string): string {
    const file = path.join(root, filename);
    fs.writeFileSync(file, text, 'utf8');
    return file;
  }

  function writeZip(filename: string, members: Record<string, string>): string {
    const file = path.join(root, filename);
    fs.writeFileSync(file, buildZip(Object.entries(members).map(([name, data]) => ({name, data}))));
    return file;
  }

  function bundle(): string[] {
    return [
      writeZip('site.zip', {'sites/SiteUS/site.xml': SITE}),
      write('catalog.xml', CATALOG),
      write('catalog-001.xml', STOREFRONT),
      write('inventory.xml', INVENTORY),
      write('pricebooks.xml', PRICEBOOKS),
    ];
  }

  describe('NativeEngineTests', () => {
    it('explicitly empty inventory records produce an export note', async () => {
      for (const records of ['<records/>', '<records> </records>']) {
        const inventory = write(
          'inventory.xml',
          '<inventory><inventory-list><header list-id="online"><default-instock>false</default-instock></header>' +
            records +
            '</inventory-list></inventory>',
        );
        const result = await analyze(await loadInputs([inventory]), NO_SCOPE);
        const checks = byId(result);
        for (const id of ['inventory_duplicate_records', 'inventory_missing_id', 'invalid_quantity_type']) {
          expect(checks[id].status).to.equal('passed');
          expect(checks[id].affected_scope!.assessed_count).to.equal(0);
        }
        const notes = result.input_warnings.filter((note) => note.code === 'inventory_records_empty');
        expect(notes).to.have.length(1);
        expect(notes[0].detail).to.include('online');
        expect(notes[0].detail).to.include('inventory.xml');
        const html = renderHtml(result);
        const exportNotes = html.split('<h2>Export details to confirm</h2>')[1].split('</section>')[0];
        expect(exportNotes).to.include('no stock records');
        expect(exportNotes).to.include('online');
      }
    });

    it('an absent inventory records section leaves the record checks unassessed', async () => {
      const inventory = write(
        'inventory.xml',
        '<inventory><inventory-list><header list-id="online"><default-instock>false</default-instock></header>' +
          '</inventory-list></inventory>',
      );
      const result = await analyze(await loadInputs([inventory]), NO_SCOPE);
      const checks = byId(result);
      for (const id of ['inventory_duplicate_records', 'inventory_missing_id', 'invalid_quantity_type']) {
        expect(checks[id].status).to.equal('not_assessed');
        const explanation = checks[id].missing_inputs.join(' ');
        expect(explanation).to.include('records section');
        expect(explanation).to.include('online');
        expect(explanation).to.include('inventory.xml');
      }
      expect(result.assessment_complete).to.equal(false);
      const html = renderHtml(result);
      expect(html).to.include('Information Needed');
      expect(html).to.include('records section');
      expect(result.input_warnings.some((note) => note.code === 'inventory_records_empty')).to.equal(false);
    });

    it('a missing inventory records section preserves findings from other lists', async () => {
      const inventory = write(
        'inventory.xml',
        '<inventory>' +
          '<inventory-list><header list-id="missing"/></inventory-list>' +
          '<inventory-list><header list-id="populated"/><records>' +
          '<record product-id="p"><allocation>bad</allocation></record>' +
          '<record product-id="p"/><record/>' +
          '</records></inventory-list></inventory>',
      );
      const result = await analyze(await loadInputs([inventory]), NO_SCOPE);
      const checks = byId(result);
      for (const id of ['inventory_duplicate_records', 'inventory_missing_id', 'invalid_quantity_type']) {
        expect(checks[id].status).to.equal('failed');
        expect(checks[id].findings).to.not.be.empty;
        expect(checks[id].missing_inputs.join(' ')).to.include('missing');
      }
      expect(result.assessment_complete).to.equal(false);
    });

    it('inventory record coverage is tracked per list', async () => {
      for (const [section, status, warningCount] of [
        ['<records/>', 'passed', 1],
        ['', 'not_assessed', 0],
      ] as const) {
        const inventory = write(
          'inventory.xml',
          '<inventory>' +
            '<inventory-list><header list-id="empty"/>' +
            section +
            '</inventory-list>' +
            '<inventory-list><header list-id="populated"/><records>' +
            '<record product-id="p"><allocation>0</allocation></record>' +
            '</records></inventory-list></inventory>',
        );
        const result = await analyze(await loadInputs([inventory]), NO_SCOPE);
        const checks = byId(result);
        for (const id of ['inventory_duplicate_records', 'inventory_missing_id', 'invalid_quantity_type']) {
          expect(checks[id].status, section).to.equal(status);
        }
        const notes = result.input_warnings.filter((note) => note.code === 'inventory_records_empty');
        expect(notes, section).to.have.length(warningCount);
        if (notes.length > 0) {
          expect(notes[0].detail).to.include("'empty'");
          expect(notes[0].detail).to.not.include('populated');
        }
      }
    });

    it('a representative bundle keeps valid inheritance, zero stock and zero price', async () => {
      const result = await analyze(await loadInputs(bundle()), {
        startedAt: STARTED_AT,
        catalogIds: ['master', 'store'],
        siteId: 'SiteUS',
      });
      expect(result).to.not.have.property('input_errors');
      const checks = byId(result);
      expect(new Set(Object.keys(checks))).to.deep.equal(new Set(CHECK_DEFINITIONS.keys()));
      expect(checks['product_name_missing'].status).to.equal('passed');
      expect(checks['content_short_description_coverage'].status).to.equal('passed');
      expect(checks['invalid_quantity_type'].status).to.equal('passed');
      expect(checks['price_base_qty_one_missing'].status).to.equal('passed');
      expect(checks['price_base_qty_one_missing'].findings).to.deep.equal([]);
      expect(checks['price_base_qty_one_missing'].affected_scope!.assessed_count).to.equal(2);
      expect(result.review_scope.required_check_ids).to.not.include('price_base_qty_one_missing');
      expect(checks['price_record_invalid'].status).to.equal('passed');
      expect(result.tool_version).to.equal(RULES_VERSION);
      expect(result.input_format).to.equal('Business Manager exports (XML)');
    });

    it('measurements count only the selected catalogs', async () => {
      const result = await analyze(await loadInputs(bundle()), {
        startedAt: STARTED_AT,
        catalogIds: ['master'],
        siteId: 'SiteUS',
      });
      expect(result.measurements.catalogs).to.equal(1);
      expect(result.measurements.product_definitions).to.equal(2);
    });

    it('the sole site catalog binding selects all supplied catalogs', async () => {
      const result = await analyze(await loadInputs(bundle()), NO_SCOPE);
      const checks = byId(result);
      expect(checks['id_duplicate'].status).to.equal('passed');
      expect(checks['flag_online_invalid_bool'].status).to.equal('passed');
      for (const key of [
        'product_name_missing',
        'content_short_description_coverage',
        'missing_image_url',
        'variation_graph_cycle',
        'category_product_unknown',
      ]) {
        expect(checks[key].missing_inputs).to.not.include(
          'Confirm which catalogs belong to this site when supplying exports from multiple catalogs.',
        );
      }
      expect(checks['product_name_missing'].status).to.equal('passed');
      expect(result.measurements.catalogs).to.equal(2);
      expect(result.assessment_complete).to.equal(true);
    });

    it('the default catalog selection reports cycle and description observations', async () => {
      const first = write(
        'first.xml',
        `<catalog catalog-id="first">
          <product product-id="a"><variations><variants><variant product-id="b"/></variants></variations></product>
          <product product-id="b"><variations><variants><variant product-id="a"/></variants></variations></product>
        </catalog>`,
      );
      const second = write(
        'second.xml',
        `<catalog catalog-id="second">
          <product product-id="draft"><short-description>TODO</short-description></product>
        </catalog>`,
      );
      const result = await analyze(await loadInputs([first, second]), NO_SCOPE);
      const checks = byId(result);

      const cycle = checks['variation_graph_cycle'];
      expect(cycle.status).to.equal('failed');
      expect(cycle.findings[0].examples).to.deep.equal(['a > b > a']);
      expect(cycle.missing_inputs).to.deep.equal([]);

      const placeholder = checks['content_placeholder'];
      expect(placeholder.status).to.equal('review');
      expect(placeholder.findings[0].count).to.equal(1);
      expect(placeholder.findings[0].examples[0]).to.include('second/draft:');
      expect(placeholder.missing_inputs).to.deep.equal([]);
    });

    it('a multi-catalog bundle reports intrinsic source defects without customer intent', async () => {
      const bad = write(
        'bad.xml',
        `<catalog catalog-id="one">
          <product product-id=""/>
          <product product-id=" spaced "/>
          <product product-id="bad"><online-flag>maybe</online-flag>
            <searchable-flag>maybe</searchable-flag>
            <variations><variants><variant product-id="bad"/><variant product-id="bad"/></variants></variations>
            <images><image-group view-type="large"><image path="javascript:bad"/></image-group></images>
          </product>
          <product product-id="bad"/>
          <category category-id="repeated"/><category category-id="repeated"/>
        </catalog>`,
      );
      const other = write('other.xml', '<catalog catalog-id="two"><product product-id="good"/></catalog>');
      const result = await analyze(await loadInputs([bad, other]), NO_SCOPE);
      expect(result).to.not.have.property('input_errors');
      const checks = byId(result);
      for (const key of [
        'missing_id',
        'invalid_id_format',
        'id_duplicate',
        'flag_online_invalid_bool',
        'flag_searchable_invalid_bool',
        'link_self_reference',
        'link_duplicate_reference',
        'category_duplicate',
        'image_path_invalid',
      ]) {
        expect(checks[key].status, key).to.equal('failed');
        expect(checks[key].findings, key).to.not.be.empty;
        expect(checks[key].missing_inputs, key).to.deep.equal([]);
      }
      for (const key of ['product_name_missing', 'missing_image_url']) {
        expect(checks[key].status).to.equal('failed');
      }
      expect(checks['product_name_missing'].findings).to.not.be.empty;
      expect(checks['variation_graph_cycle'].status).to.equal('passed');
      expect(result.assessment_complete).to.equal(true);
    });

    it('a multi-site bundle reports raw values without selecting a storefront', async () => {
      const archive = writeZip('sites.zip', {
        'sites/One/site.xml': '<site site-id="One"><site-catalog>store</site-catalog></site>',
        'sites/Two/site.xml': '<site site-id="Two"><site-catalog>store</site-catalog></site>',
        'catalogs/store/catalog.xml': `<catalog catalog-id="store">
              <product product-id=" padded "><online-flag site-id="One">invalid</online-flag></product>
            </catalog>`,
      });
      const result = await analyze(await loadInputs([archive]), NO_SCOPE);
      const checks = byId(result);
      expect(result).to.not.have.property('input_errors');
      expect(result.site_id).to.equal(null);
      expect(checks['invalid_id_format'].status).to.equal('failed');
      expect(checks['flag_online_invalid_bool'].status).to.equal('failed');
      expect(checks['product_name_missing'].status).to.equal('not_assessed');
      expect(checks['missing_image_url'].status).to.equal('not_assessed');
      expect(checks['product_name_missing'].findings).to.be.empty;
    });

    it('the same product ID in different catalogs is not a duplicate definition', async () => {
      const paths = ['master', 'store'].map((name) =>
        write(`${name}.xml`, `<catalog catalog-id="${name}"><product product-id="shared"/></catalog>`),
      );
      const result = await analyze(await loadInputs(paths), NO_SCOPE);
      const check = byId(result)['id_duplicate'];
      expect(check.status).to.equal('passed');
      expect(check.findings).to.be.empty;
    });

    it('a broken file prevents partial data from producing product corrections', async () => {
      const paths = [...bundle(), write('broken.xml', "<catalog catalog-id='missing'><product>")];
      const data = await loadInputs(paths);
      const error = await expectInputError(
        analyze(data, {startedAt: STARTED_AT, catalogIds: ['master', 'store'], siteId: 'SiteUS'}),
      );
      expect(error.errors).to.deep.equal(data.inputErrors);
      expect(error.errors[0].code).to.equal('invalid_xml');
    });

    it('an unknown selected catalog and site are actionable input errors', async () => {
      const error = await expectInputError(
        analyze(await loadInputs(bundle()), {startedAt: STARTED_AT, catalogIds: ['not-supplied'], siteId: 'OtherSite'}),
      );
      expect(new Set(error.errors.map((item) => item.code))).to.deep.equal(
        new Set(['site_scope_missing', 'catalog_scope_missing']),
      );
    });

    it('input failures raise before any domain checks', async () => {
      // The reference test also asserts that no check runner was called. Here `prepareDataset` is the step that
      // raises, and `analyze` calls it before any runner, so the raise itself is what is asserted.
      const data = await loadInputs(bundle());
      const diagnostic = {source: 'broken.xml', code: 'invalid_xml', detail: 'Malformed export'};
      const broken = await loadInputs(bundle());
      broken.inputErrors.push(diagnostic);
      const cases: Array<[typeof data, string[], string, Array<Record<string, string>>]> = [
        [broken, ['master', 'store'], 'SiteUS', [diagnostic]],
        [
          createParsingResult({dataset: createDataset()}),
          [],
          '',
          [{source: 'downloaded exports', code: 'native_exports_missing'}],
        ],
        [data, ['missing'], 'SiteUS', [{source: 'assessment settings', code: 'catalog_scope_missing'}]],
        [data, ['master', 'store'], 'OtherSite', [{source: 'assessment settings', code: 'site_scope_missing'}]],
      ];
      for (const [dataset, catalogIds, siteId, expected] of cases) {
        const originalErrors = [...dataset.inputErrors];
        let raised: InputError | undefined;
        try {
          prepareDataset(dataset, {catalogIds, siteId});
        } catch (error) {
          raised = error as InputError;
        }
        const label = expected[0].code;
        expect(raised, label).to.be.instanceOf(InputError);
        expect(raised, label).to.be.instanceOf(Error);
        expect(raised!.errors, label).to.have.length(expected.length);
        for (const [index, wanted] of expected.entries()) {
          const error = raised!.errors[index];
          for (const [key, value] of Object.entries(wanted)) {
            expect((error as unknown as Record<string, string>)[key], label).to.equal(value);
          }
          expect(error.detail, label).to.not.be.empty;
          expect(raised!.message).to.include(error.code);
          expect(raised!.message).to.include(error.source);
          expect(raised!.message).to.include(error.detail);
        }
        expect(dataset.inputErrors, label).to.deep.equal(originalErrors);
        expect(raised!.errors, label).to.not.equal(dataset.inputErrors);
      }
    });

    it('the wrapped product format cannot be treated as an empty native catalog', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="x"><products><product id="p"/></products></catalog>');
      const data = await loadInputs([file]);
      expect(data.dataset.catalogs).to.deep.equal([]);
      expect(data.inputErrors[0].detail).to.include('standard Business Manager catalog export');
    });

    it('a non-native catalog marker requires the original export', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="x" site="SiteUS"><product product-id="p"/></catalog>');
      const data = await loadInputs([file]);
      expect(data.dataset.catalogs).to.deep.equal([]);
      expect(data.inputErrors[0].detail).to.include('Export the original catalog from Business Manager');
    });

    it('empty input does not claim a complete assessment', async () => {
      const error = await expectInputError(analyze(await loadInputs([]), NO_SCOPE));
      expect(error.errors.map((item) => item.code)).to.deep.equal(['input_error']);
      expect(error.errors[0].detail).to.include('No input paths');
    });

    it('unsupported-only XML requires Business Manager exports instead of returning checks', async () => {
      const file = write('foo.xml', '<foo/>');
      const error = await expectInputError(analyze(await loadInputs([file]), NO_SCOPE));
      expect(error.errors[0].code).to.equal('native_exports_missing');
      expect(error.errors[0].detail).to.include('In Business Manager, export');
    });

    it('a ZIP without XML is an input failure', async () => {
      const archive = writeZip('site.zip', {'instructions.txt': 'Export XML before running the checker.'});
      const data = await loadInputs([archive]);
      const error = await expectInputError(analyze(data, NO_SCOPE));
      expect(error.errors).to.deep.equal(data.inputErrors);
      expect(error.errors).to.not.be.empty;
    });

    it('irrelevant extra XML in a site ZIP does not invalidate native data', async () => {
      const archive = writeZip('site.zip', {'catalogs/master/catalog.xml': CATALOG, 'unrelated.xml': '<foo/>'});
      const result = await analyze(await loadInputs([archive]), NO_SCOPE);
      expect(result).to.not.have.property('input_errors');
      expect(byId(result)['missing_id'].status).to.equal('passed');
      expect(result.input_warnings[0].code).to.equal('unsupported_xml');
    });

    it('a site-only export is valid input with unassessed business checks', async () => {
      const file = write('site.xml', SITE);
      const result = await analyze(await loadInputs([file]), NO_SCOPE);
      expect(result).to.not.have.property('input_errors');
      expect(result.assessment_complete).to.equal(false);
      expect(result.checks.every((check) => check.status === 'not_assessed')).to.equal(true);
    });

    it('an empty native catalog is recognized instead of unsupported', async () => {
      const file = write('catalog.xml', '<catalog catalog-id="empty"/>');
      const result = await analyze(await loadInputs([file]), NO_SCOPE);
      expect(result).to.not.have.property('input_errors');
      expect(result.checks).to.not.be.empty;
      expect(result.checks.every((check) => check.findings.length === 0)).to.equal(true);
      expect(result.assessment_complete).to.equal(false);
    });

    it('a shared master does not create site content fixes for an unconfirmed brand', async () => {
      const paths = bundle();
      write('catalog.xml', CATALOG.replace('</catalog>', '<product product-id="other-brand"/></catalog>'));
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master', 'store'],
        siteId: 'SiteUS',
      });
      const checks = byId(result);
      expect(checks['product_name_missing'].status).to.equal('passed');
      expect(checks['product_name_missing'].missing_inputs).to.deep.equal([]);
      expect(checks['content_short_description_coverage'].status).to.equal('passed');
      expect(checks['content_short_description_coverage'].missing_inputs).to.deep.equal([]);
      expect(checks['missing_image_url'].status).to.equal('passed');
      expect(checks['missing_image_url'].findings).to.deep.equal([]);
      expect(checks['category_missing_unknown'].status).to.equal('failed');
      expect(checks['category_missing_unknown'].findings[0].examples).to.deep.equal(['other-brand']);
      expect(result.assessment_complete).to.equal(true);
      const warning = result.input_warnings.find((item) => item.code === 'site_membership_unconfirmed')!;
      expect(warning.detail).to.include('other-brand');
      expect(result.measurements.source_scope.unconfirmed_site_family_count).to.equal(1);
    });

    it('an absent name is reported with known site membership', async () => {
      const paths = bundle();
      let badCatalog = CATALOG.replace('<display-name xml:lang="en-US">Hat 😀</display-name>', '');
      badCatalog = badCatalog.replace(
        '<images><image-group view-type="large"><image path="hat.jpg"/></image-group></images>',
        '',
      );
      write('catalog.xml', badCatalog.replace('</catalog>', '<product product-id="other-brand"/></catalog>'));
      // A storefront product definition establishes intended membership even
      // when its category assignment is genuinely missing.
      write(
        'catalog-001.xml',
        '<catalog catalog-id="store"><category category-id="hats"/><product product-id="parent"/></catalog>',
      );
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master', 'store'],
        siteId: 'SiteUS',
      });
      const checks = byId(result);
      for (const key of ['product_name_missing', 'missing_image_url']) {
        expect(checks[key].status, key).to.equal('failed');
      }
      expect(checks['product_name_missing'].findings).to.not.be.empty;
      expect(checks['missing_image_url'].findings[0].examples).to.deep.equal(['parent']);
      expect(checks['category_missing_unknown'].status).to.equal('failed');
      expect(checks['category_missing_unknown'].findings[0].examples).to.deep.equal(['other-brand', 'parent']);
      expect(result.assessment_complete).to.equal(true);
    });

    it('no confirmed storefront members leaves conditional requirements unassessed', async () => {
      const paths = bundle();
      write('catalog-001.xml', '<catalog catalog-id="store"><category category-id="hats"/></catalog>');
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master', 'store'],
        siteId: 'SiteUS',
      });
      const checks = byId(result);
      for (const key of ['product_name_missing', 'missing_image_url']) {
        expect(checks[key].status, key).to.equal('not_assessed');
      }
      expect(checks['category_missing_unknown'].status).to.equal('failed');
      expect(checks['missing_id'].status).to.equal('passed');
      expect(result.input_warnings.some((warning) => warning.code === 'site_membership_unconfirmed')).to.equal(true);
    });

    it('shared master integrity checks still inspect unconfirmed products', async () => {
      const paths = bundle();
      write('catalog.xml', CATALOG.replace('</catalog>', '<product product-id=" other-brand "/></catalog>'));
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master', 'store'],
        siteId: 'SiteUS',
      });
      const check = byId(result)['invalid_id_format'];
      expect(check.status).to.equal('failed');
      expect(
        check.findings.some((finding) => finding.examples.some((example) => example.includes('other-brand'))),
      ).to.equal(true);
    });

    it('a missing assigned storefront never turns all master products into site members', async () => {
      const paths = bundle().filter((file) => path.basename(file) !== 'catalog-001.xml');
      write('catalog.xml', CATALOG.replace('</catalog>', '<product product-id="other-brand"/></catalog>'));
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master'],
        siteId: 'SiteUS',
      });
      const checks = byId(result);
      for (const key of ['product_name_missing', 'missing_image_url']) {
        expect(checks[key].status, key).to.equal('not_assessed');
        expect(checks[key].findings, key).to.deep.equal([]);
      }
      expect(checks['category_missing_unknown'].status).to.equal('failed');
      const warning = result.input_warnings.find((item) => item.code === 'site_catalog_export_missing')!;
      expect(warning.detail).to.include('store');
      expect(warning.detail).to.include('In Business Manager, export');
      expect(result.assessment_complete).to.equal(false);
    });

    it('stock and price observations remain assessable with a missing storefront', async () => {
      const paths = bundle().filter((file) => path.basename(file) !== 'catalog-001.xml');
      const result = await analyze(await loadInputs(paths), {
        startedAt: STARTED_AT,
        catalogIds: ['master'],
        siteId: 'SiteUS',
      });
      const checks = byId(result);
      expect(checks['invalid_quantity_type'].status).to.equal('passed');
      expect(checks['price_record_invalid'].status).to.equal('passed');
      expect(checks['product_name_missing'].status).to.equal('not_assessed');
      expect(checks['missing_image_url'].status).to.equal('not_assessed');
      expect(result.assessment_complete).to.equal(false);
      expect(result.input_warnings.some((warning) => warning.code === 'site_catalog_export_missing')).to.equal(true);
    });
  });
});
