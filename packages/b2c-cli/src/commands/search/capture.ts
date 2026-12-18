/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, TableRenderer, type ColumnDef} from '@salesforce/b2c-tooling-sdk/cli';
import {getGuestToken} from '@salesforce/b2c-tooling-sdk/slas';
import {
  captureProductSearch,
  DEFAULT_CAPTURE_LIMIT,
  MAX_CAPTURE_LIMIT,
  MAX_REFINEMENTS,
  type SearchCapture,
  type SearchCaptureEntry,
} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  checkRefinements,
  normalizeQueries,
  parseQueryFile,
  priceOrderOf,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {ShopperSearchCommand} from '../../utils/search/shopper.js';
import {readTextInput} from '../../utils/slas/client.js';
import {t, withDocs} from '../../i18n/index.js';

const COLUMNS: Record<string, ColumnDef<SearchCaptureEntry>> = {
  query: {header: 'Query', get: (e) => e.query},
  category: {header: 'Category', get: (e) => e.query},
  status: {header: 'Status', get: (e) => String(e.status)},
  total: {header: 'Total', get: (e) => (e.total === undefined ? '-' : String(e.total))},
  hits: {header: 'Hits', get: (e) => String(e.hits.length)},
  mode: {header: 'Served by', get: (e) => e.effectiveSearchMode ?? '-'},
  prices: {header: 'Price order', get: (e) => priceOrderOf(e.hits) ?? '-'},
  top: {header: 'Top hit', get: (e) => e.hits[0]?.productId ?? '-'},
  latency: {header: 'ms', get: (e) => String(e.latencyMs)},
  error: {header: 'Error', get: (e) => e.error ?? ''},
};

const tableRenderer = new TableRenderer(COLUMNS);

export default class SearchCaptureCommand extends ShopperSearchCommand<typeof SearchCaptureCommand> {
  static description = withDocs(
    t(
      'commands.search.capture.description',
      'Capture Shopper Search product search results for a list of queries\n\nRuns each query through the Shopper Search productSearch API with a SLAS guest token and records the ranked hits with their prices, totals, refinements with their hit counts, sorting options and the search mode that served each request. A sort and refinements, when given, apply to every query. With --category or --categories-file instead of queries, it browses each category (the cgid refinement, no search phrase), so sorting can be checked on category pages too. Compare two captures with `search diff`.',
    ),
    '/cli/search.html#b2c-search-capture',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --tenant-id abcd_123 --short-code kv7kzm78 --site-id RefArch --slas-client-id my-client --query shirt --query "red dress"',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --queries-file queries.txt --search-mode lexical --output lexical.json',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --queries-file queries.txt --search-mode semantic --output semantic.json',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --slas-client-secret sk_xxx --queries-file queries.txt --label before --json',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --queries-file queries.txt --sort price-low-to-high --output price-asc.json',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --queries-file queries.txt --refine c_refinementColor=blue --refine "price=(0..50)" --output blue.json',
    '<%= config.bin %> <%= command.id %> --site-id RefArch --slas-client-id my-client --category womens --category mens --search-mode lexical --sort price-low-to-high --output scapi-lexical-browse-price-asc.json',
  ];

  static flags = {
    ...ShopperSearchCommand.baseFlags,
    query: Flags.string({
      char: 'q',
      description: 'Search query to capture (repeatable)',
      multiple: true,
      multipleNonGreedy: true,
      helpGroup: 'SEARCH',
    }),
    'queries-file': Flags.string({
      description: 'File with one query per line; blank lines and # comments are skipped (use - for stdin)',
      helpGroup: 'SEARCH',
    }),
    category: Flags.string({
      description:
        'Category ID to browse instead of searching (repeatable). Each is requested with the cgid refinement and no search phrase',
      multiple: true,
      multipleNonGreedy: true,
      exclusive: ['query', 'queries-file'],
      helpGroup: 'SEARCH',
    }),
    'categories-file': Flags.string({
      description:
        'File with one category ID per line to browse; blank lines and # comments are skipped (use - for stdin)',
      exclusive: ['query', 'queries-file'],
      helpGroup: 'SEARCH',
    }),
    limit: Flags.integer({
      description: `Hits to capture per query (1-${MAX_CAPTURE_LIMIT})`,
      default: DEFAULT_CAPTURE_LIMIT,
      min: 1,
      max: MAX_CAPTURE_LIMIT,
      helpGroup: 'SEARCH',
    }),
    'search-mode': Flags.string({
      description:
        'Search engine to request: semantic (Agentic Commerce Search) or lexical (native search). Omit to use the site default',
      options: ['semantic', 'lexical'],
      helpGroup: 'SEARCH',
    }),
    sort: Flags.string({
      description: 'ID of the sorting option to sort by, for example price-low-to-high. Omit to use the default sort',
      helpGroup: 'SEARCH',
    }),
    refine: Flags.string({
      description: `Refinement to apply to every query, as attribute=value, for example brand=Acme or "price=(0..50)" (repeatable, at most ${MAX_REFINEMENTS}, or ${MAX_REFINEMENTS - 1} when browsing categories)`,
      multiple: true,
      multipleNonGreedy: true,
      helpGroup: 'SEARCH',
    }),
    locale: Flags.string({description: 'Locale to search in, for example en-US', helpGroup: 'SEARCH'}),
    currency: Flags.string({description: 'Currency for prices, for example USD', helpGroup: 'SEARCH'}),
    label: Flags.string({
      description: 'Label stored in the capture and shown by search diff (default: the search mode, or "capture")',
      helpGroup: 'SEARCH',
    }),
    output: Flags.string({char: 'o', description: 'Write the capture JSON to this file'}),
  };

