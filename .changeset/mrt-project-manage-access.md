---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-agent-plugins': patch
---

Add `b2c mrt project manage-access get` and `set` (also available as `mrt storefront manage-access`) to view and change whether a storefront is managed in Runtime Admin or Business Manager (`--ui`) and whether SCAPI (`--scapi`) and direct MRT API (`--legacy-mrt-api`) access are enabled. `get` shows these settings along with the environments and instances they apply to. `set` shows a before/after plan with a warning for each change and asks for confirmation, then applies the changes in one request. You can pass the values as flags, as a JSON object with `--body`, or as a JSON file with `--file`. Use `--yes` to skip the prompt (required when there is no interactive terminal) and `--json` for machine-readable output. `set` rejects a change that would leave both `scapi` and `legacy-mrt-api` off, which would leave no write path. Permission errors name the role that can make the change, and the error says whether anything was applied. The SDK adds `getStorefrontManageAccess()`, `setStorefrontManageAccess()`, and `MrtManageAccessError`.
