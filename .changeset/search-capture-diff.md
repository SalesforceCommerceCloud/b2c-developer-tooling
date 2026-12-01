---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `b2c search` commands to test product search before and after turning on Agentic Commerce Search: `status` checks whether Agentic Commerce Search serves a site, `capture` saves the results of a query list from Shopper Search, or of a category list with `--category` to check sorts on category pages too (hits, prices, totals, refinements, sorting options, and the engine that served each request), `diff` compares two captures, and `analyze` compares a lexical and a semantic capture and lists findings with likely causes. None of them gives a pass or fail verdict. The SDK adds `createShopperSearchClient()` and the `operations/search` module.
