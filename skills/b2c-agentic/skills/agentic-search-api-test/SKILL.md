---
name: agentic-search-api-test
description: Test Agentic Commerce Search (semantic) against native (lexical) search on a B2C Commerce site through the Shopper Search API with `b2c search status`, `capture`, `diff`, and `analyze`. Use when the user wants to start or set up an ACS test, check whether ACS is serving, compare the two engines or a before and after change, or check sorts, facets, overlap, and empty results.
---

# B2C Search Skill

Test Agentic Commerce Search (ACS, the semantic engine) against native (lexical) search through the Shopper Search API. `b2c search status` checks whether ACS is serving a site, `b2c search capture` runs a query list through `productSearch` and saves the ranked results with their prices, refinements, and sorting options, `b2c search diff` compares two captures query by query, and `b2c search analyze` compares a native and a semantic capture and lists findings with likely causes, and `b2c search report` turns the captures into one HTML page. `diff` and `analyze` report differences only and have no pass or fail verdict, so summarize what changed and let the user decide what is acceptable.

This skill covers the API only. To compare the storefront search page as well, and to compare it with Agentic Commerce Search on and off, use the `agentic-search-storefront-test` skill.

> **Tip:** If `b2c` is not installed globally, use `npx @salesforce/b2c-cli` instead (e.g., `npx @salesforce/b2c-cli search status --query "red dress"`).

Each step below says which reference to read and when. **Read it at that point before you act**; the rules, questions, and stop points stay here in SKILL.md:

| Reference                                                      | Read it                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| [references/acs-status.md](references/acs-status.md)           | In step 1, after `status` runs, before telling the user what it means |
| [references/sorting-facets.md](references/sorting-facets.md)   | In steps 4 and 5, before listing the sorts and facets                 |
| [references/reading-results.md](references/reading-results.md) | In steps 7 and 8, before summarizing `diff`, `analyze`, or the report |
| [references/recovery.md](references/recovery.md)               | When a command fails or a check looks wrong                           |

## Configuration

`search status` and `search capture` search as a guest shopper with a SLAS token; they do not use an Account Manager API client. The tenant ID, short code, site ID, SLAS client ID, and (private clients only) `SFCC_SLAS_CLIENT_SECRET` resolve from the toolkit configuration; add flags only to override them (`b2c search capture --help` lists them). The SLAS client needs the `sfcc.shopper-product-search` scope and the site in its channels. A public client gets the token through PKCE, so `--redirect-uri` must match a URI registered on the client (default `http://localhost:3000/callback`). To find or create a client, see the `b2c-cli:b2c-slas` skill. Run `b2c setup inspect` to see resolved values (see the `b2c-cli:b2c-config` skill). `search diff` and `search analyze` read local files and need no configuration.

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

Pass values that are not configured as flags, or have the user add them to their configuration (see the `b2c-cli:b2c-config` skill); do not write a configuration file. Repeat the values back as a short summary, without secrets, and get a yes before step 1. If the user has no SLAS client, use the `b2c-cli:b2c-slas` skill to find or create one first.

### 1. Check that Agentic Commerce Search is serving

Run `status` with two or three multi-word queries that match products in the catalog (1 to 5 are allowed). Single-word queries can be served by native search even when ACS is on, so they cannot show whether ACS serves the site.

```bash
b2c search status --query "red dress" --query "men's running shoes" --query "gift for a runner"
```

**Read [references/acs-status.md](references/acs-status.md) now** to read the output and for what to tell the user. Relay every warning to the user.

| Result        | Meaning                                                                                                                                    | Action                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `serving`     | A semantic request was served by ACS                                                                                                       | Continue with step 2                                    |
| `not-serving` | The API rejected `searchMode=semantic`, or multi-word semantic requests fell back to native search: ACS is off, provisioning, or not ready | **Stop and ask the user** (below)                       |
| `unknown`     | The requests do not settle it: only single-word queries fell back, the API did not report the engine, or requests failed                   | **Ask the user to confirm in Business Manager** (below) |

**`not-serving`: stop here.** A semantic capture now would compare native search with itself. Do not change Business Manager yourself. Tell the user how to turn ACS on, and that a missing Agentic Commerce Search menu means the feature is not available on the instance yet (not a permissions problem), as [references/acs-status.md](references/acs-status.md) words it. For goal (a), before and after: capture the native baseline now (steps 2 and 3 with `--search-mode lexical`), then stop for the user to turn ACS on. Otherwise wait for the user to say ACS is on, then run `status` again. Continue only when it reports `serving`.

