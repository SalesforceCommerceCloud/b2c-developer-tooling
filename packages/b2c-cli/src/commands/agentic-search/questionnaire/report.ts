/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs/promises';
import {Flags} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  nextReportPath,
  renderReport,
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

interface AgenticSearchQuestionnaireReportResponse {
  file: string;
  result: QuestionnaireCheckResult;
}

export default class AgenticSearchQuestionnaireReport extends BaseCommand<typeof AgenticSearchQuestionnaireReport> {
  static args = formArg;

  static description = withDocs(
    t(
      'commands.agenticSearch.questionnaire.report.description',
      '[BETA] Write a shareable HTML report of what to fill in or fix in an Agentic Commerce Search discovery questionnaire',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-questionnaire-report',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> questionnaire.docx',
    '<%= config.bin %> <%= command.id %> questionnaire.docx --answers chat-answers.md --output-dir ./review',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...checkFlags,
    'output-dir': Flags.string({
      char: 'o',
      description: "Directory to write the report to (default: the questionnaire's directory)",
    }),
  };

  async run(): Promise<AgenticSearchQuestionnaireReportResponse> {
    try {
      const {result, sourceName} = await loadAndCheck(this.args.form, this.flags);
      const dir = await ensureOutputDir(this.flags['output-dir'], this.args.form);
      const file = nextReportPath(dir, result.checkedOn);
      await fs.writeFile(file, renderReport(result, {sourceName}), {flag: 'wx'});
      if (!this.jsonEnabled()) {
        this.log(
          result.status === 'complete'
            ? t('commands.agenticSearch.questionnaire.report.complete', 'Form complete. Report written to {{file}}', {
                file,
              })
            : t(
                'commands.agenticSearch.questionnaire.report.incomplete',
                'Form incomplete. Report written to {{file}}',
                {
                  file,
                },
              ),
        );
      }
      return {file, result};
    } catch (error) {
      if (error instanceof QuestionnaireInputError) this.error(error.message);
      throw error;
    }
  }
}
