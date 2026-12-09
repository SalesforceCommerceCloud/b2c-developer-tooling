#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Runs the storefront test in one command: checks the inputs and the storefront login first,
// checks with `b2c search status` that Agentic Commerce Search is in the expected state, probes
// the page, captures the storefront (default order, relevance, both price sorts), captures the
// Shopper Search API with ACS and native search (phase "on"), and builds the report.
//
// By default (--phase both) it runs phase "on", then asks the user to switch ACS off in Business
// Manager and checks status every 30 seconds until ACS is not serving, runs phase "off", builds
// one report, and waits for ACS to be switched back on. It never changes Business Manager.
//
// Storefront Basic auth comes from SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD. When they
// are not set and the command runs in a terminal, it asks for them before anything else, with
// the password hidden. They are passed to the capture in the environment only, never written.
//
// Usage:
//   node run-storefront-test.mjs --config storefront-test.json             (both phases)
//   node run-storefront-test.mjs --base-url https://www.example.com [--queries-file queries.txt]
//   node run-storefront-test.mjs --phase on|off --config storefront-test.json  (one phase)

import {spawn, spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {parseArgs} from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const OPTIONS = {
  phase: {type: 'string'},
  config: {type: 'string'},
  'base-url': {type: 'string'},
  'queries-file': {type: 'string'},
  query: {type: 'string', multiple: true},
  'sample-query': {type: 'string', multiple: true},
  'sort-query': {type: 'string', multiple: true},
  'search-path': {type: 'string'},
  'query-param': {type: 'string'},
  'sort-param': {type: 'string'},
  'size-param': {type: 'string'},
  limit: {type: 'string'},
  concurrency: {type: 'string'},
  'probe-query': {type: 'string'},
  'tenant-id': {type: 'string'},
  'short-code': {type: 'string'},
  'site-id': {type: 'string'},
  'slas-client-id': {type: 'string'},
  'slas-client-type': {type: 'string'},
  'redirect-uri': {type: 'string'},
  locale: {type: 'string'},
  currency: {type: 'string'},
  'status-query': {type: 'string', multiple: true},
  'wait-minutes': {type: 'string'},
  report: {type: 'string'},
  b2c: {type: 'string'},
  headed: {type: 'boolean'},
  'no-screenshots': {type: 'boolean'},
  'skip-api': {type: 'boolean'},
  'storefront-only': {type: 'boolean'},
  force: {type: 'boolean'},
  yes: {type: 'boolean', short: 'y'},
  help: {type: 'boolean', short: 'h'},
};

const HELP = `Run the storefront search test with ACS on and ACS off, and build the report.

Required:
  --base-url <url>         Storefront origin, for example https://www.example.com

Phases:
  --phase both             Default. ACS on (storefront and API captures), then waits while you
                           switch ACS off in Business Manager (b2c search status every 30 seconds),
                           ACS off (storefront captures), one report, then waits for ACS to be on
  --phase on               Only ACS on: Agentic Commerce Search is on
  --phase off              Only ACS off: ACS was switched off in Business Manager
  --wait-minutes <n>       How long each wait for the ACS switch lasts (default 30)

Shopper Search API (b2c search status and capture), from these options, SFCC_* variables,
or dw.json in the working folder; asked for when missing and written to dw.json if it has none:
  --tenant-id <id>         Tenant ID, for example abcd_prd (SFCC_TENANT_ID, dw.json tenantId)
  --short-code <code>      SCAPI short code (SFCC_SHORTCODE, shortCode)
  --site-id <id>           Site ID (SFCC_SITE_ID, siteId)
  --slas-client-id <id>    SLAS client ID with sfcc.shopper-product-search (SFCC_SLAS_CLIENT_ID,
                           slasClientId)
  --slas-client-type <t>   private (needs SFCC_SLAS_CLIENT_SECRET; asked for, hidden, when unset)
                           or public (token through PKCE)
  --redirect-uri <uri>     Public clients: redirect URI registered on the client
  --locale, --currency     Locale and currency, if not the site defaults

Optional:
  --config <file>          JSON file with any of these options, for example
                           {"base-url": "https://www.example.com", "search-path": "/search"}
Search queries (the test cases), one of:
  --query <text>           A query to test (repeatable); in --config: "queries": ["...", "..."]
  --queries-file <file>    One query per line, # starts a comment (default queries.txt)
  When neither is given and queries.txt does not exist, the command asks for the queries in the
  terminal and writes them to queries.txt. Inline queries are written to storefront-queries.txt.

  --search-path <path>     Search page path (default /search; SFRA with a site path:
                           /s/<SiteID>/search)
  --query-param, --sort-param, --size-param   URL parameters (default q, srule, sz)
  --limit <n>              Products per search, storefront and API (default 24)
  --concurrency <n>        Storefront queries searched at the same time (default 4)
  --probe-query <text>     Query used to probe the page (default: the first query)
  --sample-query <text>    The sample searches: the sorts (storefront and API) run only for
                           these queries, and the report compares filters, variants, and prices
                           for them only (repeatable; in --config: "sample-queries": ["..."]);
                           results and totals still cover every query (default: all queries).
                           --sort-query and "sort-queries" are older names for the same thing
  --status-query <text>    Multi-word query for b2c search status (repeatable; default: the
                           first two multi-word queries)
  --report <file>          Report file (default storefront-acs-report.html)
  --b2c <command>          How to run the b2c CLI (default b2c, else npx @salesforce/b2c-cli)
  --headed                 Show the browser while it searches
  --no-screenshots         Skip the screenshot per query
  --skip-api               Phase on: do not capture the Shopper Search API
  --storefront-only        Test the storefront only, ACS on and off, without the Shopper Search API:
                           no API captures and no b2c search status; you confirm each ACS switch
                           (Enter), and the sort menu shows that the page changed
  --force                  Continue when a check does not match the phase (no waiting)
  -y, --yes                Do not ask for confirmation

Environment:
  SFCC_STOREFRONT_USER, SFCC_STOREFRONT_PASSWORD   Storefront login; asked for when unset
  SFCC_SLAS_CLIENT_SECRET                          Private SLAS client secret; asked for when unset
  Secrets are never read from --config or dw.json and never written.`;

const {values: cli} = parseArgs({options: OPTIONS});
if (cli.help) {
  console.log(HELP);
  process.exit(0);
}
const fromFile = cli.config ? JSON.parse(readFileSync(cli.config, 'utf8')) : {};
for (const k of Object.keys(fromFile)) {
  if (/secret|password/i.test(k))
    fail(`${cli.config}: remove "${k}"; secrets go in the environment or are asked for`, 2);
  if (k === 'queries' || k === 'sample-queries' || k === 'sort-queries') {
    if (!Array.isArray(fromFile[k])) fail(`${cli.config}: "${k}" is a list of strings`, 2);
    continue;
  }
  if (!OPTIONS[k] || k === 'config' || k === 'query' || k === 'sample-query' || k === 'sort-query')
    fail(`${cli.config}: unknown option "${k}"`, 2);
}
const inlineQueries = cli.query ?? fromFile.queries;
if (inlineQueries && (cli['queries-file'] || fromFile['queries-file']))
  fail('Give the queries inline (--query / "queries") or in --queries-file, not both.', 2);
const opt = {
  'queries-file': inlineQueries ? 'storefront-queries.txt' : 'queries.txt',
  limit: '24',
  report: 'storefront-acs-report.html',
  ...fromFile,
  ...Object.fromEntries(Object.entries(cli).filter(([, v]) => v !== undefined)),
};

function fail(message, code = 1) {
  console.error(`\nERROR: ${message}`);
  process.exit(code);
}
const step = (n, text) => console.log(`\n== ${n}. ${text}`);

opt.phase ??= 'both';
if (!['both', 'on', 'off'].includes(opt.phase)) fail('--phase is both (default), on, or off.\n\n' + HELP, 2);
if (!opt['base-url']) fail('--base-url is required.\n\n' + HELP, 2);
let baseUrl;
try {
  baseUrl = new URL(opt['base-url']).origin;
} catch {
  fail(`--base-url is not a URL: ${opt['base-url']}`, 2);
}
// One reader for the whole run, so lines pasted at once (a list of queries) are queued, not lost.
let reader;
let readerClosed = false;
let muted = false;
let waiting = null;
const pendingLines = [];
function ask(question, {hidden = false} = {}) {
  if (!reader) {
    reader = createInterface({input: process.stdin, output: process.stdout, terminal: true});
    const write = reader._writeToOutput.bind(reader);
    // Hidden answers: show the question, not the typed characters.
    reader._writeToOutput = (text) => {
      if (!muted) write(text);
    };
    reader.on('line', (line) => {
      if (waiting) {
        const w = waiting;
        waiting = null;
        w(line);
      } else pendingLines.push(line);
    });
    const self = reader;
    reader.on('close', () => {
      // Closed by closeAsk (between questions) is not the end of the input.
      if (self.closedOnPurpose) return;
      readerClosed = true;
      if (waiting) waiting('');
    });
  }
  return new Promise((resolve) => {
    const done = (line) => {
      muted = false;
      if (hidden) process.stdout.write('\n');
      resolve(line);
    };
    reader.setPrompt(question);
    reader.prompt();
    muted = hidden;
    // An empty line typed before this question (a pasted answer ending in a line break, or Enter
    // pressed twice) is not an answer to it.
    while (pendingLines.length && !pendingLines[0].trim()) pendingLines.shift();
    if (pendingLines.length) done(pendingLines.shift());
    else if (readerClosed) done('');
    else waiting = done;
  });
}
const closeAsk = () => {
  if (reader) reader.closedOnPurpose = true;
  reader?.close();
  reader = undefined;
};

const interactive = process.stdin.isTTY && process.stdout.isTTY;

// The queries are the test cases: inline, from the file, or typed in now.
const cleanQueries = (lines) =>
  lines.map((l) => String(l).trim()).filter((l, i, all) => l && !l.startsWith('#') && all.indexOf(l) === i);
let queries;
let querySource;
if (inlineQueries) {
  queries = cleanQueries(inlineQueries);
  querySource = 'given inline';
} else if (existsSync(opt['queries-file'])) {
  queries = cleanQueries(readFileSync(opt['queries-file'], 'utf8').split(/\r?\n/));
  querySource = `from ${opt['queries-file']}`;
} else if (interactive) {
  console.log(
    `\n${opt['queries-file']} does not exist. Type the search queries to test on the storefront, one per line.\n` +
      'Mix single words, multi-word and descriptive queries, misspellings, and product names. Empty line to finish.',
  );
  queries = [];
  for (;;) {
    const q = (await ask(`  ${queries.length + 1}. `)).trim();
    if (!q) break;
    queries.push(q);
  }
  queries = cleanQueries(queries);
  querySource = 'typed in';
} else {
  fail(
    `${opt['queries-file']} not found. Give the search queries to test with --query (repeatable), "queries" in\n` +
      '--config, or --queries-file, or run this in a terminal to type them in.',
    2,
  );
}
if (!queries.length) fail('No search queries to test.', 2);
if (querySource !== `from ${opt['queries-file']}`) {
  writeFileSync(opt['queries-file'], `${queries.join('\n')}\n`);
  querySource += `, saved to ${opt['queries-file']}`;
}
const phase = opt.phase;
const both = phase === 'both';
const limit = String(Number.parseInt(opt.limit, 10) || 24);
const probeQuery = opt['probe-query'] ?? queries[0];
// The sample searches: the sorts run for these queries only, and the report compares filters,
// variants, and prices for them only.
const sortQueries = (() => {
  const given = cli['sample-query'] ?? cli['sort-query'] ?? fromFile['sample-queries'] ?? fromFile['sort-queries'];
  if (!given) return undefined;
  const list = cleanQueries(given);
  const unknown = list.filter((q) => !queries.some((x) => x.toLowerCase() === q.toLowerCase()));
  if (unknown.length) fail(`Sample queries not in the query list: ${unknown.join(', ')}`, 2);
  return list;
})();
const sortQueriesFile = 'storefront-sort-queries.txt';
if (sortQueries) writeFileSync(sortQueriesFile, `${sortQueries.join('\n')}\n`);
const statusQueries = opt['status-query'] ?? queries.filter((q) => q.split(/\s+/).length > 1).slice(0, 2);

// --- Questions in the terminal, before any request ---------------------------------

// The environment of the commands this runs. It also holds the logins typed at the prompts below, so
// it is never printed; the non-secret site settings are read from process.env.
const env = {...process.env};
step(1, 'Logins and site settings');
console.log('-- Storefront login');
if (env.SFCC_STOREFRONT_USER && env.SFCC_STOREFRONT_PASSWORD) {
  console.log('SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD are set.');
} else if (env.SFCC_STOREFRONT_USER || env.SFCC_STOREFRONT_PASSWORD) {
  fail('Set both SFCC_STOREFRONT_USER and SFCC_STOREFRONT_PASSWORD, or neither.', 2);
} else if (interactive) {
  const prot = (await ask(`Is ${baseUrl} password protected (a browser login prompt)? [y/N] `)).trim();
  if (/^y/i.test(prot)) {
    env.SFCC_STOREFRONT_USER = (await ask('Storefront username: ')).trim();
    env.SFCC_STOREFRONT_PASSWORD = await ask('Storefront password (hidden): ', {hidden: true});
    if (!env.SFCC_STOREFRONT_USER || !env.SFCC_STOREFRONT_PASSWORD) fail('Username and password are both needed.', 2);
    console.log('Login kept in memory for this run only.');
  } else {
    console.log('No storefront login.');
  }
} else {
  console.log(
    'No storefront login set. If the storefront is password protected, set SFCC_STOREFRONT_USER and\n' +
      'SFCC_STOREFRONT_PASSWORD in the same command, or run this in a terminal to be asked for them.',
  );
}

// The Shopper Search API settings `b2c search` needs: option > SFCC_* > dw.json > asked for.
// None of them set means a storefront-only run: in a terminal the command asks first, since
// whether SCAPI is worth comparing depends on how the storefront is built.
console.log('-- Shopper Search API (SCAPI), optional');
const dwFile = 'dw.json';
const dw = existsSync(dwFile) ? JSON.parse(readFileSync(dwFile, 'utf8')) : undefined;
const API_SETTINGS = [
  {key: 'tenant-id', envName: 'SFCC_TENANT_ID', dwKey: 'tenantId', ask: 'Tenant ID (for example abcd_prd): '},
  {key: 'short-code', envName: 'SFCC_SHORTCODE', dwKey: 'shortCode', ask: 'SCAPI short code: '},
  {key: 'site-id', envName: 'SFCC_SITE_ID', dwKey: 'siteId', ask: 'Site ID: '},
  {key: 'slas-client-id', envName: 'SFCC_SLAS_CLIENT_ID', dwKey: 'slasClientId', ask: 'SLAS client ID: '},
];
const site = {};
for (const a of API_SETTINGS) site[a.key] = opt[a.key] ?? process.env[a.envName] ?? dw?.[a.dwKey];
const SCAPI_WHY =
  '   Whether comparing SCAPI makes sense depends on how the storefront is built:\n' +
  '   - PWA Kit and other headless storefronts call SCAPI from the browser, so SCAPI shows what the\n' +
  '     page asks for, and the SCAPI columns explain the page.\n' +
  '   - SFRA and SiteGenesis build the page on the server and do not call SCAPI. SCAPI is then a\n' +
  '     separate channel (apps, headless clients); comparing it says little about the page shoppers see.\n' +
  '   Not sure? Open the search page with the browser developer tools: requests to\n' +
  '   .../shopper-search/... mean the page calls SCAPI.';
let storefrontOnly = Boolean(opt['storefront-only']);
if (!storefrontOnly && !API_SETTINGS.some((a) => site[a.key])) {
  if (interactive) {
    console.log(`   No SCAPI settings are set.\n${SCAPI_WHY}`);
    storefrontOnly = !/^y/i.test(
      (await ask('   Compare with SCAPI too (needs tenant, short code, site, SLAS client)? [y/N] ')).trim(),
    );
  } else storefrontOnly = true;
}
if (storefrontOnly) {
  console.log(
    '   Storefront only: ACS on and off on the search page; no SCAPI captures and no b2c search status.\n' +
      '   You confirm each ACS switch in Business Manager here, and the sort menu shows the page changed.',
  );
} else {
  console.log(SCAPI_WHY);
  for (const a of API_SETTINGS) if (!site[a.key] && interactive) site[a.key] = (await ask(a.ask)).trim();
}
if (both && !storefrontOnly && !statusQueries.length)
  fail('Both phases need a multi-word query to watch the ACS switch: add one, or pass --status-query.', 2);
const missingSite = storefrontOnly ? [] : API_SETTINGS.filter((a) => !site[a.key]);
if (missingSite.length)
  fail(
    `Missing ${missingSite.map((a) => `--${a.key}`).join(', ')}. Put them in --config, dw.json, or SFCC_* variables,\n` +
      'or run this in a terminal to be asked for them.',
    2,
  );
if (storefrontOnly) {
  // Nothing to write or check: no b2c search command runs.
} else if (!dw) {
  writeFileSync(
    dwFile,
    `${JSON.stringify(Object.fromEntries(API_SETTINGS.map((a) => [a.dwKey, site[a.key]])), null, 2)}\n`,
  );
  console.log(`Wrote ${dwFile} with the site settings (no secrets).`);
} else {
  const differs = API_SETTINGS.filter((a) => dw[a.dwKey] && dw[a.dwKey] !== site[a.key]);
  if (differs.length)
    console.log(`WARN: using ${differs.map((a) => `--${a.key} ${site[a.key]}`).join(', ')} instead of ${dwFile}.`);
}
let clientType = storefrontOnly ? 'none' : opt['slas-client-type']?.toLowerCase();
if (clientType && clientType !== 'public' && clientType !== 'private' && clientType !== 'none')
  fail('--slas-client-type is private or public.', 2);
if (!clientType) clientType = env.SFCC_SLAS_CLIENT_SECRET ? 'private' : undefined;
if (!clientType && interactive)
  clientType = /^n/i.test((await ask('Is the SLAS client private (it has a client secret)? [Y/n] ')).trim())
    ? 'public'
    : 'private';
if (!clientType) fail('Set SFCC_SLAS_CLIENT_SECRET for a private SLAS client, or pass --slas-client-type public.', 2);
if (clientType === 'private' && !env.SFCC_SLAS_CLIENT_SECRET) {
  if (!interactive) fail('The SLAS client is private: set SFCC_SLAS_CLIENT_SECRET in the same command.', 2);
  env.SFCC_SLAS_CLIENT_SECRET = await ask('SLAS client secret (hidden): ', {hidden: true});
  if (!env.SFCC_SLAS_CLIENT_SECRET) fail('The SLAS client secret is needed for a private client.', 2);
  console.log('Secret kept in memory for this run only.');
}
if (clientType !== 'private') delete env.SFCC_SLAS_CLIENT_SECRET;
const siteName = site['site-id'] ?? 'the site';
// Passed as flags so a dw.json or instance config elsewhere cannot point at another site.
const siteFlags = [
  ...API_SETTINGS.flatMap((a) => [`--${a.key}`, site[a.key]]),
  ...['redirect-uri', 'locale', 'currency'].flatMap((k) => (opt[k] ? [`--${k}`, opt[k]] : [])),
];

// --- Tools ---------------------------------------------------------------------------

const req = createRequire(join(process.cwd(), 'package.json'));
try {
  req.resolve('playwright');
} catch {
  fail(
    'Playwright is not installed in this folder. Run:\n' +
      '  npm init -y >/dev/null && npm install playwright && npx playwright install chromium',
    2,
  );
}
const b2c = (() => {
  if (opt.b2c) return opt.b2c.split(/\s+/);
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['b2c'], {encoding: 'utf8'});
  return which.status === 0 ? ['b2c'] : ['npx', '@salesforce/b2c-cli'];
})();

