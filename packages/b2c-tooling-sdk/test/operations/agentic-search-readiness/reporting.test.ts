/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {decodeHTML} from 'entities';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runInNewContext} from 'node:vm';
import sinon from 'sinon';
import {runCatalogChecks} from '../../../src/operations/agentic-search-readiness/catalog-checks.js';
import {CHECK_DEFINITIONS} from '../../../src/operations/agentic-search-readiness/check-definitions.js';
import {
  runInventoryChecks,
  runPricebookChecks,
} from '../../../src/operations/agentic-search-readiness/inventory-checks.js';
import {
  CheckResult,
  createCatalog,
  createDataset,
  createProduct,
  createSite,
  type SearchDefinition,
} from '../../../src/operations/agentic-search-readiness/model.js';
import * as reporting from '../../../src/operations/agentic-search-readiness/reporting.js';
import type {ReportCheckInput, ReportInput} from '../../../src/operations/agentic-search-readiness/reporting.js';
import {runSearchConfigChecks} from '../../../src/operations/agentic-search-readiness/search-config-checks.js';

type Extra = Record<string, unknown>;

function resultWith(...checks: ReportCheckInput[]): ReportInput {
  return {tool_version: '1.1.0', generated_at: '2026-11-17T12:00:00Z', site_id: 'demo-site', checks};
}

function check(key = 'id_emoji', status = 'failed', extra: Extra = {}): ReportCheckInput {
  const value: Extra = {
    error_code: key,
    title: 'Product ID contains emoji',
    group: CHECK_DEFINITIONS.get(key)?.group ?? 'product_setup',
    status,
    description: 'A product ID contains an emoji character.',
    priority: 'WARNING',
    recommendation: 'Review the source product identifier.',
    findings: [{examples: ['catalog/product-1'], count: 1}],
    missing_inputs: [],
    ...extra,
  };
  const definition = CHECK_DEFINITIONS.get(key);
  if (definition) {
    value.customer_advice = new CheckResult({
      definition,
      status: status as never,
      description: value.description as string,
    }).toJson().customer_advice;
  }
  return value as unknown as ReportCheckInput;
}

function update(value: ReportInput, extra: Extra): void {
  Object.assign(value, extra);
}

/** Minimal DOM surface for exercising the report's inline script without a browser dependency. */
class ReportElement {
  children: ReportElement[] = [];
  dataset: Record<string, string> = {};
  hidden = true;
  className = '';
  private content = '';
  get textContent(): string {
    return this.content + this.children.map((child) => child.textContent).join('');
  }
  set textContent(value: string) {
    this.content = value;
    this.children = [];
  }
  onclick?: (event: {preventDefault(): void}) => void;

  append(...nodes: ReportElement[]): void {
    this.children.push(...nodes);
  }

  querySelectorAll(tag: string): ReportElement[] {
    return this.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]);
  }

  replaceChildren(...nodes: ReportElement[]): void {
    this.children = [...nodes];
  }

  constructor(readonly tag: string) {}
}

function missingView(output: string) {
  const toggle = new ReportElement('a');
  toggle.textContent = 'Group by missing information';
  const list = new ReportElement('div');
  const markup = output.match(/<div class="missing-list" id="unassessed-checks">([\s\S]*?)<\/div><\/details>/)?.[1];
  expect(markup, 'optional check list').to.be.a('string');
  for (const [, title, code, inputs] of markup!.matchAll(
    /<div><strong>([\s\S]*?)<\/strong><p class="reference">Error code: <code>([\s\S]*?)<\/code><\/p><ul>([\s\S]*?)<\/ul><\/div>/g,
  )) {
    const item = new ReportElement('div');
    const heading = new ReportElement('strong');
    heading.textContent = decodeHTML(title);
    const reference = new ReportElement('p');
    const errorCode = new ReportElement('code');
    errorCode.textContent = decodeHTML(code);
    reference.append(errorCode);
    const nested = new ReportElement('ul');
    for (const [, key, input] of inputs.matchAll(/<li(?: data-missing-key="(\d+)")?>([\s\S]*?)<\/li>/g)) {
      const child = new ReportElement('li');
      if (key !== undefined) child.dataset.missingKey = key;
      child.textContent = decodeHTML(input);
      nested.append(child);
    }
    item.append(heading, reference, nested);
    list.append(item);
  }
  const script = output.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  expect(script, 'report interaction script').to.be.a('string');
  runInNewContext(script!, {
    document: {
      getElementById: (id: string) => ({'unassessed-checks': list, 'missing-view-toggle': toggle})[id],
      createElement: (tag: string) => new ReportElement(tag),
    },
  });
  return {
    toggle,
    list,
    click() {
      expect(toggle.onclick).to.be.a('function');
      toggle.onclick!({preventDefault() {}});
    },
  };
}

/** Parses RFC 4180 text into header-keyed rows, like Python's csv.DictReader. */
function parseCsv(content: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (quoted) {
      if (char === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && content[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((name, index) => [name, values[index] ?? ''])));
}

/** Collects the link targets, ids and external assets of a report, like the Python HTMLParser helper. */
function htmlStructure(output: string) {
  const markup = output.replace(/<style[\s\S]*?<\/style>/g, '');
  const links: string[] = [];
  const ids: string[] = [];
  const externalAssets: Array<Record<string, string>> = [];
  for (const [, tag, rawAttributes] of markup.matchAll(/<([a-zA-Z][\w-]*)((?:\s[^>]*)?)>/g)) {
    const values: Record<string, string> = {};
    for (const [, name, quotedValue, bareValue] of rawAttributes.matchAll(/([\w-]+)(?:="([^"]*)"|=([^\s"'>]+))?/g)) {
      values[name] = quotedValue ?? bareValue ?? '';
    }
    if (tag === 'a') links.push(values.href ?? '');
    if (['script', 'img', 'link'].includes(tag) && ['src', 'href'].some((key) => /^https?:/.test(values[key] ?? ''))) {
      externalAssets.push(values);
    }
    if ('id' in values) ids.push(values.id);
  }
  return {links, ids, externalAssets};
}

function withTemporaryDirectory(run: (directory: string) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
    try {
      await run(directory);
    } finally {
      fs.rmSync(directory, {recursive: true, force: true});
    }
  };
}

