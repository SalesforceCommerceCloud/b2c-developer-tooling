---
'@salesforce/b2c-tooling-sdk': patch
'@salesforce/b2c-cli': patch
'@salesforce/b2c-dx-mcp': patch
---

Reading recent log entries from WebDAV log files (`b2c logs get` and the MCP `logs_get_recent` tool) now returns the newest entries across all matching files. Before, it could return older entries from the end of a file when the file had many short entries.
