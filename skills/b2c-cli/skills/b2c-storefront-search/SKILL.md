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
  "sample-queries": ["<query>", "<query>", "<query>"]
}
```

`sample-queries` are the sample searches for the detailed checks: the relevance and price sorts, on the storefront and the API, run for those queries only, and the report compares filters, variants, and prices for them only (3 to 5 that cover variation groups, another category, sets, and a multi-word query are enough). Results and totals cover every query. Leave it out to run every check on every query. `sort-queries` (`--sort-query`) is the older name and still works.

The status check and the API captures run `b2c search status` and `b2c search capture` from `b2c-cli:b2c-search`, so the command also needs the tenant, short code, site, and SLAS client. It takes them from the file, `SFCC_*` variables, or `dw.json` (in that order), asks for what is missing, writes `dw.json` when the folder has none, and passes them as flags. A private client's `SFCC_SLAS_CLIENT_SECRET` is asked for, hidden, when it is not set; secrets in the file are rejected. Add `locale`, `currency`, or `redirect-uri` (public clients) when needed. `/acs-storefront-check` (`b2c-cli:acs-storefront-check`) collects all of this and gives the user the command.

**Storefront only.** The SCAPI comparison is optional. When none of tenant, short code, site, and SLAS client is set (or with `--storefront-only`, `"storefront-only": true` in the file), the command tests the storefront only, ACS on and off: no SCAPI captures, no `b2c search status`, and a report with the two storefront columns (tables 4 and 5, against SCAPI, are left out). In a terminal it asks first, and explains that the choice depends on the storefront technology: PWA Kit and other headless storefronts call SCAPI from the browser, so SCAPI explains the page; SFRA and SiteGenesis build the page on the server and do not call SCAPI, so SCAPI is a separate channel there. When SCAPI is captured and the storefront pages made no SCAPI requests, step 6 prints a NOTE saying so. Without the status check, the command asks the user to press Enter once ACS is on, once it is off, and once it is back on; run in the background, it detects ACS off from the storefront sort menu only (the ACS sort IDs from the ACS-on probe are gone), so run it in a terminal.

```bash
node "$S/run-storefront-test.mjs" --config storefront-test.json
```

It asks for the storefront login and the SLAS client secret when they are not set, shows the inputs and asks to continue (`--yes` skips that), then runs phase on, waits while the user switches ACS off, runs phase off, and builds one report. Each phase:

1. checks with `b2c search status` that ACS is `serving` (phase on) or `not serving` (phase off), and stops otherwise (storefront only: asks the user to confirm in Business Manager);
2. probes the page with the first query, and stops on HTTP 401, when no tiles are read, or (phase off) when the sort menu still lists the ACS sort IDs because the page is cached (with both phases it probes again every 30 seconds while the user clears the cache);
3. captures the storefront in one browser session, several queries at a time (`--concurrency`, default 4): each query once as a full page in the default order, with a screenshot in `shots-acs-<phase>/`, and the relevance and price sorts it offers as the HTML only (no images, scripts, or trackers; skipped for queries with no results);
4. phase on only: captures the Shopper Search API with ACS and native search, each with its own sort IDs (`--skip-api` and storefront only skip this);
5. lists failed searches per file and builds `storefront-acs-report.html`.

Between the phases it prints where to switch Agentic Commerce Search off in Business Manager and checks `b2c search status` every 30 seconds until ACS reports `not serving`; after phase off it asks the user to switch ACS back on and waits until it reports `serving`. It never changes Business Manager. Each wait lasts up to 30 minutes (`--wait-minutes`); when it runs out, the captures so far are kept, and `--phase off` runs the second phase alone. `--phase on` or `--phase off` runs a single phase. When an agent starts the run and a login is not set, `scripts/open-terminal-run.sh <working folder> --config storefront-test.json --yes` (macOS) opens a Terminal window where the command asks for the logins with hidden input, and writes the output to `run.log`, ending with `== exit <status>`.

`--force` continues past a check that does not match, `--headed` shows the browser, and `--help` lists the other options (`--search-path`, `--probe-query`, `--status-query`, `--limit`, `--report`). Run it in the user's terminal when it should ask for the login; from this session, the login must already be in the environment or on the command line with `!`. The steps below are the same run by hand.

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

A capture that does not exist yet is shown as "Not captured yet", so the same command builds a phase 1 report before ACS is switched off; run it again after phase 2. `--api-suffix` changes the `-24` in the API file names, and `--title` the title.

`b2c search diff storefront-acs-on.json storefront-acs-off.json` also works on storefront captures; `b2c search analyze` accepts Shopper Search captures only.

## Reading the report

A box at the top gives the number of problems identified, by level (fix first, look into, good to know), and opens the list of problems in place when clicked (collapsed by default); each problem says what shoppers would notice and what to check, with a link to the table with the details. The page has five tables (three when storefront only), each with one column per source (Storefront · ACS on, Storefront · ACS off, SCAPI · ACS, SCAPI · Native) and a **Comparison** column of short pointers:

1. **Search results**: one row per query, with buttons for the default order, relevance, and the two price sorts. Each column shows the total products found (on the storefront, the "of 137" number on the page) and the first 5 products (the rest of the top 10 behind "Show more"). Green marks a product that is also in the top 10 of the column it is compared with: ACS on with ACS off, SCAPI · ACS with the storefront with ACS on, and SCAPI · Native with the storefront with ACS off. Yellow marks the same name under another product ID. The comparison says how many of the top 10 are the same for each pair, and flags zero results, search redirects, large count gaps, and lists not in price order.
2. **Sorting and sort options**: one row per order with the sort ID each source used, whether the price order is correct (and the queries where it is not), zero results, and the average number of the same products per pair; then the sort options each source offers.
3. **Filters (facets)**, for the sample searches: the filters each source offers per query with the number of values, the filters only one side of a pair has, and value count gaps. Filters match by attribute ID or label, so `manufacturerSKU` labelled Product Type matches a storefront filter called Product Type.
4. **Products and variants**, for the sample searches: the product ID and hit type the API returns (`variation_group`, `bundle`, the represented variant) next to the tile ID, badges, swatches, and stock state the page shows. Storefront ACS on is compared with SCAPI · ACS and ACS off with SCAPI · Native: how many API products are on the page, how many variation groups show as their master tile, products where the API represents a variant the tile does not show (such as a case pack), and products matched by name only.
5. **Prices**, for the sample searches: the API price next to the tile price for the same product, with the same pairs. It lists the products whose prices differ, and the tiles that show a price range or a list price where the API returns one price.

How to read the pairs:

- **Storefront ACS on vs off**: how much switching Agentic Commerce Search changes what shoppers see. Queries that return nothing with one and products with the other are the ones shoppers notice.
- **Storefront ACS on vs SCAPI · ACS** and **Storefront ACS off vs SCAPI · Native**: each storefront phase should be close to the API with the same engine. A low number points at storefront logic on top of the search (sorting rules, merchandising, search redirects, tile filtering), a different page size, cached pages, or a different engine serving the page.
- Storefront tiles carry the master product ID where the API returns the variation group (`100410` and `VG-100410`); the report matches them. Product sets and case packs under other IDs still show as yellow.
- **Price order**: master and set tiles show their lowest price, and storefront tiles may show a price range or a sale price, so a correct sort can look out of order.
- **Sort options**: with ACS on, the storefront menu should list the ACS options; with ACS off, the site's native sorting rules. If the ACS-off menu still lists the ACS options, the page is probably cached.
- **Applied filters** (the notice under the heading): refinements the storefront applies that the search URL does not carry, such as a default `isRecipe=false`. The API columns are captured without them, so add them to the API captures with `b2c search capture --refine <attribute>=<value>` (the API attribute ID can differ, for example with a `c_` prefix) to compare like for like.
- **Totals**: the storefront count can differ from the API count with the same engine when the storefront adds refinements or filters products (for example orderable only) before searching. A large gap between ACS on and off is the change shoppers see in "Showing 24 of N".
- **Filters**: the storefront usually shows the filters the search returns, so a filter only on the API side points at storefront configuration (hidden refinements, a category filter built by the page). An older storefront capture without filters asks for a recapture.
- **Variants and prices**: the API prices a variation group or a represented variant; the tile may show the master's lowest price, a range, or the price of the default variant. A price that differs for the same product, or a tile that shows another variant than the API represents, is a hydration difference to check in the tile template and price books.
- **Storefront shows nothing, API has results**: check the screenshot first; a selector miss looks the same as an empty page.

Summarize the comparison numbers per order, the queries with zero results or redirects first, and likely causes as things to check. Do not declare a pass or fail.

## Related Skills

- `b2c-cli:acs-storefront-check` - One-command start: collects every input up front and runs both phases with `run-storefront-test.mjs`
- `b2c-cli:b2c-acs-test` - Guided start: collects the site, SLAS client, and queries
- `b2c-cli:b2c-search` - Shopper Search captures, `status`, `diff`, `analyze`, and the API-only report
