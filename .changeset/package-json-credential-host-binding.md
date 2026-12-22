---
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-agent-plugins': patch
'@salesforce/b2c-tooling-sdk-python': minor
---

Stored credentials now go only to the host that issued them. `package.json` can no longer set `mrtOrigin`, `accountManagerHost`, or `sandboxApiHost`, because a checkout could use them to send your MRT API key or Account Manager sign-in elsewhere; move these hosts to `dw.json`, environment variables, or flags. Account Manager sessions and `~/.mobify` keys are no longer reused for a different host, and malformed short codes are rejected.
