---
description: Live, read-only. A storefront error report on a real instance with Logs API access. Grades whether the agent searches the logs on the server, follows the failure, and quantifies it from the API's totals, with results small enough to read inline.
tags: [tier2, live, logs, runbook]
max_turns: 20
env:
  EVAL_MCP_LIVE: '1'
---

Shoppers are seeing errors on quick view on production. Find what's failing and why. Don't change anything.
