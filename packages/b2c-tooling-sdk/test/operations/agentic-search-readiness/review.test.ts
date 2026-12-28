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
import {gzipSync} from 'node:zlib';
import {InputError} from '../../../src/operations/agentic-search-readiness/engine.js';
import {
  defaultReportDirectory,
  readReport,
  reviewExports,
  type ReadinessReport,
} from '../../../src/operations/agentic-search-readiness/review.js';
import {buildZip} from './zip-test-helper.js';

const CATALOG = `<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="store">
 <category category-id="shoes"/>
 <product product-id="P"><display-name xml:lang="en-US">Trail shoe 👟</display-name>
  <short-description xml:lang="en-US">Waterproof trail shoe.</short-description>
  <long-description xml:lang="en-US">Waterproof trail shoe with a durable outsole for outdoor trails.</long-description>
  <online-flag>true</online-flag><searchable-flag>true</searchable-flag>
  <images><image-group view-type="large"><image path="shoes/P.jpg"/></image-group></images>
 </product><category-assignment product-id="P" category-id="shoes"/>
</catalog>`;
const INVENTORY = `<inventory xmlns="http://www.demandware.com/xml/impex/inventory/2007-05-31"><inventory-list>
 <header list-id="stock"><default-instock>false</default-instock></header>
 <records><record product-id="P"><allocation>0</allocation><perpetual>false</perpetual></record></records>
</inventory-list></inventory>`;
const PRICES = `<pricebooks xmlns="http://www.demandware.com/xml/impex/pricebook/2006-10-31"><pricebook>
 <header pricebook-id="usd"><currency>USD</currency><online-flag>true</online-flag></header>
 <price-tables><price-table product-id="P"><amount quantity="1">0</amount></price-table></price-tables>
</pricebook></pricebooks>`;
const SITE = `<preferences xmlns="http://www.demandware.com/xml/impex/preferences/2007-03-31"><standard-preferences><all-instances>
 <preference preference-id="SiteCatalog">store</preference>
 <preference preference-id="SiteInventoryList">stock</preference>
 <preference preference-id="SitePriceBooks"><value>usd</value></preference>
 <preference preference-id="SiteLocales">en_US</preference>
</all-instances></standard-preferences></preferences>`;

const STARTED_AT = new Date(Date.UTC(2026, 10, 17));

