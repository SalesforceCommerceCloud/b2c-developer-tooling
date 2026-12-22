---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-dx-docs': patch
---

Corrected the authentication guide and the invalid-scope error hint: SCAPI `sfcc.*` scopes belong in the API client's Allowed Scopes, not Default Scopes. The guide now links the Developer Center Authorization Scopes Catalog, matches its Admin API client setup, and explains how to use a `client_secret_post` client.
