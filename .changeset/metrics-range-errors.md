---
'@salesforce/b2c-tooling-sdk': minor
---

Metrics API failures now throw `MetricsRequestError`, which carries the HTTP status and says whether metrics are unavailable for the API client, the organization, or just that category, and `getMetricsRange` fetches ranges longer than 24 hours by splitting them into requests and merging the results.
