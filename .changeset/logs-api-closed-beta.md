---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-agent-plugins': patch
---

Search up to 15 days of application logs on the server with the Logs API. New `b2c logs search`, `b2c logs entry`, and `b2c logs stack-trace` commands and matching MCP tools find entries by words or a LogCenter query, and filter by severity, category, or request, session, or activity ID. `b2c logs get`, `b2c logs tail`, and the MCP log tools read from the Logs API when it's configured and fall back to log files. The Logs API is in closed beta until 27.1; set `SFCC_LOGS_API=1` to try it.