function run(cmd, args, {capture = false} = {}) {
  const r = spawnSync(cmd, args, {
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    shell: process.platform === 'win32',
  });
  return r;
}
const runB2c = (args, o) => run(b2c[0], [...b2c.slice(1), ...args], o);
// Runs a command without blocking, so the storefront and the API are captured at the same time.
// With output: true its output is shown as it comes; otherwise it is kept and returned.
function runAsync(cmd, args, {output = false} = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      env,
      stdio: output ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });
    let text = '';
    child.stdout?.on('data', (d) => (text += d));
    child.stderr?.on('data', (d) => (text += d));
    child.on('error', (error) => resolve({status: 1, text: String(error)}));
    child.on('close', (status) => resolve({status, text}));
  });
}
const b2cAsync = (args) => runAsync(b2c[0], [...b2c.slice(1), ...args]);
const captureArgs = (args) => [
  join(HERE, 'capture-storefront.mjs'),
  '--base-url',
  baseUrl,
  '--limit',
  limit,
  ...['search-path', 'query-param', 'sort-param', 'size-param', 'concurrency'].flatMap((k) =>
    opt[k] ? [`--${k}`, opt[k]] : [],
  ),
  ...(opt.headed ? ['--headed'] : []),
  ...args,
];
const capture = (args) => run(process.execPath, captureArgs(args));
const readJson = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined);

