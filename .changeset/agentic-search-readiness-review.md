---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `[BETA] b2c agentic-search readiness` commands (`inspect`, `check`, `show`) that review a site's downloaded Business Manager exports locally before Agentic Commerce Search (ACS) onboarding and write an HTML, JSON, and CSV report. The SDK exposes the same review as the beta `@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness` module.

Group unassessed checks by missing information in the HTML readiness report using Group by missing information, with the most shared inputs first and error codes beside check titles. Use Group by check to restore the original view with error codes beneath check titles.
