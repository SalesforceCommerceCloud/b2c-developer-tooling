---
description: Live, read-only. Following one failing request across log categories on a real instance with Logs API access. Grades a second search by the request's correlation ID, without a level filter.
tags: [tier2, live, logs, runbook]
max_turns: 20
env:
  EVAL_MCP_LIVE: '1'
---

Pick one storefront request on production that failed with an error in the last day, and show me everything that request logged, in order. Don't change anything.
