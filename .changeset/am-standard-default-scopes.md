---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

`b2c am clients create` adds `--standard-default-scopes` to set Default Scopes to `mail roles tenantFilter openid profile`. `provisionCommerceApiClient` now puts the given `sfcc.*` scopes in Allowed Scopes only; pass `standardDefaultScopes: true` to set the standard Default Scopes.
