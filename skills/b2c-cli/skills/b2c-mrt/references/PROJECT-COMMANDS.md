# MRT Project Commands Reference

Detailed reference for MRT project, member, and notification commands.

> **`storefront` alias:** `mrt storefront` is an alias for `mrt project` (including `member` and `notification` subtopics), and `--storefront` / `-s` are aliases for `--project` / `-p` on every command that accepts it — all four are interchangeable. The `MRT_STOREFRONT` / `SFCC_MRT_STOREFRONT` environment variables work as fallbacks for `MRT_PROJECT` / `SFCC_MRT_PROJECT`. The alias matches SCAPI MRT API terminology; the `project` forms continue to work unchanged. Examples below use `project`, but `storefront` is interchangeable. On `mrt project create`, this flag sets the new project's slug (auto-generated from the name if omitted).

## Project Management

> **Backend-aware:** `mrt project list` / `create` / `get` / `update` / `delete` honor `--mrt-backend` (`auto` | `legacy` | `scapi`). An MRT project **is** a SCAPI storefront, so over SCAPI they map to the Storefront Storefronts API (scopes `sfcc.storefront.storefronts` / `.rw`); the storefront ID is the project slug and the organization is fixed by `--tenant-id`. Some flags are legacy-only and some are SCAPI-only (see below); a flag is validated only against the backend that will run. `member` and `notification` are legacy-only — `--mrt-backend scapi` on those errors with an actionable message. Under `--json`, each command returns the serving backend's native shape.

### List Projects

`--organization` / `-o` filters the legacy backend only.

```bash
b2c mrt project list
b2c mrt project list --limit 10 --offset 0
b2c mrt project list --mrt-backend scapi
b2c mrt project list --json
```

### Create Project

The positional argument is the project **name**.

- **Legacy:** `--organization` / `-o` is required. Choose the new project's slug with `--project` / `--storefront` (`-p` / `-s`); when omitted, MRT auto-generates it from the name. `--url`, `--region` / `-r`, and `--static-ips-default` / `--no-static-ips-default` are legacy-only.
- **SCAPI:** at least one `--site` (repeatable) is required; `--type` picks the storefront type (default `storefront_next`). `--organization`/`--url`/`--region`/slug do not apply (the storefront ID is server-generated). Returns `202` and provisions asynchronously — poll `project get` for `setupStatus`.

```bash
# Legacy
b2c mrt project create "My Storefront" --organization my-org
b2c mrt project create "My Storefront" -o my-org -s my-storefront --region us-east-1
# New environments in this project get static outbound IPs by default
b2c mrt project create "My Storefront" -o my-org --static-ips-default
# SCAPI
b2c mrt project create "My Storefront" --site RefArch --mrt-backend scapi
```

`--static-ips-default` / `--no-static-ips-default` sets whether new environments are created with static outbound IPs; omit it to keep the MRT default. Legacy backend only: `--mrt-backend scapi` rejects it, and `auto` warns and ignores it when SCAPI serves the run. Static IPs must be enabled for the organization; otherwise the MRT API error is shown unchanged.

> **Slug as positional or flag:** `get`, `update`, and `delete` accept the project slug (= SCAPI storefront ID) **either** as a positional argument **or** via `-p` / `-s` / `--project` / `--storefront` (or `MRT_PROJECT` / `dw.json`). An explicit positional wins if both are given; at least one source must resolve.

### Get Project Details

```bash
b2c mrt project get my-storefront            # positional
b2c mrt project get --project my-storefront  # flag
b2c mrt project get -p my-storefront --mrt-backend scapi --json
```

### Update Project

At least one updatable field must be supplied.

- **Legacy:** `--name` / `-n`, `--url`, `--region` / `-r`, `--static-ips-default` / `--no-static-ips-default`.
- **SCAPI:** cannot rename (no `--name`/`--url`). Honors `--region` / `-r`, `--ssr-architecture` (`x86` | `arm64`), `--allow-cookies` / `--no-allow-cookies`, `--preserve-proxy-user-agent` / `--no-preserve-proxy-user-agent`, and `--site` (repeatable). **`--site` fully replaces the assigned-sites set** — pass the complete desired set, not a delta.

