---
name: acs-storefront-check
description: One-command storefront check for Agentic Commerce Search on a B2C Commerce site. Run it as /acs-storefront-check. It collects every input up front (storefront URL and login, the list of search queries to test, and optionally the tenant, short code, site, and SLAS client for a Shopper Search API comparison), writes them to storefront-test.json and dw.json, and runs the storefront test, ACS on and then ACS off, with a single command that waits while the user switches ACS in Business Manager, captures the storefront search page (and the Shopper Search API when its settings are given; without them the run is storefront only) and builds the HTML report (results with totals for every query; sorting, facets, variants, and prices for a few sample queries). Use this skill whenever the user runs /acs-storefront-check, or wants to start the storefront ACS on/off check, set up the storefront search test with all inputs at once, or asks "how do I run the storefront check".
---

# ACS Storefront Check

The front door to `b2c-cli:b2c-storefront-search`. It gathers every input once, before any request, and then runs both phases with one command, `run-storefront-test.mjs`, which waits while the user switches Agentic Commerce Search off and back on. It reports differences only and gives no pass or fail verdict.

> **Tip:** If `b2c` is not installed globally, the command falls back to `npx @salesforce/b2c-cli`.

## Rules for the whole run

- Ask for every missing value and wait for the answer. Never guess a value or reuse one from another project.
- **Never ask for a password or secret in the chat, and never print or write one.** The storefront password and the SLAS client secret are typed into the command's hidden prompt in the user's terminal, or set as environment variables on the same command line. If the user pastes one into the chat, do not repeat it, and tell them to use the terminal prompt instead.
- Never change Business Manager, including the Agentic Commerce Search switch. Tell the user what to change, stop, and wait.
- Keep captures, screenshots, and the report out of version control; they contain site and product data.

## Step 1: Working folder

Use the folder of an earlier ACS test if there is one (it has `dw.json`, `queries.txt`, and `scapi-*.json`), or an empty folder outside any repository, for example `~/acs-storefront-check`. Work from there. Set the script path:

```bash
S=<this skill's base directory>/../b2c-storefront-search/scripts
```

## Step 2: Collect every input, logins first

Read what is already there without printing secrets: `jq 'del(.. | .slasClientSecret?, .password?, .clientSecret?)' dw.json storefront-test.json 2>/dev/null`, `head queries.txt`, and `[ -n "$SFCC_STOREFRONT_USER" ] && [ -n "$SFCC_STOREFRONT_PASSWORD" ] && echo storefront login set || echo storefront login missing; [ -n "$SFCC_SLAS_CLIENT_SECRET" ] && echo SLAS secret set || echo SLAS secret missing`.

Ask for what is missing, in one grouped question where the tool allows it:

1. **Storefront login.** Is the storefront password protected (the browser asks for a username and password before the site)? If yes, tell the user to have the username and password ready: the command asks for them in their terminal, with the password hidden. Do not ask for them here.
2. **Storefront.** The origin, for example `https://www.example.com`, and the search page path if it is not `/search` (SFRA with a site path: `/s/<SiteID>/search`). When unsure, ask for one search results URL from the browser.
3. **Compare with the Shopper Search API (SCAPI)?** Optional. Explain in short lines why it depends on the storefront technology, and let the user choose:
   - **PWA Kit or another headless storefront** calls SCAPI from the browser, so the SCAPI columns show what the page asks for and help explain it. Comparing is useful.
   - **SFRA or SiteGenesis** builds the page on the server and does not call SCAPI. SCAPI is then a separate channel (apps, headless clients), and comparing it says little about the page shoppers see. Storefront only is usually enough.
   - **Not sure:** open the search page with the browser developer tools; requests to `.../shopper-search/...` mean the page calls SCAPI. The command also prints a NOTE after phase 1 when the pages made no SCAPI requests.

   **Without SCAPI settings the run is storefront only** (the rule: tenant, short code, site, and SLAS client all left out): ACS on and off on the search page, no SCAPI captures, no `b2c search status`, no step 7e or 7f, and the report has the two storefront columns only. Skip items 4 and 5 then. In a terminal, the command asks the same question when none of the settings is set.

