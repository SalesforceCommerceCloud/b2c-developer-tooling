---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `[BETA] b2c agentic-search readiness` commands (`inspect`, `check`, `show`) to review a site's downloaded Business Manager exports before Agentic Commerce Search (ACS) onboarding. The review runs locally, needs no credentials, and writes an HTML, JSON, and CSV report of problems in product IDs, variations, categories, attributes, images, prices, stock, and search settings, and of the checks it couldn't assess. The SDK exposes the same review as the beta `@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness` module.