```bash
# Legacy
b2c mrt project update my-storefront --name "Updated Name"
b2c mrt project update my-storefront --static-ips-default
b2c mrt project update my-storefront --no-static-ips-default
# SCAPI — replaces the full assigned-sites set with exactly these two
b2c mrt project update --project my-storefront --site RefArch --site OtherSite --mrt-backend scapi
```

### Delete Project

Over SCAPI, deletion returns `202` and completes asynchronously.

By default the storefront **and** every downstream resource (MRT environments/deployments, AM/SLAS client, eCDN routing) are torn down. Pass a `--no-delete-*` flag to preserve a downstream resource — the storefront record itself is always removed. Preserved resources are orphaned and must be cleaned up manually if no longer needed.

Granular opt-outs are **SCAPI-only**. On the legacy backend the flags are ignored and a warning is emitted (legacy MRT only supports full teardown).

```bash
b2c mrt project delete my-storefront
b2c mrt project delete --project my-storefront
b2c mrt project delete -p my-storefront --force  # skip confirmation
b2c mrt project delete my-storefront --mrt-backend scapi --force

# Preserve MRT envs/deployments; delete everything else
b2c mrt project delete my-storefront --mrt-backend scapi --no-delete-mrt-env

# Preserve AM/SLAS and eCDN; delete only the storefront + MRT env
b2c mrt project delete my-storefront --mrt-backend scapi \
  --no-delete-am-slas-clients --no-delete-ecdn-routing
```

| Flag                            | Default | When `--no-...` is passed                      |
| ------------------------------- | ------- | ---------------------------------------------- |
| `--[no-]delete-mrt-env`         | `true`  | MRT environments and deployments are preserved |
| `--[no-]delete-am-slas-clients` | `true`  | AM and SLAS clients are preserved              |
| `--[no-]delete-ecdn-routing`    | `true`  | eCDN routing is preserved                      |

## Member Management

> `member` commands are legacy-only; they do not support `--mrt-backend scapi`.

Members can have one of three roles: `admin`, `developer`, or `viewer`.

### List Members

```bash
b2c mrt project member list --project my-storefront
b2c mrt project member list -p my-storefront --json
```

### Add Member

```bash
b2c mrt project member add user@example.com --project my-storefront --role admin
b2c mrt project member add user@example.com -p my-storefront --role developer
b2c mrt project member add user@example.com -p my-storefront --role viewer
```

### Get Member Details

```bash
b2c mrt project member get user@example.com --project my-storefront
```

### Update Member Role

```bash
b2c mrt project member update user@example.com --project my-storefront --role viewer
```

### Remove Member

```bash
b2c mrt project member remove user@example.com --project my-storefront
b2c mrt project member remove user@example.com -p my-storefront --force
```

## Deployment Notifications

Configure email notifications for deployment events (start, success, failure).

### List Notifications

```bash
b2c mrt project notification list --project my-storefront
b2c mrt project notification list -p my-storefront --json
```

### Create Notification

```bash
# Notify on deployment failures only
b2c mrt project notification create -p my-storefront \
  --target staging --target production \
  --recipient ops@example.com \
  --on-failed

# Notify on all deployment events
b2c mrt project notification create -p my-storefront \
  --target production \
  --recipient team@example.com \
  --on-start --on-success --on-failed

# Multiple recipients
b2c mrt project notification create -p my-storefront \
  --target production \
  --recipient dev@example.com --recipient ops@example.com \
  --on-failed
```

**Flags:**
| Flag | Description |
|------|-------------|
| `--target`, `-t` | Target environment (can specify multiple). Aliases: `--environment`, `-e`. |
| `--recipient`, `-r` | Email recipient (can specify multiple) |
| `--on-start` | Notify when deployment starts |
| `--on-success` | Notify when deployment succeeds |
| `--on-failed` | Notify when deployment fails |

