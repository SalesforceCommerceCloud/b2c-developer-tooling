# B2C Agentic

Agentic commerce skills for customers and partners preparing a B2C Commerce
site, starting with Agentic Commerce Search (ACS) and Shopper Agent. Available
as the `b2c-agentic` plugin and bundled in the B2C MCP.

| Skill                          | Outcome                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentic-search-questionnaire` | Check your discovery questionnaire before you submit it: a report of what to fill in, why it matters, and whom to ask, then a completed copy in Word and HTML. |

The skills run `b2c` commands, such as `b2c agentic-search`, so install the
[B2C CLI](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/)
too. The `b2c-cli` plugin is recommended for its command reference skills. MCP
users need no separate install.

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

For file-copy install to any supported IDE, use `b2c setup skills b2c-agentic`. See the [install guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/agent-skills) for details.

## Adding a skill

Name each skill after its use case and task, such as `agentic-search-<task>`
for Agentic Commerce Search or `shopper-agent-<task>` for Shopper Agent. Write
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
