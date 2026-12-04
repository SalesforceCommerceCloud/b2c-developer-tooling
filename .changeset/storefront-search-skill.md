---
'@salesforce/b2c-agent-plugins': minor
---

Add the `b2c-storefront-search` skill: captures the storefront search results page with a bundled Playwright script with Agentic Commerce Search on, stops for the user to turn it off in Business Manager, captures again, and builds an HTML report comparing the storefront (ACS on and off) with the Shopper Search API (ACS and native): results and totals for every query, and sorts, filters, variants, and prices for a few sample queries. Add the `acs-storefront-check` skill (run it as `/acs-storefront-check`), which collects every input up front and runs both phases with one command, waiting while the user switches Agentic Commerce Search in Business Manager. The `b2c-search` skill gains `scripts/build-acs-report.mjs`, which turns its Shopper Search captures and `b2c search analyze` output into one plain-language HTML report.
