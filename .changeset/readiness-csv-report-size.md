---
'@salesforce/b2c-tooling-sdk': patch
---

Include the affected-products CSV in the readiness report size limit and remove incomplete reports when the combined output exceeds it.

Write readiness HTML reports one finding row at a time to avoid buffering the complete document in memory.
