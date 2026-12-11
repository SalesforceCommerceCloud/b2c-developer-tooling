---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `b2c search storefront run` [BETA], which runs the storefront search test with Agentic Commerce Search on and then off and builds the report, waiting while the user switches ACS in Business Manager. Its steps are also commands of their own [BETA]: `b2c search storefront sorts`, `merge`, `matched`, `availability`, `api-sorts`, `notes`, and `log summary`. It takes the site, the SLAS client, and the instance for `--server-log` from the toolkit configuration (`b2c setup inspect` shows them), the storefront login from `--user` and `SFCC_STOREFRONT_PASSWORD`, and writes no configuration. Playwright is loaded only when a storefront page is captured. The `b2c-storefront-search` skill guides the agent through these commands. The SDK adds the storefront test steps to the new `operations/search/storefront` module [BETA], which also takes the storefront and helper exports out of `operations/search`; that module now exports only `captureProductSearch`, `checkSearchModes`, `waitForSearchMode`, `diffSearchCaptures`, `analyzeSearchSources`, and their types.
