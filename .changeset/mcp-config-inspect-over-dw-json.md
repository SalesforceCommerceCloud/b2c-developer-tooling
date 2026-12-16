---
'@salesforce/b2c-dx-mcp': patch
---

The MCP server now steers agents to `config_inspect` instead of reading `dw.json`, which keeps secrets out of the conversation.
