---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-agent-plugins': patch
---

Simplify readiness numeric validation and comparisons to finite plain ASCII decimals using JavaScript number precision. Supply values such as `1000` instead of exponent notation (`1e3`); underscores and non-ASCII digits are no longer accepted, and high-precision values follow normal JavaScript rounding.
