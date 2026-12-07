---
'@salesforce/b2c-dx-mcp': patch
---

`logs_list_files` now returns the newest 50 files (raise it with `limit`) and a summary of every log prefix, so large log folders no longer overflow the assistant's context.
