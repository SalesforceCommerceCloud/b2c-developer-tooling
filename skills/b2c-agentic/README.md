# B2C Agentic

Agentic Commerce Search (ACS) skills for customers and partners preparing a
B2C Commerce site. Available
as the `b2c-agentic` plugin and bundled in the B2C MCP.

| Skill                               | Outcome                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentic-search-activity-readiness` | Check a customer's shopper activity data (a Google Analytics 4 export in BigQuery or an Adobe Analytics data feed) before onboarding: a report that rates freshness and history, search signal, required fields, and catalog match, and says what to ask the customer to fix. |
| `agentic-search-catalog-readiness`  | Review a site's downloaded Business Manager exports before onboarding: a report of problems in product IDs, variations, categories, attributes, images, prices, stock, and search settings, and of what it could not assess.                                                  |
| `agentic-search-questionnaire`      | Check your discovery questionnaire before you submit it: a report of what to fill in, why it matters, and whom to ask, then a completed copy in Word and HTML.                                                                                                                |
| `agentic-search-api-test`           | Test Agentic Commerce Search against native search through the Shopper Search API: check that ACS is serving, capture both engines for the same queries, and compare overlap, sorts, facets, and empty results in a report.                                                   |
| `agentic-search-storefront-test`    | Compare the storefront search page with Agentic Commerce Search on and off, optionally next to the Shopper Search API: totals, sorting, filters, variants, and prices in an HTML report.                                                                                      |

The skills run `b2c` commands, such as `b2c agentic-search` and `b2c search`, so install the
[B2C CLI](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/)
too. The `b2c-cli` plugin is recommended for its command reference skills. MCP
users need no separate install. `agentic-search-activity-readiness` also needs
[DuckDB](https://duckdb.org), plus the Google Cloud CLI (`bq`, `gcloud`) or the
AWS CLI, depending on where the customer's activity data is.

## Installation

```bash
# Claude Code
claude plugin marketplace add SalesforceCommerceCloud/b2c-developer-tooling
claude plugin install b2c-agentic@b2c-developer-tooling
claude plugin install b2c-cli@b2c-developer-tooling   # recommended

# GitHub Copilot CLI
copilot plugin marketplace add SalesforceCommerceCloud/b2c-developer-tooling
copilot plugin install b2c-agentic@b2c-developer-tooling
```

**Codex:** open the repo as a workspace, restart Codex, then install from the **B2C Developer Tooling** marketplace in the plugin directory.

For other IDEs and agents, see the [install guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/agent-skills#quick-start). B2C MCP users get these skills through the MCP server without a separate install.

## Adding a skill

Name each skill after its use case and task, such as `agentic-search-<task>`
for Agentic Commerce Search. Write
its description from the user's side, with the product name spelled out (add
"(ACS)" after Agentic Commerce Search). Each skill:

- Tells the user what to fix or confirm, and whom to ask: their own team, or
  their account team for licenses and the order form.
- Reports issues, not onboarding verdicts.
- Leaves out internal routing, sales language, roadmap status, and
  internal-only tools.
- Never writes or echoes API keys, client secrets, or tokens. Storefront
  usernames and passwords a questionnaire asks for are kept as the user wrote
  them.

Put CLI command reference in `b2c-cli` skills and refer to them by name (for
example `b2c-cli:b2c-sites`). Put shared logic in `b2c` commands, not scripts
inside skills. Each addition needs an agent-plugin changeset. Never include
customer data in skills or evals.
