/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Shared flags and loading for the `agentic-search questionnaire` commands.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {Args, Flags} from '@oclif/core';
import {
  checkQuestionnaire,
  parseChatAnswers,
  QuestionnaireReadError,
  readQuestionnaire,
  type QuestionnaireChatAnswer,
  type QuestionnaireCheckResult,
  type QuestionnaireDecisions,
  type QuestionnaireDocument,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {t} from '../i18n/index.js';

export const formArg = {
  form: Args.string({
    description: 'Questionnaire file (.docx, .html, or .md)',
    required: true,
  }),
};

export const checkFlags = {
  answers: Flags.string({
    description: 'Markdown file of answers given in chat (a table with Ref, Form said, and Answer columns)',
  }),
  decisions: Flags.string({
    description: 'JSON file of decisions for answers the check marked unsure',
  }),
  date: Flags.string({
    description: 'Date to check against, as YYYY-MM-DD (default: today)',
  }),
};

export interface LoadedQuestionnaire {
  answers: QuestionnaireChatAnswer[];
  doc: QuestionnaireDocument;
  result: QuestionnaireCheckResult;
  sourceName: string;
}

/** Error raised for input the user can fix; the command shows its message without a stack. */
export class QuestionnaireInputError extends Error {}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new QuestionnaireInputError(
      t('commands.agenticSearch.questionnaire.badDate', '--date must be YYYY-MM-DD, got "{{value}}".', {value}),
    );
  }
  return new Date(`${value}T12:00:00Z`);
}

async function readText(file: string, flag: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    throw new QuestionnaireInputError(
      t('commands.agenticSearch.questionnaire.cannotRead', 'Cannot read --{{flag}} file {{file}}: {{message}}', {
        flag,
        file,
        message: (error as Error).message,
      }),
    );
  }
}

/** Read the form only. */
export async function loadForm(form: string): Promise<QuestionnaireDocument> {
  try {
    return await readQuestionnaire(form);
  } catch (error) {
    if (error instanceof QuestionnaireReadError) throw new QuestionnaireInputError(error.message);
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new QuestionnaireInputError(
        t('commands.agenticSearch.questionnaire.notFound', 'Questionnaire file not found: {{form}}', {form}),
      );
    }
    throw error;
  }
}

/** Read the form, chat answers, and decisions, and check the form. */
export async function loadAndCheck(
  form: string,
  flags: {answers?: string; date?: string; decisions?: string},
): Promise<LoadedQuestionnaire> {
  const today = parseDate(flags.date);
  const doc = await loadForm(form);

  let answers: QuestionnaireChatAnswer[] = [];
  if (flags.answers) {
    try {
      answers = parseChatAnswers(await readText(flags.answers, 'answers'));
    } catch (error) {
      if (error instanceof QuestionnaireReadError) throw new QuestionnaireInputError(error.message);
      throw error;
    }
  }

  let decisions: QuestionnaireDecisions | undefined;
  if (flags.decisions) {
    try {
      decisions = JSON.parse(await readText(flags.decisions, 'decisions')) as QuestionnaireDecisions;
    } catch (error) {
      if (error instanceof QuestionnaireInputError) throw error;
      throw new QuestionnaireInputError(
        t('commands.agenticSearch.questionnaire.badDecisions', '--decisions is not valid JSON: {{message}}', {
          message: (error as Error).message,
        }),
      );
    }
  }

  const result = checkQuestionnaire(doc, {answers, decisions, today});
  return {doc, answers, result, sourceName: path.basename(form)};
}

/** Create the output directory and return its absolute path. */
export async function ensureOutputDir(dir: string | undefined, form: string): Promise<string> {
  const out = path.resolve(dir ?? path.dirname(form));
  await fs.mkdir(out, {recursive: true});
  return out;
}
