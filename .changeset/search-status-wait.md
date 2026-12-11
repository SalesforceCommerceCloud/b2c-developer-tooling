---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

`b2c search status --wait-for serving|not-serving` checks again every 30 seconds (`--poll-interval`) until Agentic Commerce Search reaches the state, for example while it is switched in Business Manager, and exits with an error when it is not reached within `--timeout` (default 30 minutes). The SDK adds `waitForSearchMode()`.
