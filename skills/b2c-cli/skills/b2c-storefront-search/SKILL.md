---
name: b2c-storefront-search
description: Compare the B2C Commerce storefront search results page with Agentic Commerce Search on and off, next to the Shopper Search API with Agentic Commerce Search (semantic) and native (lexical) search. Captures the storefront with a bundled Playwright script, stops for the user to turn Agentic Commerce Search off in Business Manager, captures again, and builds an HTML report with the four sources side by side. It shows results and totals for every query, and sorts, filters (facets), variants, and prices for a few sample queries. Use this skill whenever the user wants to see what shoppers get before and after switching Agentic Commerce Search off or on, check the storefront search page against the Shopper Search API, check that price sorting works on the storefront, compare facets, totals, variants, or prices between the storefront and the API, or wants a shareable storefront search comparison report, even if they just say "check the storefront search with ACS on and off".
---

# B2C Storefront Search Skill

Compare four views of the same queries in one HTML report:

| Column                   | Source                                                                                      | Captured         |
| ------------------------ | ------------------------------------------------------------------------------------------- | ---------------- |
| **Storefront · ACS on**  | The storefront search results page, read with Playwright (`scripts/capture-storefront.mjs`) | Phase 1, ACS on  |
| **Storefront · ACS off** | The same page and queries                                                                   | Phase 2, ACS off |
| **SCAPI · ACS**          | Shopper Search API, `--search-mode semantic` (`b2c search capture`)                         | Phase 1, ACS on  |
| **SCAPI · Native**       | Shopper Search API, `--search-mode lexical`                                                 | Phase 1          |

