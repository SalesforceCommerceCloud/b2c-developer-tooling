/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  questionnaireToMarkdown,
  type QuestionnaireDocument,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {t, withDocs} from '../../../i18n/index.js';
import {formArg, loadForm, QuestionnaireInputError} from '../../../utils/agentic-search-questionnaire.js';

export default class AgenticSearchQuestionnaireRead extends BaseCommand<typeof AgenticSearchQuestionnaireRead> {
  static args = formArg;

  static description = withDocs(
    t(
      'commands.agenticSearch.questionnaire.read.description',
      '[BETA] Read an Agentic Commerce Search discovery questionnaire and print it as Markdown, with passwords redacted',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-questionnaire-read',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> questionnaire.docx',
    '<%= config.bin %> <%= command.id %> questionnaire.docx --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
  };

  async run(): Promise<QuestionnaireDocument> {
    let doc: QuestionnaireDocument;
    try {
      doc = await loadForm(this.args.form);
    } catch (error) {
      if (error instanceof QuestionnaireInputError) this.error(error.message);
      throw error;
    }
    if (!this.jsonEnabled()) ux.stdout(questionnaireToMarkdown(doc));
    return doc;
  }
}
