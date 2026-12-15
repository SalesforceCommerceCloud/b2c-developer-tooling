/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  parseStorefrontQueries,
  pickSearchLogQueries,
  type SearchLogLastResult,
  type SearchLogQueryPick,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';

/** What `search storefront log pick` returns with `--json`. */
export interface SearchLogPickResult {
  picks: SearchLogQueryPick[];
  /** The searches to load after the log is read. */
  rest: string[];
  output: string;
  restOutput?: string;
}

export default class SearchStorefrontLogPickCommand extends BaseCommand<typeof SearchStorefrontLogPickCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.pick.description',
      '[BETA] Pick the few searches to load while debug logging is on\n\nA full debug log grows by gigabytes in minutes and WebDAV reads it at about 1 MB/s, so only a few searches are logged: the sort searches, then one per role (a descriptive search, a single-word product type, a misspelling, a nonsense control, and one that failed in the last run). Searches redirected in the last run are left out. Writes them to --output, and the others to --rest-output, to load after "b2c search storefront log read". The storefront sends the same parameters for every search, so these are enough to learn them.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --sort-query "gift for a runner" --output logged.txt --rest-output rest.txt',
    '<%= config.bin %> <%= command.id %> --queries-file queries.txt --last-capture storefront-acs-on.json --output logged.txt',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    'queries-file': Flags.string({description: 'Query list, one per line (# starts a comment)', required: true}),
    'sort-query': Flags.string({description: 'A sort search of the phase; always logged (repeatable)', multiple: true}),
    query: Flags.string({
      description: 'Log this search instead of picking (repeatable; must be in the query list)',
      multiple: true,
      exclusive: ['all'],
    }),
    all: Flags.boolean({description: 'Log every search (a large log)', default: false}),
    'last-capture': Flags.string({
      description: 'Storefront capture of the same phase from the last run: leaves out redirects, adds a failed search',
    }),
    output: Flags.string({char: 'o', description: 'File to write the searches to log to', required: true}),
    'rest-output': Flags.string({description: 'File to write the other searches to'}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {pickSearchLogQueries};

  async run(): Promise<SearchLogPickResult> {
    const {flags} = this;
    const queries = parseStorefrontQueries(this.readFile(flags['queries-file']));
    if (queries.length === 0) {
      this.error(
        t('commands.search.storefront.log.pick.noQueries', '{{file}} has no queries.', {file: flags['queries-file']}),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    let last: SearchLogLastResult[] | undefined;
    if (flags['last-capture'] && fs.existsSync(flags['last-capture'])) {
      try {
        last = (JSON.parse(this.readFile(flags['last-capture'])) as {results?: SearchLogLastResult[]}).results;
      } catch (error) {
        this.error(
          t('commands.search.storefront.log.pick.readError', 'Could not read {{file}}: {{message}}', {
            file: flags['last-capture'],
            message: (error as Error).message,
          }),
          {code: ERROR_CODE.VALIDATION},
        );
      }
    }

    let picks: SearchLogQueryPick[];
    try {
      picks = this.operations.pickSearchLogQueries(queries, {
        sortQueries: flags['sort-query'],
        given: flags.query,
        all: flags.all,
        last,
      });
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }
    const rest = queries.filter((q) => !picks.some((p) => p.query === q));
    fs.writeFileSync(flags.output, `${picks.map((p) => p.query).join('\n')}\n`);
    if (flags['rest-output']) fs.writeFileSync(flags['rest-output'], rest.length > 0 ? `${rest.join('\n')}\n` : '');

    if (!this.jsonEnabled()) {
      ux.stdout(
        `Searches to load while debug logging is on (${picks.length} of ${queries.length}, so the log stays small):\n` +
          picks.map((p) => `    ${p.query}  (${p.why})`).join('\n'),
      );
      if (rest.length > 0)
        ux.stdout(
          `Load the other ${rest.length} after "b2c search storefront log read"${flags['rest-output'] ? ` (${flags['rest-output']})` : ''}.`,
        );
      if (flags.all)
        ux.stdout(
          'NOTE: every search is logged. Read over WebDAV, a debug log of many searches is slow and can time out.',
        );
    }
    return {picks, rest, output: flags.output, ...(flags['rest-output'] && {restOutput: flags['rest-output']})};
  }

  private readFile(file: string): string {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (error) {
      this.error(
        t('commands.search.storefront.log.pick.readError', 'Could not read {{file}}: {{message}}', {
          file,
          message: (error as Error).message,
        }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }
}
