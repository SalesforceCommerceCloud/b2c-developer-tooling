---
description: Commands for managing Managed Runtime projects, environments, bundles, and deployments.
---

# MRT Commands

Commands for managing Managed Runtime (MRT) projects, environments, and bundles for PWA Kit storefronts.

## Command Overview

| Topic                       | Commands                                                         | Description                                                 |
| --------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------- |
| `mrt org`                   | `list`, `b2c`                                                    | List organizations and B2C connections                      |
| `mrt project`               | `list`, `create`, `get`, `update`, `delete`                      | Manage MRT projects                                         |
| `mrt project member`        | `list`, `add`, `get`, `update`, `remove`                         | Manage project members                                      |
| `mrt project notification`  | `list`, `create`, `get`, `update`, `delete`                      | Manage deployment notifications                             |
| `mrt project manage-access` | `get`, `set`                                                     | View or change storefront management surface and API access |
| `mrt env`                   | `list`, `create`, `get`, `update`, `delete`, `invalidate`, `b2c` | Manage environments                                         |
| `mrt env var`               | `list`, `set`, `push`, `delete`                                  | Manage environment variables                                |
| `mrt env redirect`          | `list`, `create`, `get`, `update`, `delete`, `clone`             | Manage URL redirects                                        |
| `mrt env access-control`    | `list`, `create`, `get`, `delete`                                | Manage access control headers                               |
| `mrt bundle`                | `deploy`, `list`, `history`, `download`                          | Manage bundles and deployments                              |
| `mrt tail-logs`             |                                                                  | Tail real-time application logs                             |
| `mrt save-credentials`      |                                                                  | Save MRT credentials to ~/.mobify                           |
| `mrt user`                  | `profile`, `api-key`, `email-prefs`                              | Manage user settings                                        |

> **`storefront` alias:** `mrt storefront` is an alias for `mrt project` (including the `member`, `notification`, and `manage-access` subtopics). For example, `b2c mrt storefront get my-storefront` is identical to `b2c mrt project get my-storefront`. The alias matches the terminology used by the SCAPI MRT API; `mrt project` continues to work unchanged.

## Global MRT Flags

These flags are available on all MRT commands:

| Flag                  | Environment Variable | Description                                                                                                                                                                                                                                                   |
| --------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--api-key`           | `MRT_API_KEY`        | MRT API key (legacy MRT Cloud API)                                                                                                                                                                                                                            |
| `--project`, `-p`     | `MRT_PROJECT`        | MRT project slug — the SCAPI storefront ID (the same value). Aliases: `--storefront`, `-s` (interchangeable on every `mrt` command). `MRT_STOREFRONT` / `SFCC_MRT_STOREFRONT` also supported. On `mrt project create`, this flag sets the new project's slug. |
| `--environment`, `-e` | `MRT_ENVIRONMENT`    | Target environment (e.g., staging, production). `MRT_TARGET` also supported.                                                                                                                                                                                  |
| `--mrt-backend`       | `MRT_BACKEND`        | Backend to use: `legacy` (default), `auto`, or `scapi`. `SFCC_MRT_BACKEND` also supported. See [MRT Backends](#mrt-backends).                                                                                                                                 |

The SCAPI backend also honors the standard OAuth flags (`--client-id`, `--client-secret`, `--short-code`, `--tenant-id`, and the JWT flags). See [MRT Backends](#mrt-backends).

### Configuration Sources

MRT commands resolve configuration in the following order of precedence:

1. Command-line flags (`--project` / `--storefront`)
2. Environment variables (`MRT_PROJECT`, then `SFCC_MRT_PROJECT`, then `MRT_STOREFRONT` / `SFCC_MRT_STOREFRONT` as fallbacks; also `MRT_BACKEND` / `SFCC_MRT_BACKEND`)
3. `dw.json` file (`mrtProject`, `mrtEnvironment`, `mrtBackend` fields)
4. `~/.mobify` config file (for `api_key`)

## Authentication

MRT commands use API key authentication against the legacy MRT Cloud API. The API key is configured in the Managed Runtime dashboard.

Several commands — `mrt bundle history`, `mrt bundle list`, `mrt bundle deploy` (both the local-build push and deploying an existing `<bundleId>`), the `mrt env` lifecycle family (`list` / `create` / `clone` / `get` / `update` / `delete` / `set-primary` / `invalidate`), the `mrt env var` family (`list` / `set` / `push` / `delete`), the `mrt env redirect` family (`list` / `create` / `get` / `update` / `delete` / `clone`), the `mrt env access-control` family (`list` / `create` / `get` / `delete`), and the `mrt project` family (`list` / `create` / `get` / `update` / `delete`) — can also run over the SCAPI MRT backend with OAuth instead of an API key. See [MRT Backends](#mrt-backends) for how the backend is selected and what it requires.

### Getting an API Key

1. Log in to the [Managed Runtime dashboard](https://runtime.commercecloud.com/)
2. Navigate to **Account Settings** > **API Keys**
3. Copy your API key (or generate one if you haven't already)

### Configuration

Provide the API key via one of these methods:

1. **Save credentials** (recommended): `b2c mrt save-credentials --user you@example.com --api-key your-api-key`
2. **Command-line flag**: `--api-key your-api-key`
3. **Environment variable**: `export MRT_API_KEY=your-api-key`

For complete setup instructions, see the [Authentication Guide](/guide/authentication#managed-runtime-api-key).

---

## MRT Backends

MRT is served by two backends:

- **legacy** — the MRT Cloud API (`cloud.mobify.com`), authenticated with a per-user API key (`--api-key` / `~/.mobify`). This is the backend for every MRT command.
- **scapi** — the SCAPI MRT backend, authenticated with a stateless OAuth flow (client-credentials or JWT Bearer) via Account Manager, reusing the same `--short-code` / `--tenant-id` setup as other SCAPI commands. Each supported command requires the SCAPI scopes for the API it maps to — the bundle commands (`bundle history`, `bundle list`, `bundle deploy`) map to the Storefront Deployments API and need `sfcc.storefront.deployments` / `sfcc.storefront.deployments.rw`, the `env var` and `env access-control` commands map to the Storefront Environments API and need `sfcc.storefront.environments` / `sfcc.storefront.environments.rw`, and the `project` commands map to the Storefront Storefronts API and need `sfcc.storefront.storefronts` / `sfcc.storefront.storefronts.rw` (reads accept either scope; writes require `.rw`).

Select the backend with `--mrt-backend` (or `MRT_BACKEND` / `SFCC_MRT_BACKEND`, or `mrtBackend` in `dw.json`):

| Value              | Behavior                                                                                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legacy` (default) | Always use the legacy MRT Cloud API.                                                                                                                                                                                              |
| `auto`             | Prefer SCAPI when its prerequisites are detected, otherwise use legacy. If a SCAPI request fails on a safe pre-execution error, `auto` falls back to legacy automatically (never for a 409 conflict, 429, 5xx, or network error). |
| `scapi`            | Always use SCAPI. Errors if the SCAPI prerequisites are missing — never silently falls back to legacy.                                                                                                                            |

### SCAPI-supported commands

These commands implement the SCAPI backend today:

