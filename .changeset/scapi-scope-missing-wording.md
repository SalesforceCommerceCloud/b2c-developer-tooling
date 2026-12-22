---
'@salesforce/b2c-tooling-sdk': patch
---

When Account Manager rejects a scope a SCAPI call needs, the error now says which scopes the API client needs instead of reading as if they were already granted.
