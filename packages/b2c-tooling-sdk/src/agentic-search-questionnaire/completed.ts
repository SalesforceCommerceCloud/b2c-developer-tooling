/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import JSZip from 'jszip';
import {escapeHtml, HTML_STYLE, htmlText} from './report.js';
import type {QuestionnaireChatAnswer, QuestionnaireCheckResult, QuestionnaireDocument} from './types.js';

/** One block of the completed copy. */
export type CompletedBlock =
  | {kind: 'heading'; level: 1 | 2 | 3; text: string}
  | {kind: 'paragraph'; text: string}
  | {kind: 'table'; header: string[]; rows: string[][]};

/** The completed copy of a questionnaire, rendered by {@link renderCompletedHtml} and {@link buildCompletedDocx}. */
export interface CompletedCopy {
  title: string;
  blocks: CompletedBlock[];
}

/** Options for {@link buildCompletedCopy}. */
export interface BuildCompletedCopyOptions {
  /** The chat answers that were passed to the check. */
  answers?: QuestionnaireChatAnswer[];
  /** The form's file name. */
  sourceName: string;
}

function chatAnswerFor(
  answers: QuestionnaireChatAnswer[],
  id: string,
  ref: string,
): QuestionnaireChatAnswer | undefined {
  return answers.filter((a) => a.field === id || (a.field === '' && a.ref === ref)).at(-1);
}

const KIND_LABEL: Record<QuestionnaireChatAnswer['kind'], string> = {
  added: 'Added',
  corrected: 'Corrected',
  open: 'Open',
};

/**
 * The completed questionnaire: the form's sections and rows in their order, each answer as
 * written (API keys, client secrets, and tokens redacted; preparer notes removed) plus the answers given in the chat, then
 * the changes from the original and any rows that aren't in the catalog.
 */
export function buildCompletedCopy(
  doc: QuestionnaireDocument,
  result: QuestionnaireCheckResult,
  options: BuildCompletedCopyOptions,
): CompletedCopy {
  const answers = options.answers ?? [];
  const title = doc.title || 'Discovery questionnaire';
  const blocks: CompletedBlock[] = [
    {kind: 'heading', level: 1, text: title},
    {kind: 'paragraph', text: `Completed on ${result.checkedOn} from ${options.sourceName}.`},
  ];
  const used = result.fields
    .filter((f) => f.source === 'chat')
    .map((f) => ({field: f, answer: chatAnswerFor(answers, f.id, f.ref)}))
    .filter(
      (u): u is {answer: QuestionnaireChatAnswer; field: (typeof result.fields)[number]} => u.answer !== undefined,
    );
  const unmapped = new Set(result.unmappedRefs);
  const additional: string[][] = [];

  for (const section of doc.sections) {
    const rows = section.rows.filter((r) => !unmapped.has(r.ref));
    for (const r of section.rows.filter((row) => unmapped.has(row.ref))) {
      additional.push([
        r.ref,
        r.topic,
        r.answer
          .map((l) => l.text)
          .join('\n')
          .trim(),
      ]);
    }
    if (rows.length === 0) continue;
    blocks.push({kind: 'heading', level: 2, text: section.title});
    for (const note of section.notes) blocks.push({kind: 'paragraph', text: note});
    const header =
      section.header.length >= 4 ? section.header.slice(0, 4) : ['Ref', 'Topic', 'Why It Matters', 'Answer / Comments'];
    blocks.push({
      kind: 'table',
      header,
      rows: rows.map((r) => {
        const original = r.answer
          .map((l) => l.text)
          .join('\n')
          .trim();
        const fromChat = used
          .filter((u) => u.field.ref === r.ref)
          .map(
            (u) =>
              `${KIND_LABEL[u.answer.kind]} in review${u.answer.date ? ` on ${u.answer.date}` : ''}: ${u.field.question}: ${u.answer.answer}`,
          );
        return [r.ref, r.topic, r.whyItMatters, [original, ...fromChat].filter(Boolean).join('\n')];
      }),
    });
  }

  blocks.push({kind: 'heading', level: 2, text: 'Changes from the original'});
  if (used.length === 0) blocks.push({kind: 'paragraph', text: 'None.'});
  else {
    blocks.push({
      kind: 'table',
      header: ['Ref', 'Question', 'Original answer', 'Final answer', 'Source'],
      rows: used.map((u) => [
        u.field.ref,
        u.field.question,
        u.answer.formSaid || '(blank)',
        u.answer.kind === 'open' ? `Open: ${u.answer.answer}` : u.answer.answer,
        `${KIND_LABEL[u.answer.kind]} in the chat${u.answer.date ? ` on ${u.answer.date}` : ''}${u.answer.givenBy ? `, by ${u.answer.givenBy}` : ''}`,
      ]),
    });
  }
  blocks.push({kind: 'heading', level: 2, text: 'Additional information'});
  if (additional.length === 0) blocks.push({kind: 'paragraph', text: 'None.'});
  else blocks.push({kind: 'table', header: ['Ref', 'Topic', 'Answer'], rows: additional});
  return {title, blocks};
}

