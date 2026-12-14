---
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-agent-plugins': minor
---

Add `b2c agentic-search readiness inspect`, `check`, and `show` (beta) to review downloaded Business Manager exports before Agentic Commerce Search onboarding. The review runs 59 local checks on catalog, price book, inventory, site, and metadata exports (product IDs, online and searchable flags, variations, categories, content, images, prices, stock, activation dates, custom attributes, and search refinement and sorting settings) and writes an HTML, JSON, and CSV report. It needs no credentials, makes no network requests, and changes nothing. Checks that couldn't run list what they need, and `show` marks checks that named items stopped. The SDK adds the `operations/agentic-search-readiness` module, and the new `b2c-agentic-search-readiness` skill walks agents through getting the exports, running the review, and explaining each finding.
