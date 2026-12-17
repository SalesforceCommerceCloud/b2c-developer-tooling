---
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-tooling-sdk': minor
---

Long site archive imports and large cartridge deploys now finish as background MCP tasks in clients that support them, such as Claude Code, so you can keep working while they run and stop them from the task list. Account Manager sign-in happens before the work starts, and any later sign-in prompt appears from the task. Turn this off with `--disable-tasks` or `SFCC_DISABLE_TASKS=true`.
