---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-cli': patch
'@salesforce/b2c-dx-mcp': patch
'@salesforce/b2c-dx-docs': patch
---

Scope errors now say which scopes the API client needs, and that SCAPI `sfcc.*` scopes belong in the client's Allowed Scopes, not Default Scopes. The authentication guide is corrected the same way, links the Developer Center Authorization Scopes Catalog, matches its Admin API client setup, and explains how to use a `client_secret_post` client.
