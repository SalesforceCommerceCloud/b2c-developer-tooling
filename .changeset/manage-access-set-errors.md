---
'@salesforce/b2c-cli': patch
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-agent-plugins': patch
---

`b2c mrt project manage-access set` now rejects a change that would turn off both `scapi` and `legacy-mrt-api` before prompting, with an error naming the resulting state. When the MRT API rejects an update, the error shows the server's reason instead of raw JSON: permission errors name the role that can make the change, and every rejection states that no changes were applied. The SDK's `setStorefrontManageAccess` now throws `MrtManageAccessError`, which carries the HTTP `status` and the server's `reason`.
