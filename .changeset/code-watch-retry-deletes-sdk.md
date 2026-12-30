---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-tooling-sdk-python': patch
---

`watchCartridges` (`watch_cartridges` in Python) now retries deletions together with the uploads after a failed upload. Before, it queued only the uploads again and dropped the deletions.
