/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {captureProductSearch} from '@salesforce/b2c-tooling-sdk/operations/search';
import {checkStorefrontAvailability} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {getGuestToken} from '@salesforce/b2c-tooling-sdk/slas';
import {t, withDocs} from '../../../i18n/index.js';
import {ShopperSearchCommand} from '../../../utils/search/shopper.js';
import {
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
      "[BETA] Tell whether the storefront shows only orderable products\n\nThis decides whether like-for-like Shopper Search API captures use --refine orderable_only=true. The API totals with and without orderable_only, and with the storefront's default filters, are compared with the totals the storefront page shows (storefront-acs-on.json). Writes availability-check.json, which the report reads.",
    ),
    '/cli/search.html#b2c-search-storefront-run',
  );

  static enableJsonFlag = true;

  static examples = ['<%= config.bin %> <%= command.id %>'];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    dir: storefrontStepFlags.dir,
    limit: storefrontLimitFlag,
    locale: Flags.string({description: 'Locale to search in', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency for prices', helpGroup: 'SEARCH'}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {captureProductSearch, checkStorefrontAvailability, getGuestToken};

  async run(): Promise<StorefrontAvailabilityResult> {
    const {flags} = this;
    const result = await this.operations.checkStorefrontAvailability(flags.dir, {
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