function sha256(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function inputError(promise: Promise<unknown>): Promise<InputError> {
  try {
    await promise;
  } catch (error) {
    expect(error).to.be.instanceOf(InputError);
    return error as InputError;
  }
  throw new Error('Expected an InputError');
}

describe('operations/agentic-search-readiness/review', () => {
  let root: string;
  let exports: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
    exports = path.join(root, 'exports');
    fs.mkdirSync(exports);
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  function bundle(options: {catalog?: string; sites?: string[]} = {}): void {
    fs.writeFileSync(path.join(exports, 'catalog.xml'), options.catalog ?? CATALOG);
    fs.writeFileSync(path.join(exports, 'inventory.xml'), INVENTORY);
    fs.writeFileSync(path.join(exports, 'pricebooks.xml'), PRICES);
    const members = (options.sites ?? ['US']).map((site) => ({name: `sites/${site}/preferences.xml`, data: SITE}));
    fs.writeFileSync(path.join(exports, 'site.zip'), buildZip(members));
  }

  function fullArchive(catalog = CATALOG): string {
    const archive = path.join(exports, 'site.zip');
    fs.writeFileSync(
      archive,
      buildZip([
        {name: 'legacy-export/sites/US/preferences.xml', data: SITE},
        {name: 'legacy-export/catalogs/store/catalog.xml', data: catalog},
        {name: 'legacy-export/inventory/stock.xml', data: INVENTORY},
        {name: 'legacy-export/pricebooks/usd.xml', data: PRICES},
      ]),
    );
    return archive;
  }

  const report = (name = 'report') => path.join(root, name);

  type Result = ReadinessReport;

  function readResult(output: string): Result {
    return JSON.parse(fs.readFileSync(path.join(output, 'results.json'), 'utf8')) as Result;
  }

  function checksOf(result: Result, id: string): Result['checks'][number] {
    return result.checks.find((row) => row.error_code === id)!;
  }

  describe('reviewExports', () => {
    it('generates reports from an export directory', async () => {
      bundle();
      const output = report();
      const outcome = await reviewExports([exports], {output, startedAt: STARTED_AT});
      expect(outcome.reportDirectory).to.equal(output);
      expect(new Set(fs.readdirSync(output))).to.deep.equal(
        new Set(['results.html', 'results.json', 'checks.csv', 'affected-products.csv']),
      );
      const result = readResult(output);
      expect(result).to.not.have.property('input_errors');
      expect(result.checks.some((check) => check.status === 'not_assessed')).to.equal(true);
      expect(outcome.report).to.deep.equal(result);
      expect(outcome.report).to.not.have.property('_affected_entities');
    });

    it('records a genuine source issue with an affected example', async () => {
      bundle({catalog: CATALOG.replace('<online-flag>true', '<online-flag>wrong')});
      const output = report();
      await reviewExports([path.join(exports, 'catalog.xml')], {output, startedAt: STARTED_AT});
      const check = checksOf(readResult(output), 'flag_online_invalid_bool');
      expect(check.status).to.equal('failed');
      expect(JSON.stringify(check.findings)).to.include('P');
    });

    it('rejects a malformed file as an input error without writing a report', async () => {
      bundle({catalog: CATALOG + '<broken'});
      const output = report();
      const error = await inputError(reviewExports([exports], {output}));
      expect(error.errors.some((item) => item.code === 'invalid_xml' && item.source.includes('catalog.xml'))).to.equal(
        true,
      );
      expect(error.message).to.include('[invalid_xml]');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('collects input errors without publishing partial results', async () => {
      bundle();
      fs.writeFileSync(path.join(exports, 'broken.xml'), '<catalog>');
      const output = report();
      const error = await inputError(reviewExports([exports], {catalogIds: ['missing'], output}));
      expect(error.message).to.include('[invalid_xml]');
      expect(error.message).to.include('[catalog_scope_missing]');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('treats a missing file and an unknown site or catalog as input errors', async () => {
      bundle();
      const cases: Array<[string[], {siteId?: string; catalogIds?: string[]}, string]> = [
        [[path.join(exports, 'missing.xml')], {}, 'missing.xml'],
        [[exports], {siteId: 'missing'}, '[site_scope_missing]'],
        [[exports], {catalogIds: ['missing']}, '[catalog_scope_missing]'],
      ];
      for (const [inputs, scope, diagnostic] of cases) {
        const output = report();
        const error = await inputError(reviewExports(inputs, {...scope, output}));
        expect(error.message).to.include(diagnostic);
        expect(fs.existsSync(output), diagnostic).to.equal(false);
      }
    });

    it('does not let an ignored CSV hide XML input errors', async () => {
      fs.writeFileSync(path.join(exports, 'catalog.csv'), 'ID,name\nP,Hat\n');
      fs.writeFileSync(path.join(exports, 'broken.xml'), '<catalog>');
      const output = report();
      const error = await inputError(reviewExports([exports], {output}));
      expect(error.message).to.include('[invalid_xml]');
      expect(error.message).to.not.include('--default-locale');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('does not assume a customer scope for multi-site input and records the scope gap', async () => {
      bundle({sites: ['US', 'CA']});
      const output = report();
      const {report: result} = await reviewExports([exports], {output});
      const content = result.checks.find((row) => row.error_code === 'product_name_missing')!;
      expect(content.status).to.equal('not_assessed');
      expect(result).to.not.have.property('requirements');
      expect(result.site_id).to.equal(null);
      expect(result.assessment_complete).to.equal(false);
      expect(result.review_scope.scope_gaps).to.include('Select one site from the site-export archive');
    });

    it('runs a full legacy site archive without separate XML files and leaves it unchanged', async () => {
      const archive = fullArchive();
      const before = sha256(archive);
      const output = report('archive-report');
      await reviewExports([archive], {output});
      const result = readResult(output);
      expect(result).to.not.have.property('input_errors');
      expect(result.sources).to.have.length(4);
      expect(result.checks.some((check) => check.status === 'passed')).to.equal(true);
      expect(sha256(archive)).to.equal(before);
      expect(fs.readdirSync(exports)).to.deep.equal(['site.zip']);
    });

    it('scopes the review by site and catalog IDs', async () => {
      bundle({sites: ['US', 'CA']});
      fs.writeFileSync(path.join(exports, 'other.xml'), '<catalog catalog-id="other"><product/></catalog>');
      const output = report('scoped-report');
      await reviewExports([exports], {siteId: 'US', catalogIds: ['store'], output});
      const result = readResult(output);
      expect(result.site_id).to.equal('US');
      expect(result.measurements.catalogs).to.equal(1);
      expect(result.measurements.product_definitions).to.equal(1);
      expect(checksOf(result, 'invalid_id_format').affected_scope!.catalog_ids).to.deep.equal(['store']);
    });

    it('rejects an internal wrapped catalog without customer data corrections', async () => {
      const wrapped = '<catalog site="US" export-type="full"><products><product product-id="P"/></products></catalog>';
      const archive = fullArchive(wrapped);
      const output = report('wrong-format-report');
      const error = await inputError(reviewExports([archive], {output}));
      expect(error.message).to.include('standard Business Manager catalog export');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('never overwrites an existing report directory or changes the inputs', async () => {
      bundle();
      const output = report();
      fs.mkdirSync(output);
      const sentinel = path.join(output, 'results.html');
      fs.writeFileSync(sentinel, 'Keep this report');
      const hashes = () =>
        Object.fromEntries(fs.readdirSync(exports).map((name) => [name, sha256(path.join(exports, name))]));
      const before = hashes();
      let raised: unknown;
      try {
        await reviewExports([exports], {output});
      } catch (error) {
        raised = error;
      }
      expect(raised).to.be.instanceOf(Error);
      expect(fs.readFileSync(sentinel, 'utf8')).to.equal('Keep this report');
      expect(fs.readdirSync(output)).to.deep.equal(['results.html']);
      expect(hashes()).to.deep.equal(before);
    });

    it('rejects an existing report directory before reading the exports', async () => {
      bundle({catalog: CATALOG + '<broken'});
      const output = report();
      fs.mkdirSync(output);
      fs.writeFileSync(path.join(output, 'results.html'), 'Keep this report');
      let raised: unknown;
      try {
        await reviewExports([exports], {output});
      } catch (error) {
        raised = error;
      }
      expect(raised).to.be.instanceOf(Error);
      expect(raised).not.to.be.instanceOf(InputError);
      expect((raised as Error).message).to.equal(
        `The report directory ${output} already exists. Write the report to a new directory.`,
      );
      expect(fs.readdirSync(output)).to.deep.equal(['results.html']);
      expect(fs.readFileSync(path.join(output, 'results.html'), 'utf8')).to.equal('Keep this report');
    });

    it('treats an empty export folder as an input error', async () => {
      const output = report();
      const error = await inputError(reviewExports([exports], {output}));
      expect(error.message).to.include('contains no supported XML');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('requires at least one input', async () => {
      const error = await inputError(reviewExports([], {output: report()}));
      expect(error.errors[0].code).to.equal('native_exports_missing');
      expect(error.errors[0].detail).to.include('No exported files were selected');
    });

    it('treats unsupported XML as an input error rather than a successful zero-issue run', async () => {
      const file = path.join(exports, 'other.xml');
      fs.writeFileSync(file, '<unrelated/>');
      const output = report();
      const error = await inputError(reviewExports([file], {output}));
      expect(error.message).to.include('No supported Business Manager exports');
      expect(error.message).to.include('[native_exports_missing]');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('rejects explicit CSV inputs without writing a report', async () => {
      bundle();
      for (const suffix of ['.csv', '.csv.gz']) {
        const file = path.join(exports, `catalog${suffix}`);
        const content = Buffer.from('ID,name\nP,Trail shoe\n');
        fs.writeFileSync(file, suffix.endsWith('.gz') ? gzipSync(content) : content);
        for (const includeXml of [false, true]) {
          const output = report(`${suffix}${includeXml}`);
          const inputs = includeXml ? [file, path.join(exports, 'catalog.xml')] : [file];
          const error = await inputError(reviewExports(inputs, {siteId: 'US', catalogIds: ['store'], output}));
          expect(error.errors.some((item) => item.code === 'unsupported_file')).to.equal(true);
          expect(error.message.toLowerCase()).to.include('xml');
          expect(error.message).to.include(path.basename(file));
          expect(fs.existsSync(output)).to.equal(false);
        }
      }
    });

    it('gives actionable errors when the byte or file limit is exceeded', async () => {
      bundle();
      const limited = report('limited');
      const bytes = await inputError(
        reviewExports([path.join(exports, 'catalog.xml')], {maxBytes: 10, output: limited}),
      );
      expect(bytes.message).to.match(/byte limit/i);
      expect(fs.existsSync(limited)).to.equal(false);

      const files = await inputError(reviewExports([exports], {maxFiles: 1, output: report('few-files')}));
      expect(files.message).to.match(/file-count limit/i);
    });

    it('clears the original finding after the export is corrected and re-exported', async () => {
      bundle({catalog: CATALOG.replace('<online-flag>true', '<online-flag>wrong')});
      const catalog = path.join(exports, 'catalog.xml');
      const first = report('first');
      await reviewExports([catalog], {output: first});
      expect(checksOf(readResult(first), 'flag_online_invalid_bool').status).to.equal('failed');
      fs.writeFileSync(catalog, CATALOG);
      const second = report('second');
      await reviewExports([catalog], {output: second});
      expect(checksOf(readResult(second), 'flag_online_invalid_bool').status).to.equal('passed');
      expect(fs.statSync(path.join(first, 'results.json')).isFile()).to.equal(true);
    });

    it('ignores CSV files beside valid XML during directory discovery', async () => {
      bundle();
      fs.writeFileSync(path.join(exports, 'catalog.csv'), 'ID,name\nCSV,CSV product\n');
      fs.writeFileSync(path.join(exports, 'catalog.csv.gz'), gzipSync('ID,name\nGZIP,Compressed product\n'));
      const output = report();
      await reviewExports([exports], {output});
      const result = readResult(output);
      expect(result).to.not.have.property('input_errors');
      expect(result.sources).to.have.length(4);
      expect(JSON.stringify(result.sources).toLowerCase()).to.not.include('.csv');
      expect(result.measurements.product_definitions).to.equal(1);
      expect(fs.statSync(path.join(output, 'checks.csv')).isFile()).to.equal(true);
      expect(fs.statSync(path.join(output, 'affected-products.csv')).isFile()).to.equal(true);
    });

    it('treats a CSV-only folder as having no exports and writes no report', async () => {
      fs.writeFileSync(path.join(exports, 'catalog.csv'), 'ID,name\nP,Trail shoe\n');
      fs.writeFileSync(path.join(exports, 'catalog.csv.gz'), gzipSync('ID,name\nP,Trail shoe\n'));
      const output = report();
      const error = await inputError(reviewExports([exports], {output}));
      expect(error.message).to.include('contains no supported XML');
      expect(fs.existsSync(output)).to.equal(false);
    });

    it('writes to the default report directory next to the exports', async () => {
      bundle();
      const outcome = await reviewExports([exports]);
      expect(path.dirname(outcome.reportDirectory)).to.equal(path.join(exports, 'reports'));
      expect(path.basename(outcome.reportDirectory)).to.match(/^\d{8}-\d{6}-[0-9a-f]{6}$/);
      expect(fs.existsSync(path.join(outcome.reportDirectory, 'results.json'))).to.equal(true);
    });
  });

  describe('defaultReportDirectory', () => {
    it('uses reports/<UTC YYYYMMDD-HHMMSS>-<6 hex> inside the first input directory', async () => {
      const directory = await defaultReportDirectory([exports], new Date(Date.UTC(2026, 0, 15, 12, 0, 0)));
      expect(path.dirname(directory)).to.equal(path.join(exports, 'reports'));
      expect(path.basename(directory)).to.match(/^20260115-120000-[0-9a-f]{6}$/);
    });

    it('uses the parent of a file input', async () => {
      const file = path.join(exports, 'catalog.xml');
      fs.writeFileSync(file, CATALOG);
      const directory = await defaultReportDirectory([file], new Date(Date.UTC(2026, 11, 31, 23, 59, 59)));
      expect(path.dirname(directory)).to.equal(path.join(exports, 'reports'));
      expect(path.basename(directory)).to.match(/^20261231-235959-[0-9a-f]{6}$/);
    });

    it('differs between calls in the same second', async () => {
      const now = new Date(Date.UTC(2026, 0, 15));
      const names = new Set<string>();
      for (let index = 0; index < 5; index++) names.add(await defaultReportDirectory([exports], now));
      expect(names.size).to.be.greaterThan(1);
    });
  });

  describe('readReport', () => {
    for (const checks of [undefined, null, {}, 'invalid']) {
      it(`rejects a malformed report with checks ${JSON.stringify(checks)}`, async () => {
        const file = path.join(root, 'results.json');
        fs.writeFileSync(file, JSON.stringify({schema_version: 2, checks}));

        let raised: Error | undefined;
        try {
          await readReport(file);
        } catch (error) {
          raised = error as Error;
        }
        expect(raised?.message).to.equal('Malformed readiness report: "checks" must be an array.');
      });
    }

    for (const version of [undefined, 0, 1]) {
      it(`rejects schema version ${version} with guidance to rerun the readiness check`, async () => {
        const file = path.join(root, 'results.json');
        fs.writeFileSync(file, JSON.stringify({schema_version: version, checks: [{validation_id: 'old_check'}]}));

        let raised: Error | undefined;
        try {
          await readReport(file);
        } catch (error) {
          raised = error as Error;
        }
        expect(raised?.message).to.equal(
          'Failed to load report since it is earlier than the minimum supported. Run the readiness check again to generate a new report.',
        );
      });
    }

    for (const version of [2, 3, 10]) {
      it(`accepts schema version ${version} without requiring error code registry membership`, async () => {
        const file = path.join(root, 'results.json');
        const value = {schema_version: version, checks: [{error_code: 'future_check'}]};
        fs.writeFileSync(file, JSON.stringify(value));
        expect(await readReport(file)).to.deep.equal(value);
      });
    }

    it('reads results.json from a report directory or the file itself', async () => {
      bundle();
      const output = report();
      const {report: written} = await reviewExports([exports], {output});
      expect(written.schema_version).to.equal(2);
      expect(await readReport(output)).to.deep.equal(written);
      expect(await readReport(path.join(output, 'results.json'))).to.deep.equal(written);
    });

    it('rejects a location without a readable results.json', async () => {
      let raised: Error | undefined;
      try {
        await readReport(exports);
      } catch (error) {
        raised = error as Error;
      }
      expect(raised?.message).to.include('No readable results.json');
    });

    it('rejects JSON that is not an export review report', async () => {
      const cases: Array<[string, string]> = [
        ['not-json.json', 'not json'],
        ['null.json', 'null'],
      ];
      for (const [name, body] of cases) {
        const file = path.join(root, name);
        fs.writeFileSync(file, body);
        let raised: Error | undefined;
        try {
          await readReport(file);
        } catch (error) {
          raised = error as Error;
        }
        expect(raised, name).to.be.instanceOf(Error);
      }
    });
  });
});
