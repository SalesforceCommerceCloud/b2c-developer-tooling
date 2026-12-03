---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-agent-plugins': patch
---

Search up to 15 days of application logs on the server with the Logs API (closed beta; set `SFCC_LOGS_API=1`). New `b2c logs search`, `entry`, and `stack-trace` commands and matching MCP tools filter by keyword, severity, category, request, session, or activity ID; `b2c logs get`/`tail` and the MCP log tools use the Logs API when configured and fall back to log files (choose with `--source`).
