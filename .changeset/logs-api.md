---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-agent-plugins': patch
---

Search up to 15 days of application logs on the server with the Logs API. New `b2c logs search`, `b2c logs entry`, and `b2c logs stack-trace` commands and matching MCP tools find entries by words or a LogCenter query, and filter by severity, category, or request, session, or activity ID, and page through any number of results with a cursor. `b2c logs get`, `b2c logs tail`, and the MCP log tools read from the Logs API when it's configured and fall back to log files. A new `b2c-mcp-logs` MCP skill shows assistants how to write log queries and trace a failed request, and the triage skills search the Logs API first. The Logs API is releasing in B2C Commerce 27.1; the MCP tools are always available, and the CLI needs `SFCC_LOGS_API=1` until then.
