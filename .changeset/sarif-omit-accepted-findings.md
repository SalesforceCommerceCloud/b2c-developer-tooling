---
'@salesforce/b2c-cli': patch
---

`b2c security scan --format sarif` no longer includes findings accepted in the baseline or suppressed inline, so GitHub code scanning shows only open findings instead of opening an alert for each accepted one. Add `--show-suppressed` to include them, marked as suppressed.
