---
name: b2c-config
description: Configure B2C CLI/MCP authentication, instances, and project defaults; troubleshoot missing credentials, wrong targets, or configuration precedence. Routine inspection can use config_inspect or b2c setup inspect directly.
---

# B2C Config Skill

For routine inspection, call `config_inspect` or `b2c setup inspect` directly;
no skill read is required. Keep secrets redacted; manually reading `dw.json` is usually unnecessary. Read the relevant section
here when configuring sources or diagnosing unexpected/missing values.

| Task                                 | CLI                                      | MCP                                 | Preference / difference                                                                      | Fallback                                                  |
| ------------------------------------ | ---------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Inspect resolved configuration       | `b2c setup inspect`                      | `config_inspect`                    | Either; same resolver, redacted by default. MCP accepts per-call project/instance overrides. | Inspect source files only for edits or unresolved issues. |
| Change configuration or authenticate | `b2c setup set`, `b2c setup`, `b2c auth` | No configuration-writing equivalent | CLI; inspect command help for the requested operation.                                       | Edit the intended configuration source.                   |

If `b2c` is unavailable, use `npx @salesforce/b2c-cli`.

## How the CLI Discovers Configuration

The CLI **automatically detects** instance hostname, credentials, tenant ID, MRT API key, and other settings from multiple sources. **You usually do not need to pass `--server`, `--client-id`, `--client-secret`, `--username`, `--password`, `--tenant-id`, `--short-code`, or `--api-key` as flags** — the CLI picks them up from the environment or config files.

Sources, in resolution order (highest priority first):

1. **CLI flags and environment variables** — explicit values always win. Shell variables win over the env file; toolkit variables (`SFCC_*`, `MRT_*`) in the project's `.env` (or the file selected with `--dotenv-file` / `SFCC_DOTENV_FILE`) come next.
2. **Plugin sources (high priority)** — custom configuration plugins (e.g., secret managers).
3. **`dw.json`** — selected by `--config` / `SFCC_CONFIG`, the env file, the project-local file, or the shared global `dw.json`. Supports a single instance or a `configs[]` array with `active: true` / `-i <name>` selection.
4. **Storefront Next variables** — fallbacks that only fill fields missing from the selected `dw.json` entry (see below).
5. **`~/.mobify`** — home-directory file (MRT API key only).
6. **Plugin sources (low priority)**.
7. **`package.json`** under the `b2c` key — non-sensitive project defaults (e.g., `shortCode`, `clientId`, `mrtProject`). Sensitive fields like `clientSecret`/`password` are intentionally **not** allowed here.

Hostname protection applies between sources: if an env file's `SFCC_SERVER` differs from the selected `dw.json` entry's hostname, that whole entry is skipped (`HOSTNAME_MISMATCH` warning). If no source sets a tenant ID and the hostname is a sandbox hostname (`abcd-001.dx.commercecloud.salesforce.com`), the tenant ID is derived (`abcd_001`); a conflicting configured tenant ID produces a `TENANT_MISMATCH` warning. Conversely, if no source sets a hostname and the tenant ID is a sandbox tenant (`abcd_001`, including a Storefront Next `f_ecom_abcd_001` organization ID), the hostname is derived (`abcd-001.dx.commercecloud.salesforce.com`).

Use `--dotenv-file .env.staging` (or `SFCC_DOTENV_FILE`) to use another env file instead of `.env`; it replaces `.env` rather than layering on it. `--dotenv-file ""` uses no env file, and `--config ""` uses no `dw.json`.

For unexpected values, inspect resolved configuration and sources with `config_inspect` or `b2c setup inspect`.

### Storefront Next Environment Compatibility

The resolver accepts these Storefront Next variables as fallbacks, so a project
can reuse its existing B2C Commerce and SLAS configuration. The `PUBLIC__app__*`
and `COMMERCE_API_SLAS_SECRET` variables rank below `dw.json`: with `-i stg`,
stg's own tenant, short code, site, and SLAS client are kept and these only fill gaps.

