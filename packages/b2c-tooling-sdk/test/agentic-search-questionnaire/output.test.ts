/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import JSZip from 'jszip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCompletedCopy,
  buildCompletedDocx,
  checkQuestionnaire,
  nextReportPath,
  parseQuestionnaire,
  readQuestionnaire,
  renderCompletedHtml,
  renderReport,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {dropPreparerNotes} from '../../src/agentic-search-questionnaire/reader.js';
import {tidy} from '../../src/agentic-search-questionnaire/text.js';
import {check, FIXTURES, TODAY} from './helpers.js';

/** A minimal .docx with one questionnaire table. Each answer paragraph is a list of [text, run properties] runs. */
async function docx(answer: Array<Array<[string, string]>>): Promise<Buffer> {
  const p = (runs: Array<[string, string]>) =>
    `<w:p>${runs.map(([t, props]) => `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`).join('')}</w:p>`;
  const cell = (paras: string) => `<w:tc>${paras}</w:tc>`;
  const row = (cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`;
  const body = [
    p([['Example: Discovery Questionnaire', '<w:b/>']]),
    p([['Feature Scope', '<w:b/>']]),
    '<w:tbl>',
    row(['Ref', 'Topic', 'Why It Matters', 'Answer / Comments'].map((t) => cell(p([[t, '']])))),
    row([
      cell(p([['2.2', '']])),
      cell(p([['Site Architecture', '']])),
      cell(p([['Integration design', '']])),
      cell(answer.map(p).join('')),
    ]),
    '</w:tbl>',
  ].join('');
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({type: 'nodebuffer'});
}

describe('agentic-search-questionnaire reading and output', () => {
  describe('html', () => {
    const htmlForm = (style: string, answer: string) =>
      `<html><head><style>${style}</style></head><body><h2>Feature Scope</h2><table>` +
      '<tr><td>Ref</td><td>Topic</td><td>Why It Matters</td><td>Answer / Comments</td></tr>' +
      `<tr><td>2.2</td><td>Architecture</td><td>Why</td><td><p>What platform architecture does the site use?</p>${answer}</td></tr>` +
      '</table></body></html>';
    const architecture = async (style: string, answer: string) => {
      const doc = await parseQuestionnaire(Buffer.from(htmlForm(style, answer)), 'form.html');
      return checkQuestionnaire(doc, {today: TODAY}).fields.find((x) => x.id === 'site.architecture');
    };

    it('reads an option struck through by a style sheet class', async () => {
      const f = await architecture(
        '.c1{text-decoration:line-through} .c2{color:#000}',
        '<p><span class="c1">SFCC SiteGenesis</span></p><p><span class="c2">SFCC SFRA</span></p>',
      );
      expect(f?.selected).to.deep.equal(['sfra']);
    });

    it('reads an option made bold by an inline style', async () => {
      const f = await architecture(
        '',
        '<p><span style="font-weight:700">SFCC SiteGenesis</span></p><p><span style="font-weight:400">SFCC SFRA</span></p>',
      );
      expect(f?.selected).to.deep.equal(['sitegenesis']);
    });

    it('ignores comments', async () => {
      const f = await architecture(
        '',
        '<!-- [x] SFCC SiteGenesis --><p>[ ] SFCC SiteGenesis</p><!-- note --><p>[x] SFCC SFRA</p>',
      );
      expect(f?.selected).to.deep.equal(['sfra']);
    });

    // Inputs shaped to make a backtracking pattern take far longer than this.
    const hostile: Array<[string, string, string]> = [
      ['repeated text-decoration', `<p style="${'text-decoration'.repeat(50_000)}">x</p>`, 'form.html'],
      ['repeated unclosed style tags', '<style'.repeat(50_000), 'form.html'],
      ['a style sheet with no rule braces', `<style>${'z'.repeat(100_000)}</style>`, 'form.html'],
      ['a style sheet of unclosed rules', `<style>${'z{{|'.repeat(50_000)}</style>`, 'form.html'],
      ['repeated comment openings', '<!--'.repeat(50_000), 'form.html'],
      ['a heading of hash marks', `# ${'#'.repeat(100_000)}x`, 'form.md'],
    ];
    for (const [name, content, fileName] of hostile) {
      it(`reads ${name} quickly`, async () => {
        const start = Date.now();
        await parseQuestionnaire(Buffer.from(content), fileName);
        expect(Date.now() - start).to.be.below(1000);
      });
    }

    it('removes lines of only connector words, quickly', () => {
      expect(tidy('Newest first\n or \n, and\nby date')).to.equal('Newest first\nby date');
      const start = Date.now();
      tidy(`/${' ,'.repeat(50_000)}x`);
      expect(Date.now() - start).to.be.below(1000);
    });
  });

  describe('docx', () => {
    const question: [string, string] = ['What platform architecture does the site use?', ''];
    it('reads a highlighted option as selected', async () => {
      const doc = await parseQuestionnaire(
        await docx([[question], [['[ ] SFCC SiteGenesis', '']], [['[ ] SFCC SFRA', '<w:highlight w:val="yellow"/>']]]),
        'form.docx',
      );
      const f = checkQuestionnaire(doc, {today: TODAY}).fields.find((x) => x.id === 'site.architecture');
      expect(f?.status).to.equal('complete');
      expect(f?.selected).to.deep.equal(['sfra']);
    });

    it('reads a bold option as selected when the others are plain', async () => {
      const doc = await parseQuestionnaire(
        await docx([[question], [['[ ] SFCC SiteGenesis', '<w:b/>']], [['[ ] SFCC SFRA', '']]]),
        'form.docx',
      );
      const f = checkQuestionnaire(doc, {today: TODAY}).fields.find((x) => x.id === 'site.architecture');
      expect(f?.selected).to.deep.equal(['sitegenesis']);
    });

    for (const [label, props] of [
      ['highlighted', '<w:highlight w:val="yellow"/>'],
      ['bold', '<w:b/>'],
    ]) {
      it(`reads a ${label} option as selected when the form has no checkboxes`, async () => {
        const doc = await parseQuestionnaire(
          await docx([[question], [['SFCC SiteGenesis', '']], [['SFCC SFRA', props]]]),
          'form.docx',
        );
        const f = checkQuestionnaire(doc, {today: TODAY}).fields.find((x) => x.id === 'site.architecture');
        expect(f?.status).to.equal('complete');
        expect(f?.selected).to.deep.equal(['sfra']);
      });
    }

    it('reads the option left when the others are struck through and there are no checkboxes', async () => {
      const doc = await parseQuestionnaire(
        await docx([[question], [['SFCC SiteGenesis', '<w:strike/>']], [['SFCC SFRA', '']]]),
        'form.docx',
      );
      const f = checkQuestionnaire(doc, {today: TODAY}).fields.find((x) => x.id === 'site.architecture');
      expect(f?.selected).to.deep.equal(['sfra']);
    });

    it('rejects a file that is not a Word document', async () => {
      let error: unknown;
      try {
        await parseQuestionnaire(Buffer.from('not a zip'), 'form.docx');
      } catch (error_) {
        error = error_;
      }
      expect(error).to.be.instanceOf(Error);
    });
  });

  describe('preparer notes, credentials, and secrets', () => {
    it('drops TO DO lines and notes after an answer', () => {
      const lines = dropPreparerNotes([
        {text: 'TO DO: send the files:', spans: []},
        {text: 'catalog.xml', spans: []},
        {text: '', spans: []},
        {text: 'Yes. TO DO check with the team', spans: []},
      ]);
      expect(lines.map((l) => l.text).filter(Boolean)).to.deep.equal(['Yes.']);
    });

    const urls =
      'Business Manager URL: https://dev.example.com/on/demandware.store/Sites-Site<br>Storefront URL: https://dev-us.example.com';

    for (const written of [
      'Storefront Username (if applicable): storefront<br>Storefront Password (if applicable): s3cret!',
      'Storefront Password: will share separately',
      'Storefront Password: we will not share it',
      // The "(if applicable):" part of the label typed over.
      'Storefront Usernamestorefront<br>Storefront Password will share separately',
      '',
    ]) {
      it(`keeps the storefront credentials and accepts "${written}"`, async () => {
        const result = await check([
          ['6.1', `Provide B2C DEV instance URLs and storefront credentials:<br>${urls}<br>${written}`],
        ]);
        const f = result.fields.find((x) => x.id === 'env.dev');
        expect(f?.status).to.equal('complete');
        if (written.includes('s3cret')) expect(f?.formSays).to.contain('s3cret!');
        expect(result.secretRefs).to.deep.equal([]);
      });
    }

    it('keeps the template labels on filled-in credentials and accepts a staging password shared later', async () => {
      const staging =
        'Business Manager URL: https://staging.example.com/on/demandware.store/Sites-Site<br>Storefront URL: https://staging-us.example.com<br>Storefront Username (if applicable):<br>Storefront Password (if applicable): will share separately';
      const result = await check([
        [
          '6.1',
          `Provide B2C DEV instance URLs and storefront credentials:<br>${urls}<br>Storefront Password (if applicable): s3cret!<br>Provide B2C Staging instance URLs and storefront credentials:<br>${staging}`,
        ],
      ]);
      const dev = result.fields.find((x) => x.id === 'env.dev');
      const stg = result.fields.find((x) => x.id === 'env.staging');
      expect(dev?.formSays).to.contain('Storefront Password (if applicable): s3cret!');
      expect(stg?.status).to.equal('complete');
      expect(stg?.formSays).not.to.contain('Storefront Username');
    });

    for (const written of ['API key: abc123xyz', 'Client secret: abc123xyz', 'Access token: abc123xyz']) {
      it(`redacts "${written}"`, async () => {
        const result = await check([
          ['6.1', `Provide B2C DEV instance URLs and storefront credentials:<br>${urls}<br>${written}`],
        ]);
        expect(JSON.stringify(result)).not.to.contain('abc123xyz');
        expect(result.secretRefs).to.deep.equal(['6.1']);
        expect(result.reviews.find((r) => r.ref === '6.1')?.action).to.match(/API key, client secret, or token/);
        expect(JSON.stringify(result.reviews)).not.to.match(/password/i);
      });
    }
  });

  describe('report', () => {
    it('escapes form text and lists fields by team', async () => {
      const result = await check([
        ['5.5', 'What are the searchable attributes configured?<br><script>alert(1)</script> TBD'],
      ]);
      const html = renderReport(result, {sourceName: '<form>.md'});
      expect(html).not.to.contain('<script>');
      expect(html).to.contain('&lt;script&gt;');
      expect(html).to.contain('&lt;form&gt;.md');
      expect(html).to.contain('Form incomplete');
      expect(html).to.contain('<h3>Your merchandising team</h3>');
      expect(html).not.to.match(/<a\s/i);
    });

    it('picks a new report file name instead of overwriting', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q-report-'));
      try {
        expect(path.basename(nextReportPath(dir, '2026-12-13'))).to.equal('validation-report-2026-12-13.html');
        fs.writeFileSync(path.join(dir, 'validation-report-2026-12-13.html'), '');
        expect(path.basename(nextReportPath(dir, '2026-12-13'))).to.equal('validation-report-2026-12-13-2.html');
      } finally {
        fs.rmSync(dir, {recursive: true, force: true});
      }
    });
  });

  describe('completed copy', () => {
    it('writes HTML and a Word document that reads back as the same complete form', async () => {
      const doc = await readQuestionnaire(path.join(FIXTURES, 'questionnaire-complete.md'));
      const result = checkQuestionnaire(doc, {today: TODAY});
      const copy = buildCompletedCopy(doc, result, {sourceName: 'questionnaire-complete.md'});
      const html = renderCompletedHtml(copy);
      expect(html).to.contain('<table border="1">');
      expect(html).to.contain('Completed on 2026-12-13');

      const buffer = await buildCompletedDocx(copy);
      const back = await parseQuestionnaire(buffer, 'completed.docx');
      expect(back.sections.flatMap((s) => s.rows).map((r) => r.ref)).to.include.members(['0.1', '2.1', '6.3']);
      expect(checkQuestionnaire(back, {today: TODAY}).status).to.equal('complete');
    });
  });
});
