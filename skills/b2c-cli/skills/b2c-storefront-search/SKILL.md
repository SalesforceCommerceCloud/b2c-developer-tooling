---
name: b2c-storefront-search
description: Compare what a B2C Commerce storefront search results page shows with Agentic Commerce Search on and with it off, next to the Shopper Search API with Agentic Commerce Search (semantic) and native (lexical) search. Captures the storefront page for a query list with a bundled Playwright script, stops for the user to turn Agentic Commerce Search off in Business Manager, captures again, and builds a user-friendly HTML report with the four columns side by side per query, including the price sorts. Use this skill whenever the user wants to see what shoppers get on the site before and after switching Agentic Commerce Search off or on, check the storefront search page against the Shopper Search API, check that price sorting works on the storefront, or wants an HTML or shareable storefront search comparison report, even if they just say "check the storefront search with ACS on and off".
---

# B2C Storefront Search Skill

Compare four views of the same queries in one HTML report:

| Column                   | Source                                                                                      | Captured         |
| ------------------------ | ------------------------------------------------------------------------------------------- | ---------------- |
| **Storefront · ACS on**  | The storefront search results page, read with Playwright (`scripts/capture-storefront.mjs`) | Phase 1, ACS on  |
| **Storefront · ACS off** | The same page and queries                                                                   | Phase 2, ACS off |
| **API · ACS**            | Shopper Search API, `--search-mode semantic` (`b2c search capture`)                         | Phase 1, ACS on  |
| **API · Native**         | Shopper Search API, `--search-mode lexical`                                                 | Phase 1          |

The report is built by `scripts/build-report.mjs` in this skill. Like `b2c search diff`, it reports differences only and gives no pass or fail verdict.

## Rules

- Ask for every missing value and wait. Never guess a storefront URL or reuse one from another project.
- The storefront password goes in `SFCC_STOREFRONT_USER` and `SFCC_STOREFRONT_PASSWORD` in the user's shell. Never pass it as a flag, write it to a file, or print it. If the user pastes it into the chat, do not repeat it; ask them to export it in their terminal and restart the session from that terminal (`claude --continue` keeps the conversation), or to run the capture themselves with `! SFCC_STOREFRONT_USER=... SFCC_STOREFRONT_PASSWORD='...' bash <script>` on one line.
- Never change Business Manager, including the Agentic Commerce Search switch. Tell the user exactly what to change, stop, and wait for them to say it is done. Verify with `b2c search status` before you continue.
- Keep captures, screenshots, and the report out of version control; they contain site and product data.

## Procedure

### 0. Inputs

Reuse what `b2c-cli:b2c-acs-test` or `b2c-cli:b2c-search` already collected (`dw.json`, `queries.txt`, and any `scapi-*.json` captures; read their settings with `jq -c .request scapi-semantic.json`). Ask for what is missing:

- The storefront origin, for example `https://www.example.com`, and the search page path if it is not `/search` (SFRA sites with a site path use `/s/<SiteID>/search`). Ask for one search results URL from the browser when unsure; it shows the path and the query parameter.
- Whether the storefront is password protected. If so, check without printing: `[ -n "$SFCC_STOREFRONT_USER" ] && [ -n "$SFCC_STOREFRONT_PASSWORD" ] && echo set || echo missing`.
- That this is a sandbox or development instance where the user may switch Agentic Commerce Search off for a while. Switching it off changes what every shopper on that site gets.

Repeat the values back and get a yes before the first request.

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

Continue only when `Agentic Commerce Search:` reads `serving` (see `b2c-cli:b2c-search` step 1 for the other results). Then capture one query with a screenshot and check that tiles, totals, and the sort dropdown are read:

```bash
printf 'jam\n' > probe.txt
node "$S/capture-storefront.mjs" --base-url https://www.example.com --queries-file probe.txt --screenshots . --output probe-acs-on.json
jq '.results[0] | {status, total, hits: (.hits | length), first: .hits[0], sortingOptions, sortingOptionLabels, finalUrl}' probe-acs-on.json
```

| Result                                     | Action                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `status` 401                               | The storefront password is missing or wrong; ask the user to export it (a stray newline inside the quotes also gives 401)            |
| `hits` 0 but the screenshot shows products | The tile markup differs from SFRA. Read the page or the screenshot and pass `--tile-selector`, `--name-selector`, `--price-selector` |
| `total` missing or wrong                   | Pass `--total-selector` for the element that shows the result count                                                                  |
| More tiles than results                    | Recommendation slots or other result tabs are counted; pass `--exclude-selector` for their containers                                |
| `sortingOptions` empty                     | Pass `--sort-selector` for the sort dropdown options                                                                                 |
| `finalUrl` is a category or product page   | The query has a search redirect; the report flags it                                                                                 |

The defaults fit SFRA (`.product[data-pid]` tiles, `select[name=sort-order]`, `srule` sort parameter, `sz` page size). Use `--search-path`, `--query-param`, `--sort-param`, and `--size-param` for other URL shapes. `--network-log network.json` records the requests the browser makes (no headers, bodies, or parameter values) and flags Shopper API and Cimulate calls; an SFRA page searches on the server, so it shows no search calls either way.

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
- **API · ACS**: the IDs in `scapi-semantic.json`.
- **API · Native**: the IDs in `scapi-lexical.json` (for example `BestMatches`, `PriceLowtoHigh`, `PriceHighToLow`). Native search does not know the ACS IDs and can silently fall back to its default order.
- **Storefront · ACS off**: read in phase 2 from the ACS-off probe. With ACS off the storefront offers the site's native sorting rules, not the ACS IDs.

