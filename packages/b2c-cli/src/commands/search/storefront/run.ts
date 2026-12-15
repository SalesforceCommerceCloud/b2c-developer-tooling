/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the run reads capture, log, and config JSON as the other commands write it */
/* eslint-disable no-await-in-loop -- the run is a sequence of steps and waits, one at a time */
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {Flags, ux} from '@oclif/core';
import {extractInstanceFlags, InstanceCommand, loadConfig} from '@salesforce/b2c-tooling-sdk/cli';
import type {ResolvedB2CConfig} from '@salesforce/b2c-tooling-sdk/config';
import {createShopperSearchClient, toOrganizationId} from '@salesforce/b2c-tooling-sdk';
import {captureProductSearch, checkSearchModes} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  captureStorefrontApiSorts,
  captureStorefrontMatched,
  storefrontPageGroups,
  checkStorefrontAvailability,
  cleanStorefrontQueries,
  DEFAULT_SEARCH_LOG_MAX_MB,
  DEFAULT_SEARCH_LOG_MAX_SECONDS,
  loadPlaywright,
  markServerLogs,
  matchStorefrontApiSorts,
  mergeStorefrontCaptures,
  pickSearchLogQueries,
  planStorefrontSorts,
  readSearchLogSinceMark,
  runStorefrontApiCapture,
  saveStorefrontSortPlan,
  staleStorefrontSorts,
  STOREFRONT_NO_LOG,
  storefrontApiApplied,
  storefrontAppliedParams,
  storefrontCategorySearches,
  storefrontFailedSearches,
  storefrontLogSteps,
  storefrontQueryLists,
  storefrontSortQueriesFile,
  storefrontSortSets,
  type SearchLogQueryPick,
  type ServerLogMark,
  type StorefrontLogAvailability,
  type StorefrontMatchedGroup,
  type StorefrontPhase,
  type StorefrontPlannedSort,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {getGuestToken} from '@salesforce/b2c-tooling-sdk/slas';
import {t, withDocs} from '../../../i18n/index.js';
import {searchLogReport} from '../../../utils/search/search-log.js';
import {shopperSearchFlags, type ShopperSearchConnection} from '../../../utils/search/shopper.js';
import {createStorefrontPrompt, type StorefrontPrompt} from '../../../utils/search/storefront-prompt.js';
import {shopperStorefrontCapture} from '../../../utils/search/storefront-run.js';

const DEFAULT_REDIRECT_URI = 'http://localhost:3000/callback';
const POLL_MS = 30_000;
const BM_PATH =
  'Business Manager > Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences\n' +
  '(some releases: Merchant Tools > Search > Search Preferences)';
const SCAPI_WHY =
  '   Whether comparing SCAPI makes sense depends on how the storefront is built:\n' +
  '   - PWA Kit and other headless storefronts call SCAPI from the browser, so SCAPI shows what the\n' +
  '     page asks for, and the SCAPI columns explain the page.\n' +
  '   - SFRA and SiteGenesis build the page on the server and do not call SCAPI. SCAPI is then a\n' +
  '     separate channel (apps, headless clients); comparing it says little about the page shoppers see.\n' +
  '   Not sure? Open the search page with the browser developer tools: requests to\n' +
  '   .../shopper-search/... mean the page calls SCAPI.';

/** The Shopper Search API settings, resolved by the toolkit configuration, and their flags. */
const SHOPPER_SETTINGS = [
  ['tenantId', '--tenant-id', 'Tenant ID (for example abcd_prd): '],
  ['shortCode', '--short-code', 'SCAPI short code: '],
  ['siteId', '--site-id', 'Site ID: '],
  ['slasClientId', '--slas-client-id', 'SLAS client ID: '],
] as const;

/** Stops the run with a message and an exit code, as the script's `fail`. */
export class StorefrontRunStop extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message);
    this.name = 'StorefrontRunStop';
  }
}

const out = (line: string) => ux.stdout(line);
const fail = (message: string, code = 1): never => {
  throw new StorefrontRunStop(message, code);
};
const retry = (n: number) => (n ? ` (${n} failed searches; run again to retry)` : '');
const readJson = (file: string): any => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);
const clock = () => new Date().toTimeString().slice(0, 8);