### Get Notification Details

```bash
b2c mrt project notification get abc-123 --project my-storefront
b2c mrt project notification get abc-123 -p my-storefront --json
```

### Update Notification

```bash
# Change notification events
b2c mrt project notification update abc-123 -p my-storefront --on-start --no-on-failed

# Update recipients
b2c mrt project notification update abc-123 -p my-storefront --recipient new-team@example.com
```

### Delete Notification

```bash
b2c mrt project notification delete abc-123 --project my-storefront
b2c mrt project notification delete abc-123 -p my-storefront --force
```

## Manage Access

### Get Manage Access State

Shows where the storefront is managed (`ui`: `mrt` = Runtime Admin, `b2c` = Business Manager), whether the SCAPI MRT Admin API is available (`scapi`), and whether direct MRT API access is allowed (`legacy-mrt-api`), plus each environment's connected B2C instance.

```bash
b2c mrt project manage-access get -p my-storefront
b2c mrt project manage-access get -p my-storefront --json
```

### Set Manage Access State

Changes `ui` (`mrt` or `b2c`), `scapi` (`true`/`false`), and/or `legacy-mrt-api` (`true`/`false`). Before prompting, it shows the environments/instances affected and a before -> after diff with a warning per flag; passed flags that already match are shown as `(unchanged)` and not sent. Changed flags are applied together in one request after confirmation. Turning `legacy-mrt-api` off can make some `b2c` CLI commands stop working for the storefront; it can be undone later with `manage-access set`, or in Runtime Admin or Business Manager (both can change these access settings regardless of `ui`). A change that would leave both `scapi` and `legacy-mrt-api` `false` (no write path) is rejected before prompting, even with `--yes`; keep at least one `true`. Requires the project admin role on the MRT project to change any of the three values, however they are passed (flags, `--body`, or `--file`); other callers get `Permission denied … Only project admins may set …` after confirming (MRT names the first field it checks). The API also rejects `scapi`/`legacy-mrt-api` on non-B2C projects, and `ui b2c` unless the project is B2C and every environment is connected to a B2C instance. The update is all-or-nothing: an API rejection (4xx) means nothing was applied, and the error says so. On a server error (5xx) the outcome is unknown; run `manage-access get` to check the state before retrying.

```bash
b2c mrt project manage-access set -p my-storefront --ui b2c --scapi true --legacy-mrt-api false
b2c mrt project manage-access set -p my-storefront --legacy-mrt-api true

# Same values as a JSON body or a JSON file (any subset of ui/scapi/legacy-mrt-api, at least one).
# Use exactly one of: the flags above, --body, or --file (-f).
b2c mrt project manage-access set -p my-storefront --body '{"ui":"b2c","scapi":true,"legacy-mrt-api":false}'
b2c mrt project manage-access set -p my-storefront --file manage-access.json

# Non-interactive (CI, scripts, agents): --yes skips the prompt; the plan and warnings still print (omitted with --json)
b2c mrt project manage-access set -p my-storefront --scapi true          # preview: prints the plan, changes nothing
b2c mrt project manage-access set -p my-storefront --scapi true --yes    # apply, after the user approves the plan
b2c mrt project manage-access set -p my-storefront --scapi true --yes --json
```

**Agents: get approval before passing `--yes`.** These changes can block API access or make Runtime Admin read-only immediately. Run the command without `--yes` and without `--json` first; with no interactive terminal it prints the plan (environments, before -> after, `[!]` warnings) and exits without changing anything. Show the user that plan, and re-run the same command with `--yes` only after they approve that exact plan. Do not preview with `--json`: it hides the plan.

Without `--yes`, the command fails (after printing the plan) when it cannot prompt, for example when output is piped, and `--json` requires `--yes` whenever something would change. The `--json` result includes `applied`, the resulting `ui`/`scapi`/`legacy-mrt-api` values, and `changes` (`key`, `from`, `to`, `changed`).