| Storefront Next variable                     | Resolved field     | Default toolkit variable  |
| -------------------------------------------- | ------------------ | ------------------------- |
| `PUBLIC__app__commerce__api__clientId`       | `slasClientId`     | `SFCC_SLAS_CLIENT_ID`     |
| `PUBLIC__app__commerce__api__organizationId` | `tenantId`         | `SFCC_TENANT_ID`          |
| `PUBLIC__app__commerce__api__shortCode`      | `shortCode`        | `SFCC_SHORTCODE`          |
| `COMMERCE_API_SLAS_SECRET`                   | `slasClientSecret` | `SFCC_SLAS_CLIENT_SECRET` |
| `PUBLIC__app__defaultSiteId`                 | `siteId`           | `SFCC_SITE_ID`            |
| `MRT_PROJECT`                                | `mrtProject`       | `MRT_PROJECT`             |
| `MRT_TARGET`                                 | `mrtEnvironment`   | `MRT_ENVIRONMENT`         |

Explicit flags, default toolkit variables, and the selected `dw.json` entry win over these fallbacks. `MRT_PROJECT` and `MRT_TARGET` are toolkit variables and keep toolkit priority.

### Shared Global Default

Use a shared fallback when the same `dw.json`-format file should work across the CLI, MCP server, and B2C DX VS Code extension:

```bash
b2c setup default-config set /path/to/dw.json
b2c setup default-config get
b2c setup default-config unset
```

The configuration-file selection order is: explicit `--config`; process `SFCC_CONFIG`; env file `SFCC_CONFIG`; project-local `dw.json`; global default. The global file never replaces an explicit or project-local choice. An explicit path (`--config` / `SFCC_CONFIG`) is used on its own, without the global file; `setup inspect` notes when the global default is skipped.

A discovered project `dw.json` and the global `dw.json` form one instance catalog. `-i <name>` searches the primary file first and then the global file, with same-name primary entries shadowing global entries. Each selected instance is complete—its fields are not merged with a matching entry in the other file. Instance list/remove/set-active operate across both files; create writes to the primary file when present and otherwise to the global `dw.json`.

Without `-i`, an active primary instance wins. A root-level primary configuration with no `active` field is its implicit default; set its root to `active: false` to opt it out and allow an active/default global instance to be selected. `b2c setup inspect` shows both files in its Sources section and marks the selected file.

### MCP Project Context

For MCP installation or tool selection, use `mcp/b2c-mcp-server` when
available or the [MCP configuration guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/mcp/configuration.md) (`b2c docs read mcp-configuration`).
These are client launch settings; `config_inspect` reports B2C values and sources,
not enabled toolsets or client filters. Project `.env` does not select MCP tools.

Local MCP project tools accept `projectDirectory`. Tools that resolve B2C/MRT configuration accept the same flat `projectDirectory`, `configPath`, and `instanceName` arguments. This override is especially important for plugin installs, where the MCP process working directory may be the plugin directory rather than the open project. For each configuration-aware call, the MCP server:

1. Parses `.env` from `projectDirectory`.
2. Applies all supported B2C/MRT environment variables from that file.
3. Selects a `dw.json`-format configuration file in this order: per-call `configPath`; startup `--config` / `SFCC_CONFIG`; project `.env` `SFCC_CONFIG`; `${projectDirectory}/dw.json`; shared global default. An explicit path is used without the shared global default. Storefront Next variables from the project `.env` only fill gaps below `dw.json`.
4. Resolves relative per-call `configPath` and project `.env` `SFCC_CONFIG` values from `projectDirectory`.
5. Selects `instanceName`, when supplied, from the primary file first and then the shared global `dw.json`, without changing either file.
6. Continues through the normal tooling configuration sources, including registered plugin sources, MRT credentials, and `package.json`.
7. Resolves specialized paths such as `cartridgeDirectory`, `buildDirectory`, and `outputDirectory` from the same root when relative.

Project `.env` values are scoped to that MCP call so one project's environment does not leak into another.

Each project/config-aware result includes an authoritative, compact `resolution` block. It reports the selected project, configuration file, instance, hostname, and specialized directories without relying on paths embedded in tool descriptions. Session and watch start calls retain it, and their list tools expose it for later follow-up calls. The MCP `config_inspect` tool additionally returns the full source graph and uses the same SDK resolver and registered CLI plugin configuration sources as `b2c setup inspect`. Use `projectDirectory`, `configPath`, and/or `instanceName` to compare the intended project, file, and instance.

### `dw.json` Key Casing

