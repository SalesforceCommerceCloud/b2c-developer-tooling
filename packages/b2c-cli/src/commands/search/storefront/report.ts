/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  buildStorefrontReport,
  DEFAULT_STOREFRONT_REPORT_API_SUFFIX,
  DEFAULT_STOREFRONT_REPORT_OUTPUT,
  DEFAULT_STOREFRONT_REPORT_SAMPLE_FILE,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../i18n/index.js';

/** What `search storefront report` returns with `--json`. */
export interface StorefrontReportCommandResult {
  output: string;
  searches: number;
  orders: number;
  /** The source columns no capture was found for. */
  missing: string[];
  /** The problems identified, by level. */
  problems: {high: number; info: number; medium: number};
  /** The files the report read. */
  files: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : word.endsWith('h') ? 'es' : 's'}`;

export default class SearchStorefrontReportCommand extends BaseCommand<typeof SearchStorefrontReportCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.report.description',
      '[BETA] Build the HTML report of the storefront search with Agentic Commerce Search on and off\n\nReads the captures in a folder by name (storefront-acs-on.json, storefront-acs-off.json, scapi-semantic-24.json, scapi-lexical-24.json, and the sort, server log, and availability files when they are there) and writes one HTML page: results and totals for every query, then sorting, filters, variants, and prices, with the problems identified. A missing capture is shown as "Not captured yet", so the report can be built after the ACS on phase. It reports differences only, with no pass or fail verdict. The files are only read.',
    ),
    '/cli/search.html#b2c-search-storefront-report',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --dir captures --output captures/storefront-acs-report.html',
    '<%= config.bin %> <%= command.id %> --no-api --title "Storefront search, ACS on and off"',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    dir: Flags.string({description: 'Folder with the storefront-acs-* and scapi-* captures', default: '.'}),
    output: Flags.string({
      char: 'o',
      description: `HTML file to write (default ${DEFAULT_STOREFRONT_REPORT_OUTPUT})`,
    }),
    title: Flags.string({description: 'Report title (default from the site ID)'}),
    'api-suffix': Flags.string({
      description: 'Suffix of the SCAPI captures, as in scapi-semantic-24.json',
      default: DEFAULT_STOREFRONT_REPORT_API_SUFFIX,
    }),
    'no-api': Flags.boolean({
      description: 'Storefront only: leave the SCAPI columns out, even when scapi-* files are there',
      default: false,
    }),
    'sample-queries-file': Flags.string({
      description:
        'File in --dir with the sample searches the filters, variants, and prices tables compare (without it, every search)',
      default: DEFAULT_STOREFRONT_REPORT_SAMPLE_FILE,
    }),
  };

  protected operations = {buildStorefrontReport};

  async run(): Promise<StorefrontReportCommandResult> {
    const {flags} = this;
    if (!fs.existsSync(flags.dir)) {
      this.error(t('commands.search.storefront.report.noDir', '{{dir}} does not exist.', {dir: flags.dir}), {
        code: ERROR_CODE.VALIDATION,
      });
    }
    const output = flags.output ?? DEFAULT_STOREFRONT_REPORT_OUTPUT;
    let report: ReturnType<typeof buildStorefrontReport>;
    try {
      report = this.operations.buildStorefrontReport(flags.dir, {
        apiSuffix: flags['api-suffix'],
        noApi: flags['no-api'],
        sampleQueriesFile: flags['sample-queries-file'],
        title: flags.title,
      });
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }
    fs.writeFileSync(output, report.html);

    if (!this.jsonEnabled()) {
      ux.stdout(
        `Wrote ${output}: ${plural(report.searches, 'search')}, ${report.orders} orders${report.missing.length > 0 ? `; not captured yet: ${report.missing.join(', ')}` : ''}`,
      );
    }
    const {html: _html, ...rest} = report;
    return {output, ...rest};
  }
}