// Matches the ID or label of a sorting option: relevance, or price ascending / descending.
function sortId(file, d) {
  const c = readJson(file);
  if (!c) return undefined;
  const labels = {};
  const ids = [];
  for (const r of c.results ?? []) {
    Object.assign(labels, r.sortingOptionLabels ?? {});
    for (const id of r.sortingOptions ?? []) if (!ids.includes(id)) ids.push(id);
  }
  return ids.find((id) => {
    const t = `${id} ${labels[id] ?? ''}`.toLowerCase();
    if (d === 'relevance') return /relevan|best.?match/.test(t);
    return /price/.test(t) && (d === 'asc' ? /low.?to.?high|asc/ : /high.?to.?low|desc/).test(t);
  });
}
const SORTS = [
  {name: 'relevance', d: 'relevance'},
  {name: 'price-asc', d: 'asc'},
  {name: 'price-desc', d: 'desc'},
];

// --- Confirm ---------------------------------------------------------------------------

step(2, 'Inputs');
const rows = [
  [
    'Phase',
    both
      ? `ACS on, then ACS off (you switch it in Business Manager; ${storefrontOnly ? 'you confirm each switch here' : 'status is checked'})`
      : `ACS ${phase}`,
  ],
  ...(storefrontOnly ? [['SCAPI', 'not compared (storefront only)']] : []),
  ['Storefront', `${baseUrl}${opt['search-path'] ?? '/search'}`],
  ['Storefront login', env.SFCC_STOREFRONT_USER ? 'username and password set' : 'none'],
  ...(storefrontOnly
    ? []
    : [
        ['Tenant / short code', `${site['tenant-id']} / ${site['short-code']}`],
        ['Site', site['site-id']],
        ['SLAS client', `${site['slas-client-id']} (${clientType}${clientType === 'private' ? ', secret set' : ''})`],
      ]),
  ...(!storefrontOnly && (opt.locale || opt.currency)
    ? [['Locale / currency', `${opt.locale ?? 'site default'} / ${opt.currency ?? 'site default'}`]]
    : []),
  ['Queries', `${queries.length}, ${querySource}`],
  ['Products per search', limit],
  ['Probe query', probeQuery],
  [
    'Sample searches',
    sortQueries
      ? `${sortQueries.length} (sorts, filters, variants, prices): ${sortQueries.join(' | ')}`
      : 'all queries (sorts, filters, variants, prices)',
  ],
  ...(storefrontOnly ? [] : [['Status queries', statusQueries.join(' | ') || '(none: status check skipped)']]),
  ...(storefrontOnly
    ? []
    : [
        [
          'API captures',
          phase !== 'off' && !opt['skip-api']
            ? `ACS and native, default order for all queries and 3 sorts for ${sortQueries ? 'the sample' : 'all queries'} (with ACS on)`
            : 'none',
        ],
      ]),
  ['b2c CLI', b2c.join(' ')],
  ['Report', opt.report],
];
for (const [k, v] of rows) console.log(`  ${k.padEnd(20)} ${v}`);
console.log('  Search queries (test cases):');
queries.forEach((q, i) => console.log(`    ${String(i + 1).padStart(3)}. ${q}`));
if (interactive && !opt.yes) {
  const go = (await ask('Continue? [Y/n] ')).trim();
  if (/^n/i.test(go)) process.exit(0);
}
closeAsk();

