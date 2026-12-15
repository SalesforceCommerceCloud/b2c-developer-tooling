---
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-agent-plugins': patch
---

`--default-client` (and the new `"default-client": true` `dw.json` setting) now signs you in with the built-in client wherever it's accepted (WebDAV, Account Manager, sandbox, SLAS Admin) while OCAPI and SCAPI keep using your API client's secret or JWT, so commands like `code deploy --activate`, `job import`, and `logs search` work instead of failing.
