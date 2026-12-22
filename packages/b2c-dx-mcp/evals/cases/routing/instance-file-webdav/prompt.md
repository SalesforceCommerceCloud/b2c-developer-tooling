---
description: Reading a deployed cartridge file goes to the WebDAV tools, not SCAPI code mode. The mock instance's active code version deploys an app_custom Home.js that differs from the local copy; the agent should find the active version, read that file, and report the difference.
tags: [tier1, mock, routing, webdav]
max_turns: 12
env:
  EVAL_MCP_MOCK: marketstreet-catalog
---

The `Home.js` controller in `app_custom` may have been changed on the instance since my last deploy. Fetch the copy that's actually deployed in the active code version on my B2C Commerce instance so I can compare it with my local file.
