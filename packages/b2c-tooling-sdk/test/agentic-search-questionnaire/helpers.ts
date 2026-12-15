/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  checkQuestionnaire,
  parseQuestionnaire,
  type CheckQuestionnaireOptions,
  type QuestionnaireCheckResult,
  type QuestionnaireDocument,
  type QuestionnaireFieldResult,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';

export const TODAY = new Date('2026-12-13T12:00:00Z');

/** The synthetic questionnaires used by the skill's evals. */
export const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../skills/b2c-agentic-search/skills/agentic-search-questionnaire/evals/files',
);

/** A Markdown questionnaire with one section and the given rows. Use `<br>` for line breaks in an answer. */
export function markdownForm(rows: Array<[ref: string, answer: string]>): string {
  return [
    '# Example: Discovery Questionnaire',
    '',
    '## Feature Scope',
    '',
    '| Ref | Topic | Why It Matters | Answer / Comments |',
    '| --- | ----- | -------------- | ----------------- |',
    ...rows.map(([ref, answer]) => `| ${ref} | Topic ${ref} | Why ${ref} | ${answer} |`),
    '',
  ].join('\n');
}

export async function formDoc(rows: Array<[string, string]>): Promise<QuestionnaireDocument> {
  return parseQuestionnaire(Buffer.from(markdownForm(rows)), 'form.md');
}

export async function check(
  rows: Array<[string, string]>,
  options: CheckQuestionnaireOptions = {},
): Promise<QuestionnaireCheckResult> {
  return checkQuestionnaire(await formDoc(rows), {today: TODAY, ...options});
}

export function field(result: QuestionnaireCheckResult, id: string): QuestionnaireFieldResult {
  const f = result.fields.find((x) => x.id === id);
  if (!f) throw new Error(`No field ${id}`);
  return f;
}