// --- Check ACS state ---------------------------------------------------------------------

const POLL_MS = 30_000;
const waitMs = (Number.parseFloat(opt['wait-minutes']) || 30) * 60_000;
const clock = () => new Date().toTimeString().slice(0, 8);
const BM_PATH =
  'Business Manager > Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences\n' +
  '(some releases: Merchant Tools > Search > Search Preferences)';

function acsStatus() {
  const r = runB2c(['search', 'status', ...statusQueries.flatMap((q) => ['--query', q]), ...siteFlags, '--json'], {
    capture: true,
  });
  try {
    return JSON.parse(r.stdout);
  } catch {
    return {error: (r.stderr || r.stdout || 'no output').trim().slice(0, 800)};
  }
}

// One check: stops the run when ACS is not in the state the phase needs (unless --force).
async function checkState(phase) {
  if (storefrontOnly) {
    console.log(
      `Storefront only: b2c search status is not run. Check in Business Manager that Agentic Commerce Search\n` +
        `is ${phase === 'on' ? 'ON' : 'OFF'} for ${siteName}:\n${BM_PATH}`,
    );
    if (interactive && !opt.force) await ask(`Press Enter when ACS is ${phase} (Ctrl-C stops). `);
    return;
  }
  if (!statusQueries.length) {
    console.log('No multi-word query found; skipped. Pass --status-query "<two or more words>" to check.');
    return;
  }
  const s = acsStatus();
  if (s.error) fail(`b2c search status failed:\n${s.error}`);
  console.log(`Agentic Commerce Search: ${s.agenticCommerceSearch}; site default engine: ${s.siteDefault}`);
  for (const w of s.warnings ?? []) console.log(`WARN: ${w}`);
  if (s.agenticCommerceSearch !== (phase === 'on' ? 'serving' : 'not-serving') && !opt.force)
    fail(
      phase === 'on'
        ? `ACS is not serving this site, so the ACS-on captures would not show ACS. Turn it on in\n${BM_PATH},\n` +
            'wait for status to report serving, and run again. --force continues anyway.'
        : `ACS still serves this site. Switch Enable Agentic Commerce Search off in\n${BM_PATH},\n` +
            'save, wait a few minutes, and run again. --force continues anyway.',
    );
}

