---
'@salesforce/b2c-agent-plugins': minor
---

Add two search skills:

- `b2c-search` collects the site, SLAS client, and query details, checks that Agentic Commerce Search is on, captures Shopper Search results with sorts and filters on both search results and category pages, and compares them with native search.
- `b2c-storefront-search` collects every input up front and runs the storefront search test with `b2c search storefront run`: the storefront search results page with Agentic Commerce Search on, a wait while the user switches it off in Business Manager, the page again, and an HTML report comparing the storefront (ACS on and off) with the Shopper Search API (ACS and native): results and totals for every query, and sorts, filters, variants, and prices for a few sample queries.
