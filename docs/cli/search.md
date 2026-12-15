---
description: Commands for checking whether Agentic Commerce Search is serving a site, capturing product search results from the Shopper Search API and the storefront, comparing two captures query by query, analyzing lexical and semantic search captures, and running the storefront test with ACS on and off.
---

# Search Commands

Commands for capturing product search results through the Shopper Search API and comparing two captures query by query. Use them to see how results differ between two search setups, such as lexical (native) search and semantic search with Agentic Commerce Search on the same site, or a site before and after a search change. Before you compare engines, `b2c search status` checks whether Agentic Commerce Search is serving the site. To compare the lexical and semantic captures and see what differs and what is likely behind it, `b2c search analyze` lists findings.

The commands use the Shopper Search API, except `b2c search storefront capture`, which reads the storefront search results page that shoppers see in a Playwright browser, and `b2c search storefront log`, which reads what the instance's server log records about those searches. `b2c search storefront run` runs the whole storefront test, with Agentic Commerce Search on and then off, through the `b2c search storefront` steps, and builds the report; each step can also be run on its own.

## Command Overview

| Command                              | Description                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| `b2c search status`                  | Check whether Agentic Commerce Search is serving a site                                 |
| `b2c search capture`                 | Run a list of queries through Shopper Search `productSearch` and save the results       |
| `b2c search diff`                    | Compare two captures query by query                                                     |
| `b2c search analyze`                 | Analyze lexical and semantic search captures of the same queries                        |
| `b2c search report`                  | [BETA] Build the HTML report of native search against ACS from SCAPI captures           |
| `b2c search storefront capture`      | [BETA] Capture the storefront search results page for a list of queries with Playwright |
| `b2c search storefront log`          | [BETA] Read the search lines the internal server log got during the searches            |
| `b2c search storefront report`       | [BETA] Build the HTML report of the storefront with ACS on and off, next to SCAPI       |
| `b2c search storefront run`          | [BETA] Run the whole storefront test with ACS on and off, and build the report          |
| `b2c search storefront sorts`        | [BETA] Plan the storefront sort captures of a phase                                     |
| `b2c search storefront merge`        | [BETA] Join the two storefront capture passes of a phase                                |
| `b2c search storefront matched`      | [BETA] Capture SCAPI with the search parameters the storefront applied                  |
| `b2c search storefront availability` | [BETA] Tell whether the storefront shows only orderable products                        |
| `b2c search storefront api-sorts`    | [BETA] Capture SCAPI with ACS for each storefront sort option                           |
| `b2c search storefront notes`        | [BETA] Summarize the storefront captures of a phase                                     |

## Authentication

`b2c search status` and `b2c search capture` call the Shopper Search API as a guest shopper. They get a SLAS guest token with the SLAS client you provide and do not use an Account Manager API client, so the Account Manager authentication flags in their help are not needed.

| SLAS client                                 | Flow                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Private client (`--slas-client-secret` set) | `client_credentials`                                                                                            |
| Public client (no secret)                   | Guest PKCE (`authorization_code_pkce`). The redirect URI must be registered on the client; see `--redirect-uri` |

The SLAS client needs the `sfcc.shopper-product-search` scope, and the site you search must be one of its channels. Clients created with `b2c slas client create --default-scopes` include that scope. To find an existing client, run `b2c slas client list`. See [SLAS Commands](./slas).

`b2c search diff` and `b2c search analyze` read local files only and need no credentials.

## b2c search status

Checks whether Agentic Commerce Search is serving a site. For each query you give, the command sends three Shopper Search `productSearch` requests with a SLAS guest token, each asking for one hit: one without a `searchMode`, one with `searchMode=lexical`, and one with `searchMode=semantic`. It reads `effectiveSearchMode` in each response, which names the engine that served the request, and reports whether Agentic Commerce Search is serving the site and which engine answers requests without a search mode, which is what shoppers on the storefront get. Requests run one at a time, in order.

Run it before you compare engines with `search capture`, and after you turn Agentic Commerce Search on, to see when it starts serving.

### Usage

```bash
b2c search status --site-id <SITE_ID> --slas-client-id <CLIENT_ID> --query <QUERY>
```

### Flags

| Flag                   | Environment Variable      | Description                                                                                 | Required |
| ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------- | -------- |
| `--tenant-id`          | `SFCC_TENANT_ID`          | Organization/tenant ID                                                                      | Yes      |
| `--short-code`         | `SFCC_SHORTCODE`          | SCAPI short code                                                                            | Yes      |
| `--site-id`            | `SFCC_SITE_ID`            | Site ID to search                                                                           | Yes      |
| `--slas-client-id`     | `SFCC_SLAS_CLIENT_ID`     | SLAS client ID used to get a guest shopper token                                            | Yes      |
| `--slas-client-secret` | `SFCC_SLAS_CLIENT_SECRET` | SLAS client secret (omit for public clients)                                                | No       |
| `--redirect-uri`       |                           | Redirect URI registered on a public SLAS client (default: `http://localhost:3000/callback`) | No       |
| `-q`, `--query`        |                           | Search query to check (repeatable, 1-5). Use multi-word queries that shoppers type          | Yes      |
| `--locale`             |                           | Locale to search in, for example `en-US`                                                    | No       |
| `--currency`           |                           | Currency for prices, for example `USD`                                                      | No       |
| `--wait-for`           |                           | Check again until Agentic Commerce Search is `serving` or `not-serving`                     | No       |
| `--timeout`            |                           | Seconds to wait with `--wait-for` (default: `1800`)                                         | No       |
| `--poll-interval`      |                           | Seconds between checks with `--wait-for` (default: `30`)                                    | No       |

The tenant ID, short code, site ID, and SLAS client values can also come from `dw.json` (`tenant-id`, `short-code`, `site-id`, `slas-client-id`, `slas-client-secret`). See the [Configuration Guide](/guide/configuration).

Give one to five queries. Each query sends three requests, so five queries send 15. Surrounding whitespace is trimmed and duplicates are checked once.

### Choosing Queries

Use queries of several words that shoppers type, such as `red dress` or `leather ankle boots`. Single-word lookups can fall back to lexical search even when Agentic Commerce Search is on, so a single-word query cannot show that it is off. When every query is a single word and the semantic requests were served by lexical search, the result is `unknown` and the command asks for a multi-word query.

### The Result

The command reports three values, and `--json` returns each of them.

**Agentic Commerce Search** (`agenticCommerceSearch`) is the answer to whether it is serving the site:

| Value         | Meaning                                                                                                                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serving`     | A `searchMode=semantic` request was served by semantic search, so Agentic Commerce Search is on and its index is answering. Whether shoppers get it depends on the site default engine.                                                                           |
| `not-serving` | Agentic Commerce Search is off for the site, or its semantic index is not ready yet. The API rejected `searchMode=semantic` with HTTP 400 while the requests without it succeeded, or the semantic requests for a multi-word query were served by lexical search. |
| `unknown`     | The requests do not settle it. For example, every query was a single word and was served by lexical search, the responses did not report `effectiveSearchMode`, or the requests failed. The warnings say what to do.                                              |

**Site default engine** (`siteDefault`) is the engine that served the requests without a `searchMode`, which is what shoppers on the storefront get:

| Value        | Meaning                                                              |
| ------------ | -------------------------------------------------------------------- |
| `semantic`   | Semantic search served every request that reported an engine         |
| `lexical`    | Lexical (native) search served every request that reported an engine |
| `mixed`      | Different queries were served by different engines                   |
| `unreported` | The responses did not include `effectiveSearchMode`                  |
| `failed`     | Every request without a `searchMode` failed                          |

**Semantic requests** (`semanticRequests`) is what happened to the `searchMode=semantic` requests:

| Value        | Meaning                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------- |
| `served`     | At least one was served by semantic search                                               |
| `fallback`   | Some succeeded, and lexical search served every one that reported an engine              |
| `rejected`   | Every one returned HTTP 400: the API does not accept `searchMode=semantic` for this site |
| `unreported` | Some succeeded, but the responses did not include `effectiveSearchMode`                  |
| `failed`     | None succeeded, and they did not all return HTTP 400                                     |

The `searchMode` request parameter is a hint, not a guarantee, so the command reads `effectiveSearchMode`, which is the engine that served the request. It can only tell when the response includes that field. When it does not, **Served by** shows `-` and the result is `unknown`.

### Turn On Agentic Commerce Search

When the result is `not-serving`, turn Agentic Commerce Search on for the site in Business Manager: **Merchant Tools > Agentic Commerce Search > Search Preferences > Enable Agentic Commerce Search**. Your Business Manager role needs write access to the Agentic Commerce Search module. If **Merchant Tools** has no **Agentic Commerce Search** menu, the feature is not available on the instance yet; contact your Salesforce account team.

After you turn it on, provisioning has to finish. Until the semantic index is ready, semantic requests fall back to lexical search, so run `b2c search status` again later to see when it starts serving.

### Wait for a Switch

With `--wait-for serving` or `--wait-for not-serving`, the command checks again every 30 seconds (`--poll-interval`) until Agentic Commerce Search reaches that state, for example while you switch it on or off in Business Manager. It prints the time and the result of each check. A check that fails, for example because the network drops, is reported and the wait goes on. When the state is reached, the command prints the status as usual. When it is not reached within 30 minutes (`--timeout`, in seconds), the command exits with an error that gives the last result. The command only reads; it never changes the switch. With `--json`, the result adds `wait` with `for`, `reached`, and `elapsedSeconds`.

### Examples

```bash
# Check a site with two multi-word queries
b2c search status --tenant-id abcd_123 --short-code kv7kzm78 --site-id RefArch \
  --slas-client-id my-client --query "red dress" --query "leather ankle boots"

