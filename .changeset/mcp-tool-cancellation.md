---
'@salesforce/b2c-dx-mcp': patch
---

Cancelling a `site_archive_import` call in your MCP client now stops it waiting, and the tool returns after 15 minutes if the import job is still running, instead of waiting indefinitely. The job keeps running on the instance. Log watch polls now wait at most 60 seconds.
