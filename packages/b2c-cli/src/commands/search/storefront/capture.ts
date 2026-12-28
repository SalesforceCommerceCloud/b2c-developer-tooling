/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  captureStorefront,
  loadPlaywright,
  parseStorefrontQueries,
  parseStorefrontSorts,
  DEFAULT_STOREFRONT_CONCURRENCY,
  DEFAULT_STOREFRONT_LIMIT,
  DEFAULT_STOREFRONT_SEARCH_PATH,
  DEFAULT_STOREFRONT_SELECTORS,
  DEFAULT_STOREFRONT_TIMEOUT_MS,
  type CaptureStorefrontResult,
  type StorefrontCapture,
  type StorefrontSearchResult,
  type StorefrontSelectors,
  type StorefrontSortOrder,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../i18n/index.js';

/** What the command returns with `--json`. */
export interface StorefrontCaptureCommandResult {
  files: Array<{failed: number; file: string; queries: number}>;
  networkLog?: string;
}

const SELECTOR_FLAGS: Record<keyof StorefrontSelectors, string> = {
  tile: 'tile-selector',
  exclude: 'exclude-selector',
  name: 'name-selector',
  price: 'price-selector',
  listPrice: 'list-price-selector',
  badge: 'badge-selector',
  swatch: 'swatch-selector',
  refinements: 'refinement-selector',
  total: 'total-selector',
  noResults: 'no-results-selector',
  sort: 'sort-selector',
};

const SELECTOR_HELP = 'SELECTORS';

/** The progress line of one page, the same as the capture script prints. */
function logLine(order: StorefrontSortOrder | undefined, entry: StorefrontSearchResult): string {
  const note = entry.error
    ? `  ${entry.error}`
    : entry.skipped
      ? '  skipped: no results in the default order'
      : entry.redirected
        ? `  redirected to ${new URL(entry.finalUrl!).pathname}`
        : '';
  const name = order ? `${entry.query} [${order.name}]` : entry.query;
  return (
    `${name.padEnd(48)} ${String(entry.status).padEnd(4)} total=${String(entry.total ?? '-').padEnd(5)} ` +
    `hits=${String(entry.hits.length).padEnd(3)} filters=${String(entry.refinements?.length ?? '-').padEnd(3)} ` +
    `top=${entry.hits[0]?.productId ?? '-'}${note}`
  );
}

