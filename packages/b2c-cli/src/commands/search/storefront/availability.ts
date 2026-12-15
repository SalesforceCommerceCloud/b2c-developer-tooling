/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {captureProductSearch} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  checkStorefrontAvailability,
  storefrontLogSteps,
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

/** What `search storefront availability` returns with `--json`. */
export interface StorefrontAvailabilityResult {
  lines: string[];
  /** Whether like-for-like API captures use `--refine orderable_only=true`; absent when it cannot be told. */
  orderableOnly?: boolean;
}

export default class SearchStorefrontAvailabilityCommand extends ShopperSearchCommand<
  typeof SearchStorefrontAvailabilityCommand
> {
  static description = withDocs(
    t(
      'commands.search.storefront.availability.description',
      "[BETA] Tell whether the storefront shows only orderable products\n\nThis decides whether like-for-like Shopper Search API captures use --refine orderable_only=true. With the server log (--logged-queries-file and search-log-acs-on.json) the storefront's ACS requests settle it. Without it, the API totals with and without orderable_only, and with the storefront's default filters, are compared with the totals the storefront page shows (storefront-acs-on.json). Writes availability-check.json, which the report reads.",
    ),
    '/cli/search.html#b2c-search-storefront-availability',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --logged-queries-file log-queries-on.txt',
  ];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    dir: storefrontStepFlags.dir,
    'queries-file': Flags.string({description: 'The query list (with the server log)'}),
    'logged-queries-file': Flags.string({
      description: 'The searches loaded while debug logging was on, to read the rule from the server log',
      dependsOn: ['queries-file'],
    }),
    limit: storefrontLimitFlag,
    locale: Flags.string({description: 'Locale to search in', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency for prices', helpGroup: 'SEARCH'}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {captureProductSearch, checkStorefrontAvailability, getGuestToken, storefrontLogSteps};

  async run(): Promise<StorefrontAvailabilityResult> {
    const {flags} = this;
    const fromLog = flags['logged-queries-file']
      ? this.operations.storefrontLogSteps(flags.dir, 'on', {
          limit: flags.limit,
          loggedQueries: readStorefrontQueries(flags['logged-queries-file']),
          queries: readStorefrontQueries(flags['queries-file']!),
        }).availability
      : undefined;
    const result = await this.operations.checkStorefrontAvailability(flags.dir, {
      fromLog,
      limit: flags.limit,
      capture: shopperStorefrontCapture(
        () => this.connectShopperSearch(),
        {locale: flags.locale, currency: flags.currency},
        this.operations.captureProductSearch,
      ),
    });
    if (!this.jsonEnabled()) for (const line of result.lines) ux.stdout(line);
    return result;
  }
}