Field names in `dw.json` accept **both camelCase and kebab-case** — they're equivalent. For example:

| Either form works                                                         |
| ------------------------------------------------------------------------- |
| `clientId` ≡ `client-id`                                                  |
| `clientSecret` ≡ `client-secret`                                          |
| `codeVersion` ≡ `code-version`                                            |
| `tenantId` ≡ `tenant-id`                                                  |
| `shortCode` ≡ `short-code` ≡ `scapi-shortcode`                            |
| `webdavHostname` ≡ `webdav-hostname` ≡ `webdav-server` ≡ `secureHostname` |
| `certificatePassphrase` ≡ `certificate-passphrase` ≡ `passphrase`         |

Legacy aliases like `server` (for `hostname`) are also still supported. If a value isn't being picked up, casing is rarely the cause — check spelling, then run `b2c setup inspect` to see what the CLI actually parsed.

A JSON Schema for `dw.json` is published at `https://salesforcecommercecloud.github.io/b2c-developer-tooling/schemas/dw.schema.json` (the B2C DX VS Code extension applies it automatically). Add it as `"$schema"` in a `dw.json` for editor validation and completion.

For the full field reference, see the [Configuration guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/configuration.md) (`b2c docs read guide-configuration`).

## Authentication

Most commands that interact with a B2C Commerce instance require authentication. The CLI supports several methods:

- **Client credentials (API client):** Configure `clientId` and `clientSecret` in dw.json or environment variables. This is the default for automated/CI use. No API client yet? The user can create one with their own sign-in (`b2c-cli:b2c-am`, Create Client); confirm every detail with them first.
- **Sign in with your account:** Use `--user-auth` on any OAuth-enabled command to sign in with your Account Manager account in the browser.
- **Basic auth:** Configure `username` and `password` for WebDAV operations.
- **Stateful sessions:** Use `b2c auth login` to stay signed in; later commands reuse the saved session when no other client is configured. Client credentials need no session (each command gets a token); `b2c auth client` exists for `sfcc-ci client:auth` compatibility.
- **Just a server:** code upload, logs, and `webdav` commands need only the hostname; the user signs in with their Account Manager account in the browser when asked.
- **Which hostname:** always the Business Manager host (for example `abcd-001.dx.commercecloud.salesforce.com` on a sandbox), never a storefront or Default Domain host (`*.my.commercecloud.salesforce.com`). Storefront hosts sit behind eCDN rate limits and firewall rules meant for shoppers, and on sandboxes the `.my` host serves only the storefront. If a user offers a storefront URL, ask for their Business Manager URL instead.
- **Check what's in use:** `b2c setup inspect` shows how the instance authenticates; `b2c auth status` shows who is signed in.

### `--user-auth` Flag

Many commands support `--user-auth` to sign in with your account instead of using client credentials. SCAPI Admin APIs don't support it yet (release 26.8): with `--user-auth`, commands that also support OCAPI use it, and `--api-backend scapi` fails with an error. It's useful when:

- You don't have a `clientSecret` configured
- You need user-level permissions (e.g., Account Manager admin roles)
- You're working interactively

```bash
# Sign in with your account
b2c sandbox list --user-auth
b2c am users list --user-auth
b2c auth token --user-auth
```

Coding agents can use `--user-auth` wherever a browser can be opened. Don't combine it with `--auth-methods`.

To sign in with the CLI's built-in client even when a client or access key is configured (for example, the configured client doesn't allow browser sign-in), use `--default-client`, `SFCC_DEFAULT_CLIENT=true`, or `"default-client": true` in `dw.json`. On instance commands, WebDAV (code upload, logs, files, archive transfers) signs in with the built-in client while OCAPI and SCAPI keep using the configured client's secret or JWT, so `code deploy --activate` and `job import` work with both. Without a secret or JWT, OCAPI and SCAPI calls fail. Sandbox, Account Manager, and SLAS Admin commands accept the built-in client and sign in with it; there, don't combine `--default-client` with `--client-id`, `--client-secret`, or `--auth-methods` (client flags override the `dw.json` setting). `auth token` only honors the flag.

