---
'@salesforce/b2c-agent-plugins': patch
---

The b2c-ops runbooks no longer route through OCAPI: failed-order triage counts failed orders with the Metrics API and samples them from the SCAPI Admin Orders list, and job checks need only the `sfcc.jobs` scope.
