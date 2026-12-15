/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  matchStorefrontApiSorts,
  planStorefrontSorts,
  saveStorefrontSortPlan,
  staleStorefrontSorts,
  storefrontSortQueriesFile,
  type StorefrontPlannedSort,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../i18n/index.js';
import {asPhase, readStorefrontQueries, storefrontStepFlags} from '../../../utils/search/storefront-run.js';

/** What `search storefront sorts` returns with `--json`. */
export interface StorefrontSortsResult {
  sorts: StorefrontPlannedSort[];
  /** The `--sorts` value of `b2c search storefront capture`. */
  sortsFlag: string;
  warnings: string[];
  /** ACS off: the ACS sort IDs the page still lists. */
  stale?: string[];
}

export default class SearchStorefrontSortsCommand extends BaseCommand<typeof SearchStorefrontSortsCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.sorts.description',
      '[BETA] Plan the storefront sort captures of a phase and write them to sort-plan.json\n\nReads the probe capture of the phase. ACS on: every option of the storefront sort menu, custom ones included, matched by ID or label to the options the Shopper Search API with ACS offers (--api-capture). ACS off: the native price low to high sort; with --acs-capture it also fails when the page still lists the ACS sort IDs, which means the page is cached. Prints the --sorts value for "b2c search storefront capture".',
    ),
    '/cli/search.html#b2c-search-storefront-sorts',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --phase on --api-capture scapi-semantic-24.json',
    '<%= config.bin %> <%= command.id %> --phase off --acs-capture scapi-semantic-24.json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...storefrontStepFlags,
    probe: Flags.string({description: 'Probe capture of the phase in --dir (default probe-acs-<phase>.json)'}),
    'sort-queries-file': Flags.string({
      description: 'Sort searches of the phase in --dir (default storefront-sort-queries-<phase>.txt)',
    }),
    'api-capture': Flags.string({
      description: 'ACS on: Shopper Search API capture with ACS in --dir, to match the sort IDs',
    }),
    'acs-capture': Flags.string({
      description: 'ACS off: capture in --dir with the ACS sort options, to find a cached page',
    }),
    force: Flags.boolean({description: 'ACS off: continue when the page still lists the ACS sort IDs', default: false}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {matchStorefrontApiSorts, planStorefrontSorts, saveStorefrontSortPlan, staleStorefrontSorts};

  async run(): Promise<StorefrontSortsResult> {
    const {flags} = this;
    const phase = asPhase(flags.phase);
    const file = (name: string) => path.join(flags.dir, name);
    const probeFile = file(flags.probe ?? `probe-acs-${phase}.json`);
    const probe = this.readJson(probeFile);
    const sortQueries = readStorefrontQueries(
      file(flags['sort-queries-file'] ?? storefrontSortQueriesFile(phase)),
      true,
    );

    let stale: string[] | undefined;
    if (phase === 'off' && flags['acs-capture']) {
      stale = this.operations.staleStorefrontSorts(probe.results?.[0], this.readJson(file(flags['acs-capture'])));
      if (stale.length > 0 && !flags.force) {
        this.error(
          `The storefront sort menu still lists the ACS options (${stale.join(', ')}), so the page is probably cached.\n` +
            'Clear the page cache for the site (Business Manager > Administration > Sites > Manage Sites > <site> > Cache)\n' +
            'or wait for it to expire, then run again. --force continues anyway.',
          {code: ERROR_CODE.VALIDATION},
        );
      }
    }
    const {sorts, warning} = this.operations.planStorefrontSorts(phase, probe, sortQueries);
    const warnings = warning ? [warning] : [];
    if (phase === 'on' && flags['api-capture'])
      warnings.push(...this.operations.matchStorefrontApiSorts(sorts, this.readJson(file(flags['api-capture']))));
    this.operations.saveStorefrontSortPlan(flags.dir, phase, sortQueries, sorts);
    const sortsFlag = sorts.map((s) => `${s.name}=${s.id}`).join(',');

    if (!this.jsonEnabled()) {
      for (const w of warnings) ux.stdout(`WARN: ${w.replace(/^ {2}WARN: /, '')}`);
      for (const s of sorts)
        ux.stdout(
          `  ${s.name.padEnd(40)} ${s.id}${s.label ? ` (${s.label})` : ''}${s.scapiId ? `  SCAPI · ACS: ${s.scapiId}` : ''}`,
        );
      if (sorts.length > 0) ux.stdout(`--sorts ${sortsFlag}`);
      ux.stdout(`Wrote ${file('sort-plan.json')}`);
    }
    return {sorts, sortsFlag, warnings, ...(stale && {stale})};
  }

  private readJson(file: string) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      this.error(
        t('commands.search.storefront.sorts.readError', 'Could not read {{file}}: {{message}}', {
          file,
          message: (error as Error).message,
        }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }
}