// Checks status every 30 seconds until ACS reaches the state, or the wait runs out. It never
// changes Business Manager; the user does.
async function waitForState(want) {
  if (storefrontOnly) {
    // No status to read: in a terminal the user confirms the switch. Otherwise, for ACS off,
    // the storefront sort menu is probed until the ACS sort options are gone.
    if (interactive) {
      await ask(`  Press Enter once ACS is switched ${want === 'serving' ? 'on' : 'off'} and saved (Ctrl-C stops). `);
      return true;
    }
    if (want === 'serving') return false;
    const deadline = Date.now() + waitMs;
    for (;;) {
      const {probe} = probePage('off');
      const stale = staleSorts(probe);
      console.log(
        `  ${clock()} sort menu: ${stale.length ? `still the ACS options (${stale.join(', ')})` : 'changed'}`,
      );
      if (!stale.length) return true;
      if (Date.now() + POLL_MS > deadline) return false;
      await sleep(POLL_MS);
    }
  }
  const deadline = Date.now() + waitMs;
  for (;;) {
    const s = acsStatus();
    if (s.error) console.log(`  ${clock()} b2c search status failed: ${s.error.split('\n')[0]}`);
    else {
      console.log(`  ${clock()} Agentic Commerce Search: ${s.agenticCommerceSearch}`);
      if (s.agenticCommerceSearch === want) {
        for (const w of s.warnings ?? []) console.log(`WARN: ${w}`);
        return true;
      }
    }
    if (Date.now() + POLL_MS > deadline) return false;
    await sleep(POLL_MS);
  }
}

