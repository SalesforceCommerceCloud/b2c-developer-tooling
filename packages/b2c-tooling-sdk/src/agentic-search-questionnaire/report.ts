/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import type {QuestionnaireCheckResult, QuestionnaireFieldResult} from './types.js';

/** Section names of the current template, by the first part of the ref. */
export const QUESTIONNAIRE_SECTIONS: Record<string, string> = {
  '0': 'Account and Intake Information',
  '1': 'Business and Operations',
  '2': 'Feature Scope',
  '3': 'Activity Data',
  '4': 'Catalog Data',
  '5': 'Current-State Search Implementation',
  '6': 'Environments',
};

/** Escape text for HTML element content and attribute values. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Escaped text with line breaks kept. */
export function htmlText(text: string): string {
  return escapeHtml(text).replaceAll('\n', '<br>');
}

export const HTML_STYLE = `body{font-family:system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;line-height:1.45}
table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}
th,td{border:1px solid #ccc;padding:.4rem .6rem;text-align:left;vertical-align:top}
th{background:#f2f2f2}
.status{padding:.75rem 1rem;border-radius:6px;font-weight:600}
.complete{background:#e6f4ea}
.incomplete{background:#fff4e5}
.nowrap{white-space:nowrap}`;

function table(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return '<p>None.</p>';
  const head = `<tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n');
  return `<table>\n${head}\n${body}\n</table>`;
}

function formSaysCell(f: QuestionnaireFieldResult): string {
  if (f.formSays) return htmlText(f.formSays);
  return f.status === 'missing' ? 'Blank, or the template text is unchanged' : '';
}

function toFillCell(f: QuestionnaireFieldResult): string {
  const parts = [
    f.toFill,
    f.status === 'unsure' || f.status === 'invalid' || f.status === 'incomplete' ? f.reason : undefined,
  ].filter(Boolean);
  return htmlText(parts.join(' '));
}

/** Options for {@link renderReport}. */
export interface RenderReportOptions {
  /** The form's file name, shown in the report. */
  sourceName: string;
}

/**
 * The shareable HTML report of a check: what to fill in, grouped by whom to ask, the answers to
 * review, the follow-up questions to expect, and what's complete. One self-contained file with no
 * scripts, external resources, or links. Every value from the form is escaped.
 */
export function renderReport(result: QuestionnaireCheckResult, options: RenderReportOptions): string {
  const complete = result.status === 'complete';
  const title = `Discovery questionnaire check: ${result.title || options.sourceName}`;
  const toFill = result.fields.filter((f) => f.status !== 'complete' && f.status !== 'not-applicable');
  const teams = [...new Set(toFill.map((f) => f.whomToAsk))];
  const required = toFill.filter((f) => f.key).length;

  const out: string[] = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${HTML_STYLE}\n</style>`,
    '</head>',
    '<body>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="status ${complete ? 'complete' : 'incomplete'}">${complete ? 'Form complete' : 'Form incomplete'}</p>`,
    complete
      ? '<p>Every required answer is filled in. Please also look at any answers to review below before you submit.</p>'
      : `<p>This questionnaire is incomplete. Please fill in the fields below${required > 0 ? `, starting with the ${required} required answer${required === 1 ? '' : 's'}` : ''}. Each one says why it matters: the answers are used to set up and train search for your site, and every gap turns into a round of follow-up questions after you submit.</p>`,
    table(
      ['Item', 'Value'],
      [
        ['Form', escapeHtml(options.sourceName)],
        ['Checked on', escapeHtml(result.checkedOn)],
        [
          'Template version',
          result.templateVersion === 'older'
            ? 'Older version: get the current template from your Salesforce contact'
            : result.templateVersion === 'current'
              ? 'Current'
              : 'Unknown',
        ],
        ['Required answers to fill in', String(result.counts.requiredToFill)],
        ['Other answers to fill in', String(result.counts.otherToFill)],
        ['Answers to check', String(result.counts.unsure)],
        ['Answers to review', String(result.counts.toReview)],
        ['Expect follow-up questions', String(result.counts.followUps)],
        ['Complete', `${result.counts.complete} of ${result.counts.applicable}`],
      ],
    ),
    '<h2>Fields to fill in, by team</h2>',
  ];
  if (teams.length === 0) out.push('<p>None.</p>');
  for (const team of teams) {
    const rows = toFill
      .filter((f) => f.whomToAsk === team)
      .sort((a, b) => Number(b.key) - Number(a.key))
      .map((f) => [
        escapeHtml(f.ref),
        escapeHtml(f.question),
        `<span class="nowrap">${f.key ? 'Yes' : 'No'}</span>`,
        formSaysCell(f),
        toFillCell(f),
        htmlText(f.whyItMatters),
        htmlText(f.whereToFind),
      ]);
    out.push(
      `<h3>${escapeHtml(team)}</h3>`,
      table(
        ['Ref', 'Question', 'Required', 'What the form says', 'What to fill in', 'Why it matters', 'Where to find it'],
        rows,
      ),
    );
  }

  out.push(
    '<h2>Answers to review</h2>',
    result.reviews.length > 0 ? '<p>These answers are filled in, but each one needs a change or a plan.</p>' : '',
    table(
      ['Ref', 'What the form says', 'What to do, and why it matters', 'Whom to ask'],
      result.reviews.map((r) => [escapeHtml(r.ref), htmlText(r.formSays), htmlText(r.action), escapeHtml(r.whomToAsk)]),
    ),
    '<h2>Expect follow-up questions</h2>',
    result.followUps.length > 0
      ? "<p>These answers differ from the configuration Agentic Commerce Search is designed around. You'll be asked about them after you submit.</p>"
      : '',
    table(
      ['Ref', 'Area', 'What the form says', 'What to prepare'],
      result.followUps.map((f) => [escapeHtml(f.ref), escapeHtml(f.area), htmlText(f.formSays), htmlText(f.prepare)]),
    ),
    '<h2>Complete</h2>',
  );

  const sectionRows = Object.entries(QUESTIONNAIRE_SECTIONS)
    .map(([n, name]) => {
      const fields = result.fields.filter((f) => f.ref.split('.')[0] === n && f.status !== 'not-applicable');
      const done = fields.filter((f) => f.status === 'complete');
      return {n, name, fields, done};
    })
    .filter((s) => s.fields.length > 0)
    .map((s) => [
      escapeHtml(`${s.n}. ${s.name}`),
      `${s.done.length} of ${s.fields.length}`,
      escapeHtml([...new Set(s.done.map((f) => f.ref))].join(', ')),
    ]);
  out.push(table(['Section', 'Complete', 'Refs'], sectionRows), '<h2>Secrets left out</h2>');
  out.push(
    result.secretRefs.length > 0
      ? `<p>An API key, client secret, or token was written in ${escapeHtml(result.secretRefs.join(', '))}. It isn't shown here. The form doesn't ask for one: remove it from the document.</p>`
      : '<p>None.</p>',
    '</body>',
    '</html>',
    '',
  );
  return out.filter(Boolean).join('\n');
}

/**
 * A path for a new report in `dir` that doesn't overwrite an earlier one:
 * validation-report-YYYY-MM-DD.html, then -2, -3, and so on.
 */
export function nextReportPath(dir: string, date: string): string {
  for (let n = 1; ; n++) {
    const file = path.join(dir, `validation-report-${date}${n === 1 ? '' : `-${n}`}.html`);
    if (!fs.existsSync(file)) return file;
  }
}