/** The completed copy as one self-contained HTML file. */
export function renderCompletedHtml(copy: CompletedCopy): string {
  const body = copy.blocks.map((b) => {
    if (b.kind === 'heading') return `<h${b.level}>${escapeHtml(b.text)}</h${b.level}>`;
    if (b.kind === 'paragraph') return `<p>${htmlText(b.text)}</p>`;
    const head = `<tr>${b.header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
    const rows = b.rows.map((r) => `<tr>${r.map((c) => `<td>${htmlText(c)}</td>`).join('')}</tr>`).join('\n');
    return `<table border="1">\n${head}\n${rows}\n</table>`;
  });
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(copy.title)}</title>`,
    `<style>\n${HTML_STYLE}\n</style>`,
    '</head>',
    '<body>',
    ...body,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Escape text for WordprocessingML, dropping characters XML doesn't allow. */
function xml(text: string): string {
  return text
    .replaceAll(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function run(text: string, bold = false, size?: number): string {
  const props = (bold ? '<w:b/>' : '') + (size ? `<w:sz w:val="${size}"/>` : '');
  const parts = text
    .split('\n')
    .map((line, i) => `${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(line)}</w:t>`);
  return `<w:r><w:rPr>${props}</w:rPr>${parts.join('')}</w:r>`;
}

function paragraph(text: string, bold = false, size?: number): string {
  return `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${run(text, bold, size)}</w:p>`;
}

function docxTable(header: string[], rows: string[][]): string {
  const cols = Math.max(header.length, ...rows.map((r) => r.length));
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`)
    .join('');
  const cell = (value: string, isHeader: boolean) => {
    const shade = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '';
    const paras = value
      .trim()
      .split('\n')
      .map((line) => paragraph(line.replaceAll(/\s+/g, ' ').trim(), isHeader))
      .join('');
    return `<w:tc><w:tcPr>${shade}</w:tcPr>${paras || paragraph('')}</w:tc>`;
  };
  const row = (cells: string[], isHeader: boolean) =>
    `<w:tr>${[...cells, ...Array.from({length: cols - cells.length}, () => '')].map((c) => cell(c, isHeader)).join('')}</w:tr>`;
  return [
    `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>`,
    `<w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(cols)}</w:tblGrid>`,
    row(header, true),
    ...rows.map((r) => row(r, false)),
    '</w:tbl>',
    paragraph(''),
  ].join('');
}

const HEADING_SIZES = {1: 36, 2: 28, 3: 24} as const;

/** The completed copy as a Word document, in landscape so the four-column tables fit. */
export async function buildCompletedDocx(copy: CompletedCopy): Promise<Buffer> {
  const body = copy.blocks
    .map((b) => {
      if (b.kind === 'heading') return paragraph(b.text, true, HEADING_SIZES[b.level]);
      if (b.kind === 'paragraph') return paragraph(b.text);
      return docxTable(b.header, b.rows);
    })
    .join('');
  const section =
    '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>';
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}${section}</w:body></w:document>`,
  );
  return zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'});
}
