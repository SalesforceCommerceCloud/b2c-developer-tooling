---
'@salesforce/b2c-cli': patch
---

`b2c code watch` now removes deleted and renamed files from the instance even when the upload in the same batch has to be retried. Before, the retry sent only the uploads, so the old files stayed on the instance.
