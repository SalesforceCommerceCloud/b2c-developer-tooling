---
'@salesforce/b2c-cli': patch
'@salesforce/b2c-dx-mcp': patch
'@salesforce/b2c-tooling-sdk': patch
---

pr: #921
author: sahilsahni18

`b2c logs tail`, the MCP `logs_watch` tool, and the VS Code log tail now show every entry of a log file created while they are running. Before, entries written before the next poll could be skipped, including the error that created the file.
