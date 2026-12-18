/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {Flags} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  buildCompletedCopy,
  buildCompletedDocx,
  renderCompletedHtml,
  type QuestionnaireCheckResult,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {t, withDocs} from '../../../i18n/index.js';
import {
  checkFlags,
  ensureOutputDir,
  formArg,
  loadAndCheck,
  QuestionnaireInputError,
} from '../../../utils/agentic-search-questionnaire.js';

interface AgenticSearchQuestionnaireCompleteResponse {
  docx: string;
  html: string;
  result: QuestionnaireCheckResult;
}

export default class AgenticSearchQuestionnaireComplete extends BaseCommand<typeof AgenticSearchQuestionnaireComplete> {
  static args = formArg;

  static description = withDocs(
    t(
      'commands.agenticSearch.questionnaire.complete.description',
      '[BETA] Write a completed copy of an Agentic Commerce Search discovery questionnaire in Word and HTML, once every required question is answered',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-questionnaire-complete',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> questionnaire.docx --answers chat-answers.md',
    '<%= config.bin %> <%= command.id %> questionnaire.docx --answers chat-answers.md --output-dir ./review --force',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...checkFlags,
    'output-dir': Flags.string({
      char: 'o',
      description: "Directory to write the completed copy to (default: the questionnaire's directory)",
    }),
    force: Flags.boolean({
      char: 'f',
      description: 'Overwrite an existing completed copy',
      default: false,
    }),
  };

  async run(): Promise<AgenticSearchQuestionnaireCompleteResponse> {
    try {
      const {answers, doc, result, sourceName} = await loadAndCheck(this.args.form, this.flags);
      const unsure = result.fields.filter((f) => f.key && f.status === 'unsure');
      if (result.status !== 'complete' || unsure.length > 0) {
        this.error(
          t(
            'commands.agenticSearch.questionnaire.complete.notComplete',
            'The form is incomplete. Required questions to fill: {{required}}. Answers to check: {{unsure}}. Run "agentic-search questionnaire report" to see what is needed.',
            {required: result.counts.requiredToFill, unsure: result.counts.unsure},
          ),
        );
      }

      const dir = await ensureOutputDir(this.flags['output-dir'], this.args.form);
      const html = path.join(dir, 'questionnaire-completed.html');
      const docx = path.join(dir, 'questionnaire-completed.docx');
      const copy = buildCompletedCopy(doc, result, {answers, sourceName});
      if (!this.flags.force) {
        const existing = await Promise.all(
          [html, docx].map((f) =>
            fs.access(f).then(
              () => true,
              () => false,
            ),
          ),
        );
        if (existing.some(Boolean)) {
          this.error(
            t(
              'commands.agenticSearch.questionnaire.complete.exists',
              'A completed copy already exists in {{dir}}. Use --force to overwrite it.',
              {dir},
            ),
          );
        }
      }
      await fs.writeFile(html, renderCompletedHtml(copy));
      await fs.writeFile(docx, await buildCompletedDocx(copy));

      if (!this.jsonEnabled()) {
        this.log(t('commands.agenticSearch.questionnaire.complete.written', 'Completed copy written to:'));
        this.log(`  ${docx}`);
        this.log(`  ${html}`);
      }
      return {docx, html, result};
    } catch (error) {
      if (error instanceof QuestionnaireInputError) this.error(error.message);
      throw error;
    }
  }
}
