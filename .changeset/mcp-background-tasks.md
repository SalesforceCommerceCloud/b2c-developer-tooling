---
'@salesforce/b2c-dx-mcp': minor
---

Long site archive imports and large cartridge deploys now finish as background MCP tasks in clients that support them, such as Claude Code, so you can keep working while they run and stop them from the task list. Turn this off with `--disable-tasks` or `SFCC_DISABLE_TASKS=true`.
