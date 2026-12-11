/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  buildSearchReport,
  DEFAULT_SEARCH_REPORT_OUTPUT,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../i18n/index.js';

/** What `search report` returns with `--json`. */
export interface SearchReportCommandResult {
  output: string;
  searches: number;
  checks: number;
  /** The files the report read. */
  files: string[];
}

export default class SearchReportCommand extends BaseCommand<typeof SearchReportCommand> {
  static description = withDocs(
    t(
      'commands.search.report.description',
      '[BETA] Build the HTML report of native search against Agentic Commerce Search from Shopper Search API captures\n\nFinds every scapi-lexical<suffix>.json and scapi-semantic<suffix>.json pair in a folder (b2c search capture), and analysis<suffix>.json (b2c search analyze) when there is one, and writes one plain-language HTML page: the results of every search side by side, then one row per sort, filter, or category page capture. It reports differences only, with no pass or fail verdict. The files are only read.',
    ),
    '/cli/search.html#b2c-search-report',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --dir captures --output captures/acs-report.html',
    '<%= config.bin %> <%= command.id %> --exclude "^-24" --title "Native search vs ACS"',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    dir: Flags.string({
      description: 'Folder with the scapi-lexical*.json and scapi-semantic*.json captures',
      default: '.',
    }),
    output: Flags.string({char: 'o', description: `HTML file to write (default ${DEFAULT_SEARCH_REPORT_OUTPUT})`}),
    title: Flags.string({description: 'Report title (default from the site ID)'}),
    exclude: Flags.string({
      description:
        'Skip the file suffixes that match this regular expression, for example "^-24" for scapi-lexical-24*.json',
    }),
  };

  protected operations = {buildSearchReport};

  async run(): Promise<SearchReportCommandResult> {
    const {flags} = this;
    if (!fs.existsSync(flags.dir)) {
      this.error(t('commands.search.report.noDir', '{{dir}} does not exist.', {dir: flags.dir}), {
        code: ERROR_CODE.VALIDATION,
      });
    }
    const output = flags.output ?? DEFAULT_SEARCH_REPORT_OUTPUT;
    let report: ReturnType<typeof buildSearchReport>;
    try {
      report = this.operations.buildSearchReport(flags.dir, {exclude: flags.exclude, title: flags.title});
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }
    fs.writeFileSync(output, report.html);

    if (!this.jsonEnabled()) {
      ux.stdout(`Wrote ${output}: ${report.searches} searches, ${report.checks} checks`);
    }
    return {output, searches: report.searches, checks: report.checks, files: report.files};
  }
}
