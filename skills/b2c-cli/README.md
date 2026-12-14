# b2c-cli

Agent skills for driving the Salesforce B2C Commerce CLI — deploy cartridges, run jobs, manage On-Demand Sandboxes, stream logs, and perform WebDAV operations from your AI assistant.

Part of the [B2C Developer Tooling](https://github.com/SalesforceCommerceCloud/b2c-developer-tooling) marketplace.

## Installation

```bash
# Claude Code
claude plugin marketplace add SalesforceCommerceCloud/b2c-developer-tooling
claude plugin install b2c-cli@b2c-developer-tooling

# GitHub Copilot CLI
copilot plugin marketplace add SalesforceCommerceCloud/b2c-developer-tooling
copilot plugin install b2c-cli@b2c-developer-tooling
```

**VS Code (GitHub Copilot):** Command Palette → **Chat: Install Plugin From Source** → enter the repo `SalesforceCommerceCloud/b2c-developer-tooling`.

**Codex:** open the repo as a workspace, restart Codex, then install from the **B2C Developer Tooling** marketplace in the plugin directory.

For file-copy install to any supported IDE, use `b2c setup skills b2c-cli`. See the [install guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/agent-skills) for details.

## What's included

Skills covering the major B2C CLI surfaces:

- **`b2c-setup`** — start here to set up a sandbox or realm: sample data, storefronts, and replication
- **`b2c-code`** — cartridge deploy, code version management, watch mode
- **`b2c-sandbox`** — On-Demand Sandbox lifecycle
- **`b2c-job`** — job execution and monitoring
- **`b2c-logs`** — log streaming and log file management
- **`b2c-webdav`** — WebDAV file operations
- **`b2c-site-import-export`** — site archive import/export
- **`b2c-replication`** — automated code and data replication with a custom job
- **`b2c-storefronts`** — Storefront Next setup across instances (create vs. import)
- **`b2c-config`** — CLI configuration, auth, and troubleshooting
- **`b2c-scapi-custom`** — SCAPI Custom API management
- **`b2c-project`** — understand storefront code: endpoints and what runs for them across cartridges, hooks, and Custom APIs
- **`b2c-security`** — scan cartridge code for security problems and fix findings (preview)
- **`b2c-agentic-search-readiness`** — review downloaded Business Manager exports before Agentic Commerce Search onboarding (beta)

See [`skills/`](./skills/) for the full list.

## License

Apache-2.0. See the [repo LICENSE](https://github.com/SalesforceCommerceCloud/b2c-developer-tooling/blob/main/LICENSE.txt).
