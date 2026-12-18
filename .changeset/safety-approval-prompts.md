---
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Requests that Safety Mode says need approval now ask instead of failing: every MCP tool asks through your assistant app (not just SCAPI Code Mode), and the CLI asks in an interactive terminal. One approval covers other changes held for the same reason for the rest of that tool call or command; deletes are approved separately.
