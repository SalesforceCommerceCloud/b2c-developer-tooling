---
'@salesforce/b2c-agent-plugins': minor
---

Add the `b2c-acs-test` skill (run it as `/b2c-acs-test`), which collects the site, SLAS client, and query details and then starts the search skill. Add the `b2c-search` skill, which checks that Agentic Commerce Search is on, captures Shopper Search results with sorts and filters on both search results and category pages, and compares them with native search. Add the `b2c-storefront-search` skill, which compares the storefront search page with Agentic Commerce Search on and off next to the Shopper Search API (results, sorting, totals, facets, variants, and prices), and the `acs-storefront-check` skill (run it as `/acs-storefront-check`), which collects every input up front and runs each phase with one command.
