/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {repr} from '../../../src/operations/agentic-search-readiness/compat.js';
import {
  createCatalog,
  createDataset,
  type CheckResult,
  type Product,
  type ProductImage,
} from '../../../src/operations/agentic-search-readiness/model.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';
import {buildProduct, img, type ProductInit} from './catalog-test-helper.js';

function product(identifier: string, init: ProductInit = {}): Product {
  return buildProduct(identifier, 'catalog.xml', 'master', init);
}

function results(...products: Product[]): Record<string, CheckResult> {
  const data = createDataset({catalogs: [createCatalog({catalogId: 'master', source: 'catalog.xml', products})]});
  return Object.fromEntries(runCatalogChecks(data).map((check) => [check.errorCode, check]));
}

function withTempDirectory<T>(action: (directory: string) => Promise<T> | T): Promise<T> | T {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  const cleanup = () => fs.rmSync(directory, {recursive: true, force: true});
  try {
    const outcome = action(directory);
    if (outcome instanceof Promise) return outcome.finally(cleanup);
    cleanup();
    return outcome;
  } catch (error) {
    cleanup();
    throw error;
  }
}

describe('search-readiness identifier compatibility signals', () => {
  it('reviews internal spaces without an automatic rename', () => {
    const check = results(product('STYLE RED'))['id_whitespace'];
    expect(check.status).to.equal('review');
    expect(check.priority).to.equal('WARNING');
    expect(check.definition.recommendation).to.include('does not require renaming');
    expect(check.findings[0].examples[0].endsWith('contains regular spaces')).to.equal(true);
    expect(check.findings[0].examples[0]).to.include("'STYLE RED'");
  });

  it('does not count surrounding spaces as internal spaces', () => {
    expect(results(product(' STYLE '))['id_whitespace'].status).to.equal('passed');
  });

  it('uses readable labels in internal whitespace examples', () => {
    const cases: Array<[string, string]> = [
      [' ', 'regular spaces'],
      ['\t', 'tabs'],
      ['\n', 'line feeds'],
      ['\r', 'carriage returns'],
    ];
    for (const [character, label] of cases) {
      const identifier = `STYLE${character}RED`;
      const check = results(product(identifier))['id_whitespace'];
      expect(check.findings[0].examples[0].endsWith(`contains ${label}`), label).to.equal(true);
      expect(check.findings[0].examples[0], label).to.include(repr(identifier));
    }
  });

  it('describes other identifier characters using only their code points', () => {
    const cases: Array<[string, string, string]> = [
      ['\u{1F600}', 'id_emoji', 'U+1F600'],
      ['é', 'id_non_ascii', 'U+00E9'],
      ['​', 'id_non_ascii', 'U+200B'],
      ['\x7f', 'id_control_char', 'U+007F'],
      ['͸', 'id_non_ascii', 'U+0378'],
      ['éé色', 'id_non_ascii', 'U+00E9, U+8272'],
    ];
    for (const [character, key, description] of cases) {
      const identifier = `STYLE${character}`;
      const check = results(product(identifier))[key];
      expect(check.findings[0].examples[0]).to.equal(
        `master/${identifier}: raw ID=${repr(identifier)}; ${description}`,
      );
    }
  });

  it('keeps international IDs warning-only', () => {
    const checks = results(product('色-é'));
    expect(checks['id_non_ascii'].status).to.equal('review');
    expect(checks['id_non_ascii'].priority).to.equal('WARNING');
    expect(checks['id_emoji'].status).to.equal('passed');
    expect(checks['id_non_ascii'].definition.recommendation).to.include('Preserve legitimate international');
  });

  it('does not treat Unicode symbols as blanket emoji blockers', () => {
    for (const identifier of ['©-STYLE', '™-STYLE', 'STYLE→RED', 'STYLE♩']) {
      const checks = results(product(identifier));
      expect(checks['id_emoji'].status, identifier).to.equal('passed');
      expect(checks['id_non_ascii'].status, identifier).to.equal('review');
    }
  });

  it('preserves raw code points for emoji and control signals', () => {
    const cases: Array<[string, string, string]> = [
      ['STYLE\u{1F600}', 'id_emoji', 'U+1F600'],
      ['STYLE\x7f', 'id_control_char', 'U+007F'],
    ];
    for (const [identifier, key, point] of cases) {
      const checks = results(product(identifier));
      const check = checks[key];
      expect(check.status, key).to.equal('failed');
      expect(check.priority, key).to.equal('BLOCKING');
      expect(check.findings[0].examples[0], key).to.include(point);
      expect(check.findings[0].examples[0], key).to.include(repr(identifier));
      expect(check.definition.recommendation, key).to.include('do not rename IDs in isolation');
      expect(checks['id_non_ascii'].status, key).to.equal('passed');
    }
  });

  it('detects mixed risks independently', () => {
    const checks = results(product('STYLE RED\u{1F600}\x7f-é'));
    for (const key of ['id_whitespace', 'id_emoji', 'id_control_char', 'id_non_ascii']) {
      expect(checks[key].affectedScope!.affectedCount, key).to.equal(1);
    }
  });

  it('does not repeat the non-ASCII warning for emoji sequence joiners and variation selectors', () => {
    const checks = results(product('STYLE\u{1F3F3}️‍\u{1F308}'));
    expect(checks['id_emoji'].status).to.equal('failed');
    expect(checks['id_non_ascii'].status).to.equal('passed');
  });

  it('preserves occurrences for repeated identical rows without double counting IDs', () => {
    const check = results(product('STYLE RED'), product('STYLE RED'))['id_whitespace'];
    expect(check.findings[0].count).to.equal(1);
    expect(check.findings[0].examples).to.have.length(1);
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.affectedScope!.occurrenceCount).to.equal(2);
  });

  it('defines affected scope by unique IDs rather than repeated source rows', () => {
    const data = createDataset({
      catalogs: [
        createCatalog({
          catalogId: 'master',
          source: 'master.xml',
          products: [buildProduct('STYLE RED', 'master.xml', 'master')],
        }),
        createCatalog({
          catalogId: 'store',
          source: 'store.xml',
          products: [buildProduct('STYLE RED', 'store.xml', 'store')],
        }),
      ],
    });
    const check = runCatalogChecks(data).find((result) => result.errorCode === 'id_whitespace')!;
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.affectedScope!.assessedCount).to.equal(1);
    expect(check.affectedScope!.occurrenceCount).to.equal(2);
  });

  it('does not turn set references into extra product findings', async () => {
    await withTempDirectory(async (directory) => {
      const source = path.join(directory, 'catalog.xml');
      fs.writeFileSync(
        source,
        '<catalog xmlns="http://www.demandware.com/xml/impex/catalog/2006-10-31" catalog-id="master">' +
          '<product product-id="set"><product-set-products>' +
          '<product product-id="STYLE\u{1F600}"/></product-set-products></product>' +
          '<product product-id="STYLE\u{1F600}"/></catalog>',
        'utf8',
      );
      const data = await loadInputs([source]);
      expect(data.inputErrors).to.deep.equal([]);
      expect(data.dataset.catalogs[0].products).to.have.length(2);
      const check = runCatalogChecks(data.dataset).find((result) => result.errorCode === 'id_emoji')!;
      expect(check.findings[0].count).to.equal(1);
      expect(check.affectedScope!.affectedCount).to.equal(1);
      expect(check.affectedScope!.assessedCount).to.equal(2);
    });
  });

  it('keeps the new ID signals unassessed when the catalog is missing', () => {
    const checks = Object.fromEntries(runCatalogChecks(createDataset()).map((check) => [check.errorCode, check]));
    for (const key of ['id_whitespace', 'id_emoji', 'id_control_char', 'id_non_ascii']) {
      expect(checks[key].status, key).to.equal('not_assessed');
    }
  });
});

