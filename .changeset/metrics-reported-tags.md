---
'@salesforce/b2c-tooling-sdk': patch
---

Metrics series now keep the tags the Metrics API returns, so the failed and cancelled `orders` series are labeled with their `orderStatus` instead of being indistinguishable.
