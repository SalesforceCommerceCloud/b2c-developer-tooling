---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-agent-plugins': patch
---

Add `b2c mrt project manage-access set` to change whether a storefront is managed in Runtime Admin or Business Manager (`--ui`) and whether SCAPI (`--scapi`) and direct MRT API (`--legacy-mrt-api`) access are enabled. Before confirming, it shows the affected environments and instances and a before/after diff with a warning for each change; changed flags are applied together in one request. Pass the values as a JSON object with `--body` or a JSON file with `--file` instead of the individual flags, skip the prompt with `--yes` (required when there is no interactive terminal), and get a machine-readable result with `--json`. The SDK adds `setStorefrontManageAccess()`.
