/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {BaseCommand, TableRenderer, type ColumnDef} from '@salesforce/b2c-tooling-sdk/cli';
import type {
  QuestionnaireCheckResult,
  QuestionnaireFieldResult,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {t, withDocs} from '../../../i18n/index.js';
import {
  checkFlags,
  formArg,
  loadAndCheck,
  QuestionnaireInputError,
} from '../../../utils/agentic-search-questionnaire.js';

const COLUMNS: Record<string, ColumnDef<QuestionnaireFieldResult>> = {
  ref: {header: 'Ref', get: (f) => f.ref},
  id: {header: 'Field', get: (f) => f.id},
  status: {header: 'Status', get: (f) => f.status},
  key: {header: 'Required', get: (f) => (f.key ? 'yes' : '')},
  reason: {header: 'Reason', get: (f) => f.reason ?? ''},
};

const table = new TableRenderer(COLUMNS);

export default class AgenticSearchQuestionnaireCheck extends BaseCommand<typeof AgenticSearchQuestionnaireCheck> {
  static args = formArg;

  static description = withDocs(
    t(
      'commands.agenticSearch.questionnaire.check.description',
      '[BETA] Check an Agentic Commerce Search discovery questionnaire for missing, placeholder, and invalid answers',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-questionnaire-check',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> questionnaire.docx',
    '<%= config.bin %> <%= command.id %> questionnaire.docx --answers chat-answers.md --decisions decisions.json',
    '<%= config.bin %> <%= command.id %> questionnaire.docx --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...checkFlags,
  };

  async run(): Promise<QuestionnaireCheckResult> {
    let result: QuestionnaireCheckResult;
    try {
      ({result} = await loadAndCheck(this.args.form, this.flags));
    } catch (error) {
      if (error instanceof QuestionnaireInputError) this.error(error.message);
      throw error;
    }
    if (this.jsonEnabled()) return result;

    const c = result.counts;
    this.log(
      result.status === 'complete'
        ? t(
            'commands.agenticSearch.questionnaire.check.complete',
            'Form complete: every required question is answered.',
          )
        : t(
            'commands.agenticSearch.questionnaire.check.incomplete',
            'Form incomplete. Questions to fill: {{required}} required, {{other}} other. Answers to check: {{unsure}}.',
            {required: c.requiredToFill, other: c.otherToFill, unsure: c.unsure},
          ),
    );
    const open = result.fields.filter((f) => f.status !== 'complete' && f.status !== 'not-applicable');
    if (open.length > 0) {
      this.log('');
      table.render(open, ['ref', 'id', 'status', 'key', 'reason']);
    }
    if (result.reviews.length > 0 || result.followUps.length > 0) {
      this.log('');
      this.log(
        t(
          'commands.agenticSearch.questionnaire.check.more',
          'Answers to review: {{reviews}}. Follow-ups: {{followUps}}. Use --json or the report command for details.',
          {reviews: result.reviews.length, followUps: result.followUps.length},
        ),
      );
    }
    return result;
  }
}