export default class SearchStorefrontRunCommand extends InstanceCommand<typeof SearchStorefrontRunCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.run.description',
      '[BETA] Run the storefront search test with ACS on and ACS off, and build the report\n\nOne command for the whole test, the steps of "b2c search storefront" in order. The site, the SLAS client, and the instance for the server log come from the toolkit configuration (flags, SFCC_* variables, dw.json; see "b2c setup inspect"), and the storefront login from --storefront-user (SFCC_STOREFRONT_USER) and SFCC_STOREFRONT_PASSWORD; it writes no configuration and asks for no secret. It checks the inputs first, checks with the Shopper Search API that Agentic Commerce Search is in the state the phase needs, probes the search page, captures the storefront (every query, then the sort orders on the sort searches) and, with the SCAPI settings, the Shopper Search API with ACS and native search, optionally reads the server log, and builds the report. By default (--phase both) it runs phase "on", then waits while you switch ACS off in Business Manager, runs phase "off", builds one report, and waits for ACS to be switched back on. It never changes Business Manager. Without SCAPI settings the run is storefront only. Needs Playwright in the working folder.',
    ),
    '/cli/search.html#b2c-search-storefront-run',
  );

  static examples = [
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --queries-file queries.txt --sample-query "red dress"',
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --queries-file queries.txt --storefront-only',
    '<%= config.bin %> <%= command.id %> --base-url https://www.example.com --queries-file queries.txt --server-log --phase off --yes',
  ];

  static flags = {
    ...InstanceCommand.baseFlags,
    ...shopperSearchFlags,
    phase: Flags.string({
      description:
        'both (default): ACS on, wait for the switch, ACS off, wait for it to be on again; on or off: one phase',
      options: ['both', 'on', 'off'],
    }),
    'base-url': Flags.string({description: 'Storefront origin, for example https://www.example.com'}),
    'storefront-user': Flags.string({
      description: 'Storefront Basic auth username; the password comes from SFCC_STOREFRONT_PASSWORD',
      env: 'SFCC_STOREFRONT_USER',
    }),
    'queries-file': Flags.string({description: 'One query per line, # starts a comment (default queries.txt)'}),
    query: Flags.string({description: 'A query to test (repeatable)', multiple: true}),
    'sample-query': Flags.string({
      description: 'A sample search: the report compares filters, variants, and prices for these only (repeatable)',
      multiple: true,
    }),
    'sort-query': Flags.string({description: 'Older name of --sample-query', multiple: true, hidden: true}),
    'acs-sort-query': Flags.string({
      description:
        'ACS on: every storefront sort option runs on these searches, storefront and SCAPI · ACS (repeatable; default: the first two queries of three words or more)',
      multiple: true,
    }),
    'native-sort-query': Flags.string({
      description:
        'ACS off: the native price low to high sort runs on these searches (repeatable; default: the first two one-word queries)',
      multiple: true,
    }),
    'search-path': Flags.string({description: 'Search page path (default /search)'}),
    'query-param': Flags.string({description: 'Query parameter (default q)'}),
    'sort-param': Flags.string({description: 'Sort parameter (default srule)'}),
    'size-param': Flags.string({description: 'Page size parameter (default sz)'}),
    limit: Flags.string({description: 'Products per search, storefront and API (default 24)'}),
    concurrency: Flags.string({description: 'Storefront queries searched at the same time (default 4)'}),
    timeout: Flags.string({description: 'Page load timeout per storefront search in ms (default 45000)'}),
    'all-requests': Flags.boolean({description: 'Load third-party scripts and calls on the storefront pages too'}),
    'probe-query': Flags.string({description: 'Query used to probe the page (default: the first query)'}),
    'slas-client-type': Flags.string({
      description:
        'SLAS client type: private (needs SFCC_SLAS_CLIENT_SECRET) or public (PKCE); default: private when a secret is set, else asked in a terminal',
      options: ['private', 'public'],
      helpGroup: 'SHOPPER',
    }),
    locale: Flags.string({description: 'Locale, if not the site default', helpGroup: 'SHOPPER'}),
    currency: Flags.string({description: 'Currency, if not the site default', helpGroup: 'SHOPPER'}),
    'status-query': Flags.string({
      description: 'Multi-word query for the ACS status check (repeatable; default: the first two multi-word queries)',
      multiple: true,
    }),
    'wait-minutes': Flags.string({description: 'How long each wait for the ACS switch lasts (default 30)'}),
    report: Flags.string({description: 'Report file (default storefront-acs-report.html)'}),
    headed: Flags.boolean({description: 'Show the browser while it searches'}),
    'no-screenshots': Flags.boolean({description: 'Skip the screenshot per query'}),
    'skip-api': Flags.boolean({description: 'Phase on: do not capture the Shopper Search API'}),
    'storefront-only': Flags.boolean({
      description: 'Test the storefront only, without the Shopper Search API; you confirm each ACS switch (Enter)',
    }),
    'server-log': Flags.boolean({
      description:
        "Read the instance's server log for the ACS on searches (debug logging must be on); the instance and its WebDAV login come from the configuration (--server, SFCC_SERVER, dw.json)",
    }),
    'log-acs-off': Flags.boolean({description: 'With --server-log: read the log for the ACS off searches too'}),
    'log-query': Flags.string({
      description: 'With --server-log: a search to load while debug logging is on (repeatable)',
      multiple: true,
    }),
    'log-all': Flags.boolean({description: 'With --server-log: load every search while debug logging is on'}),
    'no-matched-api': Flags.boolean({
      description: "Skip the API captures with the storefront's parameters (step 7e)",
    }),
    'no-availability-check': Flags.boolean({description: 'Skip step 7f, the orderable only check'}),
    force: Flags.boolean({description: 'Continue when a check does not match the phase (no waiting)'}),
    yes: Flags.boolean({char: 'y', description: 'Do not ask for confirmation'}),
  };

  /** The operations the run calls. Tests replace them. */
  protected operations = {
    captureProductSearch,
    checkSearchModes,
    createPrompt: (): StorefrontPrompt => createStorefrontPrompt(),
    getGuestToken,
    isInteractive: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
    loadPlaywright,
    markServerLogs,
    readSearchLogSinceMark,
    runCommand: (id: string, argv: string[]): Promise<unknown> => this.config.runCommand(id, argv),
    sleep: (ms: number): Promise<unknown> => sleep(ms),
  };

  /** A stop of the run prints `ERROR: <message>`, as the script did, and exits with its code. */
  protected override async catch(err: Error & {exitCode?: number}): Promise<never> {
    if (err instanceof StorefrontRunStop) {
      if (err.message) ux.stderr(`\nERROR: ${err.message}`);
      this.exit(err.exitCode);
    }
    return super.catch(err);
  }

  /** The instance settings, with the SLAS client and the site of the Shopper Search API. */
  protected override async loadConfiguration(): Promise<ResolvedB2CConfig> {
    const flags = this.flags as Record<string, unknown>;
    return loadConfig(
      {
        ...extractInstanceFlags(flags),
        slasClientId: flags['slas-client-id'] as string | undefined,
        slasClientSecret: flags['slas-client-secret'] as string | undefined,
        siteId: flags['site-id'] as string | undefined,
      },
      this.getBaseConfigOptions(),
    );
  }

  // eslint-disable-next-line complexity -- the run is the script's flow, step by step
  async run(): Promise<void> {
    const {flags} = this;
    const step = (n: number | string, text: string) => out(`\n== ${n}. ${text}`);
    const bin = this.config.bin;

    // --- Options: the flags over the defaults -----------------------------------------------------
    if (flags.query && flags['queries-file'])
      fail('Give the queries inline (--query) or in --queries-file, not both.', 2);
    const opt: Record<string, any> = {
      'queries-file': flags.query ? 'storefront-queries.txt' : 'queries.txt',
      limit: '24',
      report: 'storefront-acs-report.html',
      ...Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined && v !== false)),
    };
    opt.phase ??= 'both';
    if (!['both', 'off', 'on'].includes(opt.phase)) fail('--phase is both (default), on, or off.', 2);
    if (!opt['base-url']) fail('--base-url is required.', 2);
    let baseUrl = '';
    try {
      baseUrl = new URL(opt['base-url']).origin;
    } catch {
      fail(`--base-url is not a URL: ${opt['base-url']}`, 2);
    }

    const prompt = this.operations.createPrompt();
    const ask = (question: string) => prompt.ask(question);
    // A pause after the confirmation: the terminal is read for the answer only, so the run can end.
    const pause = async (question: string) => {
      const answer = await prompt.ask(question);
      prompt.close();
      return answer;
    };
    const interactive = this.operations.isInteractive();

    // --- The queries are the test cases: inline, from the file, or typed in now --------------------
    let queries: string[] = [];
    let querySource = '';
    if (flags.query) {
      queries = cleanStorefrontQueries(flags.query);
      querySource = 'given inline';
    } else if (fs.existsSync(opt['queries-file'])) {
      queries = cleanStorefrontQueries(fs.readFileSync(opt['queries-file'], 'utf8').split(/\r?\n/));
      querySource = `from ${opt['queries-file']}`;
    } else if (interactive) {
      out(
        `\n${opt['queries-file']} does not exist. Type the search queries to test on the storefront, one per line.\n` +
          'Mix single words, multi-word and descriptive queries, misspellings, and product names. Empty line to finish.',
      );
      for (;;) {
        const q = (await ask(`  ${queries.length + 1}. `)).trim();
        if (!q) break;
        queries.push(q);
      }
      queries = cleanStorefrontQueries(queries);
      querySource = 'typed in';
    } else {
      fail(
        `${opt['queries-file']} not found. Give the search queries to test with --query (repeatable) or\n` +
          '--queries-file, or run this in a terminal to type them in.',
        2,
      );
    }
    if (queries.length === 0) fail('No search queries to test.', 2);
    if (querySource !== `from ${opt['queries-file']}`) {
      fs.writeFileSync(opt['queries-file'], `${queries.join('\n')}\n`);
      querySource += `, saved to ${opt['queries-file']}`;
    }
    const phase: 'both' | StorefrontPhase = opt.phase;
    const both = phase === 'both';
    const limit = String(Number.parseInt(opt.limit, 10) || 24);
    const probeQuery: string = opt['probe-query'] ?? queries[0];
    let lists!: ReturnType<typeof storefrontQueryLists>;
    try {
      lists = storefrontQueryLists(queries, {
        sampleQueries: flags['sample-query'] ?? flags['sort-query'],
        acsSortQueries: flags['acs-sort-query'],
        nativeSortQueries: flags['native-sort-query'],
        statusQueries: flags['status-query'],
      });
    } catch (error) {
      fail((error as Error).message, 2);
    }
    const {acsSortQueries, nativeSortQueries, sampleQueries: sortQueries, statusQueries} = lists;
    // The sample searches for the filters, variants, and prices tables; the report reads this file.
    const sampleFile = 'storefront-sample-queries.txt';
    if (sortQueries) fs.writeFileSync(sampleFile, `${sortQueries.join('\n')}\n`);
    else fs.rmSync(sampleFile, {force: true});
    fs.writeFileSync(storefrontSortQueriesFile('on'), `${acsSortQueries.join('\n')}\n`);
    fs.writeFileSync(storefrontSortQueriesFile('off'), `${nativeSortQueries.join('\n')}\n`);
    // The searches loaded while debug logging is on: a few picked from the list, one per role.
    const pickedLog: Partial<Record<StorefrontPhase, SearchLogQueryPick[]>> = {};
    const logQueries = (p: StorefrontPhase): string[] => {
      if (!pickedLog[p]) {
        try {
          pickedLog[p] = pickSearchLogQueries(queries, {
            sortQueries: p === 'on' ? acsSortQueries : nativeSortQueries,
            given: flags['log-query'],
            all: Boolean(opt['log-all']),
            last: readJson(`storefront-acs-${p}.json`)?.results,
          });
        } catch (error) {
          fail((error as Error).message, 2);
        }
        if (pickedLog[p]!.length === 0) pickedLog[p] = queries.slice(0, 4).map((query) => ({query, why: 'first'}));
      }
      return pickedLog[p]!.map((x) => x.query);
    };

    // --- Questions in the terminal, before any request ----------------------------------------------
    // Secrets are never asked for: they come from the user's shell (or the configuration), and a missing
    // one stops the run with what to set. Non-secret settings that are missing are asked for in a
    // terminal, for this run only; nothing is written.
    const env = process.env;
    const values = this.resolvedConfig.values;
    step(1, 'Logins and site settings');
    // A variable set to nothing (Enter pressed at a hidden prompt without pasting) would otherwise
    // read as "not set" and change the run silently, for example a private SLAS client used as public.
    const blank = (names: readonly string[]) => names.filter((n) => env[n] !== undefined && !env[n]!.trim());
    const failBlank = (names: string[]) => {
      if (names.length > 0)
        fail(
          `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} set but empty (was Enter pressed without pasting a value?).\n` +
            'Set it again in your shell, or unset it if it is not needed, then run this again.',
          2,
        );
    };
    failBlank(blank(['SFCC_STOREFRONT_USER', 'SFCC_STOREFRONT_PASSWORD', 'SFCC_SLAS_CLIENT_SECRET']));
    out('-- Storefront login');
    const storefrontUser = flags['storefront-user'];
    const setStorefrontLogin =
      'set SFCC_STOREFRONT_USER (or --storefront-user) and SFCC_STOREFRONT_PASSWORD in your shell, then run this again';
    if (storefrontUser && env.SFCC_STOREFRONT_PASSWORD) {
      out('SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD are set.');
    } else if (storefrontUser || env.SFCC_STOREFRONT_PASSWORD) {
      fail(
        `${storefrontUser ? 'SFCC_STOREFRONT_PASSWORD' : 'SFCC_STOREFRONT_USER (or --storefront-user)'} is not set. ` +
          'Set both SFCC_STOREFRONT_USER (or --storefront-user) and SFCC_STOREFRONT_PASSWORD, or neither.',
        2,
      );
    } else if (interactive) {
      const prot = (await ask(`Is ${baseUrl} password protected (a browser login prompt)? [y/N] `)).trim();
      if (/^y/i.test(prot)) fail(`The storefront login is needed: ${setStorefrontLogin}.`, 2);
      out('No storefront login.');
    } else {
      out(`No storefront login set. If the storefront is password protected, ${setStorefrontLogin}.`);
    }

    // The WebDAV login for the server log: a Business Manager user and its WebDAV access key.
    const serverLog = Boolean(opt['server-log']);
    const logHost = values.hostname;
    // With ACS off every search should be native, so the log is read with ACS on only, unless asked.
    const logIn = (p: StorefrontPhase) => serverLog && (p === 'on' || Boolean(opt['log-acs-off']));
    if (logIn(phase === 'off' ? 'off' : 'on')) {
      out('-- Server log login (WebDAV)');
      out(
        '   Why: the page does not say which engine served a search; the debug log does, and whether\n' +
          '   ACS answered. It also shows exactly what the storefront asked the engine for (filters, sort,\n' +
          '   page size, which products count), so a SCAPI comparison can use the same settings.\n' +
          '   Debug logging must be on in Business Manager. The log is only read; nothing changes on the\n' +
          '   instance. Use a Business Manager user with read access to Logs and its WebDAV access key.',
      );
      if (!this.resolvedConfig.hasB2CInstanceConfig())
        fail(
          `--server-log needs the instance: set --server, SFCC_SERVER, or the server in dw.json (${bin} setup inspect\n` +
            'shows the configuration).',
          2,
        );
      failBlank(blank(['SFCC_USERNAME', 'SFCC_PASSWORD']));
      if (values.username && values.password) out('SFCC_USERNAME and SFCC_PASSWORD are set.');
      else
        fail(
          '--server-log: set SFCC_USERNAME and SFCC_PASSWORD (the WebDAV access key) in your shell, then run this again.',
          2,
        );
      out(`Instance: ${logHost}`);
    }

    // The Shopper Search API settings `b2c search` needs: the configuration (flags, SFCC_*, dw.json),
    // then asked for. None of them set means a storefront-only run: in a terminal the command asks
    // first, since whether SCAPI is worth comparing depends on how the storefront is built.
    out('-- Shopper Search API (SCAPI), optional');
    const site: Record<string, string | undefined> = Object.fromEntries(
      SHOPPER_SETTINGS.map(([key]) => [key, values[key]]),
    );
    let storefrontOnly = Boolean(opt['storefront-only']);
    if (!storefrontOnly && !SHOPPER_SETTINGS.some(([key]) => site[key])) {
      if (interactive) {
        out(`   No SCAPI settings are set.\n${SCAPI_WHY}`);
        storefrontOnly = !/^y/i.test(
          (await ask('   Compare with SCAPI too (needs tenant, short code, site, SLAS client)? [y/N] ')).trim(),
        );
      } else storefrontOnly = true;
    }
    if (storefrontOnly) {
      out(
        `   Storefront only: ACS on and off on the search page; no SCAPI captures and no ${bin} search status.\n` +
          '   You confirm each ACS switch in Business Manager here, and the sort menu shows the page changed.',
      );
    } else {
      out(SCAPI_WHY);
      for (const [key, , question] of SHOPPER_SETTINGS)
        if (!site[key] && interactive) site[key] = (await ask(question)).trim() || undefined;
    }
    if (both && !storefrontOnly && statusQueries.length === 0)
      fail('Both phases need a multi-word query to watch the ACS switch: add one, or pass --status-query.', 2);
    const missingSite = storefrontOnly ? [] : SHOPPER_SETTINGS.filter(([key]) => !site[key]);
    if (missingSite.length > 0)
      fail(
        `Missing ${missingSite.map(([, flag]) => flag).join(', ')}. Set them as flags, SFCC_* variables, or in dw.json\n` +
          `(${bin} setup inspect shows what is resolved), or run this in a terminal to be asked for them.`,
        2,
      );
    let clientType: string | undefined = storefrontOnly ? 'none' : opt['slas-client-type'];
    if (!clientType) clientType = values.slasClientSecret ? 'private' : undefined;
    if (!clientType && interactive)
      clientType = /^n/i.test((await ask('Is the SLAS client private (it has a client secret)? [Y/n] ')).trim())
        ? 'public'
        : 'private';
    if (!clientType)
      fail('Set SFCC_SLAS_CLIENT_SECRET for a private SLAS client, or pass --slas-client-type public.', 2);
    if (clientType === 'private' && !values.slasClientSecret)
      fail('The SLAS client is private: set SFCC_SLAS_CLIENT_SECRET in your shell, then run this again.', 2);
    const slasSecret = clientType === 'private' ? values.slasClientSecret : undefined;
    const siteName = site.siteId ?? 'the site';

    // The Shopper Search API with the configured settings. Each step connects anew, with a fresh
    // guest token.
    const connect = async (): Promise<ShopperSearchConnection> => {
      const shortCode = site.shortCode!;
      const siteId = site.siteId!;
      const organizationId = toOrganizationId(site.tenantId!);
      const token = await this.operations.getGuestToken({
        shortCode,
        organizationId,
        slasClientId: site.slasClientId!,
        slasClientSecret: slasSecret,
        siteId,
        redirectUri: opt['redirect-uri'] ?? DEFAULT_REDIRECT_URI,
        selfSignedApi: values.selfSignedApi,
      });
      const client = createShopperSearchClient({
        shortCode,
        getAccessToken: () => token.access_token,
        selfSignedApi: values.selfSignedApi,
      });
      return {client, organizationId, shortCode, siteId};
    };
    const apiCapture = () =>
      shopperStorefrontCapture(
        connect,
        {locale: opt.locale, currency: opt.currency},
        this.operations.captureProductSearch,
      );

    // --- Tools -------------------------------------------------------------------------------------
    try {
      this.operations.loadPlaywright(process.cwd());
    } catch {
      fail(
        'Playwright is not installed in this folder. Run:\n' +
          '  npm init -y >/dev/null && npm install playwright && npx playwright install chromium',
        2,
      );
    }
    const runStep = async (id: string, argv: string[]): Promise<boolean> => {
      try {
        await this.operations.runCommand(id, argv);
        return true;
      } catch (error) {
        if (error instanceof StorefrontRunStop) throw error;
        // The step has printed its error already; like the script, the run goes on with what it has.
        ux.stderr(`WARN: b2c ${id.replaceAll(':', ' ')} did not finish; the run continues with what was written.`);
        return false;
      }
    };
    const captureArgs = (args: string[]) => [
      '--base-url',
      baseUrl,
      '--limit',
      limit,
      ...['search-path', 'query-param', 'sort-param', 'size-param', 'concurrency', 'timeout'].flatMap((k) =>
        opt[k] ? [`--${k}`, String(opt[k])] : [],
      ),
      ...(opt.headed ? ['--headed'] : []),
      ...(storefrontUser ? ['--storefront-user', storefrontUser] : []),
      ...args,
    ];
    const capture = (args: string[]) => runStep('search:storefront:capture', captureArgs(args));

    // --- Confirm -----------------------------------------------------------------------------------
    step(2, 'Inputs');
    const rows: Array<[string, string]> = [
      [
        'Phase',
        both
          ? `ACS on, then ACS off (you switch it in Business Manager; ${storefrontOnly ? 'you confirm each switch here' : 'status is checked'})`
          : `ACS ${phase}`,
      ],
      ...(storefrontOnly ? [['SCAPI', 'not compared (storefront only)'] as [string, string]] : []),
      ['Storefront', `${baseUrl}${opt['search-path'] ?? '/search'}`],
      ['Storefront login', storefrontUser ? 'username and password set' : 'none'],
      ...(storefrontOnly
        ? []
        : ([
            ['Tenant / short code', `${site.tenantId} / ${site.shortCode}`],
            ['Site', String(site.siteId)],
            ['SLAS client', `${site.slasClientId} (${clientType}${clientType === 'private' ? ', secret set' : ''})`],
          ] as Array<[string, string]>)),
      ...(!storefrontOnly && (opt.locale || opt.currency)
        ? [
            ['Locale / currency', `${opt.locale ?? 'site default'} / ${opt.currency ?? 'site default'}`] as [
              string,
              string,
            ],
          ]
        : []),
      ['Queries', `${queries.length}, ${querySource}`],
      ['Products per search', limit],
      ['Probe query', probeQuery],
      [
        'Sample searches',
        sortQueries
          ? `${sortQueries.length} (filters, variants, prices): ${sortQueries.join(' | ')}`
          : 'all queries (filters, variants, prices)',
      ],
      [
        'Sorts, ACS on',
        `every storefront sort option${storefrontOnly ? '' : ', storefront and SCAPI · ACS'}, on: ${acsSortQueries.join(' | ') || '(none)'}`,
      ],
      ['Sorts, ACS off', `native price low to high, storefront, on: ${nativeSortQueries.join(' | ') || '(none)'}`],
      ...(storefrontOnly
        ? []
        : [['Status queries', statusQueries.join(' | ') || '(none: status check skipped)'] as [string, string]]),
      ...(storefrontOnly
        ? []
        : [
            [
              'API captures',
              phase !== 'off' && !opt['skip-api']
                ? 'ACS and native, default order for all queries; ACS with the storefront sort options (with ACS on)'
                : 'none',
            ] as [string, string],
          ]),
      [
        'Server log',
        serverLog
          ? `${logHost}, read after the ACS on searches${opt['log-acs-off'] ? ' and the ACS off searches' : ' only'} (debug logging must be on in Business Manager)${phase !== 'off' && !opt['no-matched-api'] && !storefrontOnly ? "; API capture with the storefront's ACS parameters" : ''}`
          : 'not read (--server-log reads it)',
      ],
      ['Report', opt.report],
    ];
    for (const [k, v] of rows) out(`  ${k.padEnd(20)} ${v}`);
    out('  Search queries (test cases):');
    for (const [i, q] of queries.entries()) out(`    ${String(i + 1).padStart(3)}. ${q}`);
    if (interactive && !opt.yes) {
      const go = (await ask('Continue? [Y/n] ')).trim();
      if (/^n/i.test(go)) fail('', 0);
    }
    prompt.close();

    // --- Check ACS state ---------------------------------------------------------------------------
    const waitMs = (Number.parseFloat(opt['wait-minutes']) || 30) * 60_000;

    const acsStatus = async (): Promise<any> => {
      try {
        const {client, organizationId, shortCode, siteId} = await connect();
        const status = await this.operations.checkSearchModes(client, {
          organizationId,
          siteId,
          shortCode,
          queries: statusQueries,
          locale: opt.locale,
          currency: opt.currency,
        });
        const failed = status.probes.filter((p) => p.error !== undefined);
        if (failed.length === status.probes.length) {
          const [first] = failed;
          return {
            error: `All ${failed.length} search request(s) failed. First error (${first.status === 0 ? 'no response' : `HTTP ${first.status}`}): ${first.error}`,
          };
        }
        return status;
      } catch (error) {
        return {error: String((error as Error).message ?? error).slice(0, 800)};
      }
    };

    // One check: stops the run when ACS is not in the state the phase needs (unless --force).
    const checkState = async (p: StorefrontPhase) => {
      if (storefrontOnly) {
        out(
          `Storefront only: ${bin} search status is not run. Check in Business Manager that Agentic Commerce Search\n` +
            `is ${p === 'on' ? 'ON' : 'OFF'} for ${siteName}:\n${BM_PATH}`,
        );
        if (interactive && !opt.force) await pause(`Press Enter when ACS is ${p} (Ctrl-C stops). `);
        return;
      }
      if (statusQueries.length === 0) {
        out('No multi-word query found; skipped. Pass --status-query "<two or more words>" to check.');
        return;
      }
      const s = await acsStatus();
      if (s.error) fail(`${bin} search status failed:\n${s.error}`);
      out(`Agentic Commerce Search: ${s.agenticCommerceSearch}; site default engine: ${s.siteDefault}`);
      for (const w of s.warnings ?? []) out(`WARN: ${w}`);
      if (s.agenticCommerceSearch !== (p === 'on' ? 'serving' : 'not-serving') && !opt.force)
        fail(
          p === 'on'
            ? `ACS is not serving this site, so the ACS-on captures would not show ACS. Turn it on in\n${BM_PATH},\n` +
                'wait for status to report serving, and run again. --force continues anyway.'
            : `ACS still serves this site. Switch Enable Agentic Commerce Search off in\n${BM_PATH},\n` +
                'save, wait a few minutes, and run again. --force continues anyway.',
        );
    };

    // --- The probe ---------------------------------------------------------------------------------
    // eslint-disable-next-line complexity -- the script's probe and its messages
    const probePage = async (p: StorefrontPhase) => {
      const probeFile = `probe-acs-${p}.json`;
      fs.writeFileSync('probe.txt', `${probeQuery}\n`);
      await capture(['--queries-file', 'probe.txt', '--screenshots', '.', '--output', probeFile]);
      let probe = readJson(probeFile)?.results?.[0];
      // The first page on a cold instance can be slow; try once more before stopping.
      if (probe?.error && /timeout/i.test(probe.error)) {
        out('  The page did not load in time; trying once more (a cold instance is often slow at first).');
        await capture(['--queries-file', 'probe.txt', '--screenshots', '.', '--output', probeFile]);
        probe = readJson(probeFile)?.results?.[0];
      }
      if (!probe) fail(`${probeFile} was not written.`);
      if (probe.status === 401)
        fail('The storefront asked for a login (HTTP 401). Check the username and password, then run again.');
      if (probe.error)
        fail(
          `The probe failed: ${probe.error}` +
            (/timeout/i.test(probe.error) ? '. The page is slow: run again, or add --timeout 90000.' : ''),
        );
      const labels = probe.sortingOptionLabels ?? {};
      out(`  results ${probe.total} · tiles read ${probe.hits.length} · filters ${probe.refinements?.length ?? 0}`);
      out(
        `  first tile: ${probe.hits[0] ? `${probe.hits[0].productId} ${probe.hits[0].productName ?? ''} ${probe.hits[0].price ?? ''}` : '-'}`,
      );
      out(
        `  sort options: ${(probe.sortingOptions ?? []).map((id: string) => `${id} (${labels[id] ?? ''})`).join(', ') || '-'}`,
      );
      out(`  screenshot: ${probe.screenshot ?? '-'}`);
      return {probe, probeFile};
    };

    // ACS sort IDs still on the page with ACS off: the page is probably cached. The ACS sort IDs
    // come from the SCAPI capture, or else from the page with ACS on.
    const staleSorts = (probe: any) =>
      staleStorefrontSorts(
        probe,
        readJson(
          !storefrontOnly && fs.existsSync(`scapi-semantic-${limit}.json`)
            ? `scapi-semantic-${limit}.json`
            : 'probe-acs-on.json',
        ),
      );

    // Checks status every 30 seconds until ACS reaches the state, or the wait runs out. It never
    // changes Business Manager; the user does.
    const waitForState = async (want: 'not-serving' | 'serving'): Promise<boolean> => {
      if (storefrontOnly) {
        // No status to read: in a terminal the user confirms the switch. Otherwise, for ACS off,
        // the storefront sort menu is probed until the ACS sort options are gone.
        if (interactive) {
          await pause(
            `  Press Enter once ACS is switched ${want === 'serving' ? 'on' : 'off'} and saved (Ctrl-C stops). `,
          );
          return true;
        }
        if (want === 'serving') return false;
        const deadline = Date.now() + waitMs;
        for (;;) {
          const {probe} = await probePage('off');
          const stale = staleSorts(probe);
          out(
            `  ${clock()} sort menu: ${stale.length > 0 ? `still the ACS options (${stale.join(', ')})` : 'changed'}`,
          );
          if (stale.length === 0) return true;
          if (Date.now() + POLL_MS > deadline) return false;
          await this.operations.sleep(POLL_MS);
        }
      }
      const deadline = Date.now() + waitMs;
      for (;;) {
        const s = await acsStatus();
        if (s.error) out(`  ${clock()} ${bin} search status failed: ${s.error.split('\n')[0]}`);
        else {
          out(`  ${clock()} Agentic Commerce Search: ${s.agenticCommerceSearch}`);
          if (s.agenticCommerceSearch === want) {
            for (const w of s.warnings ?? []) out(`WARN: ${w}`);
            return true;
          }
        }
        if (Date.now() + POLL_MS > deadline) return false;
        await this.operations.sleep(POLL_MS);
      }
    };

    // --- Server log --------------------------------------------------------------------------------
    // The instance's internal server log: where each server log file ends before the captures, then
    // only what was written since. Debug logging must be on for it to hold the lines.
    const markLog = async (p: StorefrontPhase, suffix?: string): Promise<string | undefined> => {
      const file = `log-mark-acs-${p}${suffix ? `-${suffix}` : ''}.json`;
      try {
        const mark = await this.operations.markServerLogs(this.instance.webdav, logHost!);
        fs.writeFileSync(file, JSON.stringify(mark, null, 2));
        if (!suffix) out(`[ACS ${p}] Server log marked (debug log over WebDAV).`);
        return file;
      } catch (error) {
        out(`WARN: the server log cannot be read, so it is skipped: ${(error as Error).message}\n${STOREFRONT_NO_LOG}`);
        return undefined;
      }
    };
    // Reads the log between two marks in the background; the output is printed with step 7d.
    const readLogRange = async (p: StorefrontPhase, markFile: string, untilFile: string) => {
      const output = `search-log-acs-${p}.json`;
      try {
        const result = await this.operations.readSearchLogSinceMark(
          this.instance.webdav,
          readJson(markFile) as ServerLogMark,
          logHost!,
          {
            maxBytes: DEFAULT_SEARCH_LOG_MAX_MB * 2 ** 20,
            maxSeconds: DEFAULT_SEARCH_LOG_MAX_SECONDS,
            until: readJson(untilFile) as ServerLogMark,
          },
        );
        const {nextMark: _nextMark, ...log} = result;
        fs.writeFileSync(output, JSON.stringify(log, null, 2));
        return {
          text: searchLogReport(log, {mode: 'read', maxMb: DEFAULT_SEARCH_LOG_MAX_MB}).join('\n').trim(),
          log,
        };
      } catch (error) {
        fs.rmSync(output, {force: true});
        return {text: `Error: ${(error as Error).message}`.trim(), log: undefined};
      }
    };

    // Steps 7d and 7e: the engine behind each storefront search, then the API with the storefront's
    // own ACS parameters. Returns the groups of searches sent with the same parameters.
    let logAvailability: StorefrontLogAvailability[] | undefined;
    const readLog = async (
      p: StorefrontPhase,
      read: undefined | {log: unknown; text: string},
    ): Promise<StorefrontMatchedGroup[] | undefined> => {
      step('7d', `[ACS ${p}] Server log: the engine behind each storefront search`);
      if (read?.text) out(`  ${read.text.replaceAll('\n', '\n  ')}`);
      if (!read?.log) fs.rmSync(`search-log-acs-${p}.json`, {force: true});
      const summary = storefrontLogSteps('.', p, {limit, loggedQueries: logQueries(p), queries});
      for (const line of summary.lines) out(line);
      if (summary.summaries.length === 0) return undefined;
      if (p === 'on' && summary.availability) logAvailability = summary.availability;
      if (p !== 'on' || opt['no-matched-api'] || opt['skip-api'] || storefrontOnly) return undefined;

      step('7e', "[ACS on] Shopper Search API with the storefront's ACS parameters");
      const {lines} = await captureStorefrontMatched('.', summary.groups, apiCapture());
      for (const line of lines) out(line);
      return summary.groups.length > 0 ? summary.groups : undefined;
    };

    // --- One phase ---------------------------------------------------------------------------------
    // eslint-disable-next-line complexity -- one phase is the script's runPhase, step by step
    const runPhase = async (p: StorefrontPhase): Promise<number> => {
      const tag = `[ACS ${p}]`;
      step(3, `${tag} Check that Agentic Commerce Search is ${p === 'on' ? 'serving' : 'not serving'}`);
      // Storefront only, both phases: the switch to off was just confirmed at step 3a.
      if (storefrontOnly && both && p === 'off') out('Confirmed at step 3a.');
      else await checkState(p);

      step(4, `${tag} Probe the search page with "${probeQuery}"`);
      let {probe, probeFile} = await probePage(p);
      if (probe.hits.length === 0 && !opt.force)
        fail(
          'No product tiles were read. Open the screenshot: if it shows products, the tile markup differs from SFRA;\n' +
            `see the selector options of ${bin} search storefront capture (--help). --force continues anyway.`,
        );
      if (!probe.refinements?.length) out('WARN: no filters read; the filters table stays empty for the storefront.');
      if (p === 'off') {
        const deadline = Date.now() + waitMs;
        let stale = staleSorts(probe);
        while (stale.length > 0 && !opt.force) {
          const msg =
            `The storefront sort menu still lists the ACS options (${stale.join(', ')}), so the page is probably cached.\n` +
            'Clear the page cache for the site (Business Manager > Administration > Sites > Manage Sites > <site> > Cache)\n' +
            'or wait for it to expire';
          if (!both || Date.now() + POLL_MS > deadline) fail(`${msg}, then run again. --force continues anyway.`);
          out(`WARN: ${msg}. Probing again in 30 seconds.`);
          await this.operations.sleep(POLL_MS);
          ({probe, probeFile} = await probePage(p));
          stale = staleSorts(probe);
        }
      }

      // Debug logging in Business Manager runs for a limited time (often 10 minutes), so it is turned
      // on right before the searches the log is read for. The sorted pages come after, without the log.
      if (logIn(p)) {
        out(
          `\n${tag} Turn debug logging on in Business Manager now, if it is not on. It is needed for the next\n` +
            '  few minutes only, while the storefront searches run (step 5).',
        );
        if (interactive) await pause('  Press Enter when debug logging is on. ');
      }
      step(5, `${tag} Capture the storefront`);
      const label = `Storefront · ACS ${p}`;
      const shots = `shots-acs-${p}`;
      if (!opt['no-screenshots']) {
        fs.rmSync(shots, {recursive: true, force: true});
        fs.mkdirSync(shots);
      }
      const lean = opt['all-requests'] ? [] : ['--skip-third-party'];
      const written = [`storefront-acs-${p}.json`];
      const withApi = p === 'on' && !opt['skip-api'] && !storefrontOnly;
      // The sorts. ACS on: every option of the storefront sort menu, on the conversational searches.
      // ACS off: the native price low to high sort, on the category searches.
      const sortQs = p === 'on' ? acsSortQueries : nativeSortQueries;
      const plan = planStorefrontSorts(p, readJson(probeFile), sortQs);
      if (plan.warning) out(`WARN: ${plan.warning}`);
      const sorts: StorefrontPlannedSort[] = plan.sorts;
      if (withApi)
        out(`${tag} The Shopper Search API is captured at the same time (step 6); its summary follows the storefront.`);
      const mark = logIn(p) ? await markLog(p) : undefined;
      // A log from an earlier run would not match these searches.
      if (!mark) fs.rmSync(`search-log-acs-${p}.json`, {force: true});
      // First pass: every query once as a full page (default order, screenshot, filters). With the
      // server log, the logged searches load first, between the two marks, and the others after.
      const logged = mark ? logQueries(p) : queries;
      const rest = queries.filter((q) => !logged.includes(q));
      const pass = (list: string[], suffix?: string) => {
        const file = suffix ? `storefront-queries-${suffix}.txt` : opt['queries-file'];
        if (suffix) fs.writeFileSync(file, `${list.join('\n')}\n`);
        const name = `storefront-acs-${p}${suffix ? `-${suffix}` : ''}`;
        return capture([
          '--queries-file',
          file,
          '--label',
          label,
          ...lean,
          ...(opt['no-screenshots'] ? [] : ['--screenshots', shots]),
          '--network-log',
          `${name}-network.json`,
          '--output',
          `${name}.json`,
        ]);
      };
      if (mark && rest.length > 0)
        out(
          `${tag} Searches loaded while debug logging is on (${logged.length} of ${queries.length}, so the log stays small):\n` +
            pickedLog[p]!.map((x) => `    ${x.query}  (${x.why})`).join('\n'),
        );
      const storefront = pass(logged, rest.length > 0 ? 'logged' : undefined);

      // The API: ACS and native at the same time. With the server log, the API starts after the end
      // mark, so its requests stay out of the part of the log that is read.
      const apiLog: string[] = [];
      const startApi = async () => {
        if (!withApi) return;
        const api = apiCapture();
        await Promise.all(
          (['semantic', 'lexical'] as const).map(async (mode) => {
            const baseFile = `scapi-${mode}-${limit}.json`;
            const r = await runStorefrontApiCapture(
              api,
              {
                queries,
                searchMode: mode,
                label: mode === 'semantic' ? 'SCAPI · ACS' : 'SCAPI · Native',
                limit: Number(limit),
              },
              baseFile,
            );
            apiLog.push(`  ${baseFile.padEnd(40)} ${r.outcome}`);
            written.push(baseFile);
            // ACS: the storefront's sort options that SCAPI · ACS offers too, by ID, else by label.
            // The sort captures run after the server log is read (step 6b).
            if (mode === 'semantic')
              for (const w of matchStorefrontApiSorts(sorts, readJson(baseFile))) apiLog.push(`  WARN: ${w}`);
          }),
        );
      };
      let api: Promise<void> | undefined = mark ? undefined : startApi();
      await storefront;
      // The server log: one read per phase, of exactly what was written while the logged searches
      // ran (from the mark before them to the end mark right after).
      let logRead: Promise<{log: unknown; text: string}> | undefined;
      if (mark) {
        const until = await markLog(p, 'end');
        out(
          `\n${tag} The logged searches are done: debug logging is not needed any more for this phase.` +
            (p === 'on' && both
              ? logIn('off')
                ? ' Turn it on again when asked before the ACS off searches.'
                : ' It is not needed with ACS off; turn it off now, so the other searches load faster.'
              : ''),
        );
        api = startApi();
        // The other searches first, then the read: reading the log over WebDAV loads the instance, and
        // pages loaded during the read can time out on a slow instance.
        if (rest.length > 0) {
          out(`${tag} The other ${rest.length} searches:`);
          await pass(rest, 'rest');
          mergeStorefrontCaptures('.', p, queries);
        }
        if (until) out(`${tag} Reading the server log (the part written while the logged searches ran)...`);
        logRead = until ? readLogRange(p, mark, until) : undefined;
      }
      const [, log] = await Promise.all([api, logRead]);
      if (withApi) {
        step(6, `${tag} Shopper Search API with ACS (semantic) and native (lexical) search`);
        for (const line of apiLog) out(line);
        // A page that never calls SCAPI (SFRA, SiteGenesis) is built on the server: say what the
        // SCAPI columns then mean.
        const net = readJson(`storefront-acs-${p}-network.json`)?.summary;
        if (net && !net.scapiRequests)
          out(
            '  NOTE: the storefront pages made no SCAPI requests, so the page is built on the server (for example\n' +
              '  SFRA). The SCAPI columns show SCAPI on its own, not what the page asked for; compare them with the\n' +
              '  page only if SCAPI matters for another channel. --storefront-only leaves SCAPI out next time.',
          );
      }

      // The server log read above (7d, 7e), then the availability rule.
      let matched = mark ? await readLog(p, log) : undefined;
      // Without the log: the parameters the storefront pages show they applied (7a), for SCAPI on the
      // same engine as the phase (ACS on: semantic, ACS off: native).
      if (!matched && !opt['no-matched-api'] && !opt['skip-api'] && !storefrontOnly) {
        const mode = p === 'on' ? 'semantic' : 'lexical';
        step('7e', `${tag} Shopper Search API (${mode}) with the parameters the storefront pages applied`);
        const groups = storefrontPageGroups('.', p, {limit, queries});
        const {lines} = await captureStorefrontMatched('.', groups, apiCapture(), mode);
        for (const line of lines) out(line);
        if (p === 'on' && groups.length > 0) matched = groups;
      }
      if (withApi && !opt['no-availability-check']) {
        step('7f', "[ACS on] Orderable only: the storefront's availability rule");
        const {lines} = await checkStorefrontAvailability('.', {
          capture: apiCapture(),
          fromLog: logAvailability,
          limit,
        });
        for (const line of lines) out(line);
      }
      if (withApi && sorts.some((s) => s.scapiId)) {
        step('6b', `${tag} Shopper Search API · ACS sort orders`);
        const sortFileQueries = fs.readFileSync(storefrontSortQueriesFile(p), 'utf8').split('\n').filter(Boolean);
        const r = await captureStorefrontApiSorts('.', {
          capture: apiCapture(),
          limit,
          sets: storefrontSortSets(sortFileQueries, matched),
          sorts,
        });
        for (const line of r.lines) out(line);
        written.push(...r.written);
      }

      // Second pass: the sort orders, for the sort searches, as the HTML only.
      if (sorts.length > 0) {
        step('5b', `${tag} Capture the storefront sort orders`);
        await capture([
          '--queries-file',
          opt['queries-file'],
          '--label',
          label,
          '--base-capture',
          `storefront-acs-${p}.json`,
          '--sorts',
          sorts.map((s) => `${s.name}=${s.id}`).join(','),
          '--sort-queries-file',
          storefrontSortQueriesFile(p),
          '--output',
          `storefront-acs-${p}.json`,
        ]);
        for (const s of sorts) written.push(`storefront-acs-${p}-${s.name}.json`);
      }
      saveStorefrontSortPlan('.', p, sortQs, sorts);

      step(7, `${tag} Failed searches per file`);
      const {failures, lines} = storefrontFailedSearches('.', written);
      for (const line of lines) out(line);
      step('7a', `${tag} Search parameters the storefront applied`);
      for (const line of storefrontAppliedParams('.', p, storefrontOnly)) out(line);
      step('7b', `${tag} Searches served as a category or redirected`);
      for (const line of storefrontCategorySearches('.', p, storefrontOnly)) out(line);
      if (withApi) {
        step('7c', 'Filters and query changes the Shopper Search API applied on its own');
        for (const line of storefrontApiApplied('.', limit)) out(line);
      }
      return failures;
    };

    const buildReport = async () => {
      step(8, 'Build the report');
      const built = await runStep('search:storefront:report', [
        '--dir',
        '.',
        '--output',
        opt.report,
        `--api-suffix=-${limit}`,
        '--sample-queries-file',
        sampleFile,
        ...(storefrontOnly ? ['--no-api'] : []),
      ]);
      if (!built) fail('The report was not built; see the message above.');
    };

    // --- Run ---------------------------------------------------------------------------------------
    const recheck = storefrontOnly
      ? `${BM_PATH.split('\n')[0]} (Enable Agentic Commerce Search)`
      : `${bin} search status --query "${statusQueries[0] ?? '<multi-word query>'}"`;
    if (!both) {
      const failures = await runPhase(phase);
      await buildReport();
      out(
        phase === 'on'
          ? `\nPhase 1 done${retry(failures)}. Next: turn Agentic Commerce Search off in\n${BM_PATH},\n` +
              'save, then run this command again with --phase off. Remember to turn it back on afterwards.'
          : storefrontOnly
            ? `\nPhase 2 done${retry(failures)}. Turn Agentic Commerce Search back on: ${recheck}.`
            : `\nPhase 2 done${retry(failures)}. Turn Agentic Commerce Search back on in Business Manager, then check with:\n  ${recheck}`,
      );
      out(`Report: ${opt.report}`);
      return;
    }
    const onFailures = await runPhase('on');
    await buildReport();
    const minutes = Math.round(waitMs / 60_000);
    out(
      `\n==================================================================================\n` +
        `Phase 1 (ACS on) is captured${retry(onFailures)}. Now turn Agentic Commerce Search OFF for ${siteName}:\n` +
        `  ${BM_PATH.replaceAll('\n', '\n  ')}\n` +
        '  switch Enable Agentic Commerce Search off and save.\n' +
        (storefrontOnly
          ? interactive
            ? 'This command waits for you to press Enter here once it is saved, then continues with phase 2.\n'
            : `This command probes the search page every 30 seconds and continues with phase 2 when the sort menu\n` +
              `no longer lists the ACS options (it gives up after ${minutes} minutes). `
          : `This command checks ${bin} search status every 30 seconds and continues with phase 2 when ACS reports\n` +
            `not serving (it gives up after ${minutes} minutes; --wait-minutes changes that). `) +
        `It does not change\n` +
        'Business Manager itself. Ctrl-C stops; the phase 1 captures and report are kept.\n' +
        '==================================================================================',
    );
    step(
      '3a',
      storefrontOnly
        ? 'Wait for Agentic Commerce Search to be switched off'
        : 'Wait for Agentic Commerce Search to report not serving',
    );
    if (!(await waitForState('not-serving')) && !opt.force)
      fail(
        `${storefrontOnly ? 'The sort menu still lists the ACS options' : 'ACS still serves the site'} after the ${minutes}-minute wait. Phase 1 is kept; once ACS is off, run the\n` +
          'same command with --phase off for phase 2.',
      );
    const offFailures = await runPhase('off');
    await buildReport();
    out(
      `\n==================================================================================\n` +
        `Both phases are captured${retry(onFailures + offFailures)}. Report: ${opt.report}\n` +
        `Now turn Agentic Commerce Search back ON for ${siteName} in Business Manager (same place).\n` +
        (storefrontOnly
          ? interactive
            ? 'Press Enter here once it is saved; Ctrl-C stops (the report is written).\n'
            : 'This command cannot check it without SCAPI; check it in Business Manager.\n'
          : `This command waits up to ${minutes} minutes for status to report serving; Ctrl-C stops (the report is written).\n`) +
        '==================================================================================',
    );
    step(
      9,
      storefrontOnly ? 'Agentic Commerce Search back on' : 'Wait for Agentic Commerce Search to report serving again',
    );
    if (await waitForState('serving'))
      out(
        storefrontOnly ? 'Agentic Commerce Search is switched back on.' : 'Agentic Commerce Search is serving again.',
      );
    else if (storefrontOnly) out(`Remember to switch ACS back on: ${recheck}.`);
    else out(`ACS is not serving yet. Once you have turned it on, check with:\n  ${recheck}`);
    out(`Report: ${opt.report}`);
    prompt.close();
  }
}
