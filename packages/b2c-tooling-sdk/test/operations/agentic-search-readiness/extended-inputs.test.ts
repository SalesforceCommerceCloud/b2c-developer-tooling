/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runActivationChecks} from '../../../src/operations/agentic-search-readiness/activation-checks.js';
import {descriptionContent} from '../../../src/operations/agentic-search-readiness/content-text.js';
import type {CheckResult, Dataset} from '../../../src/operations/agentic-search-readiness/model.js';
import {loadInputs} from '../../../src/operations/agentic-search-readiness/xml-inputs.js';

function byId(checks: CheckResult[]): Map<string, CheckResult> {
  return new Map(checks.map((check) => [check.errorCode, check]));
}

describe('operations/agentic-search-readiness/extended-inputs', () => {
  describe('ExtendedInputTest', () => {
    let directory: string;

    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
    });

    afterEach(() => {
      fs.rmSync(directory, {recursive: true, force: true});
    });

    async function load(text: string): Promise<Dataset> {
      const file = path.join(directory, 'catalog.xml');
      fs.writeFileSync(file, text);
      const data = await loadInputs([file]);
      expect(data.inputErrors).to.deep.equal([]);
      return data.dataset;
    }

    it('a native nil site window clears the default', async () => {
      const data = await load(
        '<catalog catalog-id="demo" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
          '<product product-id="p"><online-flag>true</online-flag><online-from>2027-01-01T00:00:00Z</online-from>' +
          '<online-from site-id="US" xsi:nil="true"/></product></catalog>',
      );
      const product = data.catalogs[0].products[0];
      expect(product.onlineFrom).to.deep.equal(
        new Map([
          ['default', '2027-01-01T00:00:00Z'],
          ['US', ''],
        ]),
      );
      expect(product.clearedFields.has('online_from:US')).to.equal(true);
      data.selectedSiteId = 'US';
      const checks = byId(runActivationChecks(data, {startedAt: new Date(Date.UTC(2026, 10, 17))}));
      expect(checks.get('activation_timing_excluded')!.status).to.equal('passed');
    });

    it('a native empty date without nil leaves timing unassessed', async () => {
      const data = await load('<catalog catalog-id="demo"><product product-id="p"><online-from/></product></catalog>');
      const checks = byId(runActivationChecks(data, {startedAt: new Date(Date.UTC(2026, 10, 17))}));
      expect(checks.get('activation_timing_excluded')!.status).to.equal('not_assessed');
      expect(data.catalogs[0].products[0].clearedFields.has('online_from:default')).to.equal(false);
    });

    it('native nil flags preserve explicit clear markers', async () => {
      const data = await load(
        '<catalog catalog-id="demo" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
          '<product product-id="p"><online-flag xsi:nil="true"/><searchable-flag xsi:nil="true"/></product></catalog>',
      );
      const product = data.catalogs[0].products[0];
      expect(product.clearedFields.has('online:default')).to.equal(true);
      expect(product.clearedFields.has('searchable:default')).to.equal(true);
    });

    it('native shared and legacy variation definitions are preserved', async () => {
      const data = await load(
        '<catalog catalog-id="demo"><variation-attribute attribute-id="color" variation-attribute-id="colors">' +
          '<variation-attribute-values><variation-attribute-value value="red"/></variation-attribute-values></variation-attribute>' +
          '<product product-id="m"><variations><attributes><shared-variation-attribute attribute-id="color" variation-attribute-id="colors"/>' +
          '<attribute attribute-id="size"><values><value value-id="small"/></values></attribute></attributes>' +
          '</variations></product></catalog>',
      );
      const catalog = data.catalogs[0];
      expect(catalog.variationAttributes[0].values).to.deep.equal(['red']);
      expect(catalog.products[0].variationAttributes[0].shared).to.equal(true);
      expect(catalog.products[0].variationAttributes[1].values).to.deep.equal(['small']);
      expect(catalog.products[0].variationAttributes[1].legacy).to.equal(true);
    });

    it('invalid CSS or custom properties do not hide text', () => {
      for (const style of ['display:none-invalid', '--display:none', 'background:none;--visibility:hidden']) {
        expect(descriptionContent(`<p style="${style}">Useful content</p>`).text, style).to.equal('Useful content');
      }
      expect(descriptionContent('<p style="color:red;display:none !important">Hidden</p>').text).to.equal('');
    });
  });
});