4. **Site and SLAS client** (SCAPI only). Tenant ID, short code, and site ID. SLAS client ID, and private or public. It needs the `sfcc.shopper-product-search` scope and the site in its channels; see `b2c-cli:b2c-slas` to find or create one. A private client's secret is asked for by the command, hidden. A public client needs the redirect URI registered on it if it is not `http://localhost:3000/callback`.
5. **Locale and currency** (SCAPI only), if they differ from the site defaults.
6. **Search queries (the test cases).** Always ask the user for the list of searches to run on the storefront, and wait for it, even when a `queries.txt` exists (show it and ask whether to use it as is, change it, or replace it). Ask for the searches that matter to them: top searches, zero-result searches, complaints, new products, seasonal terms. They can paste the list into the chat, give a file, or type it into the command, which asks for the queries when there is no file. Offer to complete the list so it covers the cases in `b2c-cli:b2c-search` step 2 (single words, multi-word and attribute queries, descriptive or intent queries, synonyms, misspellings, brand and product names, a zero-result control), aiming for 15 to 30, with at least two multi-word queries (the SCAPI status check needs them). Draft queries only when the user asks you to, and get their yes on the final list.
7. **Sample searches.** Which 3 to 5 of the queries the report compares filters, variants, and prices for. Results and totals still cover every query. Suggest queries that cover large result sets with variation groups, another category, sets or bundles, and a multi-word query.
   **Sort searches.** Two short lists from the queries. With ACS on, every sort option on the storefront menu (custom ones included) runs on 2 conversational searches that ACS answers well (`acs-sort-queries`), on the storefront and with SCAPI · ACS, and the report compares the order. With ACS off, the native price low to high sort runs on 2 category searches, such as a product type (`native-sort-queries`), and the report checks the price order. From an earlier run, suggest conversational queries with many relevant results with ACS on.
8. **Server log (optional, recommended).** Offer two plain options, in everyday words, without the technical details:
   - **With the server log (more reliable):** the command reads the instance's debug log to see exactly what the storefront asked the search engine for (filters, sort, page size, which products count), then asks SCAPI with the same settings. The two are then compared like for like, and the log also shows which engine served each search. Debug logging often runs for 10 minutes only, so the user turns it on when the command asks, right before the ACS on searches, not before the run, and can turn it off once the command says it is not needed. Only a few searches, picked from the query list (the sort searches, a product type, a misspelling, a nonsense control, one that failed last time), load while it is on, so the log stays small enough to read; the parameters learned from them are used for the others. It is read with ACS on only: with ACS off every search should be native search (`"log-acs-off": true` reads it then too, to confirm none went through Cimulate) (never change it yourself), and types a Business Manager username and its WebDAV access key into the command's hidden prompt (never in the chat). The log is only read; nothing on the instance changes, and the key is not saved.
   - **Without the server log:** nothing extra to set up. The command works out the settings from the result counts the storefront shows, which works in most cases but is a best guess. The engine per search then comes from the page: the sort menu, or Category: <ID> when the URL carries a cgid.

   Reading the log has limits: debug logging covers every system logger, so the log is large and WebDAV downloads all of it, which is why only a few searches are logged. If the WebDAV login fails or the read finds no search lines, the command says so and continues without the log; nothing has to be rerun.

   With the log, it also needs the instance host (for example `<instance>.demandware.net`).

9. **Instance.** Confirm that this is a sandbox or development instance where Agentic Commerce Search may be switched off for a while, since that changes what every shopper on the site gets, and that ACS is on now.

Write the non-secret values. `storefront-test.json` uses the command's long option names:

```json
{
  "base-url": "https://www.example.com",
  "search-path": "/search",
  "queries-file": "queries.txt",
  "limit": "24",
  "tenant-id": "<tenant-id>",
  "short-code": "<short-code>",
  "site-id": "<site-id>",
  "slas-client-id": "<slas-client-id>",
  "slas-client-type": "private",
  "sample-queries": ["<query>", "<query>", "<query>"],
  "acs-sort-queries": ["<conversational query>", "<conversational query>"],
  "native-sort-queries": ["<category query>", "<category query>"]
}
```

