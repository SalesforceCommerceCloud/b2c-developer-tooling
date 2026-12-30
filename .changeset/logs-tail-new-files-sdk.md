---
'@salesforce/b2c-tooling-sdk': patch
---

pr: #921
author: sahilsahni18

`tailLogs` now reads log files created after tailing starts from their first byte, so `onEntry` receives every entry in them. `lastEntries` applies only to files that existed when tailing started.