**Running behind a proxy:** If `localhost:8080` isn't reachable by the browser (e.g., running in a container or behind a reverse proxy), set `SFCC_REDIRECT_URI` to the proxy URL. The local OAuth server still listens on the default port (or `SFCC_OAUTH_LOCAL_PORT`), but the redirect URI sent to Account Manager will use your proxy URL. Add the proxy URL to the API client's redirect URLs in Account Manager.

## Tenant ID and Organization ID

B2C Commerce uses two related identifiers:

- **Tenant ID** — the short form (e.g., `zzxy_prd` or `zzxy-prd`)
- **Organization ID** — the SCAPI form with `f_ecom_` prefix (e.g., `f_ecom_zzxy_prd`)

The CLI automatically normalizes and translates between these formats. You can provide either form in configuration or flags — the CLI handles the conversion. It also extracts tenant IDs from hostnames (e.g., `zzxy-prd.dx.commercecloud.salesforce.com` resolves to `zzxy_prd`).

In dw.json or environment variables, use the `tenantId` config key. The CLI will add the `f_ecom_` prefix when making SCAPI calls.

## Inspecting Configuration

Use `b2c setup inspect` to view the resolved configuration and understand where each value comes from. Use `b2c setup instance` commands to manage named instance configurations.

> **Note:** `b2c setup config` works as an alias for `b2c setup inspect`.

### When to Use

Use `b2c setup inspect` when you need to:

- Verify which configuration file is being used
- Check if environment variables are being read correctly
- Debug authentication failures by confirming credentials are loaded
- Understand credential source priority (dw.json vs env vars vs plugins)
- Identify hostname mismatch protection issues
- Verify MRT API key is loaded from ~/.mobify

### View Current Configuration

```bash
# Display resolved configuration (sensitive values masked by default)
b2c setup inspect

# View configuration for a specific instance from dw.json
b2c setup inspect -i staging

# View configuration with a specific config file
b2c setup inspect --config /path/to/dw.json
```

### Debug Sensitive Values

```bash
# Reveal secrets only when the user explicitly requests their values
b2c setup inspect --unmask
```

### JSON Output for Scripting

```bash
# Output as JSON for parsing in scripts
b2c setup inspect --json

# Pretty-print with jq
b2c setup inspect --json | jq '.config'

# Check which sources are loaded
b2c setup inspect --json | jq '.sources'
```

## Changing One Value

Use `b2c setup set`, `get`, and `unset` to change a single value. They pick the
file for you: the `dw.json` entry or project `.env` that already supplies the
value, otherwise the selected instance's `dw.json` entry. They refuse, without
writing, when the value comes from the shell environment, `~/.mobify`, or
another read-only source, or when no instance is selected.

```bash
b2c setup set scapi-schemas=./scapi-schemas
b2c setup set code-version version2 -i staging
b2c setup set safety '{"level":"NO_DELETE"}'   # non-string keys take JSON
b2c setup get code-version                      # value on stdout, source on stderr
b2c setup get client-secret                     # masked; --unmask only when asked
b2c setup unset code-version
```

Keys use `dw.json` names. Values are checked against the `dw.json` schema.

## IDE Integration

Use `b2c setup ide` to configure IDE tooling that consumes the resolved CLI configuration and to enable Script API IntelliSense.

```bash
# Vendor Script API TypeScript definitions + jsconfig.json (plain VS Code, WebStorm, etc.)
b2c setup ide vscode-types

# Also type obj.custom.* from the instance's custom attributes (needs sfcc.object-definitions scope)
b2c setup ide vscode-types --custom-attributes --force

# Print the TS Server plugin path for LSP-based editors (Neovim, Helix, Zed, ...)
b2c setup ide tsserver-plugin --json
```

The B2C DX VS Code extension needs no setup — it injects the same TypeScript Server plugin at runtime.

## Cyberduck Profile

`b2c setup cyberduck` creates a Cyberduck / Mountain Duck profile for browsing an instance's WebDAV files. The user signs in with their Account Manager account in the browser, so they don't need to create or store a WebDAV access key or password. A configured API client isn't used; `--client-id` selects the organization's own public client.

```bash
# Create and install a profile for the active instance
b2c setup cyberduck --open

# Another instance, opening in Cartridges (default: impex)
b2c setup cyberduck --instance staging --root cartridges --open
```

## OpenShell Sandbox (Beta)

