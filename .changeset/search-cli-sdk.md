---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `b2c search` commands to test product search before and after turning on Agentic Commerce Search. None of them gives a pass or fail verdict.

- `status` checks whether Agentic Commerce Search serves a site. `--wait-for serving|not-serving` checks again every 30 seconds (`--poll-interval`) until it reaches the state, for example while it is switched in Business Manager, and exits with an error when it is not reached within `--timeout` (default 30 minutes).
- `capture` saves the results of a query list from Shopper Search, or of a category list with `--category` to check sorts on category pages too (hits, prices, totals, refinements, sorting options, and the engine that served each request). `diff` compares two captures, and `analyze` compares a lexical and a semantic capture and lists findings with likely causes.
- `report` [BETA] builds a plain-language HTML report of native search against Agentic Commerce Search from the `scapi-lexical*.json` and `scapi-semantic*.json` capture pairs in a folder, with the `analyze` findings when there are any.
- `storefront run` [BETA] runs the storefront search test with Agentic Commerce Search on and then off and builds the report, waiting while the user switches ACS in Business Manager. It takes the site and the SLAS client from the toolkit configuration (`b2c setup inspect` shows them), the storefront login from `--storefront-user` (`SFCC_STOREFRONT_USER`) and `SFCC_STOREFRONT_PASSWORD`, and writes no configuration. Step 7e captures SCAPI with the search parameters the storefront pages applied, so the report compares like for like.
- `storefront capture` [BETA] reads the storefront search results page for a list of queries with Playwright (loaded from the working folder, only when a storefront page is captured) and writes captures in the search capture layout, and `storefront report` [BETA] builds the HTML report of the storefront with Agentic Commerce Search on and off, next to the Shopper Search API.
- The steps of `storefront run` are hidden commands that `run` calls: `storefront sorts`, `matched`, `availability`, `api-sorts`, and `notes`.

The SDK adds `createShopperSearchClient()`, the `operations/search` module (`captureProductSearch`, `checkSearchModes`, `waitForSearchMode`, `diffSearchCaptures`, `analyzeSearchSources`, and their types), and the `operations/search/storefront` module [BETA] with the report builders (`buildSearchReport`, `buildStorefrontReport`), `captureStorefront`, `loadPlaywright`, and the storefront test steps.