# Private client, a locale and a currency, result as JSON
b2c search status --site-id RefArch --slas-client-id my-client --slas-client-secret sk_xxx \
  --query "red dress" --locale en-US --currency USD --json

# Wait until Agentic Commerce Search is off after switching it in Business Manager
b2c search status --site-id RefArch --slas-client-id my-client \
  --query "wool winter coat" --query "running shoes for women" --wait-for not-serving
```

### Output

- **Normal mode**: a table with one row per request: the query, the mode requested (`default` for a request without a `searchMode`, `lexical`, or `semantic`), HTTP status, the engine that served it, total, and latency. Failed requests add an **Error** column. Below the table, two lines give the result and the site default engine, and each warning follows. Failed requests also add a warning with their count.
- **JSON mode** (`--json`): the result, described below.

```text
Query      Requested  Status  Served by  Total  ms
───────────────────────────────────────────────────
red dress  default    200     lexical    96     131
red dress  lexical    200     lexical    96     118
red dress  semantic   200     lexical    96     125

Agentic Commerce Search: not serving
Site default engine: lexical
```

The warnings explain the result in plain language and say what to do. For the output above, the command warns that the semantic request for `red dress` fell back to lexical search, and that Agentic Commerce Search is off for the site or its semantic index is not ready yet. When the API rejects `searchMode=semantic` instead, the failed request shows its error in the table, and the warning includes the API's message. When semantic requests are served by semantic search but requests without a `searchMode` are served by lexical search, the command warns that shoppers probably still get lexical search. When some multi-word queries are served by semantic search and others fall back to lexical search, the verdict is `serving` and a warning names the queries that fell back.

```json
{
  "schemaVersion": 1,
  "siteId": "RefArch",
  "organizationId": "f_ecom_abcd_123",
  "shortCode": "kv7kzm78",
  "checkedAt": "2026-01-01T00:00:00.000Z",
  "agenticCommerceSearch": "not-serving",
  "siteDefault": "lexical",
  "semanticRequests": "fallback",
  "probes": [
    {
      "query": "red dress",
      "requested": "default",
      "status": 200,
      "latencyMs": 131,
      "total": 96,
      "effectiveSearchMode": "lexical"
    },
    {
      "query": "red dress",
      "requested": "lexical",
      "status": 200,
      "latencyMs": 118,
      "total": 96,
      "effectiveSearchMode": "lexical"
    },
    {
      "query": "red dress",
      "requested": "semantic",
      "status": 200,
      "latencyMs": 125,
      "total": 96,
      "effectiveSearchMode": "lexical"
    }
  ],
  "warnings": [
    "Semantic requests for multi-word queries fell back to lexical search (\"red dress\"). Agentic Commerce Search is off for the site, or its semantic index is not ready yet after it was turned on."
  ]
}
```

| Field                                                      | Description                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `schemaVersion`                                            | Format version, the same as in a capture                                                                                                   |
| `siteId`, `organizationId`, `shortCode`                    | The site and API endpoint that were checked                                                                                                |
| `checkedAt`                                                | When the check started                                                                                                                     |
| `agenticCommerceSearch`, `siteDefault`, `semanticRequests` | The values described in [The Result](#the-result)                                                                                          |
| `probes`                                                   | One entry per request, in the order sent: `query`, `requested`, `status`, `latencyMs`, and `total` and `effectiveSearchMode` when reported |
| `warnings`                                                 | The warnings, in plain language                                                                                                            |

A failed request is recorded with its HTTP status (`0` when the request did not complete) and an `error` message, and the run continues with the next request. The command exits with an error only when every request fails.

## b2c search capture

Runs each query through the Shopper Search `productSearch` API and records the ranked hits with their prices, totals, refinements with their hit counts, sorting options, and the search mode that served each request. Queries run one at a time, in order. A sort and refinements, when you give them, apply to every query.

### Usage

```bash
b2c search capture --site-id <SITE_ID> --slas-client-id <CLIENT_ID> --query <QUERY>
```

### Flags

| Flag                   | Environment Variable      | Description                                                                                          | Required |
| ---------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------- | -------- |
| `--tenant-id`          | `SFCC_TENANT_ID`          | Organization/tenant ID                                                                               | Yes      |
| `--short-code`         | `SFCC_SHORTCODE`          | SCAPI short code                                                                                     | Yes      |
| `--site-id`            | `SFCC_SITE_ID`            | Site ID to search                                                                                    | Yes      |
| `--slas-client-id`     | `SFCC_SLAS_CLIENT_ID`     | SLAS client ID used to get a guest shopper token                                                     | Yes      |
| `--slas-client-secret` | `SFCC_SLAS_CLIENT_SECRET` | SLAS client secret (omit for public clients)                                                         | No       |
| `--redirect-uri`       |                           | Redirect URI registered on a public SLAS client (default: `http://localhost:3000/callback`)          | No       |
| `-q`, `--query`        |                           | Search query to capture (repeatable)                                                                 | Yes\*    |
| `--queries-file`       |                           | File with one query per line; blank lines and lines starting with `#` are skipped (`-` reads stdin)  | Yes\*    |
| `--category`           |                           | Category ID to browse instead of a query (repeatable; see [Category Browse](#category-browse))       | Yes\*    |
| `--categories-file`    |                           | File with one category ID per line, read like `--queries-file` (`-` reads stdin)                     | Yes\*    |
| `--limit`              |                           | Hits to capture per query, 1-200 (default: 25)                                                       | No       |
| `--search-mode`        |                           | `semantic` (Agentic Commerce Search) or `lexical` (native search). Omit to use the site default      | No       |
| `--locale`             |                           | Locale to search in, for example `en-US`                                                             | No       |
| `--currency`           |                           | Currency for prices, for example `USD`                                                               | No       |
| `--sort`               |                           | ID of the sorting option to sort by, for example `price-low-to-high`. Omit to use the default sort   | No       |
| `--refine`             |                           | Refinement to apply to every query, as `attribute=value` (repeatable, at most 9, or 8 when browsing) | No       |
| `--label`              |                           | Label stored in the capture and shown by `search diff` (default: the search mode, or `capture`)      | No       |
| `-o`, `--output`       |                           | Write the capture JSON to this file                                                                  | No       |

The tenant ID, short code, site ID, and SLAS client values can also come from `dw.json` (`tenant-id`, `short-code`, `site-id`, `slas-client-id`, `slas-client-secret`). See the [Configuration Guide](/guide/configuration).

\* Provide at least one query with `--query` or `--queries-file`, or at least one category with `--category` or `--categories-file`. Values from a flag and a file are combined; surrounding whitespace is trimmed and duplicates are captured once. A capture is either a keyword search or a category browse, so the query flags and the category flags cannot be combined.

### Search Modes

When Agentic Commerce Search is turned on for a site, the `searchMode` request parameter chooses the engine per request: `semantic` routes to Agentic Commerce Search and `lexical` routes to native search. This lets you capture both engines on the same site without changing settings in Business Manager. Omit `--search-mode` to use the site default.

The API can serve a request with a different engine than the one requested, for example when the semantic index is not ready. When the response includes `effectiveSearchMode`, the capture records it, the table shows it in the **Served by** column, and `search diff` counts the fallbacks. When the response does not include it, **Served by** shows `-`. See [Search Mode A/B Testing](https://developer.salesforce.com/docs/commerce/b2c-commerce/guide/b2c-search-mode-ab-testing.html) for the routing rules.

### Sorting and Refinements

`--sort` and `--refine` are sent with every query of the capture, so you can compare how two setups sort and filter the same queries.

- **Sort**: the ID of a sorting option the site offers. Each result lists the offered IDs in `sortingOptions` and the labels shoppers see, such as `Price Low To High`, in `sortingOptionLabels`, so a capture without `--sort` shows which ones there are. Engines can offer different sorting options, so check the IDs each engine offers before you choose one.
- **Refinements**: each `--refine` value is sent as one `refine` parameter. Separate several values of one attribute with `|`, as in `c_refinementColor=red|blue`, and give a price range as `price=(min..max)`, as in `price=(0..50)`. Besides custom attributes (`c_...`), the system attributes include `cgid` (category), `price`, `pmid` (promotion), `htype` (hit type), and `orderable_only`; the `refine` parameter of the [Shopper Search API reference](https://developer.salesforce.com/docs/commerce/commerce-api/references/shopper-search?meta=Summary) lists them all. A request takes at most 9 refinements. Each value is checked for the `attribute=value` form before any request is sent. Quote values that contain `|`, spaces, or parentheses so the shell passes each as one argument.

Each hit records the `price` the API returns. For master products and product sets, it is the lowest price of their products. With `--sort`, the table adds a **Price order** column that shows whether the hit prices rise (`ascending`), fall (`descending`), are all the same (`equal`), or both rise and fall (`unordered`); hits without a price are skipped. A response's `selectedSortingOption` can name the requested option even when the hits are not in that order, so check the price order instead: a price sort that was applied shows `ascending` or `descending`. A sort by another price than the lowest, such as the highest price of a master, can show as `unordered`.

When a response lists the refinements that were applied, the capture records them in `selectedRefinements`. To check that a sort or a refinement was applied, also compare the totals with a capture of the same queries without it; see [Compare Sorting and Refinements](#compare-sorting-and-refinements).

### Category Browse

Shoppers also reach products through category pages, which sort and filter results without a search phrase. `--category` captures those category listings: each category ID is sent as the `cgid` refinement, before any `--refine` values, and no `q` parameter is sent. `--sort`, `--refine`, `--search-mode`, and `--limit` apply as they do for queries, so a sort can be checked on category pages as well as on search results. Because the category takes one refinement, a browse capture takes at most 8 `--refine` values, and none of them can be `cgid`.

The capture request records `browse: true`, and each result's `query` holds the category ID, so `search diff` and `search analyze` match browse captures by category. Compare browse captures with browse captures: `search diff` warns when one capture is a browse and the other a keyword search, and `search analyze` rejects a mix of the two.

Category IDs are the IDs in the storefront catalog, as in the `cgid` parameter of a category page URL. Which engine serves a request without a search phrase, and whether a `--search-mode` is honored for it, depends on the platform; check the **Served by** column of each browse capture rather than assuming the requested engine served it.

### Examples

```bash
# Capture two queries
b2c search capture --tenant-id abcd_123 --short-code kv7kzm78 --site-id RefArch \
  --slas-client-id my-client --query shirt --query "red dress"

# Capture a query list with each engine (Agentic Commerce Search turned on)
b2c search capture --site-id RefArch --slas-client-id my-client \
  --queries-file queries.txt --search-mode lexical --output lexical.json
b2c search capture --site-id RefArch --slas-client-id my-client \
  --queries-file queries.txt --search-mode semantic --output semantic.json

# Private client, capture JSON on stdout
b2c search capture --site-id RefArch --slas-client-id my-client --slas-client-secret sk_xxx \
  --queries-file queries.txt --label before --json > before.json

# Sort every query by price
b2c search capture --site-id RefArch --slas-client-id my-client \
  --queries-file queries.txt --sort price-low-to-high --output price-asc.json

# Apply a color refinement and a price range to every query
b2c search capture --site-id RefArch --slas-client-id my-client \
  --queries-file queries.txt --refine c_refinementColor=blue --refine "price=(0..50)" --output blue.json

# Browse two categories, sorted by price
b2c search capture --site-id RefArch --slas-client-id my-client \
  --category womens --category mens --search-mode lexical --sort price-low-to-high --output lexical-browse-price-asc.json
```

A query file lists one query per line:

```text
# apparel
shirt
red dress

leather boots
```

### Output

- **Normal mode**: a table with one row per query, or per category in a browse capture: HTTP status, total, hits captured, the engine that served it, the top hit, and latency. With `--sort`, a **Price order** column shows the order of the hit prices. Failed requests add an **Error** column and a warning.
- **JSON mode** (`--json`) and `--output`: the capture. With `--sort` or `--refine`, the request records `sort` and `refine`; with `--category`, it records `browse: true`.

```json
{
  "schemaVersion": 1,
  "label": "semantic",
  "capturedAt": "2026-01-01T00:00:00.000Z",
  "request": {
    "shortCode": "kv7kzm78",
    "organizationId": "f_ecom_abcd_123",
    "siteId": "RefArch",
    "limit": 25,
    "searchMode": "semantic"
  },
  "results": [
    {
      "query": "shirt",
      "status": 200,
      "latencyMs": 182,
      "total": 48,
      "searchMode": "semantic",
      "effectiveSearchMode": "semantic",
      "hits": [{"productId": "shirt-001", "productName": "Linen Shirt", "hitType": "master", "price": 49.99}],
      "refinements": [
        {"attributeId": "c_color", "label": "Color", "values": [{"value": "blue", "label": "Blue", "hitCount": 12}]}
      ],
      "sortingOptions": ["best-matches", "price-low-to-high"],
      "sortingOptionLabels": {"best-matches": "Best Matches", "price-low-to-high": "Price Low To High"},
      "selectedSortingOption": "best-matches"
    }
  ]
}
```

A failed request is recorded with its HTTP status (`0` when the request did not complete) and an `error` message, and the run continues with the next query. The command exits with an error only when every request fails; the capture file is still written.

## b2c search diff

Compares two captures query by query. Queries are matched by their exact text; queries in only one capture are listed and not compared. The diff reports differences and has no pass or fail verdict.

### Usage

```bash
b2c search diff <BASELINE> <CANDIDATE>
```

### Arguments

| Argument    | Description                                  | Required |
| ----------- | -------------------------------------------- | -------- |
| `BASELINE`  | Baseline capture file from `search capture`  | Yes      |
| `CANDIDATE` | Candidate capture file from `search capture` | Yes      |

Use `-` for one of the arguments to read that capture from stdin.

### Flags

| Flag             | Description                                                                   | Default    |
| ---------------- | ----------------------------------------------------------------------------- | ---------- |
| `--k`            | Depths at which to report overlap (comma-separated or repeatable)             | `1,3,5,10` |
| `--max-ids`      | Longest list of baseline-only or candidate-only product IDs to keep per query | All        |
| `-o`, `--output` | Write the diff JSON to this file                                              |            |

### What the Diff Reports

For each query where both requests succeeded:

| Measure     | Meaning                                                                                                                                                                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overlap@k   | Share of the top `k` products that both sides returned. It is computed only up to the length of the shorter list (`effectiveMaxK`), so a shorter list does not count as a difference, and overlap at that depth is always included. Requested depths deeper than that are listed in `skippedK`. |
| Membership  | Product IDs only one side returned, in rank order, and how the two sets relate: `equal`, `disjoint`, `baseline_subset_of_candidate`, `candidate_subset_of_baseline`, `neither_subset`, or an empty side.                                                                                        |
| Order       | Whether the top hit is the same, the first rank where the lists differ, the longest common prefix, and the rank changes of products both sides returned (mean, maximum, and the largest movers).                                                                                                |
| Refinements | Refinements only one side returned, refinements whose values differ, and values both sides returned with a different hit count (`countChanges`). A value without a hit count on either side is not compared.                                                                                    |
| Sorting     | Sorting options only one side offered, and the option each side reported as applied (`selectedSortingOption`).                                                                                                                                                                                  |
| Price order | For each side, whether the hit prices rise (`ascending`), fall (`descending`), are all the same (`equal`), or both rise and fall (`unordered`). Set when at least two hits have a price.                                                                                                        |

The summary shows the mean overlap at each depth, how many queries have the same top hit, and how many have different refinements, different refinement hit counts, and different sorting. Queries where neither side returned a hit have no top hit, so they are left out of the overlap and the top-hit count, and the summary gives their number (`bothEmpty` in `--json`). For each side it shows the failed, zero-result, and with-hit query counts, the engines that served the queries, the sorting options offered, and the option reported as applied. When either capture asked for a sort (`--sort`), it also shows the price order of each side's queries, and the query table adds a **Price B/C** column. A refinement table then lists each refinement attribute: in how many queries both sides returned it, only one side did, its values differ, or its hit counts differ. A refinement one side never returns shows as **Only B** or **Only C** for every query.

The summary also shows two checks for a broken setup:

- **Distinct result lists** and **Largest shared list**: when many different queries return the same ranked list, the engine is probably not using the query text, for example because an index is not ready. The diff prints a note when two or more queries share a list.
- **Mode fallbacks**: queries where the response reported a different engine than the one requested.

The diff warns when the captures were taken with different settings: organization, site, limit, locale, currency, sort, or refinements for Shopper Search captures (refinements in any order).

### Examples

```bash
# Compare lexical and semantic captures
b2c search diff lexical.json semantic.json

# Report overlap at depths 1, 5, 10, and 25
b2c search diff before.json after.json --k 1,5,10,25

# Keep at most 10 differing product IDs per query and save the diff
b2c search diff before.json after.json --max-ids 10 --output diff.json

# List queries whose overlap@5 is below 0.5
b2c search diff before.json after.json --json | jq -r '.queries[] | select((.results.overlap.atK["5"] // 1) < 0.5) | .query'
```

### Output

```text
Baseline:  lexical (2026-01-01T00:00:00.000Z, site RefArch, mode lexical)
Candidate: semantic (2026-01-01T00:05:00.000Z, site RefArch, mode semantic)

Queries compared: 2 of 2
Mean overlap:     @1 1.00  @3 0.67  @5 0.60
Top-1 agreement:  2 of 2
Refinement differences: 1 of 2
Refinement count differences: 1 of 2
Sorting differences: 2 of 2

                       Baseline                                      Candidate
──────────────────────────────────────────────────────────────────────────────────────────────────────
Label                  lexical                                       semantic
Failed                 0                                             0
Zero results           0                                             0
With hits              2                                             2
Distinct result lists  2                                             2
Largest shared list    1                                             1
Served by              unreported: 2                                 semantic: 1, lexical: 1
Mode fallbacks         0                                             1
Sort options           best-matches, price-low-to-high, top-sellers  best-matches, price-low-to-high
Selected sort          unreported: 2                                 unreported: 2

Refinement  Both  Only B  Only C  Values differ  Counts differ
────────────────────────────────────────────────────────────────
c_color     2     0       0       0              1
c_size      0     1       0       0              0

Query  Hits B/C  @1    @3    @5    Top-1  Only B  Only C  Served by (C)       Note
────────────────────────────────────────────────────────────────────────────────────
shirt  6/6       1.00  0.67  0.60  same   2       2       semantic
dress  2/2       1.00  -     -     same   0       0       lexical (fallback)
```

A `-` in an overlap column means the depth is deeper than one of the lists. `unreported` in **Selected sort** means the responses did not name the sort applied, as when no sort was requested. With `--json`, the command returns the full diff, including the per-query membership, order, refinement, and sorting details.

## b2c search analyze

Analyzes a lexical (native) capture and a semantic capture of the same queries from the Shopper Search API, taken with `search capture`. The command compares them as `search diff` does and lists findings: what differs, how many queries it affects, and what is likely behind it. Findings are leads to check; the analysis has no pass or fail verdict.

Use it around turning on Agentic Commerce Search: capture the queries with lexical search and with semantic search once it is serving. The analysis then shows what semantic search changes; see [Analyze Lexical and Semantic Search](#analyze-lexical-and-semantic-search).

### Usage

```bash
b2c search analyze --scapi-lexical <FILE> --scapi-semantic <FILE>
```

Both captures are required.

### Flags

| Flag               | Description                                                                       | Default    |
| ------------------ | --------------------------------------------------------------------------------- | ---------- |
| `--scapi-lexical`  | Shopper Search capture taken with `--search-mode lexical`, from `search capture`  |            |
| `--scapi-semantic` | Shopper Search capture taken with `--search-mode semantic`, from `search capture` |            |
| `--k`              | Depths at which to report overlap (comma-separated or repeatable)                 | `1,3,5,10` |
| `--max-examples`   | Most example queries with product IDs to keep per finding; `0` keeps none         | `5`        |
| `-o`, `--output`   | Write the analysis JSON to this file                                              |            |

Use `-` as the file of one capture flag to read that capture from stdin. Like `search diff`, the command reads local files only and needs no credentials.

### Comparison

The command compares `--scapi-lexical` (the baseline) with `--scapi-semantic`, as `search diff` does, and reports the comparison as `scapi-lexical-vs-semantic`. It answers what semantic search changes in the API results.

A list that stops at its limit says nothing about what lies beyond it, so the comparison counts a product as missing from the other list only when it ranks within the depth that list covers.

The command warns when a capture requested another search mode than its flag names, or none, so the site default engine served it; when a capture has no result for queries the other has; and, as `search diff` does, when the two captures were taken with different settings. Category browse captures can be analyzed, but not mixed with keyword search captures.

### Findings

Each finding has a stable `code`, a `severity`, the comparison (`pair`) or the capture (`source`) it is about, a `message` with the counts, the `likelyCauses`, the affected `queries` (the most affected first, at most 10), and `examples`: queries with the product IDs concerned, at most `--max-examples` of them. The command prints at most three examples per finding; `--json` has all of them.

The severity is `warning`, `notice`, or `info`. Findings are listed by severity. `zero-results` is a warning when at least 10% of the successful queries return no products and a notice below that; `identical-result-lists` is a warning when at least 20% of the queries with results share a list.

| Code                     | Severity          | Reported when                                                                                                                                                                                                                                | What to check                                                                                                                                                                                     |
| ------------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine-change`          | Info              | Always, when queries were compared. It gives the mean overlap at the deepest depth, how many top hits are the same, and the filters and sorting options only one engine returns. The examples show the top hit under lexical, then semantic. | When both captures return the same products, which engine served each: the **Served by** column, and whether Agentic Commerce Search is turned on and serving (`b2c search status`).              |
| `failed-queries`         | Warning           | Queries failed: the response status is outside 200-299, or the capture recorded an error. The message quotes the first error.                                                                                                                | The error messages stored in the capture: a token without the `sfcc.shopper-product-search` scope, or a site that is not a channel of the SLAS client.                                            |
| `mode-fallbacks`         | Warning           | A capture asked for one search mode and some queries were served by another.                                                                                                                                                                 | When every query fell back, whether Agentic Commerce Search is serving the site yet; run `b2c search status`.                                                                                     |
| `price-sort-not-applied` | Warning           | A capture asked for a price sort (a sort ID that contains `price`) and the hit prices of some queries both rise and fall, or run against the direction the sort ID names (`low-to-high` or `asc`, `high-to-low` or `desc`).                  | Whether the engine applies the sort (semantic search may rank by relevance only), whether the sorting rule sorts in the direction its ID names, and whether the sort ID is one the engine offers. |
| `identical-result-lists` | Warning or notice | Several queries return exactly the same result list.                                                                                                                                                                                         | An engine that returns a default list for queries it cannot interpret, an index that is not ready, and queries that differ only in spelling.                                                      |
| `zero-results`           | Warning or notice | Queries returned no products. The message says how many of them have results in the other capture.                                                                                                                                           | No match for the query, and a locale, currency, or refinement that excludes every product.                                                                                                        |

### Examples

```bash
# Compare lexical and semantic captures
b2c search analyze --scapi-lexical api-lexical.json --scapi-semantic api-semantic.json

# Report overlap at depths 1, 5, 10, and 25, keep ten examples per finding, and save the analysis
b2c search analyze --scapi-lexical api-lexical.json --scapi-semantic api-semantic.json \
  --k 1,5,10,25 --max-examples 10 --output analysis.json

# Read the semantic capture from stdin
b2c search capture --queries-file queries.txt --search-mode semantic --json \
  | b2c search analyze --scapi-lexical api-lexical.json --scapi-semantic -

# List the codes of the warnings
b2c search analyze --scapi-lexical api-lexical.json --scapi-semantic api-semantic.json --json \
  | jq -r '.findings[] | select(.severity == "warning") | .code'
```

### Output

- **Normal mode**: the two sources, a table of the comparison, and the findings grouped by severity, each with its likely causes, the queries it affects, and examples. The comparison table shows the mean overlap at each depth, how many compared queries with results have the same top hit, and how many have different refinements and different sorting options. Warnings about the captures go to stderr before the tables.
- **JSON mode** (`--json`) and `--output`: the analysis, described below.

```text
Sources
Role           Label         Source  Captured                  Queries  Served by
────────────────────────────────────────────────────────────────────────────────
API (lexical)  api-lexical   scapi   2026-01-01T09:00:00.000Z  3        lexical: 3
API (semantic) api-semantic  scapi   2026-01-08T09:00:00.000Z  3        semantic: 3

Comparisons (mean overlap at each depth; the baseline is the first source of the pair)
Pair                       Compared  @1    @3    @5    @10  Top-1 same  Facet diffs  Sort diffs
──────────────────────────────────────────────────────────────────────────────────────────────────
scapi-lexical-vs-semantic  3 of 3    0.33  0.44  0.50  -    1 of 3      0            0

Info (1)
  engine-change (scapi-lexical-vs-semantic)
    Lexical and semantic search compared: the mean overlap at 5 is 0.50, and the top hit is the same in 1 of 3 compared queries. The examples show the top hit of lexical search, then of semantic search.
    Likely causes:
      - Semantic search likely matches on meaning, so its results can differ from keyword matches.
    Queries: shirt, red dress
    Examples:
      shirt: shirt-001, shirt-104
```

A `-` in an overlap column means the depth is deeper than one of the lists, as in `search diff`.

The analysis has these fields:

| Field           | Description                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schemaVersion` | Format version, the same as in a capture                                                                                                                           |
| `kValues`       | The depths of the overlap in `pairs`                                                                                                                               |
| `sources`       | One entry per capture, keyed by role (`scapiLexical`, `scapiSemantic`): `label`, `capturedAt`, `source` (`scapi`), `queries`, and `effectiveSearchModes`           |
| `pairs`         | One entry for the comparison: `id`, `baseline` and `candidate` (roles), `summary` (the summary of `search diff --json`, without the per-query details), `warnings` |
| `findings`      | The findings, most severe first: `code`, `severity`, `pair` or `source`, `message`, `likelyCauses`, `queries`, and `examples` (each with `query` and `productIds`) |
| `warnings`      | Warnings about the captures as a whole: a search mode that does not match the role, and queries a capture has no result for                                        |

## b2c search report

[BETA] Builds a plain-language HTML report that compares native search (lexical) with Agentic Commerce Search (semantic) from Shopper Search API captures. It finds every `scapi-lexical<suffix>.json` + `scapi-semantic<suffix>.json` pair in a folder (`b2c search capture`), and `analysis<suffix>.json` (`b2c search analyze`) when there is one. It only reads the files; it needs no configuration and sends no request.

### Usage

```bash
b2c search report [--dir <folder>] [--output <file>] [flags]
```

### Flags

| Flag             | Description                                                                                                | Default                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `--dir`          | Folder with the captures                                                                                   | `.`                                                  |
| `--output`, `-o` | HTML file to write                                                                                         | `acs-report.html`                                    |
| `--title`        | Report title                                                                                               | `<SiteID>: Agentic Commerce Search vs native search` |
| `--exclude`      | Skip the file suffixes that match this regular expression, for example `^-24` for `scapi-lexical-24*.json` |                                                      |

### What the Report Shows

Two tables, each with an **Agentic Commerce Search** column, a **Native search** column, and a **Comparison** column of short pointers:

1. **Search results**: one row per query of the default-order pair (`scapi-lexical.json` + `scapi-semantic.json`), with each engine's result count and first 5 products (the rest of the top 10 behind "Show more"). Products in both top 10 lists are green; the same name under another product ID is yellow. The comparison says how many of the top 10 are the same, whether the first product is the same, and flags zero results and large count gaps.
2. **Sorting, filters, and category pages**: one row per pair, with zero results, whether each price sort is applied (and the queries it is not applied on), and the engine that answered; then the sort options and filters each engine offers, and the ones only one engine offers.

The `analyze` findings are in a collapsed section below the tables. Like `b2c search diff`, the report shows differences only and has no pass or fail verdict.

### Examples

```bash
b2c search report
b2c search report --dir captures --output captures/acs-report.html --exclude '^-24'
```

Output:

```
Wrote acs-report.html: 22 searches, 13 checks
```

With `--json`, the command prints `output`, `searches`, `checks`, and the `files` it read.

## b2c search storefront capture

[BETA] Loads the storefront search results page for each query in a Playwright browser and records what it shows: the product tiles (ID, name, price, list price, badges, swatches), the total, the filters with their values and counts, the sort menu, the search parameters the storefront's server applied, and the signs that a search was served as a category or redirected. The capture uses the same JSON layout as `b2c search capture`, with `request.source` set to `storefront`.

The command reads the page only; it changes nothing on the site.

### Usage

```bash
b2c search storefront capture --base-url <origin> --queries-file <file> [flags]
```

### Playwright

Playwright is not installed with the CLI. Install it once in the folder you run the command from:

```bash
npm init -y >/dev/null && npm install playwright && npx playwright install chromium
```

### Storefront Login

A password-protected storefront (Basic auth) needs `SFCC_STOREFRONT_USER` (or `--storefront-user`) and `SFCC_STOREFRONT_PASSWORD`, both or neither. The password is read from the environment only: it is never a flag, never printed, and never written to a capture. A page that answers 401 is recorded with an error.

### Flags

| Flag                  | Description                                                                                                                                           | Default           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `--base-url`          | Storefront origin, for example `https://www.example.com` (required)                                                                                   |                   |
| `--queries-file`      | One query per line; `#` starts a comment (required)                                                                                                   |                   |
| `--search-path`       | Search page path; SFRA with a site path: `/s/<SiteID>/search`                                                                                         | `/search`         |
| `--sort`              | Sort rule ID sent as the sort parameter                                                                                                               |                   |
| `--sorts`             | Also capture these sort orders, each to `<output>-<name>.json`, for example `relevance=best-match,price-asc=price-asc`                                |                   |
| `--sort-queries-file` | Capture the `--sorts` orders only for the queries in this file                                                                                        |                   |
| `--full-sort-pages`   | Load the sort orders as full pages, like the default order                                                                                            | `false`           |
| `--base-capture`      | Capture only the `--sorts` orders, and take the default order from this earlier capture of the same queries                                           |                   |
| `--skip-third-party`  | On full pages, skip scripts and calls to other hosts (analytics, reviews, tag managers, chat); images, styles, and the Shopper API stay               | `false`           |
| `--concurrency`       | Queries captured at the same time, each in its own tab                                                                                                | `4`               |
| `--limit`             | Products requested per page                                                                                                                           | `24`              |
| `--output`, `-o`      | Output JSON                                                                                                                                           | `storefront.json` |
| `--label`             | Capture label                                                                                                                                         | `storefront`      |
| `--query-param`       | Query parameter                                                                                                                                       | `q`               |
| `--sort-param`        | Sort parameter                                                                                                                                        | `srule`           |
| `--size-param`        | Page size parameter                                                                                                                                   | `sz`              |
| `--screenshots`       | Save a full-page screenshot per query in this folder                                                                                                  |                   |
| `--network-log`       | Record every request the browser makes per query (method, host, path, type, status; no headers) to this file, and flag Shopper API and Cimulate calls |                   |
| `--timeout`           | Navigation timeout in milliseconds                                                                                                                    | `45000`           |
| `--headed`            | Show the browser                                                                                                                                      | `false`           |
| `--storefront-user`   | Storefront Basic auth username (env `SFCC_STOREFRONT_USER`)                                                                                           |                   |

The selectors that find the tiles and the page parts are made for SFRA. For other storefronts, override them with `--tile-selector`, `--exclude-selector`, `--name-selector`, `--price-selector`, `--list-price-selector`, `--badge-selector`, `--swatch-selector`, `--refinement-selector`, `--total-selector`, `--no-results-selector`, and `--sort-selector`.

### How Pages Load

Each query loads once as a full page in the default order (or `--sort`), with the screenshot and the network log. Each `--sorts` order then loads the HTML only, without images, scripts, or trackers, since SFRA renders the tiles and filters on the server. When the HTML has no tiles but the default order had some, that page is read again as a full page. A query with no results in the default order is not loaded again for the sorts; its sort entries copy the default-order reading and have `skipped: true`. Navigation is retried on network errors (up to five tries) and once on a timeout. A failed page is recorded with its `error`, and the capture goes on. The command fails when every search failed.

### Examples

```bash
# Capture a query list
b2c search storefront capture --base-url https://www.example.com --queries-file queries.txt

# Also capture the price sort for two queries
b2c search storefront capture --base-url https://www.example.com --queries-file queries.txt \
  --sorts price-asc=price-low-to-high --sort-queries-file sort-queries.txt

# SFRA with a site path, screenshots, and the browser's requests
b2c search storefront capture --base-url https://www.example.com --search-path /s/RefArch/search \
  --queries-file queries.txt --screenshots shots --network-log network.json --skip-third-party
```

### Output

A line per page while it runs, then the files written:

```text
INFO: Capturing 2 storefront search page(s) on https://www.example.com, plus 1 sort order(s) (price-low-to-high), 2 at a time...
red dress                                        200  total=42    hits=24  filters=6   top=25686514M
red dress [price-asc]                            200  total=42    hits=24  filters=6   top=25592770M
zzzz                                             200  total=0     hits=0   filters=0   top=-
zzzz [price-asc]                                 200  total=0     hits=0   filters=0   top=-  skipped: no results in the default order
Wrote storefront.json
Wrote storefront-price-asc.json
```

Each result has `query`, `url`, `status`, `latencyMs`, `finalUrl`, `total`, `hits`, and `refinements`, and when found `sortingOptions`, `sortingOptionLabels`, `selectedSortingOption`, `redirected`, `error`, and `screenshot`. Two more fields explain what the page did:

| Field            | Description                                                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `searchParams`   | The parameters the server applied, read from the page's "more results" or sort link: `source`, `controller`, `params`, `added` (not in the requested URL), `addedRefinements` |
| `categorySearch` | When the search was served as a category or redirected: `cgid`, `breadcrumb`, `action`, and `signs` (`final-url`, `page-querystring`, `redirected`, `breadcrumb`, ...)        |

With `--json`, the command prints the files written instead of the progress lines.

## b2c search storefront log

[BETA] Reads what the instance's internal server log (`Logs/internal/server-*.log`) records about each search while debug logging is on: the engine that served it (`SEMANTIC` is Agentic Commerce Search, `LEXICAL` is native search), each request to the Agentic Commerce Search service with its payload, the hits and facet IDs it returned, how long it took, and slow calls or errors. It keeps only those lines; the raw log is never written.

Five subcommands:

| Command                             | Description                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `b2c search storefront log pick`    | Pick the few searches to load while debug logging is on                         |
| `b2c search storefront log mark`    | Record the time and the size of each server log file, right before the searches |
| `b2c search storefront log read`    | Read the search lines since the mark from the debug log over WebDAV             |
| `b2c search storefront log parse`   | The same as `read`, for server log files already on disk                        |
| `b2c search storefront log summary` | Say which engine served each logged search, from the search log of a phase      |

### Usage

```bash
b2c search storefront log pick --queries-file queries.txt --sort-query "gift for a runner" \
  --output logged-queries.txt --rest-output other-queries.txt
# Debug logging on in Business Manager
b2c search storefront log mark --output log-mark.json
b2c search storefront capture --queries-file logged-queries.txt ...
b2c search storefront log mark --output log-mark-end.json
# Debug logging off
b2c search storefront log read --mark log-mark.json --until log-mark-end.json --output search-log.json
b2c search storefront capture --queries-file other-queries.txt ...
```

### Log Only a Few Searches

Debug logging covers every system logger, not only search, so the server log grows by gigabytes in minutes. `pick` keeps the log small: it picks the sort searches, then one search per role from the query list (a descriptive search, a single-word product type, a misspelling, a nonsense control, and one that failed in the last run, from `--last-capture`), and leaves out searches the storefront redirected last time. Load only those between the two marks, and the others after the read. The storefront sends the same parameters for every search, so these are enough to learn them. `--query` names the searches instead, and `--all` logs every search.

### How the Log Is Read

The search lines are read from the debug log (`Logs/internal/server-*.log`) over WebDAV, with a Business Manager user and its WebDAV access key. The read downloads everything written to the log since the mark.

::: warning Reading the debug log over WebDAV
WebDAV reads the server log at about 1 MB/s. With debug logging on for many searches, the read is slow and can time out, which is why only a few searches are logged (`pick`). Turn debug logging off right after them, and keep `--max-mb` and `--max-seconds` as limits. `mark` and `read` print this caveat with every read.
:::

Debug logging must be on in Business Manager while the searches run; the user turns it on and off. The commands only read; nothing on the instance changes.

### Access

`mark` and `read` use the instance from `--server`, `SFCC_SERVER`, or `dw.json`, and log in with a Business Manager user that has read access to Logs: the username in `SFCC_USERNAME` and its WebDAV File Access access key in `SFCC_PASSWORD` (or `username` and `password` in `dw.json`). Without both, they stop and say what to set. Create the access key in Business Manager under your user's Manage Access Keys, or with `b2c bm access-key create`.

### Flags

| Flag                    | Description                                                                           | Default |
| ----------------------- | ------------------------------------------------------------------------------------- | ------- |
| `--queries-file`        | (`pick`, `summary`) The query list                                                    |         |
| `--sort-query`          | (`pick`) A sort search of the phase; always logged (repeatable)                       |         |
| `--query`               | (`pick`) Log this search instead of picking (repeatable)                              |         |
| `--all`                 | (`pick`) Log every search                                                             | `false` |
| `--last-capture`        | (`pick`) Storefront capture of the same phase from the last run                       |         |
| `--rest-output`         | (`pick`) File for the searches to load after the read                                 |         |
| `--output`, `-o`        | The searches to log (`pick`), the mark file (`mark`), or the search log JSON          |         |
| `--mark`                | (`read`) The mark taken before the searches                                           |         |
| `--until`               | (`read`) A mark taken right after the searches: read up to it instead of the size now |         |
| `--next-mark`           | (`read`) Write where the read stopped to this mark file, for a later read             |         |
| `--max-mb`              | (`read`) Most MB read per file                                                        | `2048`  |
| `--max-seconds`         | (`read`) Most seconds the read takes; what was read is kept                           | `600`   |
| `--file`                | (`parse`) A server log file (repeatable)                                              |         |
| `--phase`               | (`summary`) `on` or `off`: reads `search-log-acs-<phase>.json` in `--dir`             |         |
| `--logged-queries-file` | (`summary`) The searches loaded while debug logging was on                            |         |
| `--dir`                 | (`summary`) Folder with the search logs                                               |         |

### How the Read Works

Each file is read from its marked size; a file that is new since the mark (a new day or app server) is read from the start, and a file that is now smaller than marked (rotated) is read whole. Each range is fetched with HTTP Range requests in 4 MB parts, 8 at a time, and parsed in order, so a log that keeps growing is not followed. A request with no data for 60 seconds is retried; a part that fails 3 times is skipped and reported, and its searches are missing. `--max-mb` and `--max-seconds` bound the read.

### Output

```text
Read 412 MB from 2 files in 38 s: 12 searches (12 storefront, 0 API).
NOTE: The search lines are read from the debug log over WebDAV. ...
```

Warnings follow for a file whose read stopped early, skipped parts, or a capped file. `WARN: no search lines found` means debug logging was off while the searches ran.

The search log JSON has `schemaVersion`, `kind` (`search-log`), `window` (first and last line time), `searches`, `events` (circuit breaker state changes), and `source` (the server, the marks, and what was read per file). Each search has `time`, `source` (`storefront` or `api`), `pipeline` (the controller, or `productSearch`), `request`, `query`, `category`, `mode` (the effective search mode), `total`, `inPage`, `endpoint`, and `calls`: each request to Agentic Commerce Search with its `payload` (without session data), `totalHits`, `ms`, `facetFields`, `productIds`, `facetIds`, `slow`, `errors`, and `warnings`. Tokens, passwords, and secrets are redacted from kept messages.

With `--json`, the command prints the file written, the search counts, and, for `read`, `warnings` (the caveat) instead.

## b2c search storefront report

[BETA] Builds a plain-language HTML report of the storefront search results page with Agentic Commerce Search on and off, next to the Shopper Search API with ACS (semantic) and native (lexical) search. It reads the captures in a folder by name and only reads them; it needs no configuration and sends no request.

### Usage

```bash
b2c search storefront report [--dir <folder>] [--output <file>] [flags]
```

### Files It Reads

| File                                                        | Written by                                                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `storefront-acs-on.json`, `storefront-acs-off.json`         | `b2c search storefront capture` with ACS on and off                                             |
| `scapi-semantic-24.json`, `scapi-lexical-24.json`           | `b2c search capture --search-mode semantic` and `lexical` (`-24` is `--api-suffix`)             |
| `sort-plan.json` and the sort captures it names             | the sort pass: every storefront sort option with ACS on, and the native price sort with ACS off |
| `search-log-acs-on.json`, `search-log-acs-off.json`         | `b2c search storefront log read`                                                                |
| `scapi-semantic-matched.json`, `scapi-lexical-matched.json` | SCAPI with ACS and native search, sent with the storefront's search parameters (step 7e)        |
| `availability-check.json`                                   | the check of whether the storefront shows orderable products only                               |
| `storefront-sample-queries.txt`                             | the sample searches the filters, variants, and prices tables compare                            |

Only the first storefront or SCAPI capture is required. A capture that is not there yet is shown as "Not captured yet", so the report can be built after the ACS on phase and again after the ACS off phase.

### Flags

| Flag                    | Description                                                                       | Default                         |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------- |
| `--dir`                 | Folder with the captures                                                          | `.`                             |
| `--output`, `-o`        | HTML file to write                                                                | `storefront-acs-report.html`    |
| `--title`               | Report title                                                                      | from the site ID                |
| `--api-suffix`          | Suffix of the SCAPI capture names                                                 | `-24`                           |
| `--no-api`              | Storefront only: leave the SCAPI columns out, even when `scapi-*` files are there | `false`                         |
| `--sample-queries-file` | File in `--dir` with the sample searches (without it, every search)               | `storefront-sample-queries.txt` |

### What the Report Shows

A box at the top counts the problems identified by level (fix first, look into, good to know) and opens the list. Then: search results and totals for every query, with the engine that served each storefront search; sorting; filters (facets); products and variants against SCAPI; and, with a server log, the ACS requests the storefront sent. Like `b2c search diff`, it reports differences only and has no pass or fail verdict.

### Examples

```bash
# After the ACS on phase, and again after the ACS off phase
b2c search storefront report
open storefront-acs-report.html

# Storefront only, from another folder
b2c search storefront report --dir captures --no-api --output captures/report.html
```

### Output

```text
Wrote storefront-acs-report.html: 22 searches, 1 orders; not captured yet: Storefront · ACS off
```

With `--json`, the command prints `output`, `searches`, `orders`, `missing` (the columns not captured yet), `problems` (`high`, `medium`, `info`), and `files` (the files read).

## b2c search storefront run

[BETA] Runs the whole storefront test with one command: the steps below in order, with Agentic Commerce Search on and then off, and builds the report. It takes its settings from the toolkit configuration and writes none. In a terminal it asks first, in order, whether the storefront is password protected, whether to compare with the Shopper Search API when none of its settings is set, any site setting that is missing, and whether the SLAS client is private; it never asks for a secret. It checks the inputs and prints every input before it sends a request. It never changes Business Manager: between the phases it tells you where to switch Agentic Commerce Search off, then waits until `b2c search status` reports `not-serving`, and at the end it waits for ACS to be switched back on. It also waits while the sort menu still lists the ACS sort IDs, which means the page is cached. Without the Shopper Search API settings the run is storefront only, and you confirm each switch by pressing Enter.

### Usage

```bash
b2c search storefront run --base-url <url> [--phase both|on|off] [flags]
```

Playwright must be installed in the working folder (see [Playwright](#playwright)).

### Steps

| Step  | Command it runs                                 | What it does                                                             |
| ----- | ----------------------------------------------- | ------------------------------------------------------------------------ |
| 1, 2  |                                                 | Checks the inputs and logins, and prints them                            |
| 3, 3a | `b2c search status --wait-for`                  | Checks that ACS is in the state the phase needs, or waits for the switch |
| 4     | `b2c search storefront capture`, `sorts`        | Probes the search page and plans the sort captures                       |
| 5     | `b2c search storefront capture`                 | Captures every query as a full page                                      |
| 5b    | `b2c search storefront capture --sorts`         | Captures the sort orders on the sort searches                            |
| 6     | `b2c search capture`                            | ACS on, with SCAPI: captures the Shopper Search API with ACS and native  |
| 6b    | `b2c search storefront api-sorts`               | ACS on, with SCAPI: captures each storefront sort option the API offers  |
| 7–7c  | `b2c search storefront notes`                   | Lists failed searches, the parameters applied, and category searches     |
| 7d    | `b2c search storefront log read`, `log summary` | With `--server-log`: reads the server log and says which engine served   |
| 7e    | `b2c search storefront matched`                 | With SCAPI: asks SCAPI with the storefront's search parameters           |
| 7f    | `b2c search storefront availability`            | With SCAPI: tells whether the storefront shows only orderable products   |
| 8     | `b2c search storefront report`                  | Builds the report                                                        |
| 9     | `b2c search status --wait-for serving`          | Waits for ACS to be switched back on                                     |

Each step can also be run on its own; see the sections that follow.

### Configuration

The Shopper Search API settings (tenant ID, short code, site ID, SLAS client ID and secret) and the instance for `--server-log` resolve as in the other `b2c` commands: flags, then `SFCC_*` variables, then `dw.json` and the configuration plugins. Run `b2c setup inspect` to see what is resolved and where each value comes from. With none of the four Shopper Search API settings resolved, the command asks in a terminal whether to compare with SCAPI too (and runs storefront only otherwise). A setting that is still missing is asked for in a terminal, for this run only; without a terminal the command stops and names the ones missing. The SLAS client is private when `--slas-client-type private` is passed or a secret is set; otherwise it is asked in a terminal. A private client needs `SFCC_SLAS_CLIENT_SECRET`; a public one (`--slas-client-type public`) gets the guest token through PKCE.

The storefront login is `--storefront-user` (`SFCC_STOREFRONT_USER`) with the password in `SFCC_STOREFRONT_PASSWORD`; set both or neither. The server log is read over WebDAV with a Business Manager user and its WebDAV access key, `SFCC_USERNAME` and `SFCC_PASSWORD`; the user needs read access to Logs. A secret that is missing stops the command with the variable to set in your shell; it is never asked for, and no configuration file is written.

When no queries are given and the queries file is missing, the command asks for the queries in a terminal and saves them to the queries file.

### Flags

| Flag                                            | Description                                                                                                                         | Default                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `--phase`                                       | `both`: ACS on, wait for the switch, ACS off, wait for ACS on again; `on` or `off`: one phase                                       | `both`                       |
| `--base-url`                                    | Storefront origin                                                                                                                   |                              |
| `--storefront-user`                             | Storefront Basic auth username; the password comes from `SFCC_STOREFRONT_PASSWORD`                                                  | `SFCC_STOREFRONT_USER`       |
| `--queries-file`, `--query`                     | The queries, in a file or inline (repeatable), not both                                                                             | `queries.txt`                |
| `--sample-query`                                | A search the report compares filters, variants, and prices for (repeatable)                                                         |                              |
| `--acs-sort-query`                              | ACS on: every storefront sort option runs on these searches (repeatable)                                                            | two queries of 3+ words      |
| `--native-sort-query`                           | ACS off: the native price low to high sort runs on these searches (repeatable)                                                      | two one-word queries         |
| `--search-path`                                 | Search page path                                                                                                                    | `/search`                    |
| `--query-param`, `--sort-param`, `--size-param` | The search page parameters                                                                                                          | `q`, `srule`, `sz`           |
| `--limit`                                       | Products per search, storefront and API                                                                                             | `24`                         |
| `--concurrency`                                 | Storefront queries searched at the same time                                                                                        | `4`                          |
| `--timeout`                                     | Page load timeout per search in ms                                                                                                  | `45000`                      |
| `--all-requests`                                | Load third-party scripts and calls on the storefront pages too                                                                      | `false`                      |
| `--probe-query`                                 | Query used to probe the page                                                                                                        | the first query              |
| `--tenant-id`, `--short-code`, `--site-id`      | The Shopper Search API site                                                                                                         |                              |
| `--slas-client-id`, `--slas-client-secret`      | The SLAS client; with a secret it is a private client                                                                               |                              |
| `--slas-client-type`                            | `private` (needs `SFCC_SLAS_CLIENT_SECRET`) or `public` (PKCE); asked in a terminal when unset                                      |                              |
| `--redirect-uri`, `--locale`, `--currency`      | As in `b2c search capture`                                                                                                          |                              |
| `--status-query`                                | Multi-word query for the ACS status check (repeatable)                                                                              | two multi-word queries       |
| `--wait-minutes`                                | How long each wait for the ACS switch lasts                                                                                         | `30`                         |
| `--report`                                      | Report file                                                                                                                         | `storefront-acs-report.html` |
| `--headed`, `--no-screenshots`                  | Show the browser; skip the screenshot per query                                                                                     | `false`                      |
| `--skip-api`                                    | Phase on: do not capture the Shopper Search API                                                                                     | `false`                      |
| `--storefront-only`                             | Leave the Shopper Search API out; you confirm each ACS switch                                                                       | `false`                      |
| `--server-log`                                  | Read the configured instance's server log for the ACS on searches                                                                   | `false`                      |
| `--log-acs-off`, `--log-query`, `--log-all`     | With `--server-log`: log the ACS off searches too, name the searches to log (the sort searches are always logged), or log every one | `false`                      |
| `--no-matched-api`, `--no-availability-check`   | Skip step 7e or 7f                                                                                                                  | `false`                      |
| `--force`                                       | Continue when a check does not match the phase, without waiting                                                                     | `false`                      |
| `--yes`, `-y`                                   | Do not ask for confirmation                                                                                                         | `false`                      |

### Examples

```bash
# Both phases, with the Shopper Search API settings from the configuration
b2c search storefront run --base-url https://www.example.com --queries-file queries.txt --sample-query "red dress"

# Storefront only
b2c search storefront run --base-url https://www.example.com --queries-file queries.txt --storefront-only

# Redo phase off when a wait ran out
b2c search storefront run --base-url https://www.example.com --queries-file queries.txt --phase off --yes
```

### Output

Each step prints a heading (`== 5. ...`) and its result. The run stops with `ERROR:` and the fix when a check fails, for example when ACS is not serving for phase on, a page answers 401, or no product tile is read. When a wait runs out, the captures so far are kept; run the same command with `--phase off` to finish.

## b2c search storefront sorts

[BETA] Plans the storefront sort captures of a phase and writes them to `sort-plan.json`. It reads the probe capture of the phase (`probe-acs-<phase>.json`). With ACS on, it takes every option of the storefront sort menu, custom ones included, and matches each by ID or label to the options the Shopper Search API with ACS offers (`--api-capture`). With ACS off, it takes the native price low to high sort; with `--acs-capture` it fails while the page still lists the ACS sort IDs, which means the page is cached. It prints the `--sorts` value for `b2c search storefront capture`.

```bash
b2c search storefront sorts --phase on|off [--dir <folder>] [flags]
```

| Flag                  | Description                                                         | Default                               |
| --------------------- | ------------------------------------------------------------------- | ------------------------------------- |
| `--phase`             | `on` or `off` (required)                                            |                                       |
| `--dir`               | Folder with the storefront test files                               | `.`                                   |
| `--probe`             | Probe capture of the phase in `--dir`                               | `probe-acs-<phase>.json`              |
| `--sort-queries-file` | Sort searches of the phase in `--dir`                               | `storefront-sort-queries-<phase>.txt` |
| `--api-capture`       | ACS on: Shopper Search API capture with ACS, to match the sort IDs  |                                       |
| `--acs-capture`       | ACS off: a capture with the ACS sort options, to find a cached page |                                       |
| `--force`             | ACS off: continue when the page still lists the ACS sort IDs        | `false`                               |

```bash
b2c search storefront sorts --phase on --api-capture scapi-semantic-24.json
b2c search storefront sorts --phase off --acs-capture scapi-semantic-24.json
```

With `--json`, the command prints `sorts`, `sortsFlag`, `warnings`, and with ACS off `stale` (the ACS sort IDs the page still lists).

## b2c search storefront merge

[BETA] Joins the two storefront capture passes of a phase. With the server log, the searches loaded while debug logging is on are captured first (`storefront-acs-<phase>-logged.json`) and the others after (`storefront-acs-<phase>-rest.json`). `merge` joins them, and their network logs, into `storefront-acs-<phase>.json` in the order of the query list, and removes the parts.

```bash
b2c search storefront merge --phase on --queries-file queries.txt [--dir <folder>]
```

With `--json`, the command prints `written`, the files written.

## b2c search storefront matched

[BETA] Asks the Shopper Search API with the search parameters the storefront applied, so the report compares the two like for like. By default it reads them from the storefront capture of the phase (`storefront-acs-<phase>.json`): the "more results" and sort menu links of each page carry the refinements and the sort rule the server applied, even when the search URL does not (`searchParams.addedRefinements` and `added`). Each attribute is mapped to its Shopper Search API ID (`c_` for custom attributes), and the searches are grouped by identical options; searches whose page showed no such link get the options of the largest group. With ACS on (`--phase on`) it captures `--search-mode semantic` into `scapi-semantic-matched.json`; with ACS off, `--search-mode lexical` into `scapi-lexical-matched.json`. When the pages applied nothing beyond the search URL, it skips and connects to nothing.

With `--logged-queries-file`, it reads the storefront's ACS requests from the server log (`search-log-acs-on.json`) instead, and the searches that were not logged get the options most logged searches were sent with.

It needs the Shopper Search API settings, as `b2c search capture` does.

```bash
b2c search storefront matched --queries-file queries.txt [--phase off] [flags]
```

| Flag                     | Description                                                                                  | Default |
| ------------------------ | -------------------------------------------------------------------------------------------- | ------- |
| `--queries-file`         | The query list (required)                                                                    |         |
| `--phase`                | `on` or `off`: the storefront capture to read and the search mode to capture with            | `on`    |
| `--logged-queries-file`  | Read the server log instead: the searches loaded while debug logging was on, from `log pick` |         |
| `--dir`                  | Folder with the storefront test files                                                        | `.`     |
| `--limit`                | Products per search, as in the file names `scapi-semantic-<limit>.json`                      | `24`    |
| `--locale`, `--currency` | Used unless the storefront request sets one                                                  |         |

The report shows SCAPI · ACS and SCAPI · Native from these captures for each search they cover, marked "storefront parameters", and the default captures for the rest.

With `--json`, the command prints `groups`, `lines`, and `written`.

## b2c search storefront availability

[BETA] Tells whether the storefront shows only orderable products, which decides whether like-for-like Shopper Search API captures use `--refine orderable_only=true`. With the server log (`--logged-queries-file` and `search-log-acs-on.json`), the storefront's ACS requests settle it. Without it, the API totals with and without `orderable_only`, and with the storefront's default filters, are compared with the totals the storefront page shows (`storefront-acs-on.json`). It writes `availability-check.json`, which the report reads.

```bash
b2c search storefront availability [--queries-file <file> --logged-queries-file <file>] [flags]
```

The flags are those of `matched`, with `--queries-file` and `--logged-queries-file` optional (both or neither), and `--locale` and `--currency` the locale and currency to search in.

With `--json`, the command prints `lines` and `orderableOnly` (absent when it cannot be told).

## b2c search storefront api-sorts

[BETA] Captures the Shopper Search API with ACS for each storefront sort option the API offers too (the `scapiId` in `sort-plan.json`, from `sorts --api-capture`), on the sort searches. With the server log (`--logged-queries-file`), each search is sent with the parameters the storefront sent ACS, with only the sort replaced; without it, with the default settings. It writes `scapi-semantic-<limit>-<name>.json` for each sort.

```bash
b2c search storefront api-sorts [--sort-queries-file <file>] [--queries-file <file> --logged-queries-file <file>] [flags]
```

The flags are those of `matched`, with `--queries-file` and `--logged-queries-file` optional, and `--sort-queries-file`, the sort searches in `--dir` (default `storefront-sort-queries-on.txt`). It fails when no sort in the plan has an API ID.

With `--json`, the command prints `lines` and `written`.

## b2c search storefront notes

[BETA] Summarizes the storefront captures of a phase: the failed searches per capture file, the search parameters the storefront applied that the search URL does not carry (read from the "more results" and sort menu URLs), the searches served as a category or redirected, and, unless `--storefront-only`, the filters or query changes the Shopper Search API reported applying on its own. The files are only read.

```bash
b2c search storefront notes --phase on|off [--file <capture>]... [flags]
```

| Flag                | Description                                                             | Default                       |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------- |
| `--phase`           | `on` or `off` (required)                                                |                               |
| `--dir`             | Folder with the storefront test files                                   | `.`                           |
| `--file`            | Capture file in `--dir` to list failed searches for (repeatable)        | `storefront-acs-<phase>.json` |
| `--limit`           | Products per search, as in the file names `scapi-semantic-<limit>.json` | `24`                          |
| `--storefront-only` | Leave the Shopper Search API out                                        | `false`                       |

```bash
b2c search storefront notes --phase on --file storefront-acs-on.json --file scapi-semantic-24.json
b2c search storefront notes --phase off --storefront-only
```

With `--json`, the command prints `failures`, `failed`, `applied`, `categories`, and `api`.

## Workflows

### Check That Agentic Commerce Search Is Serving a Site

Check the site before you compare engines. A `semantic` capture of a site that does not serve semantic search returns lexical results, which `search diff` counts as mode fallbacks. Use queries of several words that shoppers type:

```bash
b2c search status --site-id RefArch --slas-client-id my-client \
  --query "red dress" --query "leather ankle boots"
```

When the result is `serving`, continue with the comparison below. When it is `not-serving`, turn Agentic Commerce Search on in Business Manager, wait for provisioning to finish, and run the command again.

### Compare Lexical and Semantic Search on One Site

With Agentic Commerce Search turned on, capture the same queries with each engine and compare them:

```bash
b2c search capture --queries-file queries.txt --search-mode lexical --output lexical.json
b2c search capture --queries-file queries.txt --search-mode semantic --output semantic.json
b2c search diff lexical.json semantic.json
```

### Compare Before and After a Change

Capture the site, make the change, capture again, and compare. Use this when you cannot choose the engine per request, or to measure a change such as turning on Agentic Commerce Search, rebuilding a search index, or changing search settings:

```bash
b2c search capture --queries-file queries.txt --label before --output before.json
# ...make the change...
b2c search capture --queries-file queries.txt --label after --output after.json
b2c search diff before.json after.json
```

Use the same query list, limit, locale, and currency for both captures so the results are comparable.

### Analyze Lexical and Semantic Search

Capture the same queries with lexical search, make sure Agentic Commerce Search is serving, capture them with semantic search, and analyze the two captures. The analysis shows what semantic search changes in the results. Use the same query list and the same limit for both captures.

```bash
b2c search capture --queries-file queries.txt --search-mode lexical --label api-lexical --output api-lexical.json
```

Turn Agentic Commerce Search on (see [Turn On Agentic Commerce Search](#turn-on-agentic-commerce-search)) and run `b2c search status` until it reports `serving`. Then capture semantic search and analyze:

```bash
b2c search capture --queries-file queries.txt --search-mode semantic --label api-semantic --output api-semantic.json
b2c search analyze --scapi-lexical api-lexical.json --scapi-semantic api-semantic.json
```

Read the findings from the top. `failed-queries` and `mode-fallbacks` say whether a capture can be trusted. The `engine-change` finding shows what semantic search changes in the results.

To cover category pages, capture both engines with `--categories-file` instead of `--queries-file`, with the same sorts, and analyze those two browse captures in a separate run: `search analyze` does not mix browse and keyword search captures.

### Compare Sorting and Refinements

Every diff compares the refinements, their hit counts, and the sorting options of each query, so a lexical and semantic diff already shows refinements that only one engine returns and sorting options that only one engine offers. To check that each engine applies a sort, capture both engines with the same `--sort`:

```bash
b2c search capture --queries-file queries.txt --search-mode lexical --sort price-low-to-high --output lexical-price.json
b2c search capture --queries-file queries.txt --search-mode semantic --sort price-low-to-high --output semantic-price.json
b2c search diff lexical-price.json semantic-price.json
```

```text
Selected sort          price-low-to-high: 2                          price-low-to-high: 2
Price order            ascending: 2                                  unordered: 1, ascending: 1

Query  Hits B/C  @1    @3    @5    Top-1  Only B  Only C  Price B/C      Served by (C)  Note
──────────────────────────────────────────────────────────────────────────────────────────────
shirt  6/6       0.00  0.67  0.80  diff   0       0       asc/unordered  semantic
dress  2/2       1.00  -     -     same   0       0       asc/asc        semantic
```

Here both sides report the requested sort, but the candidate's prices for `shirt` are not in ascending order. If the engines offer the option under different IDs, capture each engine with its own ID; the diff then warns that the sort differs, which is expected.

The IDs above are examples. Take the price sort IDs from the `sortingOptions` and `sortingOptionLabels` of an unsorted capture of each engine: native search names them after the site's sort rules (for example `PriceLowtoHigh`), and Agentic Commerce Search uses its own (for example `price-asc`). Test both directions, low to high and high to low, on keyword search and on category pages. If the semantic capture lists no price sort, the Agentic Commerce Search sort options are not set up to show one; configure them in Business Manager first, recapture, and then test the sorts. That is a configuration gap, not a difference between the engines.

Sorting is also used on category pages, where shoppers browse without a search phrase. Check each sort on a few categories too, with browse captures of each engine, and compare them with each other as above:

```bash
b2c search capture --categories-file categories.txt --search-mode lexical --sort price-low-to-high --output lexical-browse-price.json
b2c search capture --categories-file categories.txt --search-mode semantic --sort price-low-to-high --output semantic-browse-price.json
b2c search diff lexical-browse-price.json semantic-browse-price.json
```

To check whether a sort or a refinement changes which products match, compare a capture with one of the same engine without it. A sort should not change the totals. A refinement can only lower them, so totals that stay the same for every query suggest that the refinement was not applied. The diff warns that the captures differ in sort or refinements, which is expected here:

```bash
b2c search capture --queries-file queries.txt --search-mode semantic --output semantic.json
b2c search capture --queries-file queries.txt --search-mode semantic --refine c_refinementColor=blue --output semantic-blue.json
b2c search diff semantic.json semantic-blue.json --json \
  | jq -r '.queries[] | [.query, .baseline.total, .candidate.total] | @tsv'
```