`b2c setup openshell` creates an NVIDIA OpenShell sandbox from the resolved configuration. Secrets stay on the OpenShell gateway, and the sandbox can reach only the B2C hosts in use, at the configured Safety Mode level (or `NONE` if unset); Safety Mode rules carry over. Requires the `openshell` CLI with a running gateway, and Docker.

```bash
# Sandbox for the active instance at the configured Safety Mode level
b2c setup openshell

# Read-only sandbox
b2c setup openshell --safety-level READ_ONLY

# Allow writes but not deletes; include the MCP server
b2c setup openshell --safety-level NO_DELETE --mcp

# Write the policy, profiles, Dockerfile, and setup.sh without running anything
b2c setup openshell --dry-run

# Run a command in the sandbox
openshell sandbox exec -n b2c-<instance> -- b2c code list
```

Re-run to apply a changed safety level, Safety Mode rules, or an edited `.openshell/<sandbox>/policy.yaml` (an edited policy is kept; `--force` regenerates it); use `--recreate` after changing secrets or configuration, or when the command warns that sandbox settings changed (recreating removes uploaded files and attached agent providers). Add hosts with `--allow-host`. Only client credentials work in the sandbox (no browser login). See the [Agent Sandboxing guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/agent-sandboxing.md#openshell) (`b2c docs read guide-agent-sandboxing`).

## Managing Instances

### List Configured Instances

```bash
# Show all instances from dw.json
b2c setup instance list

# Output as JSON
b2c setup instance list --json
```

### Create a New Instance

```bash
# Interactive mode - prompts for all values
b2c setup instance create staging

# With hostname
b2c setup instance create staging --hostname staging.example.com

# Create and set as active
b2c setup instance create staging --hostname staging.example.com --active

# Optionally save SCAPI coordinates and use SCAPI-first active-version detection
b2c setup instance create staging --hostname staging.example.com \
  --short-code kv7kzm78 --tenant-id zzxy_prd --api-backend auto

# Non-interactive mode (for scripts)
b2c setup instance create staging \
  --hostname staging.example.com \
  --username admin \
  --password <access-key> \
  --force
```

`create` writes `dw.json` in the current directory (or the `--config` / `--project-directory` target, or the global default when no local `dw.json` exists) and prints the path. Commands run from another directory won't see it unless they pass `--config` or `--project-directory`, or the file is registered with `b2c setup default-config set <path>`. `create` fails for an existing name; change an existing instance with `b2c setup set <key> <value> --instance <name>`.

`shortCode` and `tenantId` are optional. When present with stateless OAuth, setup tries SCAPI first to detect the active code version; otherwise `auto` uses OCAPI. If detection fails, interactive setup reports the reason and allows manual code-version entry.

### Switch Active Instance

```bash
# Set staging as the default instance
b2c setup instance set-active staging

# Now commands use staging by default
b2c code list  # Uses staging
```

### Remove an Instance

```bash
# Remove with confirmation prompt
b2c setup instance remove staging

# Remove without confirmation
b2c setup instance remove staging --force
```

## Understanding the Output

The `setup inspect` command displays configuration organized by category:

- **Instance**: hostname, webdavHostname (if set), codeVersion
- **Authentication (Basic)**: username, password (for WebDAV)
- **Authentication (OAuth)**: clientId, clientSecret, scopes and authMethods (if set), accountManagerHost (if set)
- **Authentication (JWT Bearer)**: jwtCertPath, jwtKeyPath, jwtPassphrase (only shown when configured)
- **Authentication (SLAS)**: slasClientId, slasClientSecret (only shown when configured)
- **TLS/mTLS**: certificate, certificatePassphrase, selfSigned (only shown when configured)
- **SCAPI**: shortCode, tenantId
- **Commerce Intelligence (CIP)**: cipHost (only shown when configured)
- **On-Demand Sandbox (ODS)**: sandboxApiHost, realm (only shown when configured)
- **Managed Runtime (MRT)**: mrtProject, mrtEnvironment, mrtApiKey, mrtOrigin (if set)
- **Project**: configured deployment, content, and documentation defaults
- **Metadata**: siteId, instanceName, and projectDirectory (only shown when configured)
- **Safety**: effective level, level-based confirmation, source column, and rule count after combining instance, global-file, and environment settings (only shown when configured). `SafetyFile` identifies the global file listed in Sources; `SafetyEnv` identifies environment settings. Use `--verbose` for numbered rules in matching order with their sources, or `--json` for the complete effective safety object. Explicit confirmation rules still apply when level confirmation is disabled.
- **Sources**: List of all configuration sources that were loaded

Each value shows its source in brackets:

- `[DwJsonSource]` — Value from the primary `dw.json` file
- `[default]` — Value from the shared default `dw.json` (shown as `DwJsonSource (default)` in the Sources table)
- `[EnvSource]` — Value from an SFCC\_\* environment variable
- `[MobifySource]` — Value from ~/.mobify file
- `[PackageJsonSource]` — Value from package.json `b2c` key
- Plugin-provided source names (e.g., a credential plugin)

## Configuration Priority

Values are resolved with this priority (highest to lowest):

1. CLI flags and environment variables (shell, then env file `SFCC_*`/`MRT_*`)
2. Plugin sources (high priority)
3. dw.json file
4. Storefront Next variables (fallbacks)
5. ~/.mobify file (MRT API key only)
6. Plugin sources (low priority)
7. package.json `b2c` key

When troubleshooting, check the source column to understand which configuration is taking precedence.

## Project Defaults in package.json

Put non-sensitive defaults shared by the project under the `b2c` key. `siteId` supplies the default site/channel for commands that accept configured site context. For content commands, set `contentLibrary` and list the same ID with `siteLibrary: true` when it is the site's private library:

```json
{
  "b2c": {
    "siteId": "RefArch",
    "contentLibrary": "RefArch",
    "libraries": [{"id": "RefArch", "siteLibrary": true}]
  }
}
```

With this configuration, `b2c content list` and `b2c content export homepage` default to the `RefArch` site-private library without `--library` or `--site-library`. CLI flags, environment variables, and `dw.json` remain higher-priority overrides. Keep credentials, passwords, secrets, hostnames, and other environment-specific connection data out of `package.json`. Service hosts (`mrtOrigin`, `accountManagerHost`, `sandboxApiHost`) are ignored there so a checkout cannot redirect stored credentials; set them in `dw.json`, environment variables, or flags.

## Troubleshooting

**Always start with `b2c setup inspect`** — it shows resolved values and their sources. Keep masking enabled; use `--json` for scripting. If a value isn't where you expect, the source column will tell you which file/env var/plugin won.

### Command says "credentials required" or "client-id is required"

- The CLI is not finding `clientId`/`clientSecret`. Run `b2c setup inspect` and check the OAuth section.
- Check the selected configuration path and sources; defaults are project-local `dw.json` then the shared global default, without a parent-directory search.
- Confirm `SFCC_CLIENT_ID`/`SFCC_CLIENT_SECRET` env vars are exported in _this_ shell, not just defined elsewhere.
- Credential groups are **atomic**: if `clientId` comes from one source and `clientSecret` from a lower-priority one, the lower-priority secret is discarded. Provide both from the same source, or use a higher-priority override.

### Command targets the wrong instance

- `b2c setup inspect` will show the resolved hostname and its source.
- For multi-instance `dw.json`, the `active: true` config is used by default. Override with `-i <name>` per-command, or change the default with `b2c setup instance set-active <name>`.
- `SFCC_SERVER` (or any env var) overrides `dw.json`. Unset it if you want `dw.json` to win.
- **Hostname mismatch protection:** if you pass `--server` (or `SFCC_SERVER`) that differs from the `dw.json` hostname, the CLI ignores **all** other values from `dw.json` to prevent mixing credentials across instances. Either match the hostname or pass full credentials explicitly.

### `dw.json` is not being picked up

- Check the `Sources` block from `b2c setup inspect` — if `DwJsonSource` isn't listed, the file wasn't found.
- The CLI uses the selected project directory, not a parent-directory search. Run from your project root, set `SFCC_PROJECT_DIRECTORY`, or pass `--config /path/to/dw.json`.
- Ensure the file is valid JSON (a parse error silently skips it).
- Field name casing doesn't matter — both `clientId` and `client-id` work. See "dw.json Key Casing" above.

### 401/403 errors on SCAPI/OCAPI calls

- Confirm the resolved `clientId`/`clientSecret` belong to the _target_ instance (Account Manager scopes the API client per tenant).
- Check OAuth scopes: required scopes vary by command (e.g., `sfcc.cdn-zones`, `sfcc.orders`). Pass `--auth-scope` or set `SFCC_OAUTH_SCOPES`.
- For SCAPI commands, verify `tenantId` is correct — tenant IDs use underscores (`zzxy_001`), hostnames use hyphens (`zzxy-001`). The CLI normalizes between them, but a wrong tenant ID will produce 403s.

### Missing `tenantId` / `shortCode`

- These resolve from `dw.json`, `SFCC_TENANT_ID`/`SFCC_SHORTCODE`, or `package.json`. Run `b2c setup inspect` to see which source provided them.
- For sandboxes, `tenantId` is derived from the hostname (replace `-` with `_`): `zzxy-001.dx...` → `zzxy_001`. The reverse also applies: with a sandbox tenant ID and no hostname, the hostname is derived.

### MRT commands say "API key required"

- `MRT_API_KEY` (or `SFCC_MRT_API_KEY`) env var, or `~/.mobify` file (`{ "api_key": "..." }`).
- When using `--cloud-origin <host>`, the CLI looks for `~/.mobify--<host>` instead of plain `~/.mobify`.

### Sensitive values masked in `setup inspect`

- By default secrets show as `admi...REDACTED`. Keep masking enabled for routine troubleshooting. Use `--unmask` only when the user explicitly requests secret values.

### Missing values

- If a field shows `-`, no source provided it. Check spelling in `dw.json`, env var presence, and plugin output. Remember: `clientSecret`, `password`, and `mrtApiKey` cannot be set via `package.json` — use `dw.json` or env vars.

### Wrong source taking precedence

- Review the priority list in "How the CLI Discovers Configuration" above. Common surprise: env vars (or a `.env` file) override `dw.json`, and an env file `SFCC_SERVER` with a different hostname skips the `dw.json` entry entirely. Storefront Next variables never override `dw.json`.

### Still stuck

Compare two outputs:

```bash
b2c setup inspect --json > expected.json   # in a known-good shell
# ... run the failing command in the broken shell, then:
b2c setup inspect --json > actual.json
diff expected.json actual.json
```

The diff usually points directly at the missing or overridden field.

## Getting Admin OAuth Tokens

Use `b2c auth token` to get an admin OAuth access token for Account Manager credentials (OCAPI and Admin APIs). This is useful for testing APIs, scripting, or CI/CD pipelines.

```bash
# Get access token (outputs raw token to stdout)
b2c auth token

# Get token with browser-based auth
b2c auth token --user-auth

# Get token with specific scopes (accepts multiple: repeat --auth-scope or comma-separate)
b2c auth token --auth-scope sfcc.orders --auth-scope sfcc.products
b2c auth token --auth-scope "sfcc.orders,sfcc.products"

# Get token as JSON (includes expiration and scopes)
b2c auth token --json

# Use in curl for OCAPI calls
curl -H "Authorization: Bearer $(b2c auth token)" \
  "https://your-instance.dx.commercecloud.salesforce.com/s/-/dw/data/v24_1/sites"
```

The token is obtained using the `clientId` and `clientSecret` from your configuration (dw.json or environment variables). If no secret is configured, or `--user-auth` is used, you sign in with your account in the browser.

**Note:** This command returns **admin** tokens for OCAPI/Admin APIs. For **shopper** tokens (SLAS), see the `b2c-slas` skill.

> **Calling SCAPI Admin APIs (system or custom)?** The token must carry the tenant scope `SALESFORCE_COMMERCE_API:<tenant_id>` **plus** the API-specific scopes. `b2c auth token` does not add the tenant scope for you (unlike the SCAPI subcommands such as `b2c scapi custom status`), so pass it explicitly:
>
> ```bash
> b2c auth token \
>   --auth-scope "SALESFORCE_COMMERCE_API:zzpq_013" \
>   --auth-scope sfcc.orders --auth-scope sfcc.products.rw
> ```
>
> See the `b2c:b2c-scapi-admin` and `b2c:b2c-custom-api-development` skills for details.

## More Commands

See `b2c setup --help` for other setup commands including `b2c setup skills` for AI agent skill installation.