For a storefront-only run, leave out `tenant-id`, `short-code`, `site-id`, and the `slas-client-*` keys, and add `"storefront-only": true` (so a `dw.json` or `SFCC_*` variables in the environment do not turn SCAPI back on). Add `"locale"`, `"currency"`, or `"redirect-uri"` when given, and `"log-server": "<instance host>"` for the server log. With SCAPI, the command writes `dw.json` from these values when the folder has none, so later `b2c search` commands use the same site. Write the agreed queries to `queries.txt`, one per line (or put them in the file as `"queries": ["...", "..."]`; the command saves those to `storefront-queries.txt`). The command prints the numbered list of queries with the other inputs before it sends any request.

Check the WebDAV login the same way when the server log is used: `[ -n "$SFCC_USERNAME" ] && [ -n "$SFCC_PASSWORD" ] && echo WebDAV login set || echo WebDAV login missing`.

Repeat the values back as a short table, with each login as "asked for by the command" or "set", never the value, and **wait for a yes**.

## Step 3: Install Playwright

Once per folder, if `node_modules/playwright` is missing:

```bash
npm init -y >/dev/null && npm install playwright && npx playwright install chromium
```

## Step 4: Run both phases with one command

**Start the run yourself**; the user does not type a command. The inputs were confirmed in step 2, so pass `--yes`. Add `--headed` if they want to watch the browser search. Each phase first loads every query once as a full page, skipping third-party scripts such as analytics and reviews (`--all-requests` loads them), reads the server log once, only the part written during those searches, and then loads the sorted pages. With the server log, the command pauses before the ACS on searches (and the ACS off ones with `log-acs-off`) with "Turn debug logging on in Business Manager now"; relay it to the user, who presses Enter in the Terminal, and relay the searches it picked for the log, with their roles, and "debug logging is not needed" when it comes, right after those searches: the user turns it off then, so the other searches load faster. The log is read after the other searches, because a WebDAV read slows the instance. A slow instance can take `--timeout 90000` (page load timeout in ms). Each query is loaded once as a full page (default order, screenshot, filters); the sorts run on the sort searches only (every storefront option with ACS on, price low to high with ACS off), read from the HTML only, several queries at a time (`--concurrency`, default 4), and skipped for queries with no results. The filters, variants, and prices tables list only the sample searches. With 20 or so queries a phase takes a few minutes.

- **Logins already set** in this session's environment (step 2 printed "set" for each one the site needs): run it in the background and write the output to `run.log`:

  ```bash
  cd <working folder> && node "$S/run-storefront-test.mjs" --config storefront-test.json --yes > run.log 2>&1; echo "== exit $?" >> run.log
  ```

- **A login is missing, on macOS:** open a Terminal window that runs it, so the command can ask for the storefront username and password (hidden) and, if needed, the SLAS client secret (hidden):

  ```bash
  "$S/open-terminal-run.sh" <working folder> --config storefront-test.json --yes
  ```

  Tell the user: "A Terminal window opened. Type the storefront username and password there (the password is hidden), and with the server log the Business Manager username and WebDAV access key (hidden); I am following the run from here." The output also goes to `<working folder>/run.log`, which ends with `== exit <status>`.

