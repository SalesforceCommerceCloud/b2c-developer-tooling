/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  storefrontApiApplied,
  storefrontAppliedParams,
  storefrontCategorySearches,
  storefrontFailedSearches,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../i18n/index.js';
import {asPhase, storefrontLimitFlag, storefrontStepFlags} from '../../../utils/search/storefront-run.js';

/** What `search storefront notes` returns with `--json`, by step. */
export interface StorefrontNotesResult {
  failures: number;
  failed: string[];
  applied: string[];
  categories: string[];
  api?: string[];
}

export default class SearchStorefrontNotesCommand extends BaseCommand<typeof SearchStorefrontNotesCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.notes.description',
      '[BETA] Summarize the storefront captures of a phase\n\nLists the failed searches per capture file (--file), the search parameters the storefront applied that the search URL does not carry (read from the "more results" and sort menu URLs), the searches served as a category or redirected, and, unless --storefront-only, the filters or query changes the Shopper Search API reported applying on its own. The files are only read.',
    ),
    '/cli/search.html#b2c-search-storefront-notes',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --phase on --file storefront-acs-on.json --file scapi-semantic-24.json',
    '<%= config.bin %> <%= command.id %> --phase off --storefront-only',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...storefrontStepFlags,
    file: Flags.string({
      description:
        'Capture file in --dir to list failed searches for (repeatable; default storefront-acs-<phase>.json)',
      multiple: true,
    }),
    limit: storefrontLimitFlag,
    'storefront-only': Flags.boolean({description: 'Leave the Shopper Search API out', default: false}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {
    storefrontApiApplied,
    storefrontAppliedParams,
    storefrontCategorySearches,
    storefrontFailedSearches,
  };

  async run(): Promise<StorefrontNotesResult> {
    const {flags} = this;
    const phase = asPhase(flags.phase);
    const only = flags['storefront-only'];
    const {failures, lines: failed} = this.operations.storefrontFailedSearches(
      flags.dir,
      flags.file ?? [`storefront-acs-${phase}.json`],
    );
    const applied = this.operations.storefrontAppliedParams(flags.dir, phase, only);
    const categories = this.operations.storefrontCategorySearches(flags.dir, phase, only);
    const api = phase === 'on' && !only ? this.operations.storefrontApiApplied(flags.dir, flags.limit) : undefined;
    if (!this.jsonEnabled()) {
      const section = (title: string, lines: string[]) => ux.stdout([`\n${title}`, ...lines].join('\n'));
      section(`Failed searches per file [ACS ${phase}]`, failed);
      section(`Search parameters the storefront applied [ACS ${phase}]`, applied);
      section(`Searches served as a category or redirected [ACS ${phase}]`, categories);
      if (api) section('Filters and query changes the Shopper Search API applied on its own', api);
    }
    return {failures, failed, applied, categories, ...(api && {api})};
  }
}
