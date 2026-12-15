---
'@salesforce/b2c-tooling-sdk': patch
---

An unrecognized safety `level` or an invalid safety rule in `dw.json` now produces a configuration warning (shown by `b2c setup inspect` and the MCP `config_inspect` tool) instead of being silently ignored.
