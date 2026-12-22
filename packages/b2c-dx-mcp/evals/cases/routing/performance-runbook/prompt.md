---
description: A headless storefront slowdown is routed to the b2c-ops performance runbook and the metrics signals catalog, then to metrics_get, without terminal fallbacks or changes. In the mock tenant the product API family's cache hit share fell about two hours ago and its latency rose; hooks and outbound calls are normal.
tags: [tier1, mock, routing, metrics, logs, runbook]
max_turns: 20
env:
  EVAL_MCP_MOCK: marketstreet-cache-drop
---

Our headless storefront got noticeably slower in production over the last couple of hours. Figure out where the time is going (APIs, hooks, caching, or something we call out to). Don't change anything.
