---
'@salesforce/b2c-dx-mcp': patch
'@salesforce/b2c-tooling-sdk': patch
---

Cancelling a `site_archive_import` call in your MCP client now stops it waiting, and the tool returns after 15 minutes if the import job is still running, instead of waiting indefinitely. The job keeps running on the instance. Cancelling `cartridge_deploy` stops the upload and skips the remaining archive parts and the reload (an unzip already running on the instance finishes there); SDK deploys take a `signal` for the same. Log watch polls now wait at most 60 seconds.