If an ID comes back empty, show the user the IDs and labels the capture lists (`b2c-cli:b2c-search` step 4) and ask which to use.

### 4. Phase 1: capture with ACS on

Use the same `queries.txt` and the same limit (default 24) everywhere, and take the captures in one session:

```bash
SF=https://www.example.com
REL=$(sort_id probe-acs-on.json relevance); ASC=$(sort_id probe-acs-on.json asc); DESC=$(sort_id probe-acs-on.json desc)
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS on" --output storefront-acs-on.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS on" --sort "$REL"  --output storefront-acs-on-relevance.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS on" --sort "$ASC"  --output storefront-acs-on-price-asc.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS on" --sort "$DESC" --output storefront-acs-on-price-desc.json

b2c search capture --queries-file queries.txt --limit 24 --search-mode semantic --output scapi-semantic-24.json
b2c search capture --queries-file queries.txt --limit 24 --search-mode lexical  --output scapi-lexical-24.json
for d in relevance asc desc; do
  b2c search capture --queries-file queries.txt --limit 24 --search-mode semantic --sort "$(sort_id scapi-semantic-24.json $d)" --output scapi-semantic-24-$d.json
  b2c search capture --queries-file queries.txt --limit 24 --search-mode lexical  --sort "$(sort_id scapi-lexical-24.json $d)"  --output scapi-lexical-24-$d.json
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
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS off" --sort "$REL"  --output storefront-acs-off-relevance.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS off" --sort "$ASC"  --output storefront-acs-off-price-asc.json
node "$S/capture-storefront.mjs" --base-url $SF --queries-file queries.txt --label "Storefront · ACS off" --sort "$DESC" --output storefront-acs-off-price-desc.json
```

Optionally capture `scapi-lexical-24-acs-off.json` the same way and `b2c search diff scapi-lexical-24.json scapi-lexical-24-acs-off.json`: native search should not change when ACS is switched off, so any difference points at catalog, price, or inventory changes between the phases.

Then tell the user phase 2 is done and remind them to turn Agentic Commerce Search back on. Run `b2c search status` once they have, and report what it says.

### 7. Build the report

Each `--set` is one tab: `<name>|<label>=<capture.json>|...`. `--pairs` picks the columns compared, by position, and `!` flags queries whose overlap is below 50%:

```bash
four() { echo "$1|storefront-acs-on$2.json|storefront-acs-off$2.json|API · ACS=scapi-semantic-24$2.json|API · Native=scapi-lexical-24$2.json"; }
node "$S/build-report.mjs" --title "<SiteID> storefront search: Agentic Commerce Search on vs off" --output storefront-acs-report.html \
  --subtitle "What the storefront search page shows with Agentic Commerce Search on and off, next to the Shopper Search API with ACS (semantic) and native (lexical) search." \
  --pairs "1:2,1:3!,2:4!,3:4" \
  --set "$(four 'Default order' '')" \
  --set "$(four 'Relevance' -relevance)" \
  --set "$(four 'Price: low to high' -price-asc)" \
  --set "$(four 'Price: high to low' -price-desc)"
open storefront-acs-report.html
```

Column labels come from each storefront capture's `--label`. `--k` sets the overlap depth (default 10) and `--show` the products listed per column (default 12). To build a report before phase 2, leave the ACS-off file out of each set and use `--pairs "1:2!,1:3,2:3"`.

`b2c search diff storefront-acs-on.json storefront-acs-off.json` also works on storefront captures; `b2c search analyze` accepts Shopper Search captures only.

## Reading the report

- **Storefront · ACS on ↔ ACS off**: how much switching Agentic Commerce Search changes what shoppers see. Read the totals and zero results with it: queries that return nothing with one engine and products with the other are the ones shoppers notice.
- **Storefront · ACS on ↔ API · ACS** and **Storefront · ACS off ↔ API · Native**: each storefront phase should be close to the API column for the same engine. Low overlap points at storefront logic on top of the search (sorting rules, merchandising, search redirects, tile filtering), a different page size, cached pages, or a different engine serving the page.
- **Storefront shows nothing, API has results**: check the screenshot first; a selector miss looks the same as an empty page.
- **Same name elsewhere, different product ID** (yellow): the same product family under different IDs, for example a variation group and its master. It lowers overlap without being a ranking difference.
- **Price order**: a price sort whose shown prices are not in the requested direction is flagged. Master and set tiles show their lowest price, and storefront tiles may show a price range or a sale price.
- **Sort options and facets**: the panel on each tab lists the sort options each column offered; with ACS off, the storefront menu should list the site's native sorting rules.
- **Redirected**: the storefront sent the query to another page (a search redirect), so it has no result list to compare.

Summarize per tab: the overlap numbers, the queries flagged in the Notes column (failures and zero results first), and likely causes as things to check. Do not declare a pass or fail.

## Related Skills

- `b2c-cli:b2c-acs-test` - Guided start: collects the site, SLAS client, and queries
- `b2c-cli:b2c-search` - Shopper Search captures, `status`, `diff`, `analyze`, and the API-only report
