---
name: b2c-search
description: Test Agentic Commerce Search (semantic) against native (lexical) search on a B2C Commerce site through the Shopper Search API with `b2c search status`, `capture`, `diff`, and `analyze`. Use when the user wants to start or set up an ACS test, check whether ACS is serving, compare the two engines or a before and after change, or check sorts, facets, overlap, and empty results.
---

# B2C Search Skill

Test Agentic Commerce Search (ACS, the semantic engine) against native (lexical) search through the Shopper Search API. `b2c search status` checks whether ACS is serving a site, `b2c search capture` runs a query list through `productSearch` and saves the ranked results with their prices, refinements, and sorting options, `b2c search diff` compares two captures query by query, and `b2c search analyze` compares a native and a semantic capture and lists findings with likely causes, and `b2c search report` turns the captures into one HTML page. `diff` and `analyze` report differences only and have no pass or fail verdict, so summarize what changed and let the user decide what is acceptable.

This skill covers the API only. To compare the storefront search page as well, and to compare it with Agentic Commerce Search on and off, use the `b2c-storefront-search` skill.

> **Tip:** If `b2c` is not installed globally, use `npx @salesforce/b2c-cli` instead (e.g., `npx @salesforce/b2c-cli search status --query "red dress"`).

## Configuration

`search status` and `search capture` search as a guest shopper with a SLAS token. They do not use an Account Manager API client. Values resolve from `dw.json` / `SFCC_*` env vars / the active instance; add flags only to override configured values:

- `--tenant-id` / `SFCC_TENANT_ID` / `tenantId`
- `--short-code` / `SFCC_SHORTCODE` / `shortCode`
- `--site-id` / `SFCC_SITE_ID` / `siteId`
- `--slas-client-id` / `SFCC_SLAS_CLIENT_ID` / `slasClientId`
- `--slas-client-secret` / `SFCC_SLAS_CLIENT_SECRET` / `slasClientSecret` (private clients only)

The SLAS client needs the `sfcc.shopper-product-search` scope and the site in its channels. A public client gets the token through PKCE, so `--redirect-uri` must match a URI registered on the client (default `http://localhost:3000/callback`). To find or create a client, see the `b2c-slas` skill. Run `b2c setup inspect` to see resolved values (see the `b2c-config` skill). `search diff` and `search analyze` read local files and need no configuration.

## Procedure

Rules for the whole test:

- Ask for every missing value and wait for the answer. Never guess a value or reuse one from another project.
- Never ask for a secret in the chat, and never print or write one. The user sets `SFCC_SLAS_CLIENT_SECRET` in their own shell; if it is missing, tell them to set it in the shell the agent runs in.
- Never change Business Manager. Tell the user what to change and wait.
- Keep captures out of version control; they contain site details and product data.

### 0. Collect the inputs

Work in an empty folder outside any repository, for example `~/acs-test`. Before any command, run `b2c setup inspect` and list what is already resolved. **Ask the user for every value that is missing, and wait for the answers.** Do not guess or reuse values from another project:

- The goal: (a) before and after turning Agentic Commerce Search on, or (b) ACS is already on and they want to compare the engines.
- Tenant ID, short code, and site ID.
- The SLAS client ID, and whether the client is public or private. For a private client, tell the user to set `SFCC_SLAS_CLIENT_SECRET` in their shell; never ask them to paste the secret into the chat or write it to a file.
- The locale and currency to test, if they differ from the site defaults.
- Whether Business Manager shows Merchant Tools > Agentic Commerce Search for the site, and whether ACS is off, provisioning, or on.

Pass values that are not configured as flags, or have the user add them to their configuration (see the `b2c-config` skill); do not write a configuration file. Repeat the values back as a short summary, without secrets, and get a yes before step 1. If the user has no SLAS client, use the `b2c-slas` skill to find or create one first.

### 1. Check that Agentic Commerce Search is serving

Run `status` with two or three multi-word queries that match products in the catalog (1 to 5 are allowed, and each sends three requests). Single-word queries can be served by native search even when ACS is on, so they cannot show whether ACS serves the site.

```bash
b2c search status --query "red dress" --query "men's running shoes" --query "gift for a runner"
```