// --- One phase -------------------------------------------------------------------------------

function probePage(phase) {
  const probeFile = `probe-acs-${phase}.json`;
  writeFileSync('probe.txt', `${probeQuery}\n`);
  capture(['--queries-file', 'probe.txt', '--screenshots', '.', '--output', probeFile]);
  const probe = readJson(probeFile)?.results?.[0];
  if (!probe) fail(`${probeFile} was not written.`);
  if (probe.status === 401)
    fail('The storefront asked for a login (HTTP 401). Check the username and password, then run again.');
  if (probe.error) fail(`The probe failed: ${probe.error}`);
  const labels = probe.sortingOptionLabels ?? {};
  console.log(`  results ${probe.total} · tiles read ${probe.hits.length} · filters ${probe.refinements?.length ?? 0}`);
  console.log(
    `  first tile: ${probe.hits[0] ? `${probe.hits[0].productId} ${probe.hits[0].productName ?? ''} ${probe.hits[0].price ?? ''}` : '-'}`,
  );
  console.log(
    `  sort options: ${(probe.sortingOptions ?? []).map((id) => `${id} (${labels[id] ?? ''})`).join(', ') || '-'}`,
  );
  console.log(`  screenshot: ${probe.screenshot ?? '-'}`);
  return {probe, probeFile};
}

// ACS sort IDs still on the page with ACS off: the page is probably cached.
function staleSorts(probe) {
  // The ACS sort IDs from the SCAPI capture, or else the ones the page offered with ACS on.
  const from =
    !storefrontOnly && existsSync(`scapi-semantic-${limit}.json`)
      ? `scapi-semantic-${limit}.json`
      : 'probe-acs-on.json';
  const acsIds = new Set(['relevance', 'asc', 'desc'].map((d) => sortId(from, d)).filter(Boolean));
  return (probe.sortingOptions ?? []).filter((id) => acsIds.has(id));
}

