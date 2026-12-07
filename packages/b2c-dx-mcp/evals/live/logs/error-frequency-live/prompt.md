---
description: Live, read-only. Ranking and counting errors over a week on a real instance with Logs API access. Grades counts taken from the API's totals or stack trace counts over equal periods, not from reading many entries.
tags: [tier2, live, logs, runbook]
max_turns: 25
env:
  EVAL_MCP_LIVE: '1'
---

What are the most frequent errors on our production storefront over the last 7 days, how many times did each happen, and is any of them getting worse? Don't change anything.