**`unknown`: ask first.** Follow the checks in [references/acs-status.md](references/acs-status.md). If it stays `unknown`, ask the user to confirm in Business Manager that ACS is enabled and provisioning has finished, and wait for the answer. If they confirm, continue and say in the report that the engine could not be verified from the responses.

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

**Read [references/sorting-facets.md](references/sorting-facets.md#sorting-step-4) now**: it lists the sort options each engine returned, finds the price sort IDs with `price_sort`, and has the capture commands. Never type a sort ID from memory; take each engine's IDs from the capture it returned.

Explain to the user which options each engine offers, which only one engine offers, and which shoppers would lose. Price sorts are tested by default, for both engines, on keyword search and on category browse. Check the price sort IDs found before capturing anything:

- **A semantic search ID is empty**: the ACS sort options are probably not set up to show a price sort. Do not report that as a difference between the engines, and do not capture the semantic price sorts yet. **Stop and ask the user** to configure the ACS sort options in Business Manager (`b2c docs read help-merchant/b2c_acs_configure_sort_options`) so that Price: Low to High and Price: High to Low are shown. Wait for the answer, then recapture `scapi-semantic.json`, run the check again, and continue only when both IDs are found.
- **A native ID is empty**: report that the native search has no price sort and **ask** whether to skip the native price captures.
- **For browse**, follow the browse check in the reference; report which engine served the browse requests rather than asking for ACS setup.

Then capture the price sorts with the IDs found, each engine with its own. **Ask the user** whether to add any other option found, for example top sellers or newest, and wait for the answer. Capture an added option for both the queries and the categories.

### 5. Facets

**Read [references/sorting-facets.md](references/sorting-facets.md#facets-step-5) now** for the commands that list the facets and their values. Explain what you found: the facets both engines return, any only one returns, and the attribute IDs that `--refine` takes (custom attributes start with `c_`). Then **ask the user** and wait for the answers:

1. **Add `--refine orderable_only=true`?** Without it, totals and top results can differ because of unavailable products rather than ranking (the reference explains why). It counts toward the limit of 9 refinements.
2. **Add one or two facet value refinements?** Pick values both engines return with a healthy count, such as a color or a brand.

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

Run `diff` for each pair and read the results as [references/reading-results.md](references/reading-results.md) describes; read it now, before summarizing. Compare browse captures only with browse captures: `diff` warns when one side is a browse and the other a keyword search, and `analyze` rejects the mix. Report the sort results for search and for categories separately, for example "price low to high is applied on search results but unordered on 2 of 3 categories". `analyze` adds findings with likely causes. Summarize per variant what changed and what the user should look at. Do not declare a pass or fail.

### 8. Build the HTML report

```bash
b2c search report --dir . --output acs-report.html
```

`b2c search report` [BETA] turns the `scapi-lexical<suffix>.json` and `scapi-semantic<suffix>.json` pairs in the folder into one HTML page, with the `analyze` findings. **Read [references/reading-results.md](references/reading-results.md#the-html-report-step-8)** before explaining it to the user. The report holds product data; keep it out of version control like the captures.

### Other comparisons

To measure a change on one engine, such as a reindex or a search setting, capture before and after with the same settings and `diff` them. If requests with `--search-mode` fail, capture without it; the site default engine then answers.

```bash
b2c search capture --queries-file queries.txt --label before --output before.json
b2c search capture --queries-file queries.txt --label after --output after.json
b2c search diff before.json after.json
```

## Reading the Results

Check these first, because they decide whether the rankings can be compared at all: **Served by** (a fallback compares lexical with lexical; report it separately), **Distinct result lists** well below **With hits** (the engine may be ignoring the query text; report it before any overlap numbers), and **Failed** and **Zero results**. For everything else, read [references/reading-results.md](references/reading-results.md). Report `analyze` warnings first, and present likely causes as possibilities to check, not conclusions. **Do not declare a pass or fail.**

When a command fails or a check looks wrong, read [references/recovery.md](references/recovery.md).

## References

- CLI reference: [Search Commands](https://salesforcecommercecloud.github.io/b2c-developer-tooling/cli/search.md) (`b2c docs read cli-search`).
- Routing between engines: [Search Mode A/B Testing](https://developer.salesforce.com/docs/commerce/b2c-commerce/guide/b2c-search-mode-ab-testing.html).
- Turning ACS on and its settings: `b2c docs read help-merchant/b2c_acs_enable`, `b2c docs read help-merchant/b2c_acs_prerequisites`, `b2c docs read help-merchant/b2c_acs_introduction`, and `b2c docs read help-merchant/b2c_acs_configure_sort_options`.
- Orderable products in native search: `b2c docs read help-merchant/b2c_show_orderable_products_only_at_the_product_level`.