async function runPhase(phase) {
  const tag = `[ACS ${phase}]`;
  step(3, `${tag} Check that Agentic Commerce Search is ${phase === 'on' ? 'serving' : 'not serving'}`);
  // Storefront only, both phases: the switch to off was just confirmed at step 3a.
  if (!(storefrontOnly && both && phase === 'off')) await checkState(phase);
  else console.log('Confirmed at step 3a.');

  step(4, `${tag} Probe the search page with "${probeQuery}"`);
  let {probe, probeFile} = probePage(phase);
  if (!probe.hits.length && !opt.force)
    fail(
      'No product tiles were read. Open the screenshot: if it shows products, the tile markup differs from SFRA;\n' +
        'see the selector options of capture-storefront.mjs (--help). --force continues anyway.',
    );
  if (!probe.refinements?.length)
    console.log('WARN: no filters read; the filters table stays empty for the storefront.');
  if (phase === 'off') {
    const deadline = Date.now() + waitMs;
    let stale = staleSorts(probe);
    while (stale.length && !opt.force) {
      const msg =
        `The storefront sort menu still lists the ACS options (${stale.join(', ')}), so the page is probably cached.\n` +
        'Clear the page cache for the site (Business Manager > Administration > Sites > Manage Sites > <site> > Cache)\n' +
        'or wait for it to expire';
      if (!both || Date.now() + POLL_MS > deadline) fail(`${msg}, then run again. --force continues anyway.`);
      console.log(`WARN: ${msg}. Probing again in 30 seconds.`);
      await sleep(POLL_MS);
      ({probe, probeFile} = probePage(phase));
      stale = staleSorts(probe);
    }
  }

  step(5, `${tag} Capture the storefront`);
  const label = `Storefront · ACS ${phase}`;
  const shots = `shots-acs-${phase}`;
  const sfArgs = ['--queries-file', opt['queries-file'], '--label', label];
  if (!opt['no-screenshots']) {
    rmSync(shots, {recursive: true, force: true});
    mkdirSync(shots);
  }
  // One run: every query once as a full page (default order, screenshot), plus each sort order
  // as the HTML only, several queries at a time.
  const written = [`storefront-acs-${phase}.json`];
  const sorts = [];
  for (const s of SORTS) {
    const id = sortId(probeFile, s.d);
    if (!id) console.log(`WARN: the storefront offers no ${s.name} sort; skipped.`);
    else {
      sorts.push(`${s.name}=${id}`);
      written.push(`storefront-acs-${phase}-${s.name}.json`);
    }
  }
  const withApi = phase === 'on' && !opt['skip-api'] && !storefrontOnly;
  if (withApi)
    console.log(
      `${tag} The Shopper Search API is captured at the same time (step 6); its summary follows the storefront.`,
    );
  const storefront = runAsync(
    process.execPath,
    captureArgs([
      ...sfArgs,
      ...(opt['no-screenshots'] ? [] : ['--screenshots', shots]),
      ...(sorts.length ? ['--sorts', sorts.join(',')] : []),
      ...(sorts.length && sortQueries ? ['--sort-queries-file', sortQueriesFile] : []),
      '--network-log',
      `storefront-acs-${phase}-network.json`,
      '--output',
      `storefront-acs-${phase}.json`,
    ]),
    {output: true},
  );

  // The API: ACS and native at the same time; once each default order is in, its sort IDs are
  // known and its three sorts run at the same time.
  const apiLog = [];
  const api = !withApi
    ? Promise.resolve()
    : Promise.all(
        ['semantic', 'lexical'].map(async (mode) => {
          const baseFile = `scapi-${mode}-${limit}.json`;
          const args = ['search', 'capture', '--limit', limit, '--search-mode', mode, ...siteFlags];
          const one = async (extra, file) => {
            const r = await b2cAsync([...args, ...extra, '--output', file]);
            apiLog.push(
              `  ${file.padEnd(40)} ${r.status === 0 ? 'done' : `exit ${r.status}: ${r.text.trim().split('\n').pop()}`}`,
            );
            written.push(file);
          };
          await one(
            ['--queries-file', opt['queries-file'], '--label', mode === 'semantic' ? 'API · ACS' : 'API · Native'],
            baseFile,
          );
          await Promise.all(
            SORTS.map((s) => {
              const id = sortId(baseFile, s.d);
              if (!id) {
                apiLog.push(`  WARN: ${mode} search offers no ${s.name} sort; skipped.`);
                return undefined;
              }
              // Sorts run on the sample searches only, like the storefront sorts.
              const file = sortQueries ? sortQueriesFile : opt['queries-file'];
              return one(['--queries-file', file, '--sort', id], `scapi-${mode}-${limit}-${s.name}.json`);
            }),
          );
        }),
      );
  await Promise.all([storefront, api]);
  if (withApi) {
    step(6, `${tag} Shopper Search API with ACS (semantic) and native (lexical) search`);
    for (const line of apiLog) console.log(line);
    // A page that never calls SCAPI (SFRA, SiteGenesis) is built on the server: say what the
    // SCAPI columns then mean.
    const net = readJson(`storefront-acs-${phase}-network.json`)?.summary;
    if (net && !net.scapiRequests)
      console.log(
        '  NOTE: the storefront pages made no SCAPI requests, so the page is built on the server (for example\n' +
          '  SFRA). The SCAPI columns show SCAPI on its own, not what the page asked for; compare them with the\n' +
          '  page only if SCAPI matters for another channel. --storefront-only leaves SCAPI out next time.',
      );
  }

  step(7, `${tag} Failed searches per file`);
  let failures = 0;
  for (const f of written) {
    const c = readJson(f);
    const bad = (c?.results ?? []).filter((r) => r.error != null).map((r) => r.query);
    failures += bad.length;
    console.log(
      `  ${f.padEnd(40)} ${c ? (bad.length ? `${bad.length} failed: ${bad.slice(0, 5).join(', ')}` : 'ok') : 'not written'}`,
    );
  }
  appliedParams(phase);
  categorySearches(phase);
  if (withApi) apiApplied();
  return failures;
}

// The search parameters the storefront's server applied that the search URL does not carry,
// read from the "more results" and sort menu URLs SFRA builds from its search model, and the
// browser's calls to the Shopper API from the network log.
function appliedParams(phase) {
  step('7a', `[ACS ${phase}] Search parameters the storefront applied`);
  const results = readJson(`storefront-acs-${phase}.json`)?.results ?? [];
  const read = results.filter((r) => r.searchParams);
  if (!read.length) {
    console.log('  None read: the pages have no sort menu or "more results" link with a search URL.');
    return;
  }
  const counts = new Map();
  for (const r of read) {
    const {added, addedRefinements = []} = r.searchParams;
    const other = Object.entries(added)
      .filter(([k]) => !/^pref[nv]\d+$|^pm(in|ax)$|^cgid$/.test(k))
      .map(([k, v]) => `${k}=${v}`);
    for (const x of [...addedRefinements.map((f) => `refine ${f}`), ...other.map((f) => `param ${f}`)])
      counts.set(x, (counts.get(x) ?? 0) + 1);
  }
  console.log(
    `  Read from ${read.length} of ${results.length} searches (the "more results" or sort menu URL the page builds).`,
  );
  if (!counts.size) console.log('  The storefront applied nothing beyond the search URL.');
  for (const [x, n] of [...counts].sort((a, b) => b[1] - a[1]))
    console.log(`  ${x.padEnd(44)} ${n} of ${read.length} searches`);
  const refines = [...counts.keys()].filter((x) => x.startsWith('refine ')).map((x) => x.slice(7));
  if (refines.length && !storefrontOnly)
    console.log(
      `  The API captures do not add these. To search the API the same way, add ${refines.map((f) => `--refine ${f}`).join(' ')}\n` +
        '  to b2c search capture (check the attribute ID the API returns; custom attributes often start with c_).',
    );
  const net = readJson(`storefront-acs-${phase}-network.json`)?.summary;
  if (net)
    console.log(
      `  Browser requests: ${net.requests}, storefront search calls ${net.searchCalls ?? 0}, Shopper API ${net.scapiRequests}, Cimulate ${net.cimulateRequests} (storefront-acs-${phase}-network.json).`,
    );
}