- `b2c mrt bundle history` — list deployments
- `b2c mrt bundle list` — list bundles
- `b2c mrt bundle deploy <bundleId>` — deploy an existing bundle
- `b2c mrt bundle deploy` (no bundle ID) — upload a local build and optionally deploy it
- `b2c mrt env list` — list environments
- `b2c mrt env create` — create an environment
- `b2c mrt env clone` — clone an environment
- `b2c mrt env get` — get a single environment
- `b2c mrt env update` — update an environment (display name only on SCAPI)
- `b2c mrt env delete` — delete an environment
- `b2c mrt env set-primary` — promote an environment to primary (SCAPI-only)
- `b2c mrt env invalidate` — invalidate the environment's cache
- `b2c mrt env var list` — list environment variables
- `b2c mrt env var set` — set/update environment variables (merge)
- `b2c mrt env var push` — sync a local `.env` file
- `b2c mrt env var delete` — delete an environment variable
- `b2c mrt env redirect list` — list URL redirects
- `b2c mrt env redirect create` — create a URL redirect
- `b2c mrt env redirect get` — get a single URL redirect
- `b2c mrt env redirect update` — partially update a URL redirect
- `b2c mrt env redirect delete` — delete a URL redirect
- `b2c mrt env redirect clone` — clone redirects from a distinct source environment
- `b2c mrt env access-control list` — list access control headers
- `b2c mrt env access-control create` — create an access control header
- `b2c mrt env access-control get` — get a single access control header
- `b2c mrt env access-control delete` — delete an access control header
- `b2c mrt project list` — list projects (storefronts)
- `b2c mrt project create` — create a project (storefront)
- `b2c mrt project get` — get a project (storefront)
- `b2c mrt project update` — update a project (storefront)
- `b2c mrt project delete` — delete a project (storefront)

Every other MRT command runs on the legacy MRT Cloud API. On those, `--mrt-backend scapi` errors with an actionable message, and `--mrt-backend auto` warns (only when SCAPI is actually configured) before using legacy.

Over SCAPI, `env var set` / `push` / `delete` use a single merge-PATCH: keys you send are created or replaced, a delete sends a `null` value, and keys you don't mention are left untouched. `env var push` resolves the backend once when it reads the current remote values, then pins every write to that same backend so a push never crosses backends mid-operation.

### Auto-detection criteria

`auto` selects SCAPI only when all of the following are configured:

- `--short-code` (`SFCC_SHORTCODE`)
- `--tenant-id` (`SFCC_TENANT_ID`)
- A SCAPI-capable OAuth flow — client-credentials (`--client-id` + `--client-secret`) or JWT Bearer (`--client-id` + `--jwt-cert` + `--jwt-key`). Browser user auth (`--user-auth`) is not accepted by the SCAPI Admin APIs.

Otherwise `auto` uses legacy. Run a supported command with `-D` / `--debug` to see which prerequisites were satisfied and which backend was chosen.

### JSON output is backend-specific

Under `--json`, the supported commands return the serving backend's **native** response verbatim:

- **legacy** — the raw MRT Cloud API shape (e.g. `history` returns `{count, next, previous, deployments}`; `env var list` returns `{count, variables}`).
- **scapi** — the serving SCAPI API's native shape (e.g. `history` returns `{limit, offset, total, data}` from Storefront Deployments; `env var list` returns the Storefront Environments map keyed by variable name).

The human-readable table is normalized across both backends, but `--json` is not. Under `--mrt-backend auto` the `--json` shape therefore depends on which backend actually served the request — pin `--mrt-backend legacy` or `--mrt-backend scapi` if a script needs a stable shape.

### Legacy-only flags are ignored on SCAPI

`--api-key`, `--cloud-origin` / `-u`, and `--credentials-file` / `-c` configure only the legacy MRT Cloud API. When the SCAPI backend serves a request — explicit `--mrt-backend scapi`, or `auto` resolving to SCAPI — passing any of these flags prints a warning that they were ignored and suggests `--mrt-backend legacy` if you meant to use them.

---

## Maintenance (Read-Only) Mode

Managed Runtime occasionally enters a read-only maintenance window during which write operations are temporarily disabled. The CLI detects this automatically:

- **Read commands** (e.g. `list`, `get`) keep working and print a non-blocking warning:

  ```
  › Warning: Managed Runtime is in maintenance mode. Write operations are disabled; read operations (like this one) are unaffected.
  Status: https://status.salesforce.com/instances/MANAGEDRUNTIMEADMIN
  ```

- **Write commands** (e.g. deploys, bundle uploads, environment changes) are blocked with a clear error instead of a raw API response, and the command does not run:

  ```
  ✖ Error: Managed Runtime is in maintenance mode. This command was not run.
  mrt bundle deploy requires write access, which is temporarily disabled. Read commands (list, get) still work.
  Check status and ETA: https://status.salesforce.com/instances/MANAGEDRUNTIMEADMIN
  ```

