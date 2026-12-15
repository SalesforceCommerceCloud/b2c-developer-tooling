/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {captureProductSearch} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  captureStorefrontMatched,
  storefrontLogSteps,
  storefrontPageGroups,
  type StorefrontMatchedGroup,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {getGuestToken} from '@salesforce/b2c-tooling-sdk/slas';
import {t, withDocs} from '../../../i18n/index.js';
import {ShopperSearchCommand} from '../../../utils/search/shopper.js';
import {
  readStorefrontQueries,
  shopperStorefrontCapture,
  storefrontLimitFlag,
  storefrontStepFlags,
} from '../../../utils/search/storefront-run.js';

/** What `search storefront matched` returns with `--json`. */
export interface StorefrontMatchedResult {
  groups: StorefrontMatchedGroup[];
  lines: string[];
  written: string[];
}

export default class SearchStorefrontMatchedCommand extends ShopperSearchCommand<
  typeof SearchStorefrontMatchedCommand
> {
  static description = withDocs(
    t(
      'commands.search.storefront.matched.description',
      '[BETA] Ask the Shopper Search API what the storefront asked for\n\nReads the search parameters the storefront pages show they applied (the filters and sort rule in the "more results" or sort menu URL the page builds, in storefront-acs-<phase>.json) and turns them into capture options, grouped by identical options. The searches whose page showed no such URL get the options most searches had. With --logged-queries-file, reads the storefront\'s ACS requests from search-log-acs-on.json instead. Writes scapi-semantic-matched.json (ACS on) or scapi-lexical-matched.json (ACS off), which the report compares with the storefront like for like.',
    ),
    '/cli/search.html#b2c-search-storefront-matched',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt',
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --phase off',
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --logged-queries-file log-queries-on.txt',
  ];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    dir: storefrontStepFlags.dir,
    'queries-file': Flags.string({description: 'The query list', required: true}),
    phase: Flags.string({
      description: 'The storefront phase whose pages give the parameters: on (SCAPI with ACS) or off (native)',
      options: ['on', 'off'],
      default: 'on',
    }),
    'logged-queries-file': Flags.string({
      description:
        'Read the parameters from the server log instead: the searches loaded while debug logging was on ("b2c search storefront log pick --output"); ACS on only',
    }),
    limit: storefrontLimitFlag,
    locale: Flags.string({description: 'Locale, unless the storefront request sets one', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency, unless the storefront request sets one', helpGroup: 'SEARCH'}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {
    captureProductSearch,
    captureStorefrontMatched,
    getGuestToken,
    storefrontLogSteps,
    storefrontPageGroups,
  };

  async run(): Promise<StorefrontMatchedResult> {
    const {flags} = this;
    const queries = readStorefrontQueries(flags['queries-file']);
    const phase = flags.phase as 'off' | 'on';
    const groups = flags['logged-queries-file']
      ? this.operations.storefrontLogSteps(flags.dir, 'on', {
          limit: flags.limit,
          loggedQueries: readStorefrontQueries(flags['logged-queries-file']),
          queries,
        }).groups
      : this.operations.storefrontPageGroups(flags.dir, phase, {limit: flags.limit, queries});
    const capture = shopperStorefrontCapture(
      () => this.connectShopperSearch(),
      {locale: flags.locale, currency: flags.currency},
      this.operations.captureProductSearch,
    );
    const {lines, written} = await this.operations.captureStorefrontMatched(
      flags.dir,
      groups,
      capture,
      flags['logged-queries-file'] || phase === 'on' ? 'semantic' : 'lexical',
    );
    if (!this.jsonEnabled()) for (const line of lines) ux.stdout(line);
    return {groups, lines, written};
  }
}
