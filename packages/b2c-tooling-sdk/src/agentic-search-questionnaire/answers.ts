/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {maskSecrets, QuestionnaireReadError} from './reader.js';
import {plainLines} from './text.js';
import type {QuestionnaireChatAnswer} from './types.js';

const COLUMNS = ['date', 'ref', 'field', 'question', 'form said', 'answer', 'given by'] as const;

/** Split a Markdown table row into cells, keeping escaped pipes (`\|`) inside cells. */
function cells(line: string): string[] {
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return body.split(/(?<!\\)\|/).map((c) => c.trim().replaceAll(String.raw`\|`, '|'));
}

/**
 * Read answers given in a chat from the Markdown table in answers-from-chat.md.
 *
 * Columns: Date | Ref | Field | Question | Form said | Answer | Given by. Each answer starts
 * with "Added:", "Corrected:", or "Open:". Rows without one of these are skipped.
 */
export function parseChatAnswers(markdown: string): QuestionnaireChatAnswer[] {
  const lines = markdown.split(/\r?\n/).filter((l) => l.trim().startsWith('|'));
  const headerIndex = lines.findIndex((l) => cells(l).some((c) => c.toLowerCase() === 'form said'));
  if (headerIndex === -1) {
    if (lines.length === 0) return [];
    throw new QuestionnaireReadError('The answers file has no table with a "Form said" column.');
  }
  const header = cells(lines[headerIndex]).map((c) => c.toLowerCase());
  const index = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<
    (typeof COLUMNS)[number],
    number
  >;
  if (index.ref === -1 || index.answer === -1) {
    throw new QuestionnaireReadError('The answers table needs at least the Ref, Form said, and Answer columns.');
  }
  const answers: QuestionnaireChatAnswer[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    const row = cells(line);
    if (row.every((c) => /^:?-+:?$/.test(c) || c === '')) continue;
    const get = (c: (typeof COLUMNS)[number]) => (index[c] === -1 ? '' : (row[index[c]] ?? ''));
    const raw = get('answer');
    const m = raw.match(/^(added|corrected|open)\s*:\s*([\s\S]*)$/i);
    if (!m) continue;
    answers.push({
      date: get('date'),
      ref: get('ref'),
      field: get('field'),
      question: get('question'),
      formSaid: get('form said'),
      kind: m[1].toLowerCase() as QuestionnaireChatAnswer['kind'],
      answer: masked(m[2].trim()),
      givenBy: get('given by'),
    });
  }
  return answers;
}

/** An answer with any API key, client secret, or token written in it replaced by `<provided, redacted>`. */
function masked(answer: string): string {
  const lines = plainLines(answer);
  maskSecrets(lines);
  return lines.map((l) => l.text).join('\n');
}
