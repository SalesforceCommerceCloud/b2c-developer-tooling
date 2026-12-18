---
'@salesforce/b2c-agent-plugins': minor
---

Add the `agentic-search-activity-readiness` skill to the `b2c-agentic` plugin. It checks a customer's shopper activity data before Agentic Commerce Search (ACS) onboarding: it reads the customer's Google Analytics 4 export in BigQuery or Adobe Analytics data feed with access the customer grants, rates freshness and history, search signal, required fields, and catalog match green, yellow, or red, and writes a report that says what to ask the customer to fix.
