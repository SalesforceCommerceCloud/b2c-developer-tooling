# Sorting and facets

Details for steps 4 and 5 of the `agentic-search-api-test` skill. The questions and stop points are in SKILL.md; this file has the commands and the checks.

## Sorting (step 4)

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

## Facets (step 5)

Facets (refinements) are the filters shoppers use to narrow a result list, each value with a count of matching products. List each attribute a capture returned with its label, the most values any query returned, and the number of queries that returned it:

```bash
jq -r '[.results[].refinements[]] | group_by(.attributeId)[] | [.[0].attributeId, (.[0].label // "-"), (map(.values | length) | max), length] | @tsv' scapi-lexical.json
jq -r '[.results[].refinements[]] | group_by(.attributeId)[] | [.[0].attributeId, (.[0].label // "-"), (map(.values | length) | max), length] | @tsv' scapi-semantic.json
```

Explain what you found: the facets both engines return, any only one returns, and the attribute IDs that `--refine` takes (custom attributes start with `c_`). Then **ask the user** and wait for the answers:

1. **Add `--refine orderable_only=true`?** ACS shows products that cannot be ordered by default (its Show Only Orderable Products setting is off), while native search may hide them, depending on the site's Show Orderable Products Only search preference and each product's Searchable If Unavailable setting. Without the refinement, totals and top results can differ because of unavailable products rather than ranking. With it on both engines, the two engines are compared like for like. To compare with what shoppers see on the storefront, use the storefront's own rule instead, which differs per site: the `agentic-search-storefront-test` skill step 7f finds it by comparing SCAPI totals with and without `orderable_only` against the storefront totals. It counts toward the limit of 9 refinements.
2. **Add one or two facet value refinements?** Pick values both engines return with a healthy count, such as a color or a brand. To list the values of one attribute, most frequent first:

   ```bash
   jq -r --arg a c_refinementColor '[.results[].refinements[] | select(.attributeId == $a) | .values[]] | group_by(.value)[] | [.[0].value, (map(.hitCount // 0) | add)] | @tsv' scapi-semantic.json | sort -t$'\t' -k2,2nr | head
   ```