- **Storefront only:** always use the Terminal window above (or the user's own terminal), even when every login is set. Without SCAPI the command cannot read the ACS state, so it asks the user to press Enter there once ACS is on, once it is switched off and saved, and once it is back on. Relay each "Press Enter" pause from `run.log`. Run in the background, it can only tell that ACS went off from the sort menu, and cannot tell it is back on.
- **Otherwise** (not macOS, no logins set): give the user the command to run in their own terminal: `cd <working folder> && node <S>/run-storefront-test.mjs --config storefront-test.json`, with the full paths.

Follow `run.log` while it runs (for example with the Monitor tool, waiting for `== exit`, `ERROR:`, `Now turn Agentic Commerce Search OFF`, `back ON`, `Press Enter`, `NOTE:`, `still lists the ACS options`, `Turn debug logging on`, and `no search lines found`), and relay each pause to the user in the chat as it comes. With the server log, relay steps 7d and 7e as they come: the engine counts per phase, searches not served by ACS with ACS on, ACS requests not answered, with `log-acs-off`, any search that went through Cimulate with ACS off (none should; the switch has not taken effect, so ask the user to check it is saved and clear the page cache before rerunning `--phase off`), and the SCAPI capture options built from the storefront's ACS request (7e). Relay step 7f, with or without the log: whether SCAPI captures should use `--refine orderable_only=true` to match the storefront, and on how many queries the totals matched. "No search lines found" means debug logging was off; ask the user to turn it on and rerun the phase. Relay the NOTE that the storefront pages made no SCAPI requests: the page is built on the server (for example SFRA), so the SCAPI columns show SCAPI on its own, not what the page asked for, and `"storefront-only": true` leaves SCAPI out next time. Never read the password from the log or the window; the command never prints it.

The command:

1. checks that ACS is serving (storefront only: asks the user to confirm in Business Manager), then captures the storefront, and with SCAPI also the Shopper Search API, with ACS on, and builds the report;
2. prints where to switch Agentic Commerce Search off: Business Manager > Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences, Enable Agentic Commerce Search off, save (some releases have it under Merchant Tools > Search > Search Preferences). **The user switches it; never do it yourself.** It then checks `b2c search status` every 30 seconds until ACS reports not serving (storefront only: waits for the user to press Enter);
3. probes the page with ACS off, and probes again every 30 seconds while the sort menu still lists the ACS sort IDs (a cached page: the user clears the site's page cache in Business Manager > Administration > Sites > Manage Sites > <site> > Cache, or waits);
4. captures the storefront with ACS off and builds the full report;
5. asks the user to switch ACS back on and waits until status reports serving (storefront only: until the user presses Enter).

Each wait lasts up to 30 minutes (`--wait-minutes <n>`). When it runs out, the captures so far are kept; the user runs the same command with `--phase off` to do phase 2 alone. `--phase on` and `--phase off` run one phase each.

It stops with a message when a check fails. Relay the message and the fix:

| Stops at                             | Meaning and next step                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| ACS is not serving                   | ACS is off or not ready. Follow `b2c-cli:b2c-search` step 1; the user turns it on in Business Manager, then runs the command again              |
| HTTP 401                             | Wrong or missing storefront login                                                                                                               |
| No product tiles read                | Open the probe screenshot; for non-SFRA markup, see `b2c-cli:b2c-storefront-search` step 2 for the selector options                             |
| b2c search status failed / Missing … | Wrong site, short code, or SLAS client, or a private client without a secret; check with `b2c setup inspect` and `b2c-cli:b2c-slas`             |
| WebDAV login failed / access denied  | Wrong Business Manager user or access key, or the user lacks read access to Logs (WebDAV Client Permissions); the run continues without the log |
| ACS still serves after the wait      | The switch was not saved or has not taken effect; once status reports not serving, run with `--phase off`                                       |
| Sort menu still lists the ACS IDs    | The page cache was not cleared within the wait; clear it, then run with `--phase off`                                                           |

When it finishes, check the "Failed searches per file" lists it printed, and have the user rerun the phase if searches failed. If the last wait ran out, remind the user to switch Agentic Commerce Search back on and check with `b2c search status`.

## Step 7: Hand back

Open the report (`open storefront-acs-report.html`) and summarize it from the captures, reading it as `b2c-cli:b2c-storefront-search` "Reading the report" describes: the search parameters the storefront applied (step 7a of the output and the notice under the report heading; suggest the matching `--refine` for the API captures), the searches served as a category or redirected (step 7b), the filters or query changes the API reported applying on its own (step 7c), the number of problems in the box at the top and the list it opens, the engine that served each storefront search and whether every ACS request was answered (table 1's Engine column; the ACS requests table lists the logged searches, when read), the API capture with the storefront's parameters and whether its request matched, the overlap numbers per pair and order, queries with zero results or redirects, price order problems, total count gaps, filters only one side offers, variant differences between the API and the tiles, the top-10 price check in table 1, and likely causes as things to check. For a storefront-only run, leave out the SCAPI parts (7c, 7e, 7f, table 4, and the price check in table 1) and summarize ACS on against ACS off. Do not declare a pass or fail. List the files written, and say what is left, if anything.

To run again later, the same command reuses `storefront-test.json`; only the logins are asked for again. Add `--phase on` or `--phase off` to redo one phase.

## Related Skills

- `b2c-cli:b2c-storefront-search` - The storefront test step by step, capture options, and how to read the report
- `b2c-cli:b2c-search` - Shopper Search API captures, `status`, `diff`, and `analyze`
- `b2c-cli:b2c-acs-test` - API-only ACS test
- `b2c-cli:b2c-slas` - Find or create the SLAS client