The table lists each request and the engine that served it (`Served by`). Below it, `Agentic Commerce Search:` reads `serving`, `not serving`, or `unknown`, and `Site default engine:` names the engine that answers requests that do not pin a search mode (`semantic`, `lexical`, `mixed`, `unreported`, or `failed`). With `--json`, read `agenticCommerceSearch` (`serving`, `not-serving`, or `unknown`), `siteDefault`, `semanticRequests`, `probes`, and `warnings`. Relay every warning to the user.

| Result        | Meaning                                                                                                                                    | Action                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `serving`     | A semantic request was served by ACS                                                                                                       | Continue with step 2                                    |
| `not-serving` | The API rejected `searchMode=semantic`, or multi-word semantic requests fell back to native search: ACS is off, provisioning, or not ready | **Stop and ask the user** (below)                       |
| `unknown`     | The requests do not settle it: only single-word queries fell back, the API did not report the engine, or requests failed                   | **Ask the user to confirm in Business Manager** (below) |

`serving` says ACS answers when asked. If `Site default engine` is `lexical` or `mixed`, requests that do not pin a search mode still get native search for some or all queries, which is what shoppers get. The captures below pin `--search-mode`, so they still compare the two engines; tell the user.

**`not-serving`: stop here.** A semantic capture now would compare native search with itself. Do not change Business Manager yourself. Tell the user:

- ACS is not serving this site. To turn it on, open Business Manager, go to Merchant Tools > Agentic Commerce Search, choose the site in the Site dropdown, then Search Dashboard > Go to Search Preferences > Enable Agentic Commerce Search. Some releases put Search Preferences under Merchant Tools > Search > Search Preferences. Provisioning has to finish first, and `status` keeps reporting `not-serving` until it completes.
- If Business Manager has no Merchant Tools > Agentic Commerce Search menu, the feature is not available on that instance yet. Stop, and tell the user to ask their Salesforce account team to make it available. Do not call this a permissions problem. Only when the menu is there but the Enable toggle is read-only does their Business Manager role need write access to the Agentic Commerce Search module.

For goal (a), before and after: capture the native baseline now (steps 2 and 3 with `--search-mode lexical`), then stop for the user to turn ACS on. Otherwise wait for the user to say ACS is on, then run `status` again. Continue only when it reports `serving`.

**`unknown`: ask first.** Read the warnings; they say which case applies. If you used single-word queries, run `status` again with multi-word ones. If requests failed, check the site ID, the SLAS client, and `--locale` and `--currency`. If the API did not report the engine that served each request (`effectiveSearchMode`), fallbacks cannot be detected. If it stays `unknown`, ask the user to confirm in Business Manager (Merchant Tools > Agentic Commerce Search > Search Dashboard) that ACS is enabled and provisioning has finished, and wait for the answer. If they confirm, continue and say in the report that the engine could not be verified from the responses. If that menu does not exist, the feature is not available on the instance yet; handle it as `not-serving`.

### 2. Choose the queries

Ask the user for the queries that matter to them (top searches, zero-result searches, complaints) and complete the list so it covers:

- single words and product types (`shirt`), where semantic search can fall back to native
- multi-word and attribute queries (`red dress`, `black leather boots`)
- descriptive or intent queries (`warm jacket for hiking`, `gift for a runner`), where semantic search is expected to differ most
- synonyms and misspellings (`sneakers` and `trainers`, `shrit`)
- brand names, product names, and IDs, where native search is often strong
- queries known to return few or no results

Fifteen to thirty queries show patterns. Write them to `queries.txt`, one per line (`#` starts a comment), and use that same file for every capture.

Shoppers also reach products by browsing category pages, which use the same sorting options without a search phrase. **Ask the user** for two or three category IDs shoppers browse, as in the `cgid` of a category page URL. Prefer categories that list products over top-level landing categories, whose pages can show content instead of a product grid. Write them to `categories.txt`, one per line, and use that file for every browse capture.

### 3. Capture the baselines

```bash
b2c search capture --queries-file queries.txt --search-mode lexical --output scapi-lexical.json
b2c search capture --queries-file queries.txt --search-mode semantic --output scapi-semantic.json
```

Then capture the category baselines. `--categories-file` sends each category ID as the `cgid` refinement without a search phrase, and the capture records `browse: true`:

```bash
b2c search capture --categories-file categories.txt --search-mode lexical --output scapi-lexical-browse.json
b2c search capture --categories-file categories.txt --search-mode semantic --output scapi-semantic-browse.json
```

Check the `Served by` column of the semantic captures before going on. Search requests served by `lexical` are fallbacks, so return to step 1. For browse requests, report the engine that served them as it is: which engine serves a request without a search phrase depends on the platform, so do not stop the run over it. A category with 0 results usually has a wrong ID or no searchable products; ask the user for another.

### 4. Sorting

Native search offers the site's sort rules. ACS replaces them with its three built-in options: AI-Driven Relevance, Price: High to Low, and Price: Low to High. Merchants choose which of them appear, rename them, and set the default order, so take the option IDs from the captures' `sortingOptions`, never from assumed names; `sortingOptionLabels` holds the label shoppers see for each ID. The price sorts need price books, and products without price data do not sort correctly. List the sort option IDs and labels each engine returned:

```bash
jq -r '(reduce .results[] as $r ({}; . + ($r.sortingOptionLabels // {}))) as $l | [.results[].sortingOptions // [] | .[]] | unique[] | [., ($l[.] // "-")] | @tsv' scapi-lexical.json
jq -r '(reduce .results[] as $r ({}; . + ($r.sortingOptionLabels // {}))) as $l | [.results[].sortingOptions // [] | .[]] | unique[] | [., ($l[.] // "-")] | @tsv' scapi-semantic.json
```

Explain to the user which options each engine offers, which only one engine offers, and which shoppers would lose.

Price sorts are tested by default, for both engines, on keyword search and on category browse. A sort can work on search results and not on category pages, or the other way around, so test both. Never type a sort ID from memory: the two engines name them differently (native rules such as `PriceLowtoHigh`, ACS options such as `price-asc`), and an ID the engine does not offer may silently fall back to its default order. Find each engine's ID in the capture it returned, matching the ID and its label on "price" with "low to high" or "asc" for ascending, and "high to low" or "desc" for descending:

```bash
price_sort() { # $1 capture file, $2 asc|desc; prints the first matching sorting option ID
  jq -r --arg d "$2" '(reduce .results[] as $r ({}; . + ($r.sortingOptionLabels // {}))) as $l
    | [.results[].sortingOptions // [] | .[]] | unique[]
    | select((. + " " + ($l[.] // "")) | ascii_downcase | (test("price") and test(if $d == "asc" then "low.?to.?high|asc" else "high.?to.?low|desc" end)))' "$1" | head -1
}
for f in scapi-lexical scapi-semantic scapi-lexical-browse scapi-semantic-browse; do
  echo "$f asc=[$(price_sort $f.json asc)] desc=[$(price_sort $f.json desc)]"
done
```

Check the four results before capturing anything:

- **A semantic search ID is empty** (`scapi-semantic.json`, with queries that returned results): the ACS sort options are probably not set up to show a price sort. Do not report that as a difference between the engines, and do not capture the semantic price sorts yet. **Stop and ask the user** to configure the ACS sort options in Business Manager (Merchant Tools, after provisioning completes; `b2c docs read help-merchant/b2c_acs_configure_sort_options`) so that Price: Low to High and Price: High to Low are shown. Wait for the answer, then recapture `scapi-semantic.json`, run the check again, and continue only when both IDs are found. If an ID does not say whether it sorts by price, capture a few queries with `--sort <id>` and read the **Price order** column, or ask the user, before you conclude there is no price sort.
- **A native ID is empty** (`scapi-lexical.json`): report that the native search has no price sort and ask whether to skip the native price captures.
- **For browse**, use the IDs found in `scapi-lexical-browse.json` and `scapi-semantic-browse.json`. When browse requests are served by `lexical`, the semantic browse capture offers the native IDs, so the semantic browse ID is the native one and an ACS ID such as `price-asc` is not a sort that engine knows. Report which engine served the browse requests rather than asking for ACS setup. Native sort rules can also keep merchandised products first on category pages and sort only the rest, so read the **Price order** column together with the hit prices.

Then capture the price sorts with the IDs found, each engine with its own:

```bash
LEX_ASC=$(price_sort scapi-lexical.json asc);          LEX_DESC=$(price_sort scapi-lexical.json desc)
SEM_ASC=$(price_sort scapi-semantic.json asc);         SEM_DESC=$(price_sort scapi-semantic.json desc)
LEXB_ASC=$(price_sort scapi-lexical-browse.json asc);  LEXB_DESC=$(price_sort scapi-lexical-browse.json desc)
SEMB_ASC=$(price_sort scapi-semantic-browse.json asc); SEMB_DESC=$(price_sort scapi-semantic-browse.json desc)

b2c search capture --queries-file queries.txt --search-mode lexical --sort "$LEX_ASC" --output scapi-lexical-price-asc.json
b2c search capture --queries-file queries.txt --search-mode semantic --sort "$SEM_ASC" --output scapi-semantic-price-asc.json
b2c search capture --queries-file queries.txt --search-mode lexical --sort "$LEX_DESC" --output scapi-lexical-price-desc.json
b2c search capture --queries-file queries.txt --search-mode semantic --sort "$SEM_DESC" --output scapi-semantic-price-desc.json
b2c search capture --categories-file categories.txt --search-mode lexical --sort "$LEXB_ASC" --output scapi-lexical-browse-price-asc.json
b2c search capture --categories-file categories.txt --search-mode semantic --sort "$SEMB_ASC" --output scapi-semantic-browse-price-asc.json
b2c search capture --categories-file categories.txt --search-mode lexical --sort "$LEXB_DESC" --output scapi-lexical-browse-price-desc.json
b2c search capture --categories-file categories.txt --search-mode semantic --sort "$SEMB_DESC" --output scapi-semantic-browse-price-desc.json
```

**Ask the user** whether to add any other option found, for example top sellers or newest, and wait for the answer. Capture an added option for both the queries and the categories.

### 5. Facets

Facets (refinements) are the filters shoppers use to narrow a result list, each value with a count of matching products. List each attribute a capture returned with its label, the most values any query returned, and the number of queries that returned it:

```bash
jq -r '[.results[].refinements[]] | group_by(.attributeId)[] | [.[0].attributeId, (.[0].label // "-"), (map(.values | length) | max), length] | @tsv' scapi-lexical.json
jq -r '[.results[].refinements[]] | group_by(.attributeId)[] | [.[0].attributeId, (.[0].label // "-"), (map(.values | length) | max), length] | @tsv' scapi-semantic.json
```

Explain what you found: the facets both engines return, any only one returns, and the attribute IDs that `--refine` takes (custom attributes start with `c_`). Then **ask the user** and wait for the answers:

1. **Add `--refine orderable_only=true`?** ACS shows products that cannot be ordered by default (its Show Only Orderable Products setting is off), while native search may hide them, depending on the site's Show Orderable Products Only search preference and each product's Searchable If Unavailable setting. Without the refinement, totals and top results can differ because of unavailable products rather than ranking. With it on both engines, the two engines are compared like for like. To compare with what shoppers see on the storefront, use the storefront's own rule instead, which differs per site: the `b2c-storefront-search` skill step 7f finds it from the server log or by comparing SCAPI totals with and without `orderable_only` against the storefront totals. It counts toward the limit of 9 refinements.
2. **Add one or two facet value refinements?** Pick values both engines return with a healthy count, such as a color or a brand. To list the values of one attribute, most frequent first:

   ```bash
   jq -r --arg a c_refinementColor '[.results[].refinements[] | select(.attributeId == $a) | .values[]] | group_by(.value)[] | [.[0].value, (map(.hitCount // 0) | add)] | @tsv' scapi-semantic.json | sort -t$'\t' -k2,2nr | head
   ```

### 6. Capture the variants

Capture each variant on both engines with identical settings. Use the facet `value`, not its label, and quote values that contain spaces or parentheses:

```bash
b2c search capture --queries-file queries.txt --search-mode lexical --refine orderable_only=true --output scapi-lexical-orderable.json
b2c search capture --queries-file queries.txt --search-mode semantic --refine orderable_only=true --output scapi-semantic-orderable.json
b2c search capture --queries-file queries.txt --search-mode lexical --refine c_refinementColor=Red --output scapi-lexical-color-red.json
b2c search capture --queries-file queries.txt --search-mode semantic --refine c_refinementColor=Red --output scapi-semantic-color-red.json
```

