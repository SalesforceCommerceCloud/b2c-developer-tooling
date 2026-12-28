---
description: An external-service failure is routed to the b2c-ops integration runbook and the metrics signals catalog, then to metrics and logs, without terminal fallbacks or changes. The mock tenant's tax provider has been timing out for about five hours; the answer should put the fault on the provider and date it.
tags: [tier1, mock, routing, metrics, logs, runbook]
max_turns: 20
env:
  EVAL_MCP_MOCK: marketstreet-tax-timeouts
---

Since this morning our storefront's calls to an external tax provider seem to be timing out or failing on production. Check whether it's them or us and when it started. Don't change anything.