describe('search-readiness image compatibility signals', () => {
  it('reviews an offline swatch as a qualified source review', () => {
    const check = results(
      product('p', {
        online: {default: 'false'},
        searchable: {default: 'false'},
        images: [img({path: 'swatch/p?$small$', view_type: 'swatch', locale: 'en-us'})],
      }),
    )['image_missing_extension'];
    expect(check.status).to.equal('review');
    expect(check.priority).to.equal('WARNING');
    expect(check.findings[0].examples[0]).to.include('view=swatch');
    expect(check.findings[0].examples[0]).to.include('locale=en-us');
    expect(check.definition.recommendation).to.include('Ask Salesforce');
    expect(check.definition.recommendation).to.include('Keep intentional Business Manager images');
  });

  it('accepts supported extensions with query parameters', () => {
    for (const extension of ['jpg', 'JPEG', 'png', 'webp', 'gif', 'avif']) {
      const check = results(product('p', {images: [img({path: `large/p.${extension}?width=800`})]}))[
        'image_missing_extension'
      ];
      expect(check.status, extension).to.equal('passed');
    }
  });

  it('does not treat a question mark in a fragment as a query', () => {
    const check = results(product('p', {images: [img({path: 'large/p#fragment?width=800'})]}))[
      'image_missing_extension'
    ];
    expect(check.status).to.equal('passed');
  });

  it('does not report a path without a query or a malformed path as a compatibility finding', () => {
    const checks = results(product('p', {images: [img({path: 'large/p'}), img({path: 'javascript:p?size=large'})]}));
    expect(checks['image_missing_extension'].status).to.equal('passed');
    expect(checks['image_path_invalid'].status).to.equal('failed');
  });

  it('separates unique affected products from image occurrences', () => {
    const images: ProductImage[] = [
      img({path: 'large/p?$large$', view_type: 'large'}),
      img({path: 'swatch/p?$small$', view_type: 'swatch'}),
    ];
    const check = results(product('p', {images}), product('clean', {images: [img({path: 'large/clean.jpg'})]}))[
      'image_missing_extension'
    ];
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.affectedScope!.assessedCount).to.equal(2);
    expect(check.affectedScope!.occurrenceCount).to.equal(2);
    expect(check.affectedScope!.percentage).to.equal(50);
  });

  it('preserves the image view and locale from the native parser', async () => {
    await withTempDirectory(async (directory) => {
      const source = path.join(directory, 'catalog.xml');
      fs.writeFileSync(
        source,
        '<catalog xmlns="urn:sfcc:catalog" catalog-id="master">' +
          '<product product-id="p"><images><image-group view-type="swatch" xml:lang="en-US">' +
          '<image path="swatch/p?$small$"/></image-group></images></product></catalog>',
      );
      const data = await loadInputs([source]);
      expect(data.inputErrors).to.deep.equal([]);
      const check = runCatalogChecks(data.dataset).find((result) => result.errorCode === 'image_missing_extension')!;
      expect(check.findings[0].examples[0]).to.include('view=swatch');
      expect(check.findings[0].examples[0]).to.include('locale=en-us');
    });
  });

  it('does not invent an image compatibility failure when there are no images', () => {
    expect(results(product('p'))['image_missing_extension'].status).to.equal('not_applicable');
  });

  it('preserves occurrences for repeated image assignments without double counting products', () => {
    const check = results(product('p', {images: [img({path: 'large/p?$large$'}), img({path: 'large/p?$large$'})]}))[
      'image_missing_extension'
    ];
    expect(check.findings[0].count).to.equal(1);
    expect(check.findings[0].examples).to.have.length(1);
    expect(check.affectedScope!.affectedCount).to.equal(1);
    expect(check.affectedScope!.occurrenceCount).to.equal(2);
  });
});
