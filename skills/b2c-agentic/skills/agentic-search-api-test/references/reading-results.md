# Reading the results

Details for steps 7 and 8 of the `agentic-search-api-test` skill: how to read `diff`, `analyze`, and the HTML report.

## diff and analyze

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

## The HTML report (step 8)

`b2c search report` [BETA] turns the captures into one plain-language HTML page. It finds every `scapi-lexical<suffix>.json` + `scapi-semantic<suffix>.json` pair in the folder, and `analysis<suffix>.json` when there is one. It only reads them; the captures stay as they are.

```bash
b2c search report --dir . --output acs-report.html
```

`--exclude <regex>` skips suffixes, for example `--exclude '^-24'` for the `-24` captures the `agentic-search-storefront-test` skill writes; `--title` replaces the default title. The page has two tables, each with an **Agentic Commerce Search** column, a **Native search** column, and a **Comparison** column of short pointers:

1. **Search results**: one row per query, with each engine's result count and first 5 products (the rest of the top 10 behind "Show more"). Products in both top 10 lists are green; the same name under another product ID is yellow. The comparison says how many of the top 10 are the same, whether the first product is the same, and flags zero results and large count gaps.
2. **Sorting, filters, and category pages**: one row per variant, with zero results, whether each price sort is applied (and the queries it is not applied on), and the engine that answered; then the sort options and filters each engine offers, and the ones only one engine offers.

The `analyze` findings are in a collapsed section below the tables.

Tell the user that "same products in top 10" (overlap) counts the products both engines show in their first 10, in any order: 4 of 10 means 4 of the products are in both lists. The report holds product data; keep it out of version control like the captures.