export default class SearchStorefrontCaptureCommand extends BaseCommand<typeof SearchStorefrontCaptureCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.capture.description',
      '[BETA] Capture the storefront search results page for a list of queries\n\nLoads each query in a Playwright browser and records the product tiles, total, filters, sort menu, the search parameters the storefront applied and the signs of a category search, in the search capture JSON layout with request.source "storefront". Playwright is loaded from the current folder (npm install playwright there). The storefront Basic auth login comes from SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD; the password is never a flag and never written out.',
    ),
    '/cli/search.html#b2c-search-storefront-capture',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --queries-file queries.txt',
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --queries-file queries.txt --sorts price-asc=price-low-to-high --sort-queries-file sort-queries.txt',
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --search-path /s/RefArch/search --queries-file queries.txt --screenshots shots --network-log network.json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    'base-url': Flags.string({description: 'Storefront origin, for example https://www.example.com', required: true}),
    'queries-file': Flags.string({description: 'One query per line; # starts a comment', required: true}),
    sort: Flags.string({description: 'Sort rule ID sent as the sort parameter'}),
    sorts: Flags.string({
      description:
        'Also capture these sort orders, each to <output>-<name>.json, for example relevance=best-match,price-asc=price-asc. They load the HTML only and are skipped for queries with no results in the default order',
    }),
    'sort-queries-file': Flags.string({description: 'Capture the --sorts orders only for the queries in this file'}),
    'full-sort-pages': Flags.boolean({description: 'Load the sort orders as full pages, like the default order'}),
    'base-capture': Flags.string({
      description: 'Capture only the --sorts orders, and take the default order from this earlier capture',
    }),
    'skip-third-party': Flags.boolean({
      description:
        'On full pages, skip scripts and calls to other hosts (analytics, reviews, tag managers, chat); images, styles and the Shopper API stay',
    }),
    concurrency: Flags.integer({
      description: `Queries captured at the same time, each in its own tab (default ${DEFAULT_STOREFRONT_CONCURRENCY})`,
      min: 1,
    }),
    limit: Flags.integer({description: `Products requested per page (default ${DEFAULT_STOREFRONT_LIMIT})`, min: 0}),
    output: Flags.string({char: 'o', description: 'Output JSON (default storefront.json)'}),
    label: Flags.string({description: 'Capture label (default storefront)'}),
    'search-path': Flags.string({description: `Search page path (default ${DEFAULT_STOREFRONT_SEARCH_PATH})`}),
    'query-param': Flags.string({description: 'Query parameter (default q)'}),
    'sort-param': Flags.string({description: 'Sort parameter (default srule)'}),
    'size-param': Flags.string({description: 'Page size parameter (default sz)'}),
    screenshots: Flags.string({description: 'Save a full-page screenshot per query in this folder'}),
    'network-log': Flags.string({
      description:
        'Record every request the browser makes per query (no headers) and flag Shopper API and Cimulate calls, to this file',
    }),
    timeout: Flags.integer({
      description: `Navigation timeout in ms (default ${DEFAULT_STOREFRONT_TIMEOUT_MS})`,
      min: 1,
    }),
    headed: Flags.boolean({description: 'Show the browser'}),
    'storefront-user': Flags.string({description: 'Storefront Basic auth username', env: 'SFCC_STOREFRONT_USER'}),
    ...Object.fromEntries(
      (Object.entries(SELECTOR_FLAGS) as Array<[keyof StorefrontSelectors, string]>).map(([key, flag]) => [
        flag,
        Flags.string({
          description: `CSS selector override (default ${DEFAULT_STOREFRONT_SELECTORS[key]})`,
          helpGroup: SELECTOR_HELP,
        }),
      ]),
    ),
  };

  protected operations = {captureStorefront, loadPlaywright};

  async run(): Promise<StorefrontCaptureCommandResult> {
    const {flags} = this;
    const {baseCapture, credentials, queries, selectors, sortQueries, sorts} = this.readInputs();

    let browserType;
    try {
      browserType = this.operations.loadPlaywright(process.cwd());
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }

    const baseUrl = new URL(flags['base-url']);
    const concurrency = flags.concurrency ?? DEFAULT_STOREFRONT_CONCURRENCY;
    const sample = sortQueries ? new Set(sortQueries.map((q) => q.toLowerCase())) : undefined;
    this.print(
      `INFO: Capturing ${queries.length} storefront search page(s) on ${baseUrl.origin}${flags.sort ? ` (sort ${flags.sort})` : ''}` +
        (sorts.length > 0 ? `, plus ${sorts.length} sort order(s) (${sorts.map((o) => o.sort).join(', ')})` : '') +
        (sample && sorts.length > 0
          ? ` for ${[...sample].filter((q) => queries.some((x) => x.toLowerCase() === q)).length} sample queries`
          : '') +
        `, ${Math.min(concurrency, queries.length)} at a time...`,
    );

    let result: CaptureStorefrontResult;
    try {
      result = await this.operations.captureStorefront({
        browserType,
        baseUrl: baseUrl.href,
        queries,
        searchPath: flags['search-path'],
        queryParam: flags['query-param'],
        sortParam: flags['sort-param'],
        sizeParam: flags['size-param'],
        limit: flags.limit,
        sort: flags.sort,
        sorts,
        sortQueries,
        fullSortPages: flags['full-sort-pages'],
        baseCapture,
        skipThirdParty: flags['skip-third-party'],
        concurrency,
        screenshotsDir: flags.screenshots,
        networkLog: Boolean(flags['network-log']),
        timeoutMs: flags.timeout,
        headed: flags.headed,
        credentials,
        selectors,
        label: flags.label,
        onResult: (order, entry) => this.print(logLine(order, entry)),
      });
    } catch (error) {
      this.error((error as Error).message);
    }

    return this.writeOutputs(result, Boolean(sample));
  }

  /** Prints a progress line on stdout like the capture script; left out with --json. */
  private print(line: string): void {
    if (!this.jsonEnabled()) ux.stdout(line);
  }

  private readFile(file: string): string {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (error) {
      this.error(
        t('commands.search.storefront.capture.readError', 'Could not read {{file}}: {{message}}', {
          file,
          message: (error as Error).message,
        }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }

  /** Reads the query files, the base capture, the login and the selector overrides. */
  private readInputs(): {
    baseCapture?: StorefrontCapture;
    credentials?: {password: string; username: string};
    queries: string[];
    selectors: Partial<StorefrontSelectors>;
    sortQueries?: string[];
    sorts: StorefrontSortOrder[];
  } {
    const {flags} = this;
    const queries = parseStorefrontQueries(this.readFile(flags['queries-file']));
    if (queries.length === 0) {
      this.error(
        t('commands.search.storefront.capture.noQueries', '{{file}} has no queries.', {file: flags['queries-file']}),
        {code: ERROR_CODE.VALIDATION},
      );
    }

    const username = flags['storefront-user'];
    const password = process.env.SFCC_STOREFRONT_PASSWORD;
    if (Boolean(username) !== Boolean(password)) {
      this.error(
        t(
          'commands.search.storefront.capture.login',
          'Set both SFCC_STOREFRONT_USER (or --storefront-user) and SFCC_STOREFRONT_PASSWORD, or neither.',
        ),
        {code: ERROR_CODE.VALIDATION},
      );
    }

    let sorts: StorefrontSortOrder[];
    try {
      sorts = parseStorefrontSorts(flags.sorts);
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }
    if (flags['base-capture'] && sorts.length === 0) {
      this.error(t('commands.search.storefront.capture.baseNeedsSorts', '--base-capture needs --sorts.'), {
        code: ERROR_CODE.VALIDATION,
      });
    }

    const selectors: Partial<StorefrontSelectors> = {};
    for (const [key, flag] of Object.entries(SELECTOR_FLAGS) as Array<[keyof StorefrontSelectors, string]>) {
      const value = (flags as Record<string, unknown>)[flag];
      if (typeof value === 'string') selectors[key] = value;
    }

    return {
      queries,
      sorts,
      selectors,
      ...(username && password && {credentials: {username, password}}),
      ...(flags['sort-queries-file'] && {
        sortQueries: parseStorefrontQueries(this.readFile(flags['sort-queries-file'])),
      }),
      ...(flags['base-capture'] && {
        baseCapture: JSON.parse(this.readFile(flags['base-capture'])) as StorefrontCapture,
      }),
    };
  }

  /** Writes the network log and one capture file per order; fails when every search failed. */
  private writeOutputs(result: CaptureStorefrontResult, sampled: boolean): StorefrontCaptureCommandResult {
    const {flags} = this;
    const response: StorefrontCaptureCommandResult = {files: []};
    if (result.networkLog && flags['network-log']) {
      const log = result.networkLog;
      fs.writeFileSync(flags['network-log'], `${JSON.stringify(log, null, 2)}\n`);
      response.networkLog = flags['network-log'];
      this.print(
        `Wrote ${flags['network-log']}: ${log.summary.requests} browser requests, ${log.summary.scapiRequests} to the Shopper API, ${log.summary.cimulateRequests} to Cimulate, ${Object.keys(log.summary.hosts).length} hosts`,
      );
    }

    const output = flags.output ?? 'storefront.json';
    const outputBase = output.replace(/\.json$/i, '');
    let failedAll = 0;
    let totalAll = 0;
    for (const {capture, order} of result.captures) {
      const file = order ? `${outputBase}-${order.name}.json` : output;
      fs.writeFileSync(file, `${JSON.stringify(capture, null, 2)}\n`);
      const done = capture.results;
      const failed = done.filter((r) => r.error).length;
      failedAll += failed;
      totalAll += done.length;
      response.files.push({file, queries: done.length, failed});
      this.print(
        `Wrote ${file}${order && sampled ? ` (${done.length} sample queries)` : ''}${failed ? ` (${failed} of ${done.length} failed)` : ''}`,
      );
    }
    if (failedAll === totalAll) {
      this.error(t('commands.search.storefront.capture.allFailed', 'Every storefront search failed.'), {exit: 1});
    }
    return response;
  }
}
