---
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-dx-mcp': minor
'@salesforce/b2c-agent-plugins': patch
---

AI assistants now get Safety Mode protections on production and staging instances by default: production is read-only and staging changes need your approval. This applies to the MCP server and to the CLI when an AI agent runs it; scripts, CI, and your own terminal are unchanged. Configuring Safety Mode yourself (in `dw.json`, a global `safety.json`, or `SFCC_SAFETY_*` variables) replaces these defaults. CIP analytics queries now count as reads under `READ_ONLY`, and `READ_ONLY` now also blocks WebDAV moves, copies, and new folders.
