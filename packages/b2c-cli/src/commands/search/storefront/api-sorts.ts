/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {captureProductSearch} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  captureStorefrontApiSorts,
  storefrontPageGroups,
  storefrontSortQueriesFile,
  storefrontSortSets,
  type StorefrontPlannedSort,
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

export default class SearchStorefrontApiSortsCommand extends ShopperSearchCommand<
  typeof SearchStorefrontApiSortsCommand
> {
  static description = withDocs(
    t(
      'commands.search.storefront.api-sorts.description',
      '[BETA] Capture the Shopper Search API with ACS for each storefront sort option\n\nRuns the sort searches with each storefront sort option the API with ACS offers too (the scapiId in sort-plan.json, from "b2c search storefront sorts --api-capture"). With --queries-file, each search is sent with the parameters the storefront pages applied (storefront-acs-on.json), with only the sort replaced, as "b2c search storefront run" does; without it, with the default settings. Writes scapi-semantic-<limit>-<name>.json for each sort.',
    ),
    '/cli/search.html#b2c-search-storefront-run',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt',
  ];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    dir: storefrontStepFlags.dir,
    'sort-queries-file': Flags.string({
      description: `Sort searches in --dir (default ${storefrontSortQueriesFile('on')})`,
    }),
    'queries-file': Flags.string({
      description: "The query list, to send each sort search with the storefront pages' parameters",
    }),
    limit: storefrontLimitFlag,
    locale: Flags.string({description: 'Locale, unless the storefront request sets one', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency, unless the storefront request sets one', helpGroup: 'SEARCH'}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {captureProductSearch, captureStorefrontApiSorts, getGuestToken, storefrontPageGroups};

  async run(): Promise<{lines: string[]; written: string[]}> {
    const {flags} = this;
    const planFile = path.join(flags.dir, 'sort-plan.json');
    const sorts: StorefrontPlannedSort[] = fs.existsSync(planFile)
      ? (JSON.parse(fs.readFileSync(planFile, 'utf8')).on?.options ?? [])
      : [];
    if (!sorts.some((s) => s.scapiId)) {
      this.error(
        t(
          'commands.search.storefront.api-sorts.noSorts',
          'No sort in {{file}} has an API ID. Run "b2c search storefront sorts --phase on --api-capture scapi-semantic-<limit>.json" first.',
          {file: planFile},
        ),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    const groups = flags['queries-file']
      ? this.operations.storefrontPageGroups(flags.dir, 'on', {
          limit: flags.limit,
          queries: readStorefrontQueries(flags['queries-file']),
        })
      : [];
    const sortQueries = readStorefrontQueries(
      path.join(flags.dir, flags['sort-queries-file'] ?? storefrontSortQueriesFile('on')),
    );
    const result = await this.operations.captureStorefrontApiSorts(flags.dir, {
      capture: shopperStorefrontCapture(
        () => this.connectShopperSearch(),
        {locale: flags.locale, currency: flags.currency},
        this.operations.captureProductSearch,
      ),
      limit: flags.limit,
      sets: storefrontSortSets(sortQueries, groups),
      sorts,
    });
    if (!this.jsonEnabled()) for (const line of result.lines) ux.stdout(line);
    return result;
  }
}