`scripts/run-storefront-test.mjs` runs the whole test, both phases, in one command (see [Quick run](#quick-run)); the steps below are what it does, for when a step needs attention. The report is built by `scripts/build-storefront-report.mjs` in this skill. Like `b2c search diff`, it reports differences only and gives no pass or fail verdict.

## Rules

- Ask for every missing value and wait. Never guess a storefront URL or reuse one from another project.
- The storefront password goes in `SFCC_STOREFRONT_USER` and `SFCC_STOREFRONT_PASSWORD` in the user's shell. Never pass it as a flag, write it to a file, or print it. If the user pastes it into the chat, do not repeat it; ask them to export it in their terminal and restart the session from that terminal (`claude --continue` keeps the conversation), or to run the capture themselves with `! SFCC_STOREFRONT_USER=... SFCC_STOREFRONT_PASSWORD='...' bash <script>` on one line.
- Never change Business Manager, including the Agentic Commerce Search switch. Tell the user exactly what to change, stop, and wait for them to say it is done. Verify with `b2c search status` before you continue.
- Keep captures, screenshots, and the report out of version control; they contain site and product data.

## Procedure

### 0. Inputs and storefront login

**Ask about the storefront login first, before anything else and before any request.** Ask whether the storefront is password protected (the browser shows a login prompt before the site). If it is, tell the user to have the storefront username and password ready, and how they will be given, without ever typing them into the chat:

- Run the command in their own terminal: [Quick run](#quick-run) asks for the username and the password (hidden) when `SFCC_STOREFRONT_USER` and `SFCC_STOREFRONT_PASSWORD` are not set, or
- Set them in the shell that starts this session, or on the same line as the command: `! SFCC_STOREFRONT_USER=<user> SFCC_STOREFRONT_PASSWORD='<password>' node "$S/run-storefront-test.mjs" ...`.

Check without printing: `[ -n "$SFCC_STOREFRONT_USER" ] && [ -n "$SFCC_STOREFRONT_PASSWORD" ] && echo set || echo missing`. Do not start the captures of a protected storefront until the user has said how the login is provided.

Then reuse what `b2c-cli:b2c-acs-test` or `b2c-cli:b2c-search` already collected (`dw.json`, `queries.txt`, and any `scapi-*.json` captures; read their settings with `jq -c .request scapi-semantic.json`). Ask for what is missing:

- The storefront origin, for example `https://www.example.com`, and the search page path if it is not `/search` (SFRA sites with a site path use `/s/<SiteID>/search`). Ask for one search results URL from the browser when unsure; it shows the path and the query parameter.
- **The search queries to test (the test cases).** Ask the user for the list and wait, even when a `queries.txt` exists: show it and ask whether to keep, change, or replace it. They can paste it, give a file, or type it into `run-storefront-test.mjs`, which asks for the queries when there is no file and also takes `--query` (repeatable) or `"queries"` in the config file. Offer to complete it so it covers the cases in `b2c-cli:b2c-search` step 2, with at least two multi-word queries for the status check; draft queries only when asked, and get a yes on the final list.
- That this is a sandbox or development instance where the user may switch Agentic Commerce Search off for a while. Switching it off changes what every shopper on that site gets.

Repeat the values back (the login as "set" or "asked for when the command runs", never the password) and get a yes before the first request.

### Quick run

With the inputs collected, one command runs both phases. Write them once to `storefront-test.json` in the working folder (no secrets; keys are the long option names) and give the user the command:

```json
{
  "base-url": "https://www.example.com",
  "search-path": "/search",
  "queries-file": "queries.txt",
  "tenant-id": "<tenant-id>",
  "short-code": "<short-code>",
  "site-id": "<site-id>",
  "slas-client-id": "<slas-client-id>",
  "slas-client-type": "private",
  "sample-queries": ["<query>", "<query>", "<query>"],
  "log-server": "<instance host>"
}
```

`log-server` is optional; see [Server log](#server-log-optional). `sample-queries` are the sample searches for the detailed checks: the report compares filters, variants, and prices for them only (3 to 5 that cover variation groups, another category, sets, and a multi-word query are enough). Results and totals cover every query. Leave it out to compare every query. The sorts have their own two lists, both from the query list: `acs-sort-queries` (`--acs-sort-query`), two conversational searches that ACS answers well, on which every sort option of the storefront menu runs with ACS on (default: the first two queries of three words or more), and `native-sort-queries` (`--native-sort-query`), two category searches such as a product type, on which the native price low to high sort runs with ACS off (default: the first two one-word queries). `sort-queries` (`--sort-query`) is the older name and still works.

The status check and the API captures run `b2c search status` and `b2c search capture` from `b2c-cli:b2c-search`, so the command also needs the tenant, short code, site, and SLAS client. It takes them from the file, `SFCC_*` variables, or `dw.json` (in that order), asks for what is missing, writes `dw.json` when the folder has none, and passes them as flags. A private client's `SFCC_SLAS_CLIENT_SECRET` is asked for, hidden, when it is not set; secrets in the file are rejected. Add `locale`, `currency`, or `redirect-uri` (public clients) when needed. `/acs-storefront-check` (`b2c-cli:acs-storefront-check`) collects all of this and gives the user the command.

**Storefront only.** The SCAPI comparison is optional. When none of tenant, short code, site, and SLAS client is set (or with `--storefront-only`, `"storefront-only": true` in the file), the command tests the storefront only, ACS on and off: no SCAPI captures, no `b2c search status`, no steps 7e and 7f, and a report with the two storefront columns (table 4 and the price check, against SCAPI, are left out). In a terminal it asks first, and explains that the choice depends on the storefront technology: PWA Kit and other headless storefronts call SCAPI from the browser, so SCAPI explains the page; SFRA and SiteGenesis build the page on the server and do not call SCAPI, so SCAPI is a separate channel there. When SCAPI is captured and the storefront pages made no SCAPI requests, step 6 prints a NOTE saying so. Without the status check, the command asks the user to press Enter once ACS is on, once it is off, and once it is back on; run in the background, it detects ACS off from the storefront sort menu only (the ACS sort IDs from the ACS-on probe are gone), so run it in a terminal.

```bash
node "$S/run-storefront-test.mjs" --config storefront-test.json
```

It asks for the storefront login and the SLAS client secret when they are not set, shows the inputs and asks to continue (`--yes` skips that), then runs phase on, waits while the user switches ACS off, runs phase off, and builds one report. Each phase:

1. checks with `b2c search status` that ACS is `serving` (phase on) or `not serving` (phase off), and stops otherwise (storefront only: asks the user to confirm in Business Manager);
2. probes the page with the first query, and stops on HTTP 401, when no tiles are read, or (phase off) when the sort menu still lists the ACS sort IDs because the page is cached (with both phases it probes again every 30 seconds while the user clears the cache);
3. captures the storefront in one browser session, several queries at a time (`--concurrency`, default 4): each query once as a full page in the default order, with a screenshot in `shots-acs-<phase>/`, then the sorts as the HTML only (no images, scripts, or trackers; skipped for queries with no results): with ACS on, every option of the storefront sort menu, custom ones included, for `acs-sort-queries`; with ACS off, the native price low to high sort for `native-sort-queries`;
4. phase on only: captures the Shopper Search API with ACS and native search in the default order, and with ACS each storefront sort option SCAPI also offers (matched by ID, else by label), for `acs-sort-queries` (`--skip-api` and storefront only skip this). It writes `sort-plan.json` with the sorts of each phase for the report;
5. lists failed searches per file and builds `storefront-acs-report.html`.

Between the phases it prints where to switch Agentic Commerce Search off in Business Manager and checks `b2c search status` every 30 seconds until ACS reports `not serving`; after phase off it asks the user to switch ACS back on and waits until it reports `serving`. It never changes Business Manager. Each wait lasts up to 30 minutes (`--wait-minutes`); when it runs out, the captures so far are kept, and `--phase off` runs the second phase alone. `--phase on` or `--phase off` runs a single phase. When an agent starts the run and a login is not set, `scripts/open-terminal-run.sh <working folder> --config storefront-test.json --yes` (macOS) opens a Terminal window where the command asks for the logins with hidden input, and writes the output to `run.log`, ending with `== exit <status>`.

`--force` continues past a check that does not match, `--headed` shows the browser, and `--help` lists the other options (`--search-path`, `--probe-query`, `--status-query`, `--limit`, `--report`). Run it in the user's terminal when it should ask for the login; from this session, the login must already be in the environment or on the command line with `!`. The steps below are the same run by hand.

### Server log (optional)

The storefront page does not say which engine served it. The instance's server log does, when debug logging is on: for each search it records the engine (`SEMANTIC` is ACS, `LEXICAL` is native search), each request the storefront sends to the ACS search service (Cimulate) with its parameters, the hits and filter IDs it returned, how long it took, and slow calls or errors. `--log-server <instance host>` (or `"log-server"` in the file) reads it:

- **A few searches only, by default.** At full debug level the log grows by gigabytes in minutes, and WebDAV reads it at about 1 MB/s with no way to filter on the server (Business Manager has no per-category switch for these system loggers). So only a few searches load while debug logging is on, picked from the query list for what each shows about the ACS search service, one per role: the ACS sort searches (the SCAPI sorts are sent with their logged parameters), a descriptive search when no sort search is one (ACS should answer it, so a native answer is a fallback), a single-word product type (sent as a category search or not), a misspelling (a word one edit from a word of another query), a nonsense control (no vowel, or a letter three times in a row), and one search whose page failed in the last run (whether ACS timed out). Searches the storefront redirected in the last run are left out. The command prints the picks with their roles. The other searches load right after the end mark, and the two captures are joined into one file; the log is read after them, since a WebDAV read loads the instance and pages loaded during it can time out on a slow instance. The storefront builds every search request the same way, so the API capture with the storefront's parameters (step 7e) uses the parameters of the logged searches for the others too. For the other searches the Engine column comes from the sort menu, which cannot show a fallback on one search. `--log-query` (`"log-queries"`) picks the searches instead; `--log-all` logs every search (a log of a few GB can take most of an hour to read).
- **ACS on only, by default.** With ACS off every search should be native search, and the request parameters are only needed for the SCAPI · ACS captures, so the log is read for the ACS on searches only. `--log-acs-off` (`"log-acs-off": true`) reads it for the ACS off searches too, to confirm that none went through Cimulate (for example when the switch seems not to take effect); the report then fills the ACS off engine column.
- **Debug logging** in Business Manager often runs for a limited time (10 minutes), so the command asks for it right before the searches the log is read for: "Turn debug logging on in Business Manager now", then waits for Enter. It marks where the log ends before the default-order pass and again right after it, says then that debug logging is no longer needed (with ACS on only, it can be turned off for the rest of the run), and, after the other searches, reads the log once, only what was written between the two marks (which keeps the other searches and the SCAPI captures out of that part). That one read gives both checks: the engine behind each search (step 7d: through Cimulate or native) and the parameters the storefront sent ACS (step 7e). The sorted pages (step 5b) come after. Never change debug logging yourself. Without it the log has no search lines, and the command says so.
- The log is read over WebDAV with a Business Manager user and its **WebDAV access key**: `SFCC_USERNAME` and `SFCC_PASSWORD`, or the command asks for them, the key hidden. The user needs read access to Logs (WebDAV Client Permissions). Never ask for the key in the chat.
- **Logs API first, WebDAV as the fallback** (`b2c search storefront log pick`, `mark`, and `read`, [BETA]). `log pick` writes the few searches to log (the same picks as above) and the rest. `log mark` and `log read` read the same search lines through the Logs API (closed beta) when `SFCC_LOGS_API=1` is set and the instance has an Account Manager API client with the `sfcc.logs` scope, a short code, and a tenant ID: the server filters the lines, so nothing large is downloaded. Debug logging must still be on during the logged searches. Without that client, or when the Logs API refuses the request or returns no search lines, they fall back to the debug log over WebDAV and print why, followed by this caveat, which you relay to the user: the debug log covers every system logger and often grows by gigabytes in minutes; WebDAV reads it at about 1 MB/s, so a read of many searches is slow and can time out (as it did with all 20 searches logged). So keep the logged searches to the few `log pick` chooses, turn debug logging off right after them, and keep `--max-mb` and `--max-seconds` as limits. `--source api|webdav` forces one source (shown when `SFCC_LOGS_API=1`); with `--json`, `via` says which source was read, `fallback` why the Logs API was not used, and `warnings` holds the caveat.
- Before each phase it reads, the command records the size of each `internal/server-*.log` (`log-mark-acs-<phase>.json`); after it, it streams only what was written since (HTTP Range), keeps the search lines, and writes `search-log-acs-<phase>.json`. The raw log is never written to disk; payloads are kept without session data and customer IDs. Step 7d prints, per phase, the queries found with their engine, the queries not in the log, and how many ACS requests were answered or slow. With ACS off (`--log-acs-off`) it checks that no storefront search reached Cimulate, including searches outside the query list, and warns otherwise.
- Phase on, step 7e: the command turns the request the storefront sent ACS for each query into `b2c search capture` options (page size, sort, currency, locale, filters such as `--refine c_isRecipe=false`, `orderable_only=true` for `available_only`, a price range) and captures the API with them (`scapi-semantic-matched.json`), without reading the log again. The SCAPI · ACS sort captures (step 6b) come after it and reuse the same parameters for each sort search, with only the sort replaced; a sort search not in the log gets the default settings, and the output says which. `--no-matched-api` skips it. Price books, exclusion filters, and other range filters have no API option and are listed as notes.
- Phase on, step 7f: the command works out whether the storefront shows orderable products only, so that SCAPI captures can match its totals. With the server log it reads the availability filter of the storefront's ACS requests: `available_only` is `orderable_only=true`; `available_excluding_searchable_if_unavailable` is SCAPI without `orderable_only`. Without the log it captures SCAPI (semantic, one hit per query, with the storefront's default filters) twice, with and without `--refine orderable_only=true`, and compares both totals with the storefront ACS-on totals; the one that matches more queries is the rule. It writes `availability-check.json` and prints which captures are like for like. If the totals are the same both ways, or the counts tie, it says the rule could not be told apart. `--no-availability-check` skips it.
- The read fetches 4 MB parts, 8 at a time. A request is dropped only when no data arrives for 60 seconds, a part that fails 3 times is skipped (the output says how many MB), and the whole read stops after 10 minutes (`--max-seconds`), keeping what it read. A log that grows by more than 500 MB during the searches makes the output say so; log fewer searches (`--log-query`) for a faster read.
- **Limits.** The debug log is the only place that names the engine per search, and reading it has costs: Business Manager debug logging is one switch for every system logger (Custom Log Settings covers custom loggers only), so the log fills with page rendering and other lines (the search lines are about 3% of it); it often turns itself off after 10 minutes; WebDAV has no server-side filter, so the whole part written during the searches is downloaded; and the WebDAV access key belongs to a Business Manager user. That is why only a few searches are logged. The Logs API (`b2c logs search --category`, `b2c-cli:b2c-logs`) filters on the server and would remove the download, but it needs an Account Manager API client with the `sfcc.logs` scope, created by the customer's Account Manager administrator; a SLAS client cannot get that scope.
- **Without the log.** When `--log-server` is left out, the WebDAV login fails, or the read finds no search lines or does not finish, the run continues the original way and says so: every search loads in one pass, the Engine column comes from the page (Category: <ID> from the cgid, otherwise the sort menu), the availability rule comes from the totals (step 7f), and the SCAPI captures use the default settings. The report is complete except for the ACS requests table (5) and the per-search fallback and Cimulate checks.
- `scripts/search-log.mjs` does the same by hand: `mark --server <host> --output m.json`, then `read --server <host> --mark m.json --output search-log.json`, or `parse --file server.log --output search-log.json` for a log already downloaded (`b2c-cli:b2c-logs`).

### 1. Install Playwright in the working folder

The script loads Playwright from the current folder, not from the skill:

```bash
npm init -y >/dev/null && npm install playwright && npx playwright install chromium
S=<this skill's base directory>/scripts

```

### 2. Check that ACS is on and probe the page

```bash
b2c search status --query "<multi-word query>" --query "<another>"
```

Continue only when `Agentic Commerce Search:` reads `serving` (see `b2c-cli:b2c-search` step 1 for the other results). Then capture one query with a screenshot and check that tiles, totals, filters, and the sort dropdown are read:

```bash
printf 'jam\n' > probe.txt
node "$S/capture-storefront.mjs" --base-url https://www.example.com --queries-file probe.txt --screenshots . --output probe-acs-on.json
jq '.results[0] | {status, total, hits: (.hits | length), first: .hits[0], filters: [.refinements[] | {attributeId, label, values: (.values | length)}], sortingOptions, sortingOptionLabels, finalUrl}' probe-acs-on.json
```

| Result                                     | Action                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `status` 401                               | The storefront password is missing or wrong; ask the user to export it (a stray newline inside the quotes also gives 401)            |
| `hits` 0 but the screenshot shows products | The tile markup differs from SFRA. Read the page or the screenshot and pass `--tile-selector`, `--name-selector`, `--price-selector` |
| `total` missing or wrong                   | Pass `--total-selector` for the element that shows the result count                                                                  |
| More tiles than results                    | Recommendation slots or other result tabs are counted; pass `--exclude-selector` for their containers                                |
| `sortingOptions` empty                     | Pass `--sort-selector` for the sort dropdown options                                                                                 |
| `filters` empty but the page has filters   | Pass `--refinement-selector` for the filter panel; values are read from its links (`prefn`/`prefv`, `pmin`/`pmax`, `cgid`)           |
| `finalUrl` is a category or product page   | The query has a search redirect; the report flags it                                                                                 |

Each tile is saved with its product ID (`data-pid`), name, price, and link, plus what hydration adds: a price range (`priceMax`), a struck-through list price (`listPrice`), `available: false` for out-of-stock tiles, `badges`, and the swatch count. Each result also gets `refinements` in the Shopper Search shape (`attributeId`, `label`, `values` with `value`, `label`, and `hitCount` when the page shows a count), read from the filter panel even when it sits in a closed drawer; `filtersFound: false` means no panel was found. The defaults fit SFRA (`.product[data-pid]` tiles, `select[name=sort-order]`, `srule` sort parameter, `sz` page size). Use `--search-path`, `--query-param`, `--sort-param`, and `--size-param` for other URL shapes. Add `--headed` to watch the searches in a visible Chromium window while the capture runs; it is a little slower and the window takes focus while each capture runs, so leave it off for long runs. `--network-log network.json` records the requests the browser makes (no headers) and flags Shopper API and Cimulate calls; the storefront's own search calls (the search page and `Search-*` controllers such as `Search-UpdateGrid`) keep their parameter values, other requests the names only, and values that look like tokens are redacted. An SFRA page searches on the server through the Script API, so the browser makes no Shopper API search call: the network log shows what the browser asks the storefront for, not what the server sends to the search engine.

Each result also gets `searchParams`: the parameters of the "more results" link, or of the sort menu when there is none, which SFRA builds from its search model on the server. They show what the server applied, including refinements the storefront code adds by default that the search URL does not carry, and the default sort rule. `added` lists the parameters not in the requested URL (paging left out), and `addedRefinements` lists the refinements among them as `attribute=value`. `run-storefront-test.mjs` records the network log as `storefront-acs-<phase>-network.json`, prints the applied parameters after each phase (step 7a), and the report lists the applied refinements under its heading. These links still miss what the server applies without echoing it (session price books, customer groups, search preferences such as orderable only); confirm them once in the cartridge code (`b2c-cli:b2c-code`) or with the script debugger (`b2c-cli:b2c-debug`).

A result also gets `categorySearch` when the storefront served the search as a category or sent it elsewhere. It holds `cgid` when the server scoped the search to a category the requested URL did not name, `breadcrumb` (the category trail, without Home and search items), and `signs`, the evidence found: `final-url` or `page-querystring` (a `cgid` in the final URL or in the search state SFRA keeps on the page), `more-results-url` or `sort-url` (a `cgid` in those links), `breadcrumb`, `category-banner`, `redirected` (the page ended on another path), and `query-dropped` (the final URL has no search phrase). Searches served as themselves have no `categorySearch`. `run-storefront-test.mjs` lists them after each phase (step 7b), and the report shows them in a notice under its heading. To compare such a query with the API like for like, capture it with `--refine cgid=<id>`, or browse the category with `--categories-file` (`b2c-cli:b2c-search`).

The API captures keep `selectedRefinements` and `processedQuery` when the Shopper Search API returns them: refinements the engine applied, and the query processors that rewrote the query (for example one that turns "jam under 10" into the phrase "jam" with a price refinement). Step 7c prints any refinement the capture did not send and any processor that ran, and the report shows them in a notice. Many sites return neither; that means the API reported nothing, not that the engine left the query untouched.

### 3. Choose the sorts

Test the default order, relevance, and the two price sorts. Take every ID from a capture, never from memory. This helper prints the ID whose ID or label matches `relevance`, `asc`, or `desc`:

```bash
sort_id() { # $1 capture file, $2 relevance|asc|desc
  jq -r --arg d "$2" '(reduce .results[] as $r ({}; . + ($r.sortingOptionLabels // {}))) as $l
    | [.results[].sortingOptions // [] | .[]] | unique[]
    | select((. + " " + ($l[.] // "")) | ascii_downcase
      | if $d == "relevance" then test("relevan|best.?match") else (test("price") and test(if $d == "asc" then "low.?to.?high|asc" else "high.?to.?low|desc" end)) end)' "$1" | head -1
}
```

- **Storefront · ACS on**: the IDs in `probe-acs-on.json`. They should match the ACS IDs in `scapi-semantic.json` (for example `best-match`, `price-asc`, `price-desc`); if they differ, use the storefront's own and tell the user.
- **SCAPI · ACS**: the IDs in `scapi-semantic.json`.
- **SCAPI · Native**: the IDs in `scapi-lexical.json` (for example `BestMatches`, `PriceLowtoHigh`, `PriceHighToLow`). Native search does not know the ACS IDs and can silently fall back to its default order.
- **Storefront · ACS off**: read in phase 2 from the ACS-off probe. With ACS off the storefront offers the site's native sorting rules, not the ACS IDs.

If an ID comes back empty, show the user the IDs and labels the capture lists (`b2c-cli:b2c-search` step 4) and ask which to use.

### 4. Phase 1: capture with ACS on

Use the same `queries.txt` and the same limit (default 24) everywhere, and take the captures in one session. Write the 3 to 5 sample searches to `sample-queries.txt`; the sorts run for those only (use `queries.txt` instead to sort every query):

```bash
SF=https://www.example.com
REL=$(sort_id probe-acs-on.json relevance); ASC=$(sort_id probe-acs-on.json asc); DESC=$(sort_id probe-acs-on.json desc)
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS on" --output storefront-acs-on.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS on" --sort "$REL"  --output storefront-acs-on-relevance.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS on" --sort "$ASC"  --output storefront-acs-on-price-asc.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS on" --sort "$DESC" --output storefront-acs-on-price-desc.json

b2c search capture --queries-file queries.txt --limit 24 --search-mode semantic --output scapi-semantic-24.json
b2c search capture --queries-file queries.txt --limit 24 --search-mode lexical  --output scapi-lexical-24.json
for d in relevance price-asc price-desc; do
  b2c search capture --queries-file sample-queries.txt --limit 24 --search-mode semantic --sort "$(sort_id scapi-semantic-24.json ${d#price-})" --output scapi-semantic-24-$d.json
  b2c search capture --queries-file sample-queries.txt --limit 24 --search-mode lexical  --sort "$(sort_id scapi-lexical-24.json ${d#price-})"  --output scapi-lexical-24-$d.json
done
```

Add `--screenshots shots-acs-on` to the first storefront command to keep a screenshot per query. Check each file for failed queries before going on, and rerun the failed ones: `jq '[.results[] | select(.error != null) | .query]' storefront-acs-on.json`.

### 5. Stop: the user turns ACS off

Stop and tell the user, then wait for their answer:

> Phase 1 is captured. Please turn Agentic Commerce Search off for <SiteID>: Business Manager > Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences, then switch Enable Agentic Commerce Search off (some releases have it under Merchant Tools > Search > Search Preferences). Tell me when it is saved. Remember to turn it back on after phase 2.

When the user says it is off, run `b2c search status` again with the same queries. Continue only when it reports `not serving`. If it still reports `serving`, the change may take a few minutes to apply; wait and check again, and ask the user to confirm the setting if it does not change.

Cached search pages can still show ACS results after the switch. Probe one query and compare with phase 1: if the storefront's `sortingOptions` still lists the ACS IDs (`price-asc`, `best-match`), the page or the sort menu is still served from cache. Ask the user to clear the page cache for the site (Business Manager > Administration > Sites > Manage Sites > <site> > Cache) or wait for it to expire, then probe again.

### 6. Phase 2: capture with ACS off

```bash
node "$S/capture-storefront.mjs" --base-url $SF --queries-file probe.txt --output probe-acs-off.json
jq -c '.results[0] | {total, sortingOptions, sortingOptionLabels}' probe-acs-off.json
REL=$(sort_id probe-acs-off.json relevance); ASC=$(sort_id probe-acs-off.json asc); DESC=$(sort_id probe-acs-off.json desc)
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS off" --output storefront-acs-off.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS off" --sort "$REL"  --output storefront-acs-off-relevance.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS off" --sort "$ASC"  --output storefront-acs-off-price-asc.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file sample-queries.txt --label "Storefront · ACS off" --sort "$DESC" --output storefront-acs-off-price-desc.json
```

Optionally capture `scapi-lexical-24-acs-off.json` the same way and `b2c search diff scapi-lexical-24.json scapi-lexical-24-acs-off.json`: native search should not change when ACS is switched off, so any difference points at catalog, price, or inventory changes between the phases.

Then tell the user phase 2 is done and remind them to turn Agentic Commerce Search back on. Run `b2c search status` once they have, and report what it says.

### 7. Build the report

The script finds the captures by name (`storefront-acs-on<sort>.json`, `storefront-acs-off<sort>.json`, `scapi-semantic-24<sort>.json`, `scapi-lexical-24<sort>.json`, where `<sort>` is empty, `-relevance`, `-price-asc`, or `-price-desc`) and only reads them:

```bash
node "$S/build-storefront-report.mjs" --dir . --output storefront-acs-report.html
open storefront-acs-report.html
```

A capture that does not exist yet is shown as "Not captured yet", so the same command builds a phase 1 report before ACS is switched off; run it again after phase 2. With a server log, it also reads `search-log-acs-on.json`, `search-log-acs-off.json`, `scapi-semantic-matched.json`, and `search-log-api-matched.json` when they are there. `--api-suffix` changes the `-24` in the API file names, and `--title` the title.

`b2c search diff storefront-acs-on.json storefront-acs-off.json` also works on storefront captures; `b2c search analyze` accepts Shopper Search captures only.

## Reading the report

A box at the top gives the number of problems identified, by level (fix first, look into, good to know), and opens the list of problems in place when clicked (collapsed by default); with a server log it also says how many storefront searches went to ACS and how many ACS requests were answered. Notices under it list the storefront's default filters, searches served as a category, and captures taken on different days. The page has four tables (five with a server log), each with one column per source (Storefront · ACS on, Storefront · ACS off, SCAPI · ACS, SCAPI · Native) and a **Comparison** column of short pointers:

1. **Search results**: one row per query, in the default order. The small **Engine** column names the engine that served the storefront search with ACS on, one per search: Semantic (ACS) or Lexical (native search), or Semantic timed out, Semantic, no answer, or Lexical (fallback). With ACS off every search should be Lexical, so that phase is shown only for a search that was not (for example Semantic with ACS off when the switch has not taken effect). It comes from the server log, or, when the search is not in the log (not read, or the read stopped early), from the page: Category: <ID> when the final URL or the URLs the page was built with carry a category ID (cgid), so the search went to a category page, served by native search; otherwise the sort menu: ACS replaces the site's sort rules with its own options, so the menu shows which engine built the page, though not a native fallback for one search. Hovering shows the phase and the source; "Page did not load", "Redirected", and "Unknown" cover the rest. Each column shows the total products found (on the storefront, the "of 137" number on the page) and the first 5 products (the rest of the top 10 behind "Show more"). Green marks a product that is also in the top 10 of the column it is compared with: ACS on with ACS off, SCAPI · ACS with the storefront with ACS on, and SCAPI · Native with the storefront with ACS off. Yellow marks the same name under another product ID. The comparison says how many of the top 10 are the same for each pair, and flags zero results, search redirects, and large count gaps. With SCAPI it also checks the **prices** of the first 10 products on the page against SCAPI on the same engine (ACS on with SCAPI · ACS, ACS off with SCAPI · Native), for every query: whether every product has a price on both, and on how many the page shows the SCAPI price, with the first products that differ. Products are matched by product ID (with or without the variation group prefix) only, since a name can stand for a jar and its case pack; a tile with a price range matches when the SCAPI price is inside it.
2. **Sorting**: the sort options each source offers, then one table with a row per sort and search; each list shows the position, product ID, price, and product name of the top 10, under the total products the page reports. Whatever the page loads, only the first 10 are compared. **ACS on**: every storefront sort option on the conversational searches, the storefront next to SCAPI · ACS for the same option: how many of the top 10 are the same, how many sit at the same position, and of the shared products, how many pairs are in the same order. Only the order is compared, for every option, not the prices. **ACS off**: the native price low to high sort on the category searches, storefront only, and whether the prices go up (a red price breaks the order). Table 1 shows the default order only.
3. **Filters (facets)**, for the sample searches: the filters each source offers per query with the number of values, the filters only one side of a pair has, and value count gaps. Filters match by attribute ID (with or without `c_`) or label, so `manufacturerSKU` labelled Product Type matches a storefront filter called Product Type. The storefront's default filter (its `addedRefinements`, such as `isRecipe=false`) is left out even where the page shows it as a filter group, for example on a second filter bar, because shoppers do not choose it; a filter the page shows twice is counted once.
4. **Products and variants**, for the sample searches: the product ID and hit type the API returns (`variation_group`, `bundle`, the represented variant) next to the tile ID, badges, swatches, and stock state the page shows. Storefront ACS on is compared with SCAPI · ACS and ACS off with SCAPI · Native: how many API products are on the page, how many variation groups show as their master tile, products where the API represents a variant the tile does not show (such as a case pack), and products matched by name only.
5. **ACS requests (server log)** (with `--log-server`), only for the searches with requests to the ACS search service (Cimulate) in the log, with ACS on (and with ACS off when `--log-acs-off` read that log, where any request is a problem): the ACS requests (results page and filter bars), how many were answered, their response times and slow calls, the hits and the filter IDs ACS returned, and the request the storefront sent ACS (as capture options and as JSON). A summary row covers every search. The SCAPI column is the API sent with those parameters, with its overlap and total against the storefront, and whether its request to ACS was identical. The ACS off column is shown only when that log was read. Table 1's Engine column gives the engine of every search.

The **Problems identified** list in that box, most important first, adds from the server log: searches served by native search with ACS on, ACS requests that were not answered or failed (the connection to the ACS search service), any request to Cimulate with ACS off (fix first; none is expected), filters the ACS on page shows that ACS did not return, a filter missing with ACS on that ACS does not return at all, slow ACS calls, and searches not in the log (debug logging off). A nonsense search (every word without a vowel, or a letter three times in a row, such as a zero-result control) that finds nothing with ACS off is listed under good to know, not fix first: no results is expected there, and the item says how many products ACS returns for it.

How to read the pairs:

- **Storefront ACS on vs off**: how much switching Agentic Commerce Search changes what shoppers see. Queries that return nothing with one and products with the other are the ones shoppers notice.
- **Storefront ACS on vs SCAPI · ACS** and **Storefront ACS off vs SCAPI · Native**: each storefront phase should be close to the API with the same engine. A low number points at storefront logic on top of the search (sorting rules, merchandising, search redirects, tile filtering), a different page size, cached pages, or a different engine serving the page.
- Storefront tiles carry the master product ID where the API returns the variation group (`100410` and `VG-100410`); the report matches them. Product sets and case packs under other IDs still show as yellow.
- **Price order**: master and set tiles show their lowest price, and storefront tiles may show a price range or a sale price, so a correct sort can look out of order.
- **Sort options**: with ACS on, the storefront menu should list the ACS options; with ACS off, the site's native sorting rules. If the ACS-off menu still lists the ACS options, the page is probably cached.
- **Applied filters** (the notice under the heading): refinements the storefront applies that the search URL does not carry, such as a default `isRecipe=false`. The API columns are captured without them, so add them to the API captures with `b2c search capture --refine <attribute>=<value>` (the API attribute ID can differ, for example with a `c_` prefix) to compare like for like.
- **Totals**: the storefront count can differ from the SCAPI count with the same engine when the storefront adds refinements or filters products before searching. Check the orderable-only notice (step 7f): capture SCAPI with `--refine orderable_only=true` only when the storefront shows orderable products only; when it does not, adding it hides products shoppers see and the totals no longer match. With the right rule and the default filters, the totals should match. A large gap between ACS on and off is the change shoppers see in "Showing 24 of N".
- **Filters**: the storefront usually shows the filters the search returns, so a filter only on the API side points at storefront configuration (hidden refinements, a category filter built by the page). An older storefront capture without filters asks for a recapture.
- **Variants and prices**: the API prices a variation group or a represented variant; the tile may show the master's lowest price, a range, or the price of the default variant. A price that differs for the same product, or a tile that shows another variant than the API represents, is a hydration difference to check in the tile template and price books.
- **Served by** (server log): with ACS on, every storefront search should say ACS (Cimulate) with all its requests answered. Native search there means a fallback (single words, category pages, a slow or failing ACS service); "did not answer" or errors point at the connection to the ACS search service. With ACS off, no search may go through Cimulate at all: every search should say native search, with no ACS requests from the results page, its filter bars, or any other storefront search in the log window. Any request to Cimulate with ACS off is a fix-first problem: the switch has not taken effect (not saved, a cached page, or still propagating). Slow calls are over the service's circuit breaker threshold; many of them can open it, and the storefront then falls back.
- **Filters ACS returned**: the filter IDs in the ACS response settle whether a missing filter comes from ACS or from the storefront. A filter on the ACS on page that ACS did not return comes from the template, or the capture is older than the log; the report warns when the captures are from different days or the log is from another run.
- **Storefront shows nothing, API has results**: check the screenshot first; a selector miss looks the same as an empty page.

Summarize the comparison numbers per order, the queries with zero results or redirects first, and likely causes as things to check. Do not declare a pass or fail.

## Related Skills

- `b2c-cli:acs-storefront-check` - One-command start: collects every input up front and runs both phases with `run-storefront-test.mjs`
- `b2c-cli:b2c-acs-test` - Guided start: collects the site, SLAS client, and queries
- `b2c-cli:b2c-search` - Shopper Search captures, `status`, `diff`, `analyze`, and the API-only report