Name every file `scapi-<engine>[-browse][-<variant>].json`.

### 7. Compare

```bash
b2c search diff scapi-lexical.json scapi-semantic.json --k 1,5,10
b2c search diff scapi-lexical-price-asc.json scapi-semantic-price-asc.json
b2c search diff scapi-lexical-browse-price-asc.json scapi-semantic-browse-price-asc.json
b2c search diff scapi-lexical.json scapi-semantic.json --json > diff.json
b2c search analyze --scapi-lexical scapi-lexical.json --scapi-semantic scapi-semantic.json --output analysis.json
b2c search analyze --scapi-lexical scapi-lexical-browse-price-asc.json --scapi-semantic scapi-semantic-browse-price-asc.json --output analysis-browse-price-asc.json
```

Run `diff` for each pair and read the results as described below. Compare browse captures only with browse captures: `diff` warns when one side is a browse and the other a keyword search, and `analyze` rejects the mix. Report the sort results for search and for categories separately, for example "price low to high is applied on search results but unordered on 2 of 3 categories". `analyze` adds findings with likely causes. Summarize per variant what changed and what the user should look at. Do not declare a pass or fail.

### 8. Build the HTML report

`b2c search report` [BETA] turns the captures into one plain-language HTML page. It finds every `scapi-lexical<suffix>.json` + `scapi-semantic<suffix>.json` pair in the folder, and `analysis<suffix>.json` when there is one. It only reads them; the captures stay as they are.

```bash
b2c search report --dir . --output acs-report.html
```

`--exclude <regex>` skips suffixes, for example `--exclude '^-24'` for the `-24` captures the `b2c-storefront-search` skill writes; `--title` replaces the default title. The page has two tables, each with an **Agentic Commerce Search** column, a **Native search** column, and a **Comparison** column of short pointers:

1. **Search results**: one row per query, with each engine's result count and first 5 products (the rest of the top 10 behind "Show more"). Products in both top 10 lists are green; the same name under another product ID is yellow. The comparison says how many of the top 10 are the same, whether the first product is the same, and flags zero results and large count gaps.
2. **Sorting, filters, and category pages**: one row per variant, with zero results, whether each price sort is applied (and the queries it is not applied on), and the engine that answered; then the sort options and filters each engine offers, and the ones only one engine offers.

The `analyze` findings are in a collapsed section below the tables.

Tell the user that "same products in top 10" (overlap) counts the products both engines show in their first 10, in any order: 4 of 10 means 4 of the products are in both lists. The report holds product data; keep it out of version control like the captures.

### Other comparisons

To measure a change on one engine, such as a reindex or a search setting, capture before and after with the same settings and `diff` them. If requests with `--search-mode` fail, capture without it; the site default engine then answers.

```bash
b2c search capture --queries-file queries.txt --label before --output before.json
b2c search capture --queries-file queries.txt --label after --output after.json
b2c search diff before.json after.json
```

## Reading the Results

Check these first, because they decide whether the rankings can be compared at all:

- **Served by / `effectiveSearchMode`**: the engine that served each request. `(fallback)` or **Mode fallbacks** above 0 means the requested engine was not used, for example because the semantic index is not ready. A fallback query compares lexical with lexical; report it separately. `-` or `unreported` means the API did not report the engine.
- **Distinct result lists** well below **With hits**, or **Largest shared list** above 1: different queries returned the identical ranked list, so the engine may be ignoring the query text. Report this before any overlap numbers.
- **Failed** and **Zero results**: failed queries have no metrics; zero-result queries show which side found nothing.

Then describe the differences:

- **Overlap@k** (`results.overlap.atK`): share of the top `k` products both sides returned, computed up to the shorter list. Low overlap between lexical and semantic search is normal; in a before/after comparison it shows how much changed.
- **Only B / Only C** (`baselineOnlyIds`, `candidateOnlyIds`): products only one side returned, in rank order.
- **Top-1**, `firstDivergenceRank`, and `displacement.topMovers`: where the order of shared products changed.
- **Refinement differences** and the refinement table (`refinements`, `summary.refinementAttributes`): facets only one side returned, and facet values that differ. A refinement that is **Only B** or **Only C** for every query is one the other side never returns; report it by name.
- **Refinement count differences** (`refinements.changed[].countChanges`): values both sides returned with different hit counts. Between engines that match different products this is expected; it matters when the totals are close or when both captures come from the same engine.
- **Sort options** and **Sorting differences** (`sorting`): sorting options only one side offers. Report options shoppers would lose, for example a top-sellers or newest sort only the baseline offers. ACS shows only the built-in options a merchant enabled, so say when a missing option is a configuration choice rather than an engine difference. Merchants also set the ACS default order: if **Selected sort** shows ACS applying a price or other non-relevance sort by default, the default-order comparison is between two different sorts, so say that before reporting ranking differences.
- **Price order** and **Price B/C** (only when a capture asked for a sort): `ascending` or `descending` shows the price sort was applied; `unordered` on one side means that engine did not sort by the hit price. Do not rely on **Selected sort**: a response can name the requested option even when the hits are not in that order. Hit prices of masters and sets are their lowest price, so a sort by the highest price can read as `unordered`.
- **Totals with and without a sort or refinement** (same engine): a sort should not change the totals, and a refinement can only lower them. Totals that drop under a sort, or stay the same under a refinement for every query, are worth reporting.

`analyze` findings each carry a `code`, a severity (`warning`, `notice`, or `info`), a message, likely causes, the affected queries, and examples. Report warnings first, name the affected queries, and present the likely causes as possibilities to check, not conclusions.

## Recovery

| Symptom                                              | Action                                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `status` reports `not-serving` after ACS was enabled | Provisioning is still running; wait, and run `status` again before capturing semantic results                              |
| `status` reports `unknown`                           | Use multi-word queries and check the warnings; if it stays `unknown`, ask the user to confirm in Business Manager          |
| No Agentic Commerce Search menu in Business Manager  | The feature is not available on the instance yet: ask the user to contact their Salesforce account team (step 1)           |
| The Enable toggle is read-only                       | The user's role needs write access to the Agentic Commerce Search module (step 1)                                          |
| Semantic capture lists no price sort                 | The ACS sort options need configuring in Business Manager; it is not an engine difference (step 4)                         |
| `All N search request(s) failed`                     | Read the HTTP status and message; fix the cause before retrying. `capture` still writes its file                           |
| 401 or 403 from search                               | Check the client's scopes and channels with `b2c slas client get`                                                          |
| Token request fails with a public client             | Pass `--redirect-uri` with a URI registered on the client, or use a private client and its secret                          |
| Diff warns `Captures differ in ...`                  | Recapture with the same settings                                                                                           |
| Diff warns `Captures differ in sort`                 | Expected when each engine was captured with its own sorting option ID; otherwise recapture with the same `--sort`          |
| Diff lists queries found in only one capture         | Use the same query file for both captures                                                                                  |
| `Invalid refinement` or `At most 9 refinements`      | Pass each refinement as `attribute=value`, at most 9, and quote values that contain spaces or parentheses                  |
| `At most 8 refinements` or `cgid` refused in browse  | The category takes one refinement; pass at most 8 others and no `cgid`                                                     |
| Diff warns about a category browse and a search      | One capture used `--categories-file` and the other `--queries-file`; compare browse with browse and search with search     |
| `analyze` reports that the sources mix browse        | Give `analyze` only browse captures or only keyword search captures, and run it once for each                              |
| A category returns 0 results                         | Check the category ID with the user; an offline category or one without searchable products returns nothing                |
| Price order `unordered` where the sort was requested | Check the sort ID against that side's `sortingOptions`; an ID the engine does not offer may fall back to its default order |

## References

- CLI reference: [Search Commands](https://salesforcecommercecloud.github.io/b2c-developer-tooling/cli/search.md) (`b2c docs read cli-search`).
- Routing between engines: [Search Mode A/B Testing](https://developer.salesforce.com/docs/commerce/b2c-commerce/guide/b2c-search-mode-ab-testing.html).
- Turning ACS on and its settings: `b2c docs read help-merchant/b2c_acs_enable`, `b2c docs read help-merchant/b2c_acs_prerequisites`, `b2c docs read help-merchant/b2c_acs_introduction`, and `b2c docs read help-merchant/b2c_acs_configure_sort_options`.
- Orderable products in native search: `b2c docs read help-merchant/b2c_show_orderable_products_only_at_the_product_level`.