// Searches the storefront served as a category or sent elsewhere: a category ID (cgid) the
// server added, a category breadcrumb or banner, or a search redirect.
function categorySearches(phase) {
  step('7b', `[ACS ${phase}] Searches served as a category or redirected`);
  const results = readJson(`storefront-acs-${phase}.json`)?.results ?? [];
  const found = results.filter((r) => r.categorySearch);
  if (!found.length) {
    console.log(`  None of ${results.length} searches: each was served as a search for its phrase.`);
    return;
  }
  for (const r of found) {
    const c = r.categorySearch;
    const what = c.cgid
      ? `category ${c.cgid}`
      : c.signs.includes('redirected')
        ? `redirected to ${new URL(r.finalUrl).pathname}`
        : 'category page';
    console.log(
      `  ${String(r.query).padEnd(32)} ${what}${c.breadcrumb ? ` (breadcrumb: ${c.breadcrumb.join(' > ')})` : ''} · signs: ${c.signs.join(', ')}`,
    );
  }
  const cats = found.filter((r) => r.categorySearch.cgid);
  if (cats.length && !storefrontOnly)
    console.log(
      '  To search the API the same way, capture these with --refine cgid=<id> next to the phrase, or browse the\n' +
        '  category with --categories-file.',
    );
}

// Filters or query changes the Shopper Search API reports it applied on its own: refinements in
// selectedRefinements that the capture did not send, and the query processors that ran.
function apiApplied() {
  step('7c', 'Filters and query changes the Shopper Search API applied on its own');
  let any = false;
  for (const mode of ['semantic', 'lexical']) {
    const c = readJson(`scapi-${mode}-${limit}.json`);
    if (!c) continue;
    const sent = new Set((c.request?.refine ?? []).map((f) => f.split('=')[0]));
    const lines = [];
    for (const r of c.results ?? []) {
      const own = Object.entries(r.selectedRefinements ?? {}).filter(([k]) => !sent.has(k));
      const procs = r.processedQuery?.appliedProcessors ?? [];
      if (!own.length && !procs.length) continue;
      const bits = [
        ...(own.length ? [`applied ${own.map(([k, v]) => `${k}=${v}`).join(', ')}`] : []),
        ...procs.map(
          (p) =>
            `${p.processorName ?? 'processor'}${p.result ? ` -> "${p.result}"` : ''}${
              p.refinements
                ? ` (${Object.entries(p.refinements)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(', ')})`
                : ''
            }`,
        ),
      ];
      lines.push(`  ${String(r.query).padEnd(32)} ${bits.join('; ')}`);
    }
    any ||= lines.length > 0;
    console.log(
      `  ${mode === 'semantic' ? 'API with ACS' : 'API with native search'}:${lines.length ? '' : ' nothing reported'}`,
    );
    for (const l of lines) console.log(l);
  }
  if (!any)
    console.log(
      '  The API reported no filter or query change of its own (selectedRefinements and processedQuery). It may\n' +
        '  still interpret a query inside the engine without reporting it.',
    );
}

function buildReport() {
  step(8, 'Build the report');
  const built = run(process.execPath, [
    join(HERE, 'build-storefront-report.mjs'),
    '--dir',
    '.',
    '--output',
    opt.report,
    `--api-suffix=-${limit}`,
    ...(storefrontOnly ? ['--no-api'] : []),
  ]);
  if (built.status !== 0) fail('The report was not built; see the message above.');
}

// --- Run -----------------------------------------------------------------------------------------

const retry = (n) => (n ? ` (${n} failed searches; run again to retry)` : '');
const recheck = storefrontOnly
  ? `${BM_PATH.split('\n')[0]} (Enable Agentic Commerce Search)`
  : `${b2c.join(' ')} search status --query "${statusQueries[0] ?? '<multi-word query>'}"`;
if (!both) {
  const failures = await runPhase(phase);
  buildReport();
  console.log(
    phase === 'on'
      ? `\nPhase 1 done${retry(failures)}. Next: turn Agentic Commerce Search off in\n${BM_PATH},\n` +
          'save, then run this command again with --phase off. Remember to turn it back on afterwards.'
      : storefrontOnly
        ? `\nPhase 2 done${retry(failures)}. Turn Agentic Commerce Search back on: ${recheck}.`
        : `\nPhase 2 done${retry(failures)}. Turn Agentic Commerce Search back on in Business Manager, then check with:\n  ${recheck}`,
  );
  console.log(`Report: ${opt.report}`);
} else {
  const onFailures = await runPhase('on');
  buildReport();
  const minutes = Math.round(waitMs / 60_000);
  console.log(
    `\n==================================================================================\n` +
      `Phase 1 (ACS on) is captured${retry(onFailures)}. Now turn Agentic Commerce Search OFF for ${siteName}:\n` +
      `  ${BM_PATH.replaceAll('\n', '\n  ')}\n` +
      '  switch Enable Agentic Commerce Search off and save.\n' +
      (storefrontOnly
        ? interactive
          ? 'This command waits for you to press Enter here once it is saved, then continues with phase 2.\n'
          : `This command probes the search page every 30 seconds and continues with phase 2 when the sort menu\n` +
            `no longer lists the ACS options (it gives up after ${minutes} minutes). `
        : `This command checks b2c search status every 30 seconds and continues with phase 2 when ACS reports\n` +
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
  buildReport();
  console.log(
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
    console.log(
      storefrontOnly ? 'Agentic Commerce Search is switched back on.' : 'Agentic Commerce Search is serving again.',
    );
  else if (storefrontOnly) console.log(`Remember to switch ACS back on: ${recheck}.`);
  else console.log(`ACS is not serving yet. Once you have turned it on, check with:\n  ${recheck}`);
  console.log(`Report: ${opt.report}`);
}
