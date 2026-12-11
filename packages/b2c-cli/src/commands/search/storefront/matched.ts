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
      "[BETA] Ask the Shopper Search API with ACS what the storefront asked ACS\n\nReads the storefront's ACS requests from search-log-acs-on.json and turns them into capture options (sort, page size, currency, locale, filters), grouped by identical options. The searches that were not logged get the options most logged searches were sent with. Writes scapi-semantic-matched.json, which the report compares with the storefront like for like.",
    ),
    '/cli/search.html#b2c-search-storefront-matched',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --logged-queries-file log-queries-on.txt',
  ];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    dir: storefrontStepFlags.dir,
    'queries-file': Flags.string({description: 'The query list', required: true}),
    'logged-queries-file': Flags.string({
      description: 'The searches loaded while debug logging was on ("b2c search storefront log pick --output")',
      required: true,
    }),
    limit: storefrontLimitFlag,
    locale: Flags.string({description: 'Locale, unless the storefront request sets one', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency, unless the storefront request sets one', helpGroup: 'SEARCH'}),
  };

  protected operations = {captureProductSearch, captureStorefrontMatched, getGuestToken, storefrontLogSteps};

  async run(): Promise<StorefrontMatchedResult> {
    const {flags} = this;
    const {groups} = this.operations.storefrontLogSteps(flags.dir, 'on', {
      limit: flags.limit,
      loggedQueries: readStorefrontQueries(flags['logged-queries-file']),
      queries: readStorefrontQueries(flags['queries-file']),
    });
    const capture = shopperStorefrontCapture(
      () => this.connectShopperSearch(),
      {locale: flags.locale, currency: flags.currency},
      this.operations.captureProductSearch,
    );
    const {lines, written} = await this.operations.captureStorefrontMatched(flags.dir, groups, capture);
    if (!this.jsonEnabled()) for (const line of lines) ux.stdout(line);
    return {groups, lines, written};
  }
}