  protected operations = {captureProductSearch, getGuestToken};

  async run(): Promise<SearchCapture> {
    const {browse, targets} = await this.collectTargets();
    if (targets.length === 0) {
      this.error(
        browse
          ? t(
              'commands.search.capture.noCategories',
              'Provide at least one category with --category or --categories-file.',
            )
          : t('commands.search.capture.noQueries', 'Provide at least one query with --query or --queries-file.'),
        {code: ERROR_CODE.VALIDATION},
      );
    }

    const sort = this.flags.sort as string | undefined;
    const refine = (this.flags.refine as string[] | undefined) ?? [];
    try {
      checkRefinements(refine, {browse});
    } catch (error) {
      this.error((error as Error).message, {code: ERROR_CODE.VALIDATION});
    }

    const {client, organizationId, shortCode, siteId} = await this.connectShopperSearch();
    const searchMode = this.flags['search-mode'] as 'lexical' | 'semantic' | undefined;
    const {limit} = this.flags;

    if (!this.jsonEnabled()) {
      const settings = [
        t('commands.search.capture.settingMode', 'search mode: {{mode}}', {mode: searchMode ?? 'site default'}),
        ...(sort ? [t('commands.search.capture.settingSort', 'sort: {{sort}}', {sort})] : []),
        ...(refine.length > 0
          ? [t('commands.search.capture.settingRefine', 'refinements: {{refine}}', {refine: refine.join(', ')})]
          : []),
      ];
      this.log(
        browse
          ? t(
              'commands.search.capture.browsing',
              'Browsing {{count}} category page(s) on site {{siteId}} ({{settings}})...',
              {count: targets.length, siteId, settings: settings.join('; ')},
            )
          : t(
              'commands.search.capture.capturing',
              'Running {{count}} search request(s) on site {{siteId}} ({{settings}})...',
              {count: targets.length, siteId, settings: settings.join('; ')},
            ),
      );
    }

    const capture = await this.operations.captureProductSearch(client, {
      organizationId,
      siteId,
      shortCode,
      ...(browse ? {categories: targets} : {queries: targets}),
      limit,
      searchMode,
      locale: this.flags.locale,
      currency: this.flags.currency,
      sort,
      refine,
      label: this.flags.label,
    });

    if (this.flags.output) {
      fs.writeFileSync(this.flags.output, JSON.stringify(capture, null, 2) + '\n');
    }

    const failed = capture.results.filter((entry) => entry.error !== undefined);
    if (failed.length === capture.results.length) {
      const [first] = failed;
      this.error(
        t(
          'commands.search.capture.allFailed',
          'All {{count}} search request(s) failed. First error (HTTP {{status}}): {{message}}',
          {
            count: failed.length,
            status: first.status,
            message: first.error,
          },
        ),
      );
    }

    if (this.jsonEnabled()) return capture;

    const columns = [
      browse ? 'category' : 'query',
      'status',
      'total',
      'hits',
      'mode',
      ...(sort ? ['prices'] : []),
      'top',
      'latency',
    ];
    if (failed.length > 0) columns.push('error');
    tableRenderer.render(capture.results, columns);

    if (failed.length > 0) {
      this.warn(
        t('commands.search.capture.someFailed', '{{failed}} of {{count}} search request(s) failed.', {
          failed: failed.length,
          count: capture.results.length,
        }),
      );
    }
    if (this.flags.output) {
      ux.stdout(t('commands.search.capture.wrote', 'Wrote {{file}}', {file: this.flags.output}));
    }
    return capture;
  }

  /** The queries to search, or the category IDs to browse when a category flag is given. */
  private async collectTargets(): Promise<{browse: boolean; targets: string[]}> {
    const categories = (this.flags.category as string[] | undefined) ?? [];
    const categoriesFile = this.flags['categories-file'] as string | undefined;
    if (categories.length > 0 || categoriesFile) {
      const lines = categoriesFile ? await this.readList(categoriesFile, 'categories') : [];
      return {browse: true, targets: normalizeQueries([...categories, ...lines])};
    }
    const queries = (this.flags.query as string[] | undefined) ?? [];
    const queriesFile = this.flags['queries-file'] as string | undefined;
    const lines = queriesFile ? await this.readList(queriesFile, 'queries') : [];
    return {browse: false, targets: normalizeQueries([...queries, ...lines])};
  }

  private async readList(file: string, kind: 'categories' | 'queries'): Promise<string[]> {
    try {
      return parseQueryFile(await readTextInput(file));
    } catch (error) {
      const message = (error as Error).message;
      this.error(
        kind === 'categories'
          ? t('commands.search.capture.readCategoriesError', 'Could not read categories file {{file}}: {{message}}', {
              file,
              message,
            })
          : t('commands.search.capture.readError', 'Could not read queries file {{file}}: {{message}}', {
              file,
              message,
            }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }
}
