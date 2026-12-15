/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  summarizeStorefrontLog,
  type StorefrontLogAvailability,
  type SearchLogQuerySummary,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {asPhase, readStorefrontQueries, storefrontStepFlags} from '../../../../utils/search/storefront-run.js';

/** What `search storefront log summary` returns with `--json`. */
export interface StorefrontLogSummaryResult {
  lines: string[];
  summaries: SearchLogQuerySummary[];
  availability?: StorefrontLogAvailability[];
}

export default class SearchStorefrontLogSummaryCommand extends BaseCommand<typeof SearchStorefrontLogSummaryCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.summary.description',
      '[BETA] Say which engine served each logged storefront search\n\nReads search-log-acs-<phase>.json ("b2c search storefront log read") for the searches loaded while debug logging was on. ACS on: the searches not served by ACS, whether the ACS search service answered, and the availability rule of each ACS request. ACS off: any storefront search that still went through the ACS search service (Cimulate); none should.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --phase on --queries-file queries.txt --logged-queries-file log-queries-on.txt',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...storefrontStepFlags,
    'queries-file': Flags.string({description: 'The query list', required: true}),
    'logged-queries-file': Flags.string({
      description: 'The searches loaded while debug logging was on ("b2c search storefront log pick --output")',
      required: true,
    }),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {summarizeStorefrontLog};

  async run(): Promise<StorefrontLogSummaryResult> {
    const {flags} = this;
    const phase = asPhase(flags.phase);
    const logFile = path.join(flags.dir, `search-log-acs-${phase}.json`);
    const log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : undefined;
    const result = this.operations.summarizeStorefrontLog(
      phase,
      log,
      readStorefrontQueries(flags['logged-queries-file']),
      readStorefrontQueries(flags['queries-file']),
    );
    if (!this.jsonEnabled()) for (const line of result.lines) ux.stdout(line);
    return result;
  }
}
