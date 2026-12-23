---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-cli': patch
'@salesforce/b2c-dx-mcp': patch
---

`b2c metrics` and the MCP `metrics_get` tool now label the failed and cancelled `orders` series with their `orderStatus`, using the tags the Metrics API returns. Before, the two series looked the same.
