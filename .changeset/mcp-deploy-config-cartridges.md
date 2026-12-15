---
'@salesforce/b2c-dx-mcp': minor
---

The MCP `cartridge_deploy` tool now deploys only the `cartridges` listed in your configuration when the call doesn't name any, matching `b2c code deploy`. Your assistant can pass `cartridges: []` to deploy every discovered cartridge.