async function readCsv(result: ReportInput): Promise<Array<Record<string, string>>> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-csv-'));
  try {
    const file = path.join(directory, 'checks.csv');
    const handle = await fsPromises.open(file, 'wx');
    try {
      await reporting.writeChecksCsv(handle, result);
    } finally {
      await handle.close();
    }
    return parseCsv(fs.readFileSync(file, 'utf8'));
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

function steps(output: string): string {
  return output.split('<h3>What to do in Business Manager</h3><ol>', 2)[1].split('</ol>', 1)[0];
}

describe('operations/agentic-search-readiness/reporting', () => {
  it('formats percentages with native fixed-point rounding and trims trailing zeros', () => {
    for (const [percentage, label] of [
      [0.125, '0.13%'],
      [0.375, '0.38%'],
      [2.675, '2.67%'],
      [12.5, '12.5%'],
      [100, '100%'],
      [0, '0%'],
    ] as const) {
      expect(reporting.percentageLabel({percentage})).to.equal(label);
    }
  });

  describe('escapeHtml', () => {
    for (const [value, expected] of [
      [false, 'false'],
      [0, '0'],
      [null, ''],
      [undefined, ''],
      ['', ''],
    ] as const) {
      it(`renders ${String(value)} as ${JSON.stringify(expected)}`, () => {
        expect(reporting.escapeHtml(value)).to.equal(expected);
      });
    }
  });

  describe('ReportingTest', () => {
    it(
      'writes CSV rows to a caller-owned handle without closing it',
      withTemporaryDirectory(async (directory) => {
        const file = path.join(directory, 'checks.csv');
        const value = resultWith(check('id_emoji', 'failed', {title: 'A "quoted", title\r\nnext line'}));
        const handle = await fsPromises.open(file, 'wx');
        let bytes: number;
        try {
          bytes = await reporting.writeChecksCsv(handle, value);
          expect((await handle.stat()).size).to.equal(bytes);
        } finally {
          await handle.close();
        }
        const content = fs.readFileSync(file, 'utf8');
        expect(bytes).to.equal(Buffer.byteLength(content, 'utf8'));
        expect(content).to.contain('"A ""quoted"", title\r\nnext line"');
        expect(content.endsWith('\r\n')).to.equal(true);
        expect(parseCsv(content)[0].title).to.equal('A "quoted", title\r\nnext line');
      }),
    );

    it(
      'counts both CSV files against the total report byte budget',
      withTemporaryDirectory(async (directory) => {
        const value = resultWith(check());
        update(value, {
          padding: '',
          _affected_entities: [{priority: 'WARNING', product_id: 'Product \u00e9, "quoted"\r\nnext'}],
        });
        const baseline = path.join(directory, 'baseline');
        await reporting.writeReports(value, baseline);
        const total = fs
          .readdirSync(baseline)
          .reduce((sum, file) => sum + fs.statSync(path.join(baseline, file)).size, 0);
        const output = path.join(directory, 'report');
        update(value, {padding: 'x'.repeat(reporting.MAX_REPORT_BYTES - total + 1)});
        let error: Error | undefined;
        try {
          await reporting.writeReports(value, output);
        } catch (caught) {
          error = caught as Error;
        }
        expect(error?.message).to.match(/too large/);
        expect(fs.existsSync(output)).to.equal(false);
        update(value, {padding: 'x'.repeat(reporting.MAX_REPORT_BYTES - total)});
        await reporting.writeReports(value, output);
        expect(parseCsv(fs.readFileSync(path.join(output, 'affected-products.csv'), 'utf8'))[0].product_id).to.equal(
          'Product \u00e9, "quoted"\r\nnext',
        );
      }),
    );

    it(
      'closes and removes a partially written CSV when writing fails',
      withTemporaryDirectory(async (directory) => {
        const value = resultWith(check());
        update(value, {_affected_entities: [{product_id: 'product-1'}]});
        const output = path.join(directory, 'report');
        const realOpen = fsPromises.open.bind(fsPromises);
        const sandbox = sinon.createSandbox();
        let affectedHandle: fsPromises.FileHandle | undefined;
        sandbox.stub(fsPromises, 'open').callsFake(async (file, flags, mode) => {
          const handle = await realOpen(file, flags, mode);
          if (file === path.join(output, 'affected-products.csv')) {
            affectedHandle = handle;
            const write = handle.writeFile.bind(handle);
            sandbox.stub(handle, 'writeFile').callsFake(async (...args) => {
              await write(...args);
              throw new Error('partial CSV failure');
            });
          }
          return handle;
        });
        let error: Error | undefined;
        try {
          await reporting.writeReports(value, output);
        } catch (caught) {
          error = caught as Error;
        } finally {
          sandbox.restore();
        }
        expect(error?.message).to.equal('partial CSV failure');
        expect(affectedHandle?.fd).to.equal(-1);
        expect(fs.existsSync(output)).to.equal(false);
      }),
    );

    it('renders explicit partial coverage without adding a finding or CSV repair row', async () => {
      const value = resultWith(
        check('variation_definition_invalid', 'partial', {
          title: 'Partially verified variations',
          description: 'No issues found in assessed comparisons; however, other comparisons remain unverified.',
          findings: [],
          missing_inputs: ['Supply definitions for <unverified>.'],
          affected_scope: {unit: 'product_families', assessed_count: 2, affected_count: 0},
        }),
      );
      const output = reporting.renderHtml(value);
      expect(output).to.contain('More information is needed');
      expect(output).to.contain('Partially verified variations');
      expect(output).to.contain('No issues found in 2 product families; however, other comparisons remain unverified.');
      expect(output).not.to.contain('Partially assessed:');
      expect(output).to.contain('Supply definitions for &lt;unverified&gt;.');
      expect(output).not.to.contain('Start with these actions');
      expect(reporting.findingRows(value)).to.deep.equal([]);
      expect(await readCsv(value)).to.deep.equal([]);
    });

    it('keeps optional partial coverage separate from a completed baseline review', () => {
      const value = resultWith(
        check('variation_definition_invalid', 'partial', {
          title: 'Optional variation coverage',
          findings: [],
          missing_inputs: ['Supply the remaining families.'],
          affected_scope: {unit: 'product_families', assessed_count: 1, affected_count: 0},
        }),
      );
      update(value, {assessment_complete: true, review_scope: {incomplete_check_ids: []}});
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Export review completed');
      expect(output).to.contain('<section class="missing"><details><summary>Checks partially assessed</summary>');
      expect(output).not.to.contain('Checks not assessed');
      expect(output).to.contain('Optional variation coverage');
      expect(output).to.contain('No issues found in 1 product family; however, other comparisons remain unverified.');
      expect(output).not.to.contain('Information Needed');
    });

    it('renders partial and unassessed checks in separate matching sections', () => {
      const value = resultWith(
        check('variation_definition_invalid', 'partial', {
          title: 'Partial variation coverage',
          findings: [],
          missing_inputs: ['Supply remaining families.'],
          affected_scope: {unit: 'product_families', assessed_count: 1},
        }),
        check('id_control_char', 'not_assessed', {
          title: 'Unassessed identity coverage',
          findings: [],
          missing_inputs: ['Supply product IDs.'],
        }),
      );
      update(value, {assessment_complete: true, review_scope: {incomplete_check_ids: []}});
      const output = reporting.renderHtml(value);
      const sections = [...output.matchAll(/<section class="missing">([\s\S]*?)<\/section>/g)].map((match) => match[1]);
      expect(sections).to.have.length(2);
      expect(sections[0]).to.contain('<details><summary>Checks partially assessed</summary>');
      expect(sections[0]).to.contain('<div class="missing-list">');
      expect(sections[0]).not.to.contain('missing-view-toggle');
      expect(sections[0]).to.contain('Partial variation coverage');
      expect(sections[0]).to.contain('Supply remaining families.');
      expect(sections[0]).not.to.contain('Unassessed identity coverage');
      expect(sections[1]).to.contain('<details><summary>Checks not assessed</summary>');
      expect(sections[1]).to.contain('<div class="missing-list" id="unassessed-checks">');
      expect(sections[1]).to.contain('Group by missing information');
      expect(sections[1]).to.contain('Unassessed identity coverage');
      expect(sections[1]).to.contain('Supply product IDs.');
      expect(sections[1]).not.to.contain('Partial variation coverage');
    });

    it('does not infer partial HTML coverage from a not assessed count', () => {
      const value = resultWith(
        check('id_control_char', 'not_assessed', {
          findings: [],
          missing_inputs: ['Supply the catalog.'],
          affected_scope: {unit: 'products', assessed_count: 2},
        }),
      );
      expect(reporting.renderHtml(value)).not.to.contain('Partially assessed:');
    });

    it('renders required partial coverage as information needed without suppressing findings', async () => {
      const value = resultWith(
        check('id_control_char', 'partial', {
          title: 'Required identity coverage',
          findings: [],
          missing_inputs: ['Supply remaining definitions.'],
          affected_scope: {unit: 'product_definitions', assessed_count: 3, affected_count: 0},
        }),
        check('id_emoji', 'failed', {missing_inputs: ['Confirm other IDs.']}),
        check('id_duplicate', 'review', {missing_inputs: ['Confirm other catalogs.']}),
      );
      update(value, {
        assessment_complete: false,
        review_scope: {required_check_ids: ['id_control_char'], incomplete_check_ids: ['id_control_char']},
      });
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Review Status: Incomplete');
      expect(output).to.contain('Information Needed');
      expect(output).to.contain('Required identity coverage');
      expect(output).to.contain(
        'No issues found in 3 product definitions; however, other comparisons remain unverified.',
      );
      expect(output).to.contain('Confirm other IDs.');
      expect(output).to.contain('Confirm other catalogs.');
      expect(reporting.findingRows(value).map((row) => row.error_code)).to.have.members(['id_emoji', 'id_duplicate']);
      expect((await readCsv(value)).map((row) => row.error_code)).to.have.members(['id_emoji', 'id_duplicate']);
    });

    it('serializes the canonical error code without a legacy identifier', () => {
      const result = new CheckResult({
        definition: CHECK_DEFINITIONS.get('id_emoji')!,
        status: 'failed',
        description: 'A product ID contains an emoji character.',
      }).toJson();

      expect(result).to.have.property('error_code', 'id_emoji');
      expect(result).to.not.have.property('validation_id');
    });

    it(
      'writes one canonical identifier column per CSV',
      withTemporaryDirectory(async (directory) => {
        const output = path.join(directory, 'report');
        await reporting.writeReports({...resultWith(check()), _affected_entities: []}, output);
        for (const file of ['checks.csv', 'affected-products.csv']) {
          const header = fs.readFileSync(path.join(output, file), 'utf8').split('\r\n')[0].split(',');
          expect(
            header.filter((field) => field === 'error_code'),
            file,
          ).to.have.length(1);
          expect(new Set(header).size, file).to.equal(header.length);
          expect(header, file).to.not.include('validation_id');
        }
      }),
    );

    it('uses base catalog terminology in catalog guidance', () => {
      for (const definition of CHECK_DEFINITIONS.values()) {
        expect(JSON.stringify(definition)).to.not.match(/master(?:\/storefront| and storefront)? catalogs?/);
      }
      const value = resultWith(check('id_emoji', 'passed'));
      update(value, {input_warnings: [{code: 'site_membership_unconfirmed', detail: 'Unconfirmed families'}]});
      expect(reporting.renderHtml(value)).to.contain('base catalog');
    });

    it('makes scope and schedule gaps partner facing before rendering', () => {
      // Deviation: the pricebook and activation timing gaps for a naive start time are not ported, because a
      // JavaScript Date always names an instant and cannot be naive.
      const cases: Array<[string, CheckResult[], string]> = [
        [
          'catalog',
          runCatalogChecks(
            createDataset({
              catalogs: [
                createCatalog({
                  catalogId: 'main',
                  source: 'catalog.xml',
                  products: [createProduct({productId: 'p', source: 'catalog.xml', catalogId: 'main'})],
                }),
              ],
              sites: [
                createSite({siteId: 'one', source: 'sites.xml'}),
                createSite({siteId: 'two', source: 'sites.xml'}),
              ],
            }),
          ),
          'Select a site or explicitly identify the catalogs belonging to this site for a multi-site bundle.',
        ],
        [
          'inventory',
          runInventoryChecks(createDataset()),
          'The supplied site export does not identify its assigned inventory list. Provide a site export containing the inventory-list assignment to enable this check.',
        ],
        [
          'search configuration',
          runSearchConfigChecks(
            createDataset({
              searchDefinitions: [
                {kind: 'sorting-rule', rule_id: 'default', scope: 'site'} as unknown as SearchDefinition,
              ],
            }),
          ),
          'Confirm the Business Manager site for its default sorting assignments.',
        ],
      ];
      for (const [name, results, expected] of cases) {
        const gaps = results.flatMap((result) => result.missingInputs);
        expect(gaps, name).to.include(expected);
      }
    });

    it('combines starting actions and collapsed evidence in the canonical report', () => {
      const value = resultWith(
        check('id_emoji', 'failed', {
          affected_scope: {
            unit: 'products',
            affected_count: 1,
            assessed_count: 10,
            percentage: 10,
            basis: 'Unique applicable products',
          },
        }),
      );
      const output = reporting.renderHtml(value);
      expect(output).to.equal(reporting.renderSummaryHtml(value));
      expect(output).to.contain('Start with these actions');
      expect(output).to.contain('id="finding-0"><summary>');
      expect(output).to.contain('What was observed');
      expect(output).to.contain('1 of 10 products checked (10%)');
      expect(output).to.contain('Unique applicable products');
      expect(output).to.contain('catalog/product-1');
      expect(output).to.contain('Troubleshooting downloads');
      expect(output).to.not.contain('summary.html');
      expect(output).to.not.contain('report.html');
    });

    it('keeps a completed standard review complete when optional checks are unassessed', () => {
      const value = resultWith(
        check('id_emoji', 'passed'),
        check('OPTIONAL-REQUIREMENT', 'not_assessed', {
          findings: [],
          title: 'Optional launch language check',
          missing_inputs: ['Unable to assess data due to missing locale information.'],
        }),
      );
      update(value, {
        assessment_complete: true,
        review_scope: {
          name: 'Standard BM export review',
          required_check_ids: ['id_emoji'],
          incomplete_check_ids: [],
          optional_unassessed_count: 1,
        },
      });
      for (const render of [reporting.renderSummaryHtml, reporting.renderHtml]) {
        const output = render(value);
        expect(output).to.contain('Export review completed');
        expect(output).to.not.contain('Review Status: Incomplete');
        expect(output).to.contain('not certify overall');
      }
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Checks not assessed');
      expect(output).to.contain('needed information wasn&#x27;t supplied');
      expect(output).not.to.contain('Checks partially assessed');
      expect(output).to.contain('Optional launch language check');
      expect(output).to.not.contain('Information Needed');
    });

    it('separates required and optional missing evidence', () => {
      const value = resultWith(
        check('id_emoji', 'passed'),
        check('REQUESTED-CHECK', 'not_assessed', {
          findings: [],
          title: 'Requested stock validation',
          missing_inputs: ['Inventory XML'],
        }),
        check('OPTIONAL-CHECK', 'not_assessed', {
          findings: [],
          title: 'Additional language check',
          missing_inputs: ['Unable to assess data due to missing locale information.'],
        }),
      );
      update(value, {
        assessment_complete: false,
        review_scope: {
          name: 'Supplied BM export review',
          required_check_ids: ['id_emoji', 'REQUESTED-CHECK'],
          incomplete_check_ids: ['REQUESTED-CHECK'],
          optional_unassessed_count: 1,
        },
      });
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Review Status: Incomplete');
      expect(output).to.contain('1 check needs information');
      expect(output).to.contain('Information Needed');
      const index = output.indexOf('Checks not assessed');
      const required = output.slice(0, index);
      const optional = output.slice(index + 'Checks not assessed'.length);
      expect(required).to.contain('Requested stock validation');
      expect(required).to.not.contain('Additional language check');
      expect(optional).to.contain('Additional language check');
    });

    it('toggles optional checks by exact missing text, ranks counts stably, and restores the original view', () => {
      const value = resultWith(
        check('REQUIRED', 'not_assessed', {title: 'Required check', missing_inputs: ['Shared']}),
        check('FIRST', 'not_assessed', {title: 'First check', missing_inputs: ['First gap', 'Shared', 'Shared']}),
        check('SECOND', 'not_assessed', {title: 'Second check', missing_inputs: ['Shared', 'Second gap']}),
        check('THIRD', 'not_assessed', {title: 'Third check', missing_inputs: ['Shared', 'First gap']}),
        check('FOURTH', 'not_assessed', {title: 'Fourth check', missing_inputs: ['shared', 'Second gap']}),
      );
      update(value, {review_scope: {incomplete_check_ids: ['REQUIRED']}});
      const output = reporting.renderHtml(value);
      const view = missingView(output);
      const original = [...view.list.children];
      expect(original.map((item) => item.children[0].textContent)).to.deep.equal([
        'First check',
        'Second check',
        'Third check',
        'Fourth check',
      ]);
      expect(view.toggle.hidden).to.equal(false);
      expect(output).to.contain('<p class="reference">Error code: <code>FIRST</code></p>');
      expect(original.every((item) => item.tag === 'div' && item.children[2].tag === 'ul')).to.equal(true);
      view.click();
      expect(view.toggle.textContent).to.equal('Group by check');
      const reference = view.list.children[0].children[1].children[0].children[0];
      expect(reference.tag).to.equal('span');
      expect(reference.className).to.equal('reference');
      expect(reference.textContent).to.equal(' [FIRST]');
      expect(
        view.list.children.map((item) => [
          item.children[0].textContent,
          item.children[1].children.map((child) => child.textContent),
        ]),
      ).to.deep.equal([
        ['Shared', ['First check [FIRST]', 'Second check [SECOND]', 'Third check [THIRD]']],
        ['First gap', ['First check [FIRST]', 'Third check [THIRD]']],
        ['Second gap', ['Second check [SECOND]', 'Fourth check [FOURTH]']],
        ['shared', ['Fourth check [FOURTH]']],
      ]);
      view.click();
      expect(view.toggle.textContent).to.equal('Group by missing information');
      expect(view.list.children).to.deep.equal(original);
      view.click();
      expect(view.list.children[0].children[0].textContent).to.equal('Shared');
    });

    it('preserves missing-input substitutions, fallback text, and HTML-like content when grouping', () => {
      const attack = '</script><img src=x onerror=alert(1)>';
      const value = resultWith(
        check('FIRST', 'not_assessed', {title: attack, missing_inputs: ['Products: a, b', attack]}),
        check('SECOND', 'not_assessed', {title: 'Other check', missing_inputs: ['Products: b, a']}),
        check('EMPTY', 'not_assessed', {title: 'No inputs', missing_inputs: []}),
      );
      update(value, {review_scope: {incomplete_check_ids: []}});
      const output = reporting.renderHtml(value);
      expect(output).not.to.contain(attack);
      const view = missingView(output);
      view.click();
      expect(view.list.children.map((item) => item.children[0].textContent)).to.deep.equal([
        'Products: a, b',
        attack,
        'Products: b, a',
        'Confirm the complete exports and intended setup for the selected site.',
      ]);
      expect(view.list.children[1].children[1].children[0].textContent).to.equal(`${attack} [FIRST]`);
    });

    it('omits the grouping control and script when there are no optional unassessed checks', () => {
      const value = resultWith(check('REQUIRED', 'not_assessed', {missing_inputs: ['Inventory XML']}));
      update(value, {review_scope: {incomplete_check_ids: ['REQUIRED']}});
      for (const result of [value, resultWith(check()), resultWith(check('LEGACY', 'not_assessed'))]) {
        const output = reporting.renderHtml(result);
        expect(output).not.to.contain('missing-view-toggle');
        expect(output).not.to.contain('<script>');
      }
    });

    it('does not merge distinct missing inputs whose displayed text is truncated to the same prefix', () => {
      const prefix = 'x'.repeat(4001);
      const value = resultWith(
        check('FIRST', 'not_assessed', {title: 'First check', missing_inputs: [prefix + 'a', prefix + 'b']}),
        check('SECOND', 'not_assessed', {title: 'Second check', missing_inputs: [prefix + 'b']}),
      );
      update(value, {review_scope: {incomplete_check_ids: []}});
      const view = missingView(reporting.renderHtml(value));
      view.click();
      expect(
        view.list.children.map((item) => item.children[1].children.map((child) => child.textContent)),
      ).to.deep.equal([['First check [FIRST]', 'Second check [SECOND]'], ['First check [FIRST]']]);
    });

    it('treats scope gaps as required information even without unassessed check rows', () => {
      for (const gap of [
        'Complete inventory lists were declared, but no matching export was supplied.',
        'Requested validation <future-rule> is unavailable in this tool version.',
      ]) {
        const value = resultWith(check('id_emoji', 'passed'));
        update(value, {
          assessment_complete: false,
          review_scope: {
            name: 'Supplied BM export review',
            required_check_ids: ['id_emoji'],
            incomplete_check_ids: [],
            scope_gaps: [gap],
            optional_unassessed_count: 0,
          },
        });
        const output = reporting.renderHtml(value);
        expect(output).to.contain('Review Status: Incomplete');
        expect(output).to.contain('Information Needed');
        expect(output).to.contain(gap.includes('inventory') ? 'no matching export' : 'future-rule');
        expect(output).to.not.contain('site or product scope is not yet fully confirmed');
        if (gap.includes('future-rule')) expect(output).to.contain('&lt;future-rule&gt;');
        expect(output).to.not.contain('<future-rule>');
      }
    });

    it('keeps a finding of a requested partial review and requires its missing context', () => {
      const key = 'content_placeholder';
      const value = resultWith(
        check(key, 'review', {
          title: 'Description placeholder review',
          missing_inputs: [
            'Resolve conflicting explicit description values for master/sku-2: long-description, en-us.',
          ],
          recommendation: 'Confirm whether the placeholder is intentional before changing content.',
          description: 'An explicit description is TBD.',
          findings: [{examples: ['master/sku-1'], count: 1}],
        }),
      );
      update(value, {
        assessment_complete: false,
        review_scope: {
          name: 'Supplied BM export review',
          required_check_ids: [key],
          incomplete_check_ids: [key],
          scope_gaps: [],
          optional_unassessed_count: 0,
        },
      });
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Review Status: Incomplete');
      expect(output).to.contain('An explicit description is TBD');
      expect(output).to.contain('Information Needed');
      const required = output.split('Information Needed', 2)[1];
      expect(required).to.contain('Description placeholder review');
      expect(required).to.contain('conflicting explicit description values');
      expect(required).to.contain('master/sku-2');
      expect(output).to.not.contain('Checks not assessed');
    });

    it('lets a completed review have findings and optional coverage limits', () => {
      const value = resultWith(check(), check('OPTIONAL', 'not_assessed', {findings: []}));
      update(value, {
        assessment_complete: true,
        review_scope: {
          name: 'Standard BM export review',
          required_check_ids: ['id_emoji'],
          incomplete_check_ids: [],
          optional_unassessed_count: 1,
        },
      });
      const output = reporting.renderHtml(value);
      expect(output).to.contain('1 item needs attention');
      expect(output).to.contain('outside the completed review');
      expect(output).to.not.contain('Review Status: Incomplete');
      expect(output).to.contain('Product ID contains emoji');
    });

    it('orders blockers before higher importance warnings by explicit public severity', async () => {
      const value = resultWith(
        check('id_emoji', 'failed', {priority: 'WARNING'}),
        check('activation_timing_excluded', 'failed', {priority: 'BLOCKING'}),
      );
      const rows = reporting.findingRows(value);
      expect(rows.map((row) => row.priority)).to.deep.equal(['BLOCKING', 'WARNING']);
      expect(rows[0].error_code).to.equal('activation_timing_excluded');
      expect(rows.every((row) => !('input_problem' in row))).to.equal(true);
      const csvRows = await readCsv(value);
      expect(csvRows.map((row) => row.priority)).to.deep.equal(['BLOCKING', 'WARNING']);
      const output = reporting.renderHtml(value);
      expect(output.indexOf('<h2>Blocking findings</h2>')).to.be.lessThan(
        output.indexOf('<h2>Warnings to Review</h2>'),
      );
      expect(output).to.contain('>BLOCKING</span>');
      expect(output).to.contain('>WARNING</span>');
      expect(output).to.not.contain('High priority');
      expect(output).to.not.contain('Low priority');
    });

    it('reports a review signal from a blocking definition as a warning', () => {
      const definition = CHECK_DEFINITIONS.get('id_emoji')!;
      const result = new CheckResult({definition, status: 'review', description: 'Review ID'}).toJson();
      const row = reporting.findingRows(resultWith(result as unknown as ReportCheckInput))[0];
      expect(row.priority).to.equal('WARNING');
    });

    it('separates unique affected scope from occurrences', () => {
      const value = resultWith(
        check('id_emoji', 'failed', {
          affected_scope: {
            unit: 'products',
            affected_count: 4,
            assessed_count: 200,
            occurrence_count: 7,
            percentage: 2.0,
            basis: 'Source products with an applicable exported enum value',
            catalog_ids: ['master'],
            site_ids: ['US'],
            locales: ['default'],
          },
          recommendation: 'Confirm the metadata before correcting values.',
          findings: [{count: 7, examples: ['p1']}],
        }),
      );
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('4 of 200 products checked (2%)');
      expect(output).to.contain('7 occurrences');
      expect(output).to.not.contain('Supplied export scope only.');
      expect(output).to.not.contain('7 products');
      expect(reporting.renderHtml(value)).to.contain('Source products with an applicable');
    });

    it('does not display a small nonzero impact as zero percent', async () => {
      const value = resultWith(
        check('id_emoji', 'failed', {
          affected_scope: {
            unit: 'products',
            affected_count: 1,
            assessed_count: 33_406,
            occurrence_count: 1,
            percentage: 0.0,
          },
        }),
      );
      expect(reporting.renderSummaryHtml(value)).to.contain('&lt;0.01%');
      const row = (await readCsv(value))[0];
      expect(row.percentage).to.equal('<0.01%');
    });

    it('never gives an unquantified product population a percentage', () => {
      const value = resultWith(check('id_emoji', 'failed', {findings: [{count: 20, examples: ['p1']}]}));
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('20 reported occurrences');
      expect(output).to.contain('Product impact is not quantified for this check');
      expect(output).to.not.contain('products checked (');
    });

    it('uses the recommendation for export verification in summary and detail', () => {
      const value = resultWith(check('id_duplicate'));
      const definition = CHECK_DEFINITIONS.get('id_duplicate')!;
      for (const render of [reporting.renderSummaryHtml, reporting.renderHtml]) {
        const output = render(value);
        expect(output.indexOf(reporting.escapeHtml(definition.recommendation))).to.be.lessThan(
          output.indexOf(reporting.escapeHtml(definition.steps[0])),
        );
        expect(output).to.contain(`<span class="next-step">${reporting.escapeHtml(definition.recommendation)}</span>`);
        expect(output).to.contain('Verify exports');
      }
    });

    it('limits starting actions in the summary without hiding other findings', () => {
      const keys = [
        'id_emoji',
        'id_duplicate',
        'image_path_invalid',
        'inventory_empty_blackout',
        'activation_timing_excluded',
      ];
      const value = resultWith(...keys.map((key) => check(key, 'failed', {title: key})));
      const output = reporting.renderSummaryHtml(value);
      const start = output.split('<section class="start">', 2)[1].split('</section>', 1)[0];
      expect(start.split('<li>').length - 1).to.equal(3);
      expect(start).to.contain('2 more findings are');
      const rows = new Map(reporting.findingRows(value).map((row) => [row.error_code, row]));
      for (const key of keys) expect(output).to.contain(rows.get(key)!.error_code);
    });

    it('gives distinct export recommendations separate starting tasks', () => {
      const output = reporting.renderSummaryHtml(resultWith(check('id_duplicate'), check('link_duplicate_reference')));
      const start = output.split('<section class="start">', 2)[1].split('</section>', 1)[0];
      expect(start.split('<li>').length - 1).to.equal(2);
      expect(start).to.not.contain('Related findings');
    });

    it(
      'keeps the full affected list separate from the JSON and HTML examples',
      withTemporaryDirectory(async (temporary) => {
        const value = resultWith(check());
        update(value, {
          affected_entities_file: 'affected-products.csv',
          _affected_entities: [
            {
              priority: 'High',
              title: 'Observed source issue',
              error_code: 'id_emoji',
              product_id: '+formula',
              catalog_id: 'master',
              site_id: 'US',
              attribute_id: 'name',
              locale: 'en-us',
              unit: 'products',
              entity_id: 'product-unique',
              source: 'input-1/catalog.xml',
            },
          ],
        });
        const original = structuredClone(value);
        const output = path.join(temporary, 'report');
        await reporting.writeReports(value, output);
        const data = JSON.parse(fs.readFileSync(path.join(output, 'results.json'), 'utf8'));
        expect(data).to.not.have.property('_affected_entities');
        expect(data.affected_entities_file).to.equal('affected-products.csv');
        const rows = parseCsv(fs.readFileSync(path.join(output, 'affected-products.csv'), 'utf8'));
        expect(rows[0].product_id).to.equal('+formula');
        const summary = fs.readFileSync(path.join(output, 'results.html'), 'utf8');
        expect(summary).to.contain('href="affected-products.csv"');
        expect(summary).to.not.contain('product-unique');
        expect(value).to.deep.equal(original);
      }),
    );

    it(
      'removes only owned files when the affected list write fails',
      withTemporaryDirectory(async (temporary) => {
        const value = resultWith(check());
        update(value, {_affected_entities: []});
        const output = path.join(temporary, 'report');
        const realOpen = fsPromises.open.bind(fsPromises);
        const openStub = sinon.stub(fsPromises, 'open').callsFake((file, flags, mode) => {
          if (file === path.join(output, 'affected-products.csv')) {
            return Promise.reject(new Error('CSV failure'));
          }
          return realOpen(file, flags, mode);
        });
        let error: Error | undefined;
        try {
          await reporting.writeReports(value, output);
        } catch (error_) {
          error = error_ as Error;
        } finally {
          openStub.restore();
        }
        expect(error?.message).to.match(/CSV failure/);
        expect(fs.existsSync(output)).to.equal(false);
      }),
    );

    it('groups impact without turning inventory into a training failure', () => {
      const value = resultWith(check('inventory_empty_blackout'), check('description_equals_name', 'review'));
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('Review search and selling settings');
      expect(output).to.contain('Improve product information');
      expect(output).to.contain('Warnings to Review');
      expect(output).to.contain('>WARNING</span>');
      expect(output).to.not.contain('High priority');
      expect(output).to.not.contain('Low priority');
      expect(output.toLowerCase()).to.not.contain('training blocked');
    });

    it('labels review candidates as review and places them after data findings', () => {
      const value = resultWith(check('activation_timing_excluded', 'review'), check());
      const rows = reporting.findingRows(value);
      expect(rows.map((row) => row.priority)).to.deep.equal(['WARNING', 'WARNING']);
      expect(reporting.renderSummaryHtml(value)).to.contain('Warnings to Review');
      expect(reporting.renderHtml(value)).to.not.contain('>BLOCKING</span>');
    });

    it('uses download guidance for missing pricebooks before rendering', () => {
      const results = runPricebookChecks(createDataset(), {startedAt: new Date('2026-11-17T00:00:00Z')});
      const expected = "Download the relevant books and their parents using Business Manager's Price Books Export.";
      for (const result of results) expect(result.missingInputs, result.definition.errorCode).to.include(expected);
      const output = reporting.renderHtml(resultWith(...results.map((result) => result.toJson() as never)));
      expect(output).to.contain('Price Books Export');
    });

    it('preserves source messages and escapes HTML', () => {
      const message = 'Inspect `site_id`, catalog_ids and JSON for <store_US>.';
      const escaped = 'Inspect `site_id`, catalog_ids and JSON for &lt;store_US&gt;.';
      const cases: ReportInput[] = [
        resultWith(check('id_emoji', 'not_assessed', {findings: [], missing_inputs: [message]})),
        resultWith(check('id_emoji', 'failed', {missing_inputs: [message], affected_scope: {scope_notes: [message]}})),
        resultWith(check('id_emoji', 'failed', {affected_scope: {scope_notes: [message]}})),
        {
          ...resultWith(check('id_emoji', 'passed')),
          assessment_complete: false,
          review_scope: {incomplete_check_ids: [], scope_gaps: [message]},
        },
        {...resultWith(check('id_emoji', 'passed')), input_warnings: [{detail: message, action: message}]},
      ];
      cases.forEach((value, index) => {
        const original = structuredClone(value);
        const output = reporting.renderHtml(value);
        expect(output.includes(escaped), `case ${index} rewrote the source message`).to.equal(true);
        expect(output, `case ${index}`).to.not.contain(message);
        expect(value, `case ${index}`).to.deep.equal(original);
      });
    });

    it('keeps the unassessed remainder visible for a known finding', () => {
      const value = resultWith(
        check('link_component_missing', 'failed', {
          missing_inputs: ['CSV does not represent bundle members <confirm>'],
        }),
      );
      value.checks![0].findings![0].examples = ['catalog/ sku-2 '];
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('What was observed');
      expect(output).to.contain('What still needs checking');
      expect(output).to.contain('bundle members &lt;confirm&gt;');
      expect(output).to.not.contain('bundle members <confirm>');
      expect(reporting.renderHtml(value)).to.contain('What still needs checking');
      expect(reporting.renderHtml(value)).to.contain('<li>catalog/ sku-2 </li>');
    });

    it('does not repeat coverage notes in the count scope', () => {
      const missing = 'This source review does not assess required facet or sorting fields.';
      const scopeOnly = 'Counts cover only the supplied product definitions.';
      const value = resultWith(
        check('id_emoji', 'failed', {
          missing_inputs: [missing],
          affected_scope: {scope_notes: [missing, scopeOnly]},
        }),
      );
      const output = reporting.renderHtml(value);
      expect(output.split(missing).length - 1).to.equal(1);
      expect(output.split(scopeOnly).length - 1).to.equal(1);
    });

    it('shows impact, steps and evidence in the action without owner or redundant rationale', () => {
      const value = resultWith(check());
      const output = reporting.renderSummaryHtml(value);
      const row = reporting.findingRows(value)[0];
      expect(output).to.contain(row.advice.potential_impact);
      expect(output).to.not.contain(
        'Product IDs connect catalog products to their prices, stock and product relationships.',
      );
      expect(output).to.contain('What to do in Business Manager');
      expect(output).to.not.contain('Your IT / implementation team');
      expect(output).to.not.contain('Salesforce engineering');
      expect(output).to.contain('<small>Expand for steps and examples</small>');
      expect(output).to.contain('catalog/product-1');
      expect(output).to.contain(row.error_code);
      expect(output).to.contain('<details id=');
      expect(output).to.contain('share this error code');
    });

    it('labels potential impact in the CSV', async () => {
      const rows = await readCsv(resultWith(check()));
      expect(rows[0]).to.not.have.property('why');
      expect(rows[0].potential_impact).to.equal(CHECK_DEFINITIONS.get('id_emoji')!.reviewPolicy.potentialImpact);
    });

    it('keeps passed and not applicable checks out of the worklist', () => {
      const value = resultWith(
        check('id_emoji', 'passed', {title: 'Unnecessary success row'}),
        check('NOT-APPLICABLE', 'not_applicable', {title: 'Unnecessary inactive row'}),
      );
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.not.contain('Unnecessary success row');
      expect(output).to.not.contain('Unnecessary inactive row');
      expect(output).to.contain('No issues found in completed checks');
      expect(output).to.contain('do not certify overall');
    });

    it('separates missing information and never makes it an all clear', () => {
      const value = resultWith(
        check('id_emoji', 'not_assessed', {
          findings: [],
          missing_inputs: [
            'This source review does not assess required locales or locale fallback policy.',
            'Catalog completeness cannot be established from the supplied exports.',
          ],
        }),
      );
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('More information is needed');
      expect(output).to.contain('What we could not check');
      expect(output).to.contain('This does not mean those checks passed');
      expect(output).to.contain('does not assess required locales or locale fallback policy');
      expect(output).to.not.contain('required_locales');
      expect(output).to.not.contain('locale_fallbacks');
      expect(output).to.contain('Catalog completeness cannot be established');
      expect(output).to.not.contain('WARNING</span>');
    });

    it('omits an undefined validation from the findings', () => {
      const rows = reporting.findingRows(resultWith(check('NOT-A-CHECK'), check()));
      expect(rows.map((row) => row.error_code)).to.deep.equal(['id_emoji']);
      const output = reporting.renderHtml(resultWith(check('NOT-A-CHECK')));
      expect(output).to.not.contain('NOT-A-CHECK');
      expect(output).to.not.contain('Product ID contains emoji');
    });

    it('does not turn unknown only or zero checks into pass reports', () => {
      for (const render of [reporting.renderSummaryHtml, reporting.renderHtml]) {
        expect(render(resultWith())).to.contain('Review Status: Incomplete');
      }
      expect(reporting.renderHtml(resultWith())).to.not.contain('No issues found');
    });

    it('does not create findings from a coverage only report', async () => {
      const value = resultWith(
        check('inventory_empty_blackout', 'not_assessed', {
          findings: [],
          title: 'Inventory coverage',
          missing_inputs: ["Download the relevant lists using Business Manager's Inventory Lists Export."],
        }),
      );
      update(value, {assessment_complete: true, review_scope: {incomplete_check_ids: []}});
      expect(reporting.findingRows(value)).to.deep.equal([]);
      expect(await readCsv(value)).to.deep.equal([]);
      const output = reporting.renderHtml(value);
      expect(output).to.contain('Export review completed');
      expect(output).to.contain('Checks not assessed');
      expect(output).to.contain('Inventory coverage');
      expect(output).to.contain('Inventory Lists Export');
      expect(output).to.not.contain('Start with these actions');
      expect(output).to.not.contain('INPUT NEEDED');
      expect(output).to.not.contain('>BLOCKING</span>');
      expect(output).to.not.contain('>WARNING</span>');
    });

    it('uses the serialized priority', () => {
      expect(
        reporting.findingRows(resultWith(check('id_emoji', 'failed', {priority: 'BLOCKING'})))[0].priority,
      ).to.equal('BLOCKING');
      expect(
        reporting.findingRows(resultWith(check('id_emoji', 'failed', {priority: 'WARNING'})))[0].priority,
      ).to.equal('WARNING');
    });

    it('caps examples at ten and says when more exist', () => {
      const finding = {examples: Array.from({length: 20}, (_, n) => `example-${n}`), count: 20};
      const value = resultWith(check('id_emoji', 'failed', {findings: [finding]}));
      const row = reporting.findingRows(value)[0];
      expect(row.examples).to.have.length(10);
      expect(row.more_examples).to.equal(true);
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('example-9');
      expect(output).to.not.contain('example-10');
      expect(output).to.contain('More examples exist');
    });

    it('escapes all customer content in HTML', () => {
      const attack = '<script>alert("customer")</script>';
      const value = resultWith(
        check('id_emoji', 'failed', {
          title: attack,
          description: attack,
          recommendation: attack,
          findings: [{examples: [attack], count: 1}],
        }),
      );
      value.site_id = attack;
      const output = reporting.renderHtml(value);
      expect(output).to.not.contain(attack);
      expect(output).to.contain('&lt;script&gt;');
      expect(output).to.not.contain('<script');
    });

    it('preserves formula-like customer content in the CSV', async () => {
      const value = resultWith(
        check('id_emoji', 'failed', {title: '=1+1', findings: [{count: 1, examples: ['+formula']}]}),
      );
      const row = (await readCsv(value))[0];
      expect(row.title).to.equal('=1+1');
      expect(row).to.not.have.property('owner');
      expect(row.examples).to.equal('+formula');
    });

    it('keeps report links local and lets the detail open evidence', () => {
      const output = reporting.renderHtml(resultWith(check(), check('price_tier_qty_invalid')));
      const parser = htmlStructure(output);
      expect(parser.externalAssets).to.deep.equal([]);
      expect(parser.links.every((link) => !/^https?:/.test(link))).to.equal(true);
      expect(parser.links).to.not.include('summary.html');
      expect(parser.links).to.not.include('report.html');
      expect(parser.links).to.include('#findings');
      expect(parser.ids).to.have.length(new Set(parser.ids).size);
      expect(output).to.contain('id="finding-0"><summary>');
      expect(output).to.not.contain('id="finding-0" open');
      expect(output).to.contain('Save as PDF');
    });

    it('turns missing refinement, sort and locale inputs into action instructions', () => {
      const value = resultWith(
        check('id_emoji', 'not_assessed', {
          findings: [],
          missing_inputs: [
            'This source review does not assess required BM refinements.',
            'This source review does not assess required BM default sorting criteria.',
            "Export the selected site's current enabled languages and locales from Business Manager.",
          ],
        }),
      );
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('does not assess required BM refinements');
      expect(output).to.contain('does not assess required BM default sorting criteria');
      expect(output).to.contain('current enabled languages and locales from Business Manager');
      expect(output).to.not.contain('explicit the');
      expect(output).to.not.contain('SiteLocales');
    });

    it('uses the check recommendation in the summary', () => {
      const value = resultWith(
        check('id_emoji', 'failed', {
          recommendation: "Review this check's recommendation.",
          findings: [{count: 1, examples: ['p1']}],
        }),
      );
      const summary = reporting.renderSummaryHtml(value);
      const detailed = reporting.renderHtml(value);
      expect(summary).to.contain('What to do in Business Manager');
      expect(summary).to.not.contain('Guidance for this finding');
      const recommendation = reporting.escapeHtml(CHECK_DEFINITIONS.get('id_emoji')!.recommendation);
      expect(summary).to.contain(recommendation);
      expect(detailed).to.contain(recommendation);
      expect(summary).to.contain('Finding and next action');
    });

    it('shows conflicting instance settings as export notes', () => {
      const value = resultWith(check('id_emoji', 'passed'));
      update(value, {
        input_warnings: [
          {
            source: 'site.zip/preferences.xml',
            code: 'site_instance_scope_unknown',
            detail:
              "The exported assigned pricebooks differs between settings sections for site 'demo'. Confirm the intended Business Manager instance (development, staging or production) and provide matching settings. This is not a customer data finding.",
          },
        ],
      });
      for (const render of [reporting.renderSummaryHtml, reporting.renderHtml]) {
        const output = render(value);
        expect(output).to.contain('development, staging or production');
        expect(output).to.contain('Export matching settings');
      }
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('Export details to confirm');
      expect(output).to.contain('Export details need confirmation');
      expect(output).to.not.contain('>WARNING<');
    });

    it('does not present unrecognized extra XML as a customer data defect', () => {
      const value = resultWith(check('id_emoji', 'passed'));
      update(value, {
        input_warnings: [{source: 'extra.xml', code: 'unsupported_xml', detail: "XML root 'extra' is not supported"}],
      });
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('An additional file was not used by the checks');
      expect(output).to.contain('presence alone does not mean the customer data is wrong');
      expect(output).to.contain('Confirm whether that file is needed');
      expect(output).to.not.contain('>WARNING<');
    });

    it('keeps an explicit incomplete assessment visible without unassessed checks', () => {
      const value = resultWith(check('id_emoji', 'passed'));
      update(value, {
        assessment_complete: false,
        input_warnings: [
          {
            code: 'site_membership_unconfirmed',
            detail: 'Some base-catalog families are not confirmed for the selected site.',
            action: "Confirm the selected site's product families in Business Manager.",
          },
        ],
      });
      for (const render of [reporting.renderSummaryHtml, reporting.renderHtml]) {
        const output = render(value);
        expect(output).to.contain('Review Status: Incomplete');
        expect(output).to.contain('not yet fully confirmed');
        expect(output).to.contain('Confirm the selected site');
        expect(output).to.not.contain('No issues found in completed checks');
      }
    });

    it('keeps known findings of an incomplete assessment and escapes warning actions', () => {
      const value = resultWith(check());
      update(value, {
        assessment_complete: false,
        input_warnings: [
          {
            code: 'site_membership_unconfirmed',
            detail: 'Unconfirmed families',
            action: '<script>alert("warning")</script>',
          },
        ],
      });
      const output = reporting.renderSummaryHtml(value);
      expect(output).to.contain('Review Status: Incomplete');
      expect(output).to.contain('Product ID contains emoji');
      expect(output).to.not.contain('<script>');
      expect(output).to.contain('&lt;script&gt;');
    });

    it('uses the canonical definition without a second guidance registry', () => {
      for (const [key, definition] of CHECK_DEFINITIONS) {
        const row = reporting.findingRows(resultWith(check(key, 'failed', {recommendation: ''})))[0];
        expect(row.steps, key).to.deep.equal([...definition.steps]);
        expect(row.error_code, key).to.equal(definition.errorCode);
      }
    });

    it('uses definition metadata instead of serialized overrides', () => {
      const custom = check('id_emoji', 'failed', {
        steps: ['First step', 'Second step'],
        recommendation: 'Override recommendation',
      });
      const row = reporting.findingRows(resultWith(custom))[0];
      const definition = CHECK_DEFINITIONS.get('id_emoji')!;
      expect(row.error_code).to.equal(definition.errorCode);
      expect(row.steps).to.deep.equal([...definition.steps]);
      expect(row.recommendation).to.equal(definition.recommendation);
      const output = reporting.renderHtml(resultWith(custom));
      expect(output).to.not.contain('First step');
      expect(output).to.not.contain('Override recommendation');
      expect(output).to.not.contain('Validation reference:');
    });

    it('does not fall back to the recommendation when the steps are empty', async () => {
      const value = resultWith(check());
      const definitions = CHECK_DEFINITIONS as Map<string, NonNullable<ReturnType<typeof CHECK_DEFINITIONS.get>>>;
      const original = definitions.get('id_emoji')!;
      definitions.set('id_emoji', {...original, steps: []});
      let row;
      let output;
      let csvRow;
      try {
        row = reporting.findingRows(value)[0];
        output = reporting.renderHtml(value);
        csvRow = (await readCsv(value))[0];
      } finally {
        definitions.set('id_emoji', original);
      }
      expect(row.steps).to.deep.equal([]);
      expect(steps(output)).to.equal('');
      expect(csvRow.what_to_do).to.equal('');
    });

    it('does not repeat the check recommendation in the detailed steps', async () => {
      const canonicalSteps = [...CHECK_DEFINITIONS.get('id_emoji')!.steps];
      const custom = check('id_emoji', 'failed', {
        steps: canonicalSteps,
        findings: [
          {examples: ['p1'], count: 1},
          {examples: ['p1'], count: 1},
        ],
      });
      const value = resultWith(custom);
      const row = reporting.findingRows(value)[0];
      const output = reporting.renderHtml(value);
      const expanded = steps(output);
      for (const step of canonicalSteps) expect(expanded).to.contain(step);
      expect(expanded).to.not.contain(reporting.escapeHtml(row.recommendation));
      expect(output).to.contain(row.recommendation);
      const csvRow = (await readCsv(value))[0];
      expect(csvRow).to.not.have.property('impact_area');
      expect(csvRow.what_to_do.split('\n')).to.deep.equal(canonicalSteps);
    });

    it(
      'writes one HTML file and diagnostics and preserves the input',
      withTemporaryDirectory(async (directory) => {
        const value = resultWith(
          check('id_emoji', 'failed', {
            affected_scope: {unit: 'products', assessed_count: 2, affected_count: 1, percentage: 50},
          }),
        );
        const original = structuredClone(value);
        const output = path.join(directory, 'new-report');
        expect(await reporting.writeReports(value, output)).to.equal(output);
        expect(new Set(fs.readdirSync(output))).to.deep.equal(new Set(['results.html', 'results.json', 'checks.csv']));
        const json = fs.readFileSync(path.join(output, 'results.json'), 'utf8');
        expect(JSON.parse(json)).to.deep.equal(value);
        expect(json).to.equal(JSON.stringify(value, null, 2) + '\n');
        expect(fs.readFileSync(path.join(output, 'results.html'), 'utf8')).to.contain('What to do in Business Manager');
        expect(fs.existsSync(path.join(output, 'results.txt'))).to.equal(false);
        expect(value).to.deep.equal(original);
      }),
    );

    it(
      'writes HTML finding rows separately without changing the rendered document',
      withTemporaryDirectory(async (directory) => {
        const value = resultWith(check('id_duplicate'), check('link_duplicate_reference'));
        update(value, {site_id: 'Site \u00e9 <test>'});
        const output = path.join(directory, 'streamed-report');
        const chunks: string[] = [];
        const realOpen = fsPromises.open.bind(fsPromises);
        const openStub = sinon.stub(fsPromises, 'open').callsFake(async (file, flags, mode) => {
          const handle = await realOpen(file, flags, mode);
          if (file === path.join(output, 'results.html')) {
            const writeFile = handle.writeFile.bind(handle);
            sinon.stub(handle, 'writeFile').callsFake(async (data, options) => {
              chunks.push(String(data));
              await writeFile(data, options);
            });
          }
          return handle;
        });
        try {
          await reporting.writeReports(value, output);
        } finally {
          openStub.restore();
        }
        expect(fs.readFileSync(path.join(output, 'results.html'), 'utf8')).to.equal(reporting.renderHtml(value));
        const rows = chunks.filter((chunk) => chunk.startsWith('<tr><td colspan="4">'));
        expect(rows).to.have.length(reporting.findingRows(value).length);
        for (const row of rows) expect(row.match(/<tr>/g)).to.have.length(1);
      }),
    );

    it(
      'closes and removes partially written HTML after a finding row write fails',
      withTemporaryDirectory(async (directory) => {
        const output = path.join(directory, 'failed-html');
        const realOpen = fsPromises.open.bind(fsPromises);
        let partial = '';
        let htmlHandle: Awaited<ReturnType<typeof fsPromises.open>> | undefined;
        const openStub = sinon.stub(fsPromises, 'open').callsFake(async (file, flags, mode) => {
          const handle = await realOpen(file, flags, mode);
          if (file === path.join(output, 'results.html')) {
            htmlHandle = handle;
            const writeFile = handle.writeFile.bind(handle);
            sinon.stub(handle, 'writeFile').callsFake(async (data, options) => {
              if (String(data).startsWith('<tr><td colspan="4">')) {
                partial = fs.readFileSync(file, 'utf8');
                throw new Error('simulated HTML row write failure');
              }
              await writeFile(data, options);
            });
          }
          return handle;
        });
        let error: Error | undefined;
        try {
          await reporting.writeReports(resultWith(check('id_duplicate')), output);
        } catch (caught) {
          error = caught as Error;
        } finally {
          openStub.restore();
        }
        expect(error?.message).to.equal('simulated HTML row write failure');
        expect(partial).to.contain('<tbody>');
        expect(htmlHandle?.fd).to.equal(-1);
        expect(fs.existsSync(output)).to.equal(false);
      }),
    );

    it(
      'removes partial HTML when UTF-8 output exceeds the byte budget',
      withTemporaryDirectory(async (directory) => {
        const output = path.join(directory, 'oversized-html');
        const value = resultWith(check());
        update(value, {
          affected_entities_omitted_checks: Array.from({length: 4100}, () => ({title: '\u00e9'.repeat(4000)})),
        });
        const realOpen = fsPromises.open.bind(fsPromises);
        let partial = '';
        const openStub = sinon.stub(fsPromises, 'open').callsFake(async (file, flags, mode) => {
          const handle = await realOpen(file, flags, mode);
          if (file === path.join(output, 'results.html')) {
            const close = handle.close.bind(handle);
            sinon.stub(handle, 'close').callsFake(async () => {
              partial = fs.readFileSync(file, 'utf8');
              await close();
            });
          }
          return handle;
        });
        let error: Error | undefined;
        try {
          await reporting.writeReports(value, output);
        } catch (caught) {
          error = caught as Error;
        } finally {
          openStub.restore();
        }
        expect(error?.message).to.match(/too large/);
        expect(partial).to.contain('<!doctype html>');
        expect(partial).not.to.contain('</html>');
        expect(fs.existsSync(output)).to.equal(false);
      }),
    );

    it(
      'never overwrites an existing directory or file',
      withTemporaryDirectory(async (directory) => {
        const existing = path.join(directory, 'report');
        fs.mkdirSync(existing);
        const sentinel = path.join(existing, 'results.html');
        fs.writeFileSync(sentinel, 'Keep this old report');
        const codeOf = async (target: string) => {
          try {
            await reporting.writeReports(resultWith(check()), target);
          } catch (error) {
            return (error as NodeJS.ErrnoException).code;
          }
          return undefined;
        };
        expect(await codeOf(existing)).to.equal('EEXIST');
        expect(fs.readFileSync(sentinel, 'utf8')).to.equal('Keep this old report');
        const filePath = path.join(directory, 'input.xml');
        fs.writeFileSync(filePath, 'Keep this input');
        expect(await codeOf(filePath)).to.equal('EEXIST');
        expect(fs.readFileSync(filePath, 'utf8')).to.equal('Keep this input');
      }),
    );

    it(
      'rolls back only its own files after a failed write',
      withTemporaryDirectory(async (directory) => {
        const output = path.join(directory, 'failed-report');
        const realOpen = fsPromises.open.bind(fsPromises);
        const openStub = sinon.stub(fsPromises, 'open').callsFake((file, flags, mode) => {
          if (file === path.join(output, 'results.json')) {
            fs.writeFileSync(path.join(output, 'unrelated.txt'), 'Keep unrelated concurrent file');
            return Promise.reject(new Error('simulated write failure'));
          }
          return realOpen(file, flags, mode);
        });
        let error: Error | undefined;
        try {
          await reporting.writeReports(resultWith(check()), output);
        } catch (error_) {
          error = error_ as Error;
        } finally {
          openStub.restore();
        }
        expect(error?.message).to.match(/simulated write failure/);
        expect(fs.readdirSync(output)).to.deep.equal(['unrelated.txt']);
        expect(fs.readFileSync(path.join(output, 'unrelated.txt'), 'utf8')).to.equal('Keep unrelated concurrent file');
      }),
    );

    it(
      'rolls back report files when the CSV exceeds the remaining byte budget',
      withTemporaryDirectory(async (directory) => {
        const value = resultWith(check('id_emoji', 'failed', {title: 'Product \u00e9'}));
        update(value, {padding: ''});
        const baseline = path.join(directory, 'baseline');
        await reporting.writeReports(value, baseline);
        const total = fs
          .readdirSync(baseline)
          .reduce((sum, file) => sum + fs.statSync(path.join(baseline, file)).size, 0);
        const output = path.join(directory, 'oversized-csv');
        update(value, {padding: 'x'.repeat(reporting.MAX_REPORT_BYTES - total + 1)});
        let error: Error | undefined;
        try {
          await reporting.writeReports(value, output);
        } catch (caught) {
          error = caught as Error;
        }
        expect(error?.message).to.match(/too large/);
        expect(fs.existsSync(output)).to.equal(false);
        update(value, {padding: 'x'.repeat(reporting.MAX_REPORT_BYTES - total)});
        await reporting.writeReports(value, output);
        expect(fs.readFileSync(path.join(output, 'checks.csv'), 'utf8')).to.equal(
          fs.readFileSync(path.join(baseline, 'checks.csv'), 'utf8'),
        );
      }),
    );

    it(
      'removes the report directory when rendered data exceeds the size limit',
      withTemporaryDirectory(async (directory) => {
        const output = path.join(directory, 'oversized');
        let error: Error | undefined;
        try {
          const value = resultWith(check());
          update(value, {padding: 'x'.repeat(reporting.MAX_REPORT_BYTES)});
          await reporting.writeReports(value, output);
        } catch (error_) {
          error = error_ as Error;
        }
        expect(error?.message).to.match(/too large/);
        expect(fs.existsSync(output)).to.equal(false);
      }),
    );
  });
});