Check the [Managed Runtime Admin status page](https://status.salesforce.com/instances/MANAGEDRUNTIMEADMIN) for current status and the estimated end of the maintenance window, then re-run your write command once maintenance completes.

---

## Organization Commands

### b2c mrt org list

List organizations you have access to.

```bash
b2c mrt org list
b2c mrt org list --json
```

### b2c mrt org b2c

Get B2C Commerce instances connected to an organization.

```bash
b2c mrt org b2c my-organization
b2c mrt org b2c my-organization --json
```

---

## Project Commands

The `mrt project` commands are [backend-aware](#mrt-backends): an MRT project **is** a SCAPI storefront, so over the SCAPI backend they map to the Storefront Storefronts API (scopes `sfcc.storefront.storefronts` / `.rw`, reads accept either). The SCAPI storefront ID is the project slug, and the organization is fixed by `--tenant-id` (SCAPI is scoped to one tenant, so `--organization` does not apply there). Because the two backends expose different fields, some flags are **legacy-only** and some are **SCAPI-only** — each is called out below, and a flag is validated only against the backend that will actually run. Under `--json`, each command returns the serving backend's native shape (see [JSON output is backend-specific](#json-output-is-backend-specific)). `mrt project member` and `mrt project notification` remain legacy-only.

### b2c mrt project list

List MRT projects (storefronts). `--organization` / `-o` filters the legacy backend only.

```bash
b2c mrt project list
b2c mrt project list --limit 10 --offset 0
b2c mrt project list --mrt-backend scapi
b2c mrt project list --json
```

### b2c mrt project create

Create a new MRT project (storefront). The name is a positional argument.

- **Legacy** requires `--organization` / `-o`. To choose the new project's slug, pass `--project` / `--storefront` (`-p` / `-s`) — when omitted, MRT auto-generates the slug from the name. `--url`, `--region` / `-r`, and `--static-ips-default` / `--no-static-ips-default` are legacy-only.
- **SCAPI** requires at least one `--site` (repeatable) and ignores `--organization`/`--url`/`--region`/slug (the storefront ID is generated server-side). `--type` selects the storefront type (defaults to `storefront_next`). Creation returns `202 Accepted` with the storefront provisioning asynchronously — poll `project get` to track `setupStatus`.

```bash
# Legacy
b2c mrt project create "My Storefront" --organization my-org
b2c mrt project create "My Storefront" -o my-org -s my-storefront --region us-east-1
b2c mrt project create "My Storefront" -o my-org --static-ips-default
# SCAPI
b2c mrt project create "My Storefront" --site RefArch --mrt-backend scapi
```

`--static-ips-default` (or `--no-static-ips-default`) sets whether new environments in the project are created with static outbound IPs enabled; when omitted, the MRT default applies. Static IPs are a **legacy backend only** feature: with `--mrt-backend scapi` the flag is rejected with an error, and with `--mrt-backend auto` a run served by SCAPI warns and ignores it. Static IPs must be enabled for your organization; otherwise the MRT API error is shown as-is.

### b2c mrt project get

Get details of an MRT project (storefront). Provide the project slug (= storefront ID) as a positional argument **or** via `--project` / `--storefront` (`-p` / `-s`; `MRT_PROJECT` and `dw.json` also work).

```bash
b2c mrt project get my-storefront
b2c mrt project get --project my-storefront
b2c mrt project get --storefront my-storefront --mrt-backend scapi --json
```

### b2c mrt project update

Update an MRT project (storefront). Provide the project slug as a positional argument **or** via `--project` / `--storefront` (`-p` / `-s`); at least one updatable field must be supplied.

- **Legacy** honors `--name` / `-n`, `--url`, `--region` / `-r`, and `--static-ips-default` / `--no-static-ips-default`.
- **SCAPI** cannot rename a storefront (no `--name`/`--url`). It honors `--region` / `-r` (converted to the SCAPI underscored form internally), `--ssr-architecture` (`x86` | `arm64`), `--allow-cookies` / `--no-allow-cookies`, `--preserve-proxy-user-agent` / `--no-preserve-proxy-user-agent`, and `--site` (repeatable). **`--site` fully replaces the storefront's assigned-sites set** — it is not incremental, so pass the complete desired set every time.

```bash
# Legacy
b2c mrt project update my-storefront --name "Updated Name"
b2c mrt project update --project my-storefront --region us-east-1
b2c mrt project update my-storefront --static-ips-default
b2c mrt project update my-storefront --no-static-ips-default
# SCAPI — replaces the full assigned-sites set with exactly these two
b2c mrt project update my-storefront --site RefArch --site OtherSite --mrt-backend scapi
```

### b2c mrt project delete

Delete an MRT project (storefront). Provide the project slug as a positional argument **or** via `--project` / `--storefront` (`-p` / `-s`). Over SCAPI, deletion returns `202 Accepted` and completes asynchronously.

By default, the storefront **and** every downstream resource — Managed Runtime environments and deployments, the Account Manager / SLAS client, and eCDN routing — are deleted. Pass the matching `--no-delete-*` flag to preserve a downstream resource (the storefront record itself is always removed).

**Scope:** granular opt-outs are honored only by the SCAPI backend. When the resolved backend is legacy, any `--no-delete-*` flag is ignored and a warning is emitted — the legacy MRT API only supports full teardown.

```bash
b2c mrt project delete my-storefront
b2c mrt project delete --project my-storefront --force
b2c mrt project delete my-storefront --mrt-backend scapi --force
# Preserve MRT envs/deployments; delete everything else
b2c mrt project delete my-storefront --mrt-backend scapi --no-delete-mrt-env
# Preserve AM/SLAS and eCDN; delete only the storefront + MRT env
b2c mrt project delete my-storefront --mrt-backend scapi --no-delete-am-slas-clients --no-delete-ecdn-routing
```

**Flags:**

| Flag                            | Default | Effect                                                                              |
| ------------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `--[no-]delete-mrt-env`         | `true`  | Delete the project's MRT environments and deployments. Pass `--no-...` to preserve. |
| `--[no-]delete-am-slas-clients` | `true`  | Delete the project's Account Manager and SLAS clients. Pass `--no-...` to preserve. |
| `--[no-]delete-ecdn-routing`    | `true`  | Delete the project's eCDN routing. Pass `--no-...` to preserve.                     |

Preserved resources are orphaned (the storefront record is gone but the resource remains). Clean them up manually via the appropriate `b2c` commands if they are no longer needed.

---

## Project Member Commands

### b2c mrt project member list

List members of an MRT project.

```bash
b2c mrt project member list --project my-storefront
b2c mrt project member list -p my-storefront --json
```

### b2c mrt project member add

Add a member to an MRT project. The role is provided as an integer.

```bash
b2c mrt project member add user@example.com --project my-storefront --role 0
b2c mrt project member add user@example.com -p my-storefront --role 1
```

**Roles:**

| Value | Role      |
| ----- | --------- |
| `0`   | Admin     |
| `1`   | Developer |
| `2`   | Marketer  |
| `3`   | Read Only |

### b2c mrt project member get

Get details of a project member.

```bash
b2c mrt project member get user@example.com --project my-storefront
```

### b2c mrt project member update

Update a project member's role. See the role table under [b2c mrt project member add](#b2c-mrt-project-member-add).

```bash
b2c mrt project member update user@example.com --project my-storefront --role 3
```

### b2c mrt project member remove

Remove a member from an MRT project.

```bash
b2c mrt project member remove user@example.com --project my-storefront
b2c mrt project member remove user@example.com -p my-storefront --force
```

---

## Project Notification Commands

Configure email notifications for deployment events.

### b2c mrt project notification list

List notifications for an MRT project.

```bash
b2c mrt project notification list --project my-storefront
```

### b2c mrt project notification create

Create a deployment notification. The target environment(s) are given with `--target` (repeatable); `--environment` / `-e` are accepted as aliases (a notification's target _is_ an environment). These commands do not take the single-value `--environment` flag that other MRT commands do.

```bash
# Notify on deployment failures
b2c mrt project notification create -p my-storefront \
  --target staging --target production \
  --recipient ops@example.com \
  --on-failed

# Notify on all deployment events
b2c mrt project notification create -p my-storefront \
  --target production \
  --recipient team@example.com \
  --on-start --on-success --on-failed
```

### b2c mrt project notification get

Get details of a notification.

```bash
b2c mrt project notification get abc-123 --project my-storefront
```

### b2c mrt project notification update

Update a notification.

```bash
b2c mrt project notification update abc-123 -p my-storefront --on-start --no-on-failed
```

### b2c mrt project notification delete

Delete a notification.

```bash
b2c mrt project notification delete abc-123 --project my-storefront
b2c mrt project notification delete abc-123 -p my-storefront --force
```

---

## Project Manage Access Commands

View or change where a storefront is managed and which APIs can change it.

### b2c mrt project manage-access get

Show whether a project's storefront is managed in Runtime Admin or Business Manager, whether the SCAPI MRT Admin API is available, and whether direct (legacy) MRT API access is allowed. Also lists the project's environments and the B2C Commerce instances they connect to.

```bash
b2c mrt project manage-access get -p my-storefront
b2c mrt project manage-access get -p my-storefront --json
```

Example output:

```
Storefront: my-storefront
Resolved across 3 instances / 4 environments

{
  "ui": "mrt",
  "scapi": false,
  "legacy-mrt-api": true
}

ui: mrt              -> Managed in Runtime Admin. BM Dev Workspace is read-only for this storefront.
scapi: false         -> SCAPI MRT Admin API not available for this storefront.
legacy-mrt-api: true -> Direct MRT API read/writes allowed.

Environments:
  production   aaaa_prd
  staging      aaaa_stg
  development  aaaa_dev
  sandbox      (no B2C instance connected)
```

| Key              | Values          | Meaning                                                                                                                           |
| ---------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `ui`             | `mrt`, `b2c`    | `mrt`: managed in Runtime Admin (Business Manager is read-only). `b2c`: managed in Business Manager (Runtime Admin is read-only). |
| `scapi`          | `true`, `false` | Whether the SCAPI MRT Admin API is available for the storefront.                                                                  |
| `legacy-mrt-api` | `true`, `false` | Whether direct MRT API reads/writes are allowed.                                                                                  |

When both `scapi` and `legacy-mrt-api` are `false`, the output warns that no write path is available. If the server does not report `scapi` or `legacy-mrt-api`, they are shown as `unknown` (`null` in JSON).

### b2c mrt project manage-access set

Change where a project's storefront is managed and whether SCAPI and direct (legacy) MRT API access are enabled. Only the flags you pass are changed, and they are applied together in a single request after you confirm.

```bash
b2c mrt project manage-access set -p my-storefront --ui b2c
b2c mrt project manage-access set -p my-storefront --ui b2c --scapi true --legacy-mrt-api false
b2c mrt project manage-access set -p my-storefront --legacy-mrt-api true --yes
b2c mrt project manage-access set -p my-storefront --body '{"ui":"b2c","scapi":true,"legacy-mrt-api":false}'
b2c mrt project manage-access set -p my-storefront --file manage-access.json
b2c mrt project manage-access set -p my-storefront --scapi true --yes --json
```

| Flag               | Values          | Description                                                                     |
| ------------------ | --------------- | ------------------------------------------------------------------------------- |
| `--ui`             | `mrt`, `b2c`    | Surface that manages the storefront (Runtime Admin or Business Manager)         |
| `--scapi`          | `true`, `false` | Enable or disable the SCAPI MRT Admin API                                       |
| `--legacy-mrt-api` | `true`, `false` | Allow or block direct MRT API reads/writes                                      |
| `--body`           | JSON object     | The values to set as JSON, instead of `--ui`, `--scapi`, and `--legacy-mrt-api` |
| `--file`, `-f`     | File path       | A JSON file with the values to set, in the same format as `--body`              |
| `--yes`, `-y`      |                 | Skip the confirmation prompt. The plan and warnings are still printed.          |
| `--json`           |                 | Print the result as JSON. Requires `--yes` when something would change.         |

Provide the values in exactly one way: the individual flags (at least one of `--ui`, `--scapi`, or `--legacy-mrt-api`), `--body`, or `--file`. They cannot be combined. The `--body` value and the `--file` contents are a JSON object with at least one of the `ui`, `scapi`, or `legacy-mrt-api` keys, where `ui` is `"mrt"` or `"b2c"`, and `scapi` and `legacy-mrt-api` are JSON booleans (`true`/`false`). Otherwise they behave the same as the equivalent flags. For example, `manage-access.json`:

```json
{
  "ui": "b2c",
  "scapi": true,
  "legacy-mrt-api": false
}
```

Without `--yes`, the command asks for confirmation. When it cannot prompt (no interactive terminal on stdin or stdout, such as when output is piped, or when run by an AI agent), it prints the plan and then fails with an error asking you to re-run with `--yes`, instead of waiting for input. Nothing is changed by that run, so scripts and agents can use it to show the plan for review and re-run with `--yes` only after it is approved. Preview without `--json`, which omits the plan.

With `--json`, the plan, warnings, and next steps are not printed. The output is a single JSON object: `project`, `applied` (whether a change was sent), the resulting `ui`, `scapi`, and `legacy-mrt-api` values, `changes` (each key with `from`, `to`, and `changed`), `environments`, and `instances`.

A change that would leave both `scapi` and `legacy-mrt-api` set to `false` is rejected before prompting, even with `--yes`. That state leaves no write path to the storefront. The error names the resulting values (including any that were already `false`). Keep at least one of them set to `true`.

You must be a project admin on the MRT project to change any of these values (`ui`, `scapi`, or `legacy-mrt-api`), whether you pass them as flags, with `--body`, or with `--file`. For any other caller, the MRT API rejects the update after you confirm. The error is reported as `Permission denied`, followed by the server's reason (for example `Only project admins may set ui_managed_at.`). MRT names the first field it checks, but the same rule applies to all three. The MRT API also rejects:

- `--scapi` or `--legacy-mrt-api` for a project that does not belong to a B2C organization.
- `--ui b2c` unless the project belongs to a B2C organization and every environment is connected to a B2C instance.

All changed flags are applied together in a single, all-or-nothing request. When the MRT API rejects it (for example, an invalid transition or missing permission), none of the requested changes are applied, and the error says so. If MRT returns a server error instead (such as a gateway timeout), the update may or may not have been applied; the error says so and suggests running `b2c mrt project manage-access get` to check the current state before retrying.

Before prompting, the command shows the environments and B2C instances the storefront spans, the current and new value of each flag that changes, and a warning for each change. All other flags, including ones you did not pass, are listed as `(unchanged)` and are not sent. If nothing would change, the command exits without prompting.

Example output (before the confirmation prompt):

```
Resolving instances for "my-storefront"... found 4 environments across 3 instances.

Environments:
  production   aaaa_prd
  staging      aaaa_stg
  development  aaaa_dev
  sandbox      (no B2C instance connected)

The following will change, across ALL environments/instances above:

  ui: mrt -> b2c
    [!] Runtime Admin becomes READ-ONLY for this storefront. BM users need a
        role with Storefront management permission to continue managing it.
        This command does not create BM roles for you.
        Docs: Creating BM roles -> https://help.salesforce.com/s/articleView?id=cc.b2c_creating_roles.htm

  scapi: false -> true
    [i] SCAPI MRT Admin API becomes available. Requires an API client with
        storefront scope, or client requests will be blocked.
        Docs: Setting up a SCAPI API client -> https://developer.salesforce.com/docs/commerce/commerce-api/guide/authorization-for-admin-apis.html
        Run `b2c am clients create` if you haven't already.

  legacy-mrt-api: true (unchanged)
```

Moving back with `--ui mrt` warns that Runtime Admin becomes writable again, Business Manager becomes read-only, and automation already migrated to SCAPI is not reverted. Enabling `--legacy-mrt-api true` links to the [MRT API feature retirement timeline](https://developer.salesforce.com/docs/commerce/pwa-kit-managed-runtime/references/about-pwa-kit-managed-runtime/feature-retirement.html). Disabling it with `--legacy-mrt-api false` warns that direct MRT API access is blocked immediately across all environments and instances, and that some `b2c` CLI commands may stop working for the storefront. It links to the [SCAPI migration guide](https://sfdc.co/mrt-scapi) so you can confirm CI/CD and scripts are migrated first. You can undo the change later with `b2c mrt project manage-access set`, or in Runtime Admin or Business Manager. Both can change these access settings regardless of the `ui` value.

After a successful update, the command prints next steps for what changed. BM role steps appear when `ui` moves to `b2c`, and SCAPI client steps appear when `scapi` is enabled:

```
Storefront "my-storefront" permissions updated.

Next steps:
  1. Create a BM role with Storefront management permission in each instance:
     - aaaa_prd
     - aaaa_stg
     - aaaa_dev
     BM UI: Business Manager > Administration > Roles & Permissions
     CLI:   b2c bm roles create --help
  2. Assign users to that role in each of the instances above.
  3. Create a SCAPI API client for this storefront:
     b2c am clients create --help
  4. Update CI/CD to use the new SCAPI client credentials.

Run `b2c mrt project manage-access get -p my-storefront` anytime to check state.
```

---

## Environment Commands

### b2c mrt env list

List environments in an MRT project.

```bash
b2c mrt env list --project my-storefront
b2c mrt env list -p my-storefront --json
```

### b2c mrt env create

Create a new environment. Provide the new environment's slug as a positional argument **or** via `--environment` / `-e` (`MRT_ENVIRONMENT` and `dw.json` also work). An explicit positional wins if both are given.

```bash
# Create a staging environment
b2c mrt env create staging --project my-storefront --name "Staging Environment"

# Slug via the --environment / -e flag instead of the positional
b2c mrt env create -p my-storefront -e staging --name "Staging Environment"

# Create a production environment in a specific region
b2c mrt env create production -p my-storefront --name "Production" \
  --production --region eu-west-1

# Create with external hostname
b2c mrt env create prod -p my-storefront --name "Production" \
  --production \
  --external-hostname www.example.com \
  --external-domain example.com

# Create with static outbound IPs (legacy backend only)
b2c mrt env create staging -p my-storefront --name "Staging" --static-ips
```

**Flags:**
| Flag | Description |
|------|-------------|
| `--name`, `-n` | Display name (required) |
| `--region`, `-r` | AWS region for SSR |
| `--production` | Mark as production |
| `--hostname` | Hostname pattern for V8 Tag |
| `--external-hostname` | Full external hostname |
| `--external-domain` | External domain for SSR |
| `--allow-cookies` | Forward HTTP cookies |
| `--enable-source-maps` | Enable source maps |
| `--static-ips` / `--no-static-ips` | Make outbound requests from static IPs. When omitted, the project's static IP default is inherited (legacy backend only) |
| `--proxy` | Proxy configuration in format `path=host` (repeatable) |
| `--wait`, `-w` | Wait for the environment to be ready before returning |
| `--poll-interval` | Polling interval in seconds when using `--wait` | `10` |
| `--timeout` | Maximum time to wait in seconds when using `--wait` (`0` for no timeout) | `600` |

### b2c mrt env get

Get environment details.

```bash
b2c mrt env get --project my-storefront --environment staging
b2c mrt env get -p my-storefront -e production --json
```

### b2c mrt env update

Update an environment.

```bash
b2c mrt env update -p my-storefront -e staging --name "Updated Staging"
b2c mrt env update -p my-storefront -e production --allow-cookies
b2c mrt env update -p my-storefront -e production --static-ips
b2c mrt env update -p my-storefront -e production --no-static-ips
```

**Flags:**
| Flag | Description |
|------|-------------|
| `--name`, `-n` | Display name for the environment |
| `--production` | Mark as a production environment |
| `--hostname` | Hostname pattern for V8 Tag loading (use empty string to clear) |
| `--external-hostname` | Full external hostname (use empty string to clear) |
| `--external-domain` | External domain for Universal PWA SSR (use empty string to clear) |
| `--allow-cookies` | Forward HTTP cookies to origin |
| `--enable-source-maps` | Enable source map support in the environment |
| `--static-ips` / `--no-static-ips` | Make outbound requests from static IPs (legacy backend only) |
| `--log-level` | Log level for the environment (`DEBUG`, `INFO`, `WARN`, `ERROR`, `TRACE`, `FATAL`) |
| `--whitelisted-ips` | IP whitelist (CIDR blocks, space-separated; use empty string to clear) |
| `--proxy` | Proxy configuration in format `path=host` (repeatable) |

### b2c mrt env delete

Delete an environment. Provide the environment slug as a positional argument **or** via `--environment` / `-e` (`MRT_ENVIRONMENT` and `dw.json` also work). An explicit positional wins if both are given.

```bash
b2c mrt env delete staging --project my-storefront
b2c mrt env delete old-env -p my-storefront --force

# Slug via the --environment / -e flag instead of the positional
b2c mrt env delete -p my-storefront -e old-env --force
```

### b2c mrt env clone

Clone an environment from an existing source environment. The new target receives the source's configuration (excluding proxies and the production flag) and is automatically deployed with the source target's current bundle (if any). Optionally clones redirects, environment variables, and B2C target info.

The source environment is the one selected by `--environment` / `-e` (or `MRT_ENVIRONMENT` / `mrtEnvironment` in `dw.json`). The positional argument is the **new** environment's slug.

```bash
# Clone the configured environment into a new slug
b2c mrt env clone staging-copy -p my-storefront -e staging

# Clone with redirects and environment variables
b2c mrt env clone qa -p my-storefront -e staging --clone-redirects --clone-env-vars

# Clone using a custom domain certificate
b2c mrt env clone qa -p my-storefront -e staging \
  --external-hostname qa.example.com --certificate-id 123 --wait
```

| Flag                  | Description                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| `--environment`, `-e` | Source environment slug (defaults to `mrtEnvironment` / `MRT_ENVIRONMENT`) |
| `--external-hostname` | Full external hostname (required for non-MRT-managed certificates)         |
| `--external-domain`   | External domain for Universal PWA SSR                                      |
| `--certificate-id`    | Certificate ID for custom domain (use `b2c mrt org cert list` to find)     |
| `--clone-redirects`   | Clone redirects from the source environment                                |
| `--clone-env-vars`    | Clone environment variables from the source environment                    |
| `--clone-b2c-info`    | Clone B2C target info from the source environment                          |
| `--wait`, `-w`        | Wait for the new environment to reach a terminal state                     |

### b2c mrt env invalidate

Invalidate CDN cache for an environment. The `--pattern` flag is required and accepts a path pattern (use `/*` to invalidate everything).

```bash
# Invalidate all cached content
b2c mrt env invalidate -p my-storefront -e production --pattern "/*"

# Invalidate a specific path
b2c mrt env invalidate -p my-storefront -e production --pattern "/products/*"
```

### b2c mrt env set-primary

Promote an environment to the storefront's primary environment. **SCAPI-only** — the legacy MRT Cloud API has no primary-environment concept, so this command requires the SCAPI backend and rejects `--mrt-backend legacy`. The environment must be `ready` (or `build_failed`), and the operation is idempotent (promoting the already-primary environment is a no-op success).

```bash
# Promote an environment to primary
b2c mrt env set-primary production --project my-storefront

# Explicit SCAPI backend
b2c mrt env set-primary -p my-storefront -e production --mrt-backend scapi
```

### b2c mrt env b2c

Get or update B2C Commerce connection for an environment.

```bash
# Get current B2C configuration
b2c mrt env b2c -p my-storefront -e production

# Set B2C instance connection
b2c mrt env b2c -p my-storefront -e production --instance-id aaaa_prd

# Set B2C instance with specific sites
b2c mrt env b2c -p my-storefront -e production --instance-id aaaa_prd --sites RefArch,SiteGenesis
```

---

## Environment Variable Commands

The `mrt env var` commands are [backend-aware](#mrt-backends): they honor `--mrt-backend` and, over SCAPI, use the Storefront Environments API (scopes `sfcc.storefront.environments` / `.rw`). Values are always masked by both backends. Under `--json`, `list` returns the serving backend's native shape (legacy `{count, variables}` vs the SCAPI environment-variables map — see [JSON output is backend-specific](#json-output-is-backend-specific)); `set` and `delete` return the same backend-agnostic summary regardless of backend.

### b2c mrt env var list

List environment variables.

```bash
b2c mrt env var list --project my-storefront --environment production
b2c mrt env var list -p my-storefront -e staging --json

# Force the SCAPI backend
b2c mrt env var list -p my-storefront -e staging --mrt-backend scapi
```

### b2c mrt env var set

Set environment variables. Setting is a merge: only the keys you pass are created or updated; other variables are left untouched.

```bash
# Set a single variable
b2c mrt env var set MY_VAR=value -p my-storefront -e production

# Set multiple variables
b2c mrt env var set API_KEY=secret DEBUG=true -p my-storefront -e staging

# Set value with spaces
b2c mrt env var set "MESSAGE=hello world" -p my-storefront -e production

# Force the SCAPI backend
b2c mrt env var set API_KEY=secret -p my-storefront -e staging --mrt-backend scapi
```

### b2c mrt env var push

Push variables from a local `.env` file to the environment. Diffs the local file against the remote state, prints a summary (added / updated / unchanged / remote-only), and prompts for confirmation before applying. Remote-only variables are **not** deleted.

| Flag               | Description                                                      | Default |
| ------------------ | ---------------------------------------------------------------- | ------- |
| `--file`, `-f`     | Path to the `.env` file to push                                  | `.env`  |
| `--exclude-prefix` | Exclude variables whose keys start with this prefix (repeatable) | `MRT_`  |
| `--yes`, `-y`      | Skip confirmation prompt                                         | `false` |

```bash
# Push variables from ./.env, with confirmation prompt
b2c mrt env var push -p my-storefront -e production

# Push from a custom file, skipping the confirmation prompt
b2c mrt env var push -p my-storefront -e staging --file config/.env --yes

# Exclude additional prefixes (MRT_ is always excluded by default)
b2c mrt env var push -p my-storefront -e staging --exclude-prefix INTERNAL_

# Force the SCAPI backend
b2c mrt env var push -p my-storefront -e staging --mrt-backend scapi --yes
```

::: tip
The `MRT_` prefix is excluded by default because those variables (`MRT_PROJECT`, `MRT_ENVIRONMENT`, `MRT_API_KEY`) configure the CLI itself rather than the environment.
:::

::: tip
`push` resolves the backend once (from the initial read) and pins every write to it, so a single `push` never crosses backends. Over SCAPI the changed variables are applied as one merge-PATCH rather than one request per key.
:::

::: tip
Under `--json`, `push` is non-interactive and emits only the result object on stdout. Pass `--yes` to skip the confirmation prompt — running `--json` without `--yes` when there are changes to apply errors instead of prompting.
:::

### b2c mrt env var delete

Delete an environment variable.

```bash
b2c mrt env var delete MY_VAR -p my-storefront -e production

# Force the SCAPI backend
b2c mrt env var delete MY_VAR -p my-storefront -e production --mrt-backend scapi
```

---

## URL Redirect Commands

The `mrt env redirect` commands (`list` / `create` / `get` / `update` / `delete` / `clone`) are [backend-aware](#mrt-backends): they honor `--mrt-backend` and, over SCAPI, use the Storefront Environments API (scopes `sfcc.storefront.environments` for reads, `sfcc.storefront.environments.rw` for writes). The two backends identify a redirect differently — the legacy MRT Cloud API keys on the **source path** (`from_path`) while SCAPI keys on a **redirect ID** (UUID). The `get` / `update` / `delete` commands take a neutral `identifier` positional that is the source path on legacy and the redirect ID on SCAPI. Under `--json`, each command returns the serving backend's native shape (see [JSON output is backend-specific](#json-output-is-backend-specific)).

### b2c mrt env redirect list

List URL redirects for an environment.

```bash
b2c mrt env redirect list -p my-storefront -e production
b2c mrt env redirect list -p my-storefront -e production --limit 50

# Force the SCAPI backend
b2c mrt env redirect list -p my-storefront -e production --mrt-backend scapi
```

### b2c mrt env redirect create

Create a URL redirect.

| Flag                    | Description                                        | Default |
| ----------------------- | -------------------------------------------------- | ------- |
| `--from`                | Source path (required; alias `--source`)           | —       |
| `--to`                  | Destination path (required; alias `--destination`) | —       |
| `--status`              | HTTP status code (`301` or `302`)                  | `301`   |
| `--forward-querystring` | Forward query string parameters                    | `false` |
| `--forward-wildcard`    | Forward the wildcard portion of the path           | `false` |

```bash
# Permanent redirect (default — 301)
b2c mrt env redirect create -p my-storefront -e production \
  --from "/old-path" --to "/new-path"

# Temporary redirect
b2c mrt env redirect create -p my-storefront -e production \
  --from "/legacy/*" --to "/modern/$1" --status 302 --forward-wildcard

# Force the SCAPI backend
b2c mrt env redirect create -p my-storefront -e production \
  --from "/old-path" --to "/new-path" --mrt-backend scapi
```

### b2c mrt env redirect get

Get a single URL redirect by its identifier — the source path on legacy, or the redirect ID (UUID) on SCAPI.

```bash
# Legacy — identify by source path
b2c mrt env redirect get "/old-path" -p my-storefront -e production

# SCAPI — identify by redirect ID
b2c mrt env redirect get 3f9b1c2d-4e5f-6a7b-8c9d-0e1f2a3b4c5d \
  -p my-storefront -e production --mrt-backend scapi
```

### b2c mrt env redirect update

Update a URL redirect by its identifier. Only the fields you supply change (partial update) — the source path cannot be changed.

| Flag                    | Description                                                                   |
| ----------------------- | ----------------------------------------------------------------------------- |
| `--to`                  | New destination path                                                          |
| `--status`              | HTTP status code (`301` or `302`)                                             |
| `--forward-querystring` | Forward query string parameters (`--no-forward-querystring` to disable)       |
| `--forward-wildcard`    | Forward the wildcard portion of the path (`--no-forward-wildcard` to disable) |

```bash
# Change only the destination
b2c mrt env redirect update "/old-path" -p my-storefront -e production --to "/new-path"

# Change the status code and disable query-string forwarding
b2c mrt env redirect update 3f9b1c2d-4e5f-6a7b-8c9d-0e1f2a3b4c5d \
  -p my-storefront -e production --status 302 --no-forward-querystring --mrt-backend scapi
```

### b2c mrt env redirect delete

Delete a URL redirect by its identifier — the source path on legacy, or the redirect ID (UUID) on SCAPI.

```bash
b2c mrt env redirect delete "/old-path" -p my-storefront -e production
b2c mrt env redirect delete "/old-path" -p my-storefront -e production --force

# SCAPI — identify by redirect ID
b2c mrt env redirect delete 3f9b1c2d-4e5f-6a7b-8c9d-0e1f2a3b4c5d \
  -p my-storefront -e production --mrt-backend scapi
```

### b2c mrt env redirect clone

Clone redirects from one environment to another within the same project. The source and target environments must differ.

```bash
b2c mrt env redirect clone -p my-storefront --from staging --to production
b2c mrt env redirect clone -p my-storefront --from staging --to production --force

# Force the SCAPI backend
b2c mrt env redirect clone -p my-storefront --from staging --to production --mrt-backend scapi
```

---

## Access Control Commands

The `mrt env access-control` commands (`list` / `create` / `get` / `delete`) are [backend-aware](#mrt-backends): they honor `--mrt-backend` and, over SCAPI, use the Storefront Environments API (scopes `sfcc.storefront.environments` for reads, `sfcc.storefront.environments.rw` for writes). Header values are always masked by both backends — the CLI never displays or reconstructs the plaintext value. Under `--json`, each command returns the serving backend's native shape (see [JSON output is backend-specific](#json-output-is-backend-specific)).

### b2c mrt env access-control list

List access control headers for an environment.

```bash
b2c mrt env access-control list -p my-storefront -e staging
b2c mrt env access-control list -p my-storefront -e staging --json

# Force the SCAPI backend
b2c mrt env access-control list -p my-storefront -e staging --mrt-backend scapi
```

### b2c mrt env access-control create

Create an access control header. The value is passed as a positional argument.

```bash
b2c mrt env access-control create my-secret-header-value -p my-storefront -e production

# Force the SCAPI backend
b2c mrt env access-control create my-secret-header-value -p my-storefront -e production --mrt-backend scapi
```

### b2c mrt env access-control get

Get a single access control header by its ID (UUID).

```bash
b2c mrt env access-control get ff832a9e-0e55-11ef-8f23-0242ac110002 -p my-storefront -e production
b2c mrt env access-control get ff832a9e-0e55-11ef-8f23-0242ac110002 -p my-storefront -e production --json
```

### b2c mrt env access-control delete

Delete an access control header by its ID (UUID).

```bash
b2c mrt env access-control delete ff832a9e-0e55-11ef-8f23-0242ac110002 -p my-storefront -e production

# Force the SCAPI backend
b2c mrt env access-control delete ff832a9e-0e55-11ef-8f23-0242ac110002 -p my-storefront -e production --mrt-backend scapi
```

---

## Bundle Commands

### b2c mrt bundle deploy

Push a local build or deploy an existing bundle.

Both paths are [backend-aware](#mrt-backends) — they honor `--mrt-backend`. Deploying an existing bundle (with a bundle ID) uploads nothing and deploys over the selected backend. Pushing a local build (no bundle ID) uploads the bundle — and, when `--environment` is given, deploys it — over SCAPI or the legacy MRT Cloud API. Under `auto`, if the SCAPI upload fails on a safe pre-execution error it falls back to legacy; once a bundle has been uploaded, a later deploy failure is not retried on legacy (so a bundle is never uploaded twice).

When pushing a local build, the SSR configuration is read from the build's `.mrt/config.json` when present, otherwise from `config.server.ts` in the project directory (`--project-directory`, default the current directory), and the project's `package.json` dependencies (`dependencies` + `devDependencies`) are recorded as the bundle's `bundle_metadata` — both best-effort.

```bash
# Push local build to project
b2c mrt bundle deploy --project my-storefront

# Push and deploy to staging
b2c mrt bundle deploy -p my-storefront -e staging

# Push with release message
b2c mrt bundle deploy -p my-storefront -e production --message "Release v1.0.0"

# Push from custom build directory
b2c mrt bundle deploy -p my-storefront --build-dir ./dist

# Deploy existing bundle by ID
b2c mrt bundle deploy 12345 -p my-storefront -e production

# Deploy and wait for completion
b2c mrt bundle deploy -p my-storefront -e staging --wait

# Deploy an existing bundle via the SCAPI backend and wait for completion
b2c mrt bundle deploy 12345 -p my-storefront -e production --mrt-backend scapi --wait

# Push a local build and deploy it via the SCAPI backend
b2c mrt bundle deploy -p my-storefront -e staging --mrt-backend scapi

# Push via SCAPI with a custom v2 archive layout
b2c mrt bundle deploy -p my-storefront --mrt-backend scapi --root-dir bld --match-mode ignore_missing

# Push via the legacy v2 endpoint (opt in with --v2)
b2c mrt bundle deploy -p my-storefront --mrt-backend legacy --v2 --match-mode ignore_missing
```

**Flags:**
| Flag | Description | Default |
|------|-------------|---------|
| `--message`, `-m` | Bundle message/description | |
| `--build-dir`, `-b` | Path to build directory | `build` |
| `--v2` | Use the v2 bundle format/endpoint. SCAPI always uses v2; on legacy this routes the upload through the v2 endpoint instead of v1 | `false` |
| `--ssr-only` | Server-only file patterns. Required unless provided by the project's server config | |
| `--ssr-shared` | Shared file patterns. Required unless provided by the project's server config (`'[]'` for none) | |
| `--root-dir` | Archive path prefix for built files and the config file (v2 uploads only) | `bld` |
| `--config-path` | In-archive config file path, relative to `--root-dir` (v2 uploads only) | `.mrt/config.json` |
| `--match-mode` | How `ssr-only`/`ssr-shared` patterns matching no files are handled — `strict` or `ignore_missing` (v2 uploads only) | `strict` |
| `--node-version`, `-n` | Node.js version for SSR | `26.x` |
| `--ssr-param` | SSR parameters (key=value) | |
| `--dependencies` | Bundle dependencies as inline JSON or a `@path` to a JSON file (v2 uploads only) | |
| `--cc-override` | Commerce Cloud override identifier (repeatable, v2 uploads only) | |
| `--wait`, `-w` | Wait for the deployment to complete before returning | `false` |
| `--poll-interval` | Polling interval in seconds when using `--wait` | `30` |
| `--timeout` | Maximum time to wait in seconds when using `--wait` (`0` for no timeout) | `600` |

**Bundle format:** SCAPI always uploads the v2 format. The legacy backend defaults to v1; pass `--v2` to upload through the legacy v2 endpoint (upload, then a separate deploy when `--environment` is given). `--root-dir`, `--config-path`, `--match-mode`, `--dependencies`, and `--cc-override` only affect a v2 upload — on a legacy v1 push they are ignored and the command prints a warning suggesting `--v2`. `b2c mrt bundle deploy --v2` is the supported replacement for the deprecated `b2c mrt bundle upload-v2`.

### b2c mrt bundle upload-v2

> **Deprecated:** `b2c mrt bundle upload-v2` is deprecated and prints a warning each run. It now shares `b2c mrt bundle deploy --v2`'s flags (including `--mrt-backend`) and resolves the SSR configuration the same way, but remains **upload only**: it ignores any environment (`--environment`, `MRT_ENVIRONMENT`, or `mrtEnvironment` in `dw.json`), has no `--wait`, and `--json` still returns `{bundleId, projectSlug, message, warnings, matches}`. Use `b2c mrt bundle deploy --v2` directly (add `--environment` to deploy in the same step).

Build and upload a **v2-format** bundle to Managed Runtime.

The v2 format differs from the default (v1) `deploy` upload: the archive is a gzip tar whose files sit under a root directory (default `bld/`), and the SSR configuration (`ssr-only`, `ssr-shared`, SSR parameters, and bundle metadata) is written **inside** the archive at `{root-dir}/{config-path}` (default `bld/.mrt/config.json`) rather than sent as request fields. It is uploaded as `multipart/form-data` to the v2 endpoint.

**Config resolution** (v1 and v2 uploads): the SSR configuration is read from the build's on-disk v2 config file at `{build-dir}/{config-path}` (e.g. `build/.mrt/config.json`) when it exists. If there is no v2 config file, the command reads `config.server.ts` from the project directory (`--project-directory`, default the current directory — a compiled `config.server.js`/`config.server.mjs`, or the legacy `build/config.server.js`, is also accepted), and nothing else is assumed: there are no built-in defaults. Command flags (`--ssr-only`, `--ssr-shared`, `--ssr-param`, `--node-version`, `--dependencies`, `--cc-override`) override the resolved values **per key**. On a v2 upload, when the build already emits the v2 config file it is excluded from the archive and replaced by the resolved config so there is exactly one copy; on a v1 upload the file is only read and left out of the archive.

`ssr-only` and `ssr-shared` must both be resolved from one of these sources (or passed as flags); otherwise the command fails with an error naming what is missing, and — if a config was found — the keys it exported (for example a `config.server.ts` whose default export nests `ssrOnly`/`ssrShared` under another key). Use `--ssr-shared '[]'` for an app with no shared files.

`config.server.ts` is evaluated from source (via jiti), so keep any type-only imports as `import type` — they are erased and need not resolve. A `config.server.ts` that exists but fails to import causes the command to error rather than silently falling back to defaults.

**Dependency metadata:** the project's `package.json` dependencies (merged `dependencies` + `devDependencies`) are recorded in the bundle config's `bundleMetadata.dependencies`, matching pwa-kit/storefront-next. An explicit `--dependencies` value, or dependencies already present in the v2 config file, take precedence. Collection is best-effort — a missing or unreadable `package.json` never blocks the upload.

```bash
# Build and upload from ./build
b2c mrt bundle upload-v2 --project my-storefront

# Upload from a custom build directory
b2c mrt bundle upload-v2 -p my-storefront --build-dir ./dist

# Allow SSR patterns that match no files
b2c mrt bundle upload-v2 -p my-storefront --match-mode ignore_missing

# Provide SSR parameters and bundle metadata
b2c mrt bundle upload-v2 -p my-storefront --ssr-param EnvBasePath=/mobify --node-version 20.x
b2c mrt bundle upload-v2 -p my-storefront --dependencies @./deps.json --cc-override plugin-a

# Target a non-default MRT control plane
b2c mrt bundle upload-v2 -p my-storefront --cloud-origin https://cloud.mobify.com
```

**Flags:** the same as [`b2c mrt bundle deploy`](#b2c-mrt-bundle-deploy) (with `--v2` always on, no bundle ID argument, and `--wait`/`--poll-interval`/`--timeout` hidden).

### b2c mrt bundle list

List bundles in a project. This command is [backend-aware](#mrt-backends): under `--json` it returns the serving backend's native response verbatim.

```bash
b2c mrt bundle list --project my-storefront
b2c mrt bundle list -p my-storefront --limit 10
b2c mrt bundle list -p my-storefront --json

# Force the SCAPI backend
b2c mrt bundle list -p my-storefront --mrt-backend scapi
```

### b2c mrt bundle history

View deployment history for an environment. This command is [backend-aware](#mrt-backends): under `--json` it returns the serving backend's native response verbatim.

```bash
b2c mrt bundle history -p my-storefront -e production
b2c mrt bundle history -p my-storefront -e staging --limit 5

# Force the SCAPI backend
b2c mrt bundle history -p my-storefront -e staging --mrt-backend scapi
```

### b2c mrt bundle download

Download a bundle artifact.

```bash
# Download to current directory
b2c mrt bundle download 12345 -p my-storefront

# Download to specific path
b2c mrt bundle download 12345 -p my-storefront -o ./artifacts/bundle.tgz

# Get download URL only
b2c mrt bundle download 12345 -p my-storefront --url-only
```

### b2c mrt bundle delete

Delete one or more bundles. Bundles are deleted asynchronously by the server and only project admins can run this command. With more than one bundle ID the CLI uses the bulk-delete endpoint and reports any rejected bundles (e.g. bundles in use by an active deployment).

```bash
# Delete a single bundle
b2c mrt bundle delete 12345 -p my-storefront

# Delete several at once
b2c mrt bundle delete 12345 12346 12347 -p my-storefront

# Skip the confirmation prompt
b2c mrt bundle delete 12345 -p my-storefront --force
```

---

## Organization Member Commands

Organization members are distinct from project members: they hold a role at the organization level and can optionally be granted permission to view all projects and manage custom domain certificates.

### b2c mrt org member list

```bash
b2c mrt org member list --org my-org
b2c mrt org member list --org my-org --search alice
```

### b2c mrt org member add

Roles: `owner` or `member`.

```bash
b2c mrt org member add alice@example.com --org my-org --role member
b2c mrt org member add bob@example.com --org my-org --role owner --view-all-projects
```

### b2c mrt org member get

```bash
b2c mrt org member get alice@example.com --org my-org
```

### b2c mrt org member update

```bash
b2c mrt org member update alice@example.com --org my-org --view-all-projects
b2c mrt org member update alice@example.com --org my-org --no-cert-permission
```

### b2c mrt org member remove

```bash
b2c mrt org member remove alice@example.com --org my-org
```

---

## Organization Certificate Commands

Manage custom domain certificates for environments that use a non-MRT-managed hostname. Certificates are organization-scoped; reference a certificate from `env create`, `env update`, or `env clone` via `--certificate-id`.

### b2c mrt org cert list

```bash
b2c mrt org cert list --org my-org
b2c mrt org cert list --org my-org --custom-only
```

### b2c mrt org cert get

Returns the validation record (the DNS entry the customer must add to validate the certificate).

```bash
b2c mrt org cert get 123 --org my-org
```

### b2c mrt org cert create

```bash
b2c mrt org cert create shop.example.com --org my-org
```

The output includes the validation record. Add it to your DNS to complete validation.

### b2c mrt org cert delete

```bash
b2c mrt org cert delete 123 --org my-org
```

### b2c mrt org cert restart-validation

Restart validation for a certificate that has not yet been validated. The response includes a fresh validation record.

```bash
b2c mrt org cert restart-validation 123 --org my-org
```

---

## Tail Logs

### b2c mrt tail-logs

Tail application logs from a Managed Runtime environment in real time. Connects via WebSocket and streams log entries until interrupted with Ctrl+C.

```bash
# Tail all logs
b2c mrt tail-logs -p my-storefront -e staging

# Filter by log level
b2c mrt tail-logs -p my-storefront -e production --level ERROR --level WARN

# Search with regex pattern
b2c mrt tail-logs -p my-storefront -e staging --search "timeout"

# Search with OR pattern
b2c mrt tail-logs -p my-storefront -e staging --search "GET|POST"

# Output as JSON
b2c mrt tail-logs -p my-storefront -e staging --json
```

**Flags:**
| Flag | Description |
|------|-------------|
| `--level` | Filter by log level (ERROR, WARN, INFO, DEBUG, etc.). Repeatable for multiple levels. |
| `--search`, `-g` | Filter entries matching a regex pattern (case-insensitive) |
| `--no-color` | Disable colored output |

---

## Save Credentials

### b2c mrt save-credentials

Save MRT credentials (username and API key) to the `~/.mobify` file. Prompts for confirmation before overwriting an existing file.

```bash
# Save credentials
b2c mrt save-credentials --user user@example.com --api-key abc123

# Overwrite without confirmation
b2c mrt save-credentials --user user@example.com --api-key abc123 --yes

# Save to a custom credentials file
b2c mrt save-credentials --user user@example.com --api-key abc123 --credentials-file ./my-creds

# Save for a specific cloud origin (writes to ~/.mobify--<hostname>)
b2c mrt save-credentials --user user@example.com --api-key abc123 --cloud-origin https://cloud-staging.example.com
```

**Flags:**
| Flag | Description |
|------|-------------|
| `--user` | MRT username (email). Required. |
| `--api-key` | MRT API key. Required. |
| `--cloud-origin` | MRT cloud origin URL. Determines the credentials file path (e.g., `~/.mobify--<hostname>`). |
| `--credentials-file` | Explicit path to credentials file (overrides default `~/.mobify`). |
| `--yes`, `-y` | Overwrite existing credentials without confirmation. |

---

## User Commands

### b2c mrt user profile

View your MRT user profile.

```bash
b2c mrt user profile
b2c mrt user profile --json
```

### b2c mrt user api-key

Reset your MRT API key. **The current key is invalidated immediately** — running this command without `--yes` prompts for confirmation. The new key is printed once; copy it and update any saved credentials.

```bash
b2c mrt user api-key
b2c mrt user api-key --yes
b2c mrt user api-key --json
```

### b2c mrt user email-prefs

View or update email notification preferences. With no flags the command prints the current preferences; pass `--node-deprecation` to enable Node.js deprecation notifications, or `--no-node-deprecation` to disable them.

```bash
# View current preferences
b2c mrt user email-prefs

# Enable Node.js deprecation notifications
b2c mrt user email-prefs --node-deprecation

# Disable them
b2c mrt user email-prefs --no-node-deprecation
```

---

## Common Workflows

### Deploy to Production

```bash
# 1. Push and deploy to staging for testing
b2c mrt bundle deploy -p my-storefront -e staging -m "v1.0.0-rc1"

# 2. After testing, deploy to production
b2c mrt bundle deploy -p my-storefront -e production -m "v1.0.0"

# 3. Or deploy an existing bundle
b2c mrt bundle deploy 12345 -p my-storefront -e production
```

### Set Up a New Environment

```bash
# 1. Create the environment
b2c mrt env create qa -p my-storefront --name "QA Environment" --region us-east-1

# 2. Configure environment variables
b2c mrt env var set API_URL=https://api.qa.example.com -p my-storefront -e qa

# 3. Deploy a bundle
b2c mrt bundle deploy -p my-storefront -e qa
```

### Invalidate Cache After Content Update

```bash
# Invalidate a specific path pattern
b2c mrt env invalidate -p my-storefront -e production --pattern "/products/*"
```
