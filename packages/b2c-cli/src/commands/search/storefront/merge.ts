/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {mergeStorefrontCaptures} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../i18n/index.js';
import {asPhase, readStorefrontQueries, storefrontStepFlags} from '../../../utils/search/storefront-run.js';

export default class SearchStorefrontMergeCommand extends BaseCommand<typeof SearchStorefrontMergeCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.merge.description',
      '[BETA] Join the two storefront capture passes of a phase\n\nWith the server log, the searches loaded while debug logging is on are captured first (storefront-acs-<phase>-logged.json) and the others after (storefront-acs-<phase>-rest.json). This joins them, and their network logs, into storefront-acs-<phase>.json in the order of the query list, and removes the parts.',
    ),
    '/cli/search.html#b2c-search-storefront-merge',
  );

  static enableJsonFlag = true;

  static examples = ['<%= config.bin %> <%= command.id %> --phase on --queries-file queries.txt'];

  static flags = {
    ...BaseCommand.baseFlags,
    ...storefrontStepFlags,
    'queries-file': Flags.string({description: 'The query list, for the order', required: true}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {mergeStorefrontCaptures};

  async run(): Promise<{written: string[]}> {
    const {flags} = this;
    const written = this.operations.mergeStorefrontCaptures(
      flags.dir,
      asPhase(flags.phase),
      readStorefrontQueries(flags['queries-file']),
    );
    if (!this.jsonEnabled()) ux.stdout(written.length > 0 ? `Wrote ${written.join(', ')}` : 'Nothing to merge.');
    return {written};
  }
}
