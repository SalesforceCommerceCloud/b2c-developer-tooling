---
'@salesforce/b2c-agent-plugins': patch
'@salesforce/b2c-dx-mcp': patch
---

Triage skills and the `logs_list_files` tool now steer assistants to the Logs API search tools first, using log files only when the Logs API is unavailable. `logs_list_files` returns the newest 50 files (raise it with `limit`) with a summary of every prefix, so large log folders no longer overflow the assistant's context.
