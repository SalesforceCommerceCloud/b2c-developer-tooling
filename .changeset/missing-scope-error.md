---
'@salesforce/b2c-tooling-sdk': patch
'b2c-vs-extension': patch
---

When your API client is missing the scopes a SCAPI operation needs (for example `sfcc.sites` for reading a site's cartridge path), the error now names those scopes and tells you to add them in Account Manager. Previously it led with the OCAPI fallback's "isn't allowed for the current client" error.
