---
description: Commands for retrieving and monitoring log files on B2C Commerce instances.
---

# Logs Commands

Commands for retrieving and monitoring log files on B2C Commerce instances. For a walkthrough of searching logs across the CLI, VS Code, and AI assistants, see the [Logs guide](/guide/logs). These commands provide convenient access to instance logs without needing to manually navigate WebDAV.

## Authentication

Logs commands need only your instance hostname. The first time, your browser opens so you can sign in with your Account Manager account. You can also use an access key or API client; see [WebDAV Authentication](/cli/webdav#authentication).

---

## Logs API

::: tip B2C COMMERCE 27.1
The Logs API is releasing in B2C Commerce 27.1. Until then, set `SFCC_LOGS_API=1` to use it.
:::

The Logs API searches an instance's application logs on the server, up to 15 days back. With `SFCC_LOGS_API=1`, `logs get` and `logs tail` read from it when the instance has an API client, a short code, and a tenant ID, and read log files over WebDAV otherwise. The `logs search`, `logs entry`, and `logs stack-trace` commands use only the Logs API.

**Requirements:**

- A short code (`--short-code`, `SFCC_SHORTCODE`, or `short-code` in `dw.json`) and tenant ID (`--tenant-id`, `SFCC_TENANT_ID`, or `tenant-id` in `dw.json`)
- An API client (client credentials or JWT) with the `sfcc.logs` scope. Browser sign-in is not supported.

**Choosing the source.** `--source` on `logs get` and `logs tail` selects where entries come from:

| Value            | Behavior                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto` (default) | The Logs API when the instance can use it; log files over WebDAV when it can't, or when the API returns an authorization or availability error |
| `api`            | The Logs API only                                                                                                                              |
| `webdav`         | Log files over WebDAV only                                                                                                                     |

**Differences from log files:**

- `--filter` prefixes are translated to severities and logger categories: `error` reads system errors, `customerror` reads script logger errors, `custom-` reads all script loggers, and `jobs` reads job logs. The API has no files, so named logger files (`custom-<name>`) and file-only logs like `security` are skipped with a warning. Filter by logger category instead: `--category custom.payments`.
- `--level` and `--search` are applied on the server, and `--search` matches whole words.
- Entries don't name the app server that wrote them.

**Logs API filters.** `logs get`, `logs tail`, and `logs search` accept these server-side filters. Each one switches to the Logs API; with them, the default `--filter` is ignored and every category is searched.

| Flag                 | Description                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--category`         | Logger category to include (repeatable). Categories match hierarchically: `custom` also matches `custom.payments`                                                                      |
| `--exclude-category` | Logger category to exclude (repeatable)                                                                                                                                                |
| `--thread`           | Thread name (repeatable)                                                                                                                                                               |
| `--request-id`       | Request ID (repeatable)                                                                                                                                                                |
| `--session-id`       | Session ID (repeatable)                                                                                                                                                                |
| `--activity-id`      | Activity ID (repeatable)                                                                                                                                                               |
| `--external-id`      | External ID (repeatable)                                                                                                                                                               |
| `--query`            | LogCenter query (LCQL), for example `'text:"timeout" AND NOT category:custom*'` (`logs get` and `logs tail`; `logs search` uses `--lcql`). See [LogCenter queries](#logcenter-queries) |
| `--source`           | `auto`, `api`, or `webdav` (`logs get` and `logs tail` only)                                                                                                                           |

#### LogCenter queries

`logs search --lcql` and the `--query` flag of `logs get` and `logs tail` take a LogCenter Query Language (LCQL) query, the same syntax as the LogCenter search box, with these limits:

- Fields: `text` (the message), `stackTrace`, `stackTraceUUID`, `category`, `thread`, `activityID`, `requestID`, `sessionID`, and `externalID`. Field names are not case-sensitive. Other fields are rejected. Use `--level` for severity.
- Operators: `AND`, `OR`, `NOT` (uppercase; lowercase `and`, `or`, and `not` are searched as words), `-`, parentheses, phrases (`text:("payment failed")`), trailing wildcards (`category:custom*`, at most 2 per clause), fuzzy matches (`~1`, `~2`), regular expressions up to 64 characters, and ranges.
- At most 32 clauses and 1,024 characters. Leading wildcards are not allowed.

A term without a field matches the message, like `text:`.

---

## b2c logs get

Get recent log entries from a B2C Commerce instance. This command is designed for one-shot log retrieval with filtering options, suitable for both human use and programmatic/agent access.

### Usage

```bash
b2c logs get
```

### Flags

| Flag                            | Description                                                                                                                                                                                                                                                              | Default                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `--filter`, `-f`                | Log prefixes to read (can specify multiple). Replaces the default rather than adding to it. Matches the start of the file name or of its category. Use a path like `internal/server` to fetch logs from a subdirectory. See [Custom logger files](#custom-logger-files). | `error`, `customerror` |
| `--count`, `-n`                 | Maximum number of entries to retrieve                                                                                                                                                                                                                                    | `20`                   |
| `--since`                       | Only show entries after this time (e.g., "5m", "1h", "2d", or ISO 8601)                                                                                                                                                                                                  | -                      |
| `--level`                       | Filter by log level (can specify multiple): ERROR, WARN, INFO, DEBUG, FATAL, TRACE                                                                                                                                                                                       | -                      |
| `--search`, `-g`                | Filter entries containing this text (case-insensitive)                                                                                                                                                                                                                   | -                      |
| `--cartridge-path`              | Override cartridge path for path normalization                                                                                                                                                                                                                           | Auto-discovered        |
| `--no-normalize`                | Disable automatic path normalization                                                                                                                                                                                                                                     | `false`                |
| `--no-color`                    | Disable colored output                                                                                                                                                                                                                                                   | `false`                |
| `--json`                        | Output as JSON                                                                                                                                                                                                                                                           | `false`                |
| `--source` and Logs API filters | See [Logs API](#logs-api)                                                                                                                                                                                                                                                | -                      |

### Examples

```bash
# Get recent logs (default: error and customerror, last 20 entries)
b2c logs get

# Get more entries
b2c logs get --count 50

# Get logs from specific types
b2c logs get --filter error --filter debug --filter warn

# Get entries from every custom logger file (custom-*.log)
b2c logs get --filter custom-

# Get logs from a subdirectory (e.g. internal/) using a path-like filter
b2c logs get --filter internal/server

# Filter by time - last 5 minutes
b2c logs get --since 5m

# Filter by time - last 2 hours
b2c logs get --since 2h

# Filter by time - specific timestamp
b2c logs get --since "2026-01-25T10:00:00"

# Filter by log level
b2c logs get --level ERROR --level FATAL

# Search for specific text
b2c logs get --search "OrderMgr"

# Combined filters with JSON output
b2c logs get --since 1h --level ERROR --search "PaymentProcessor" --json
```

### Output

Human-readable output displays entries with colored log levels:

```
ERROR [2026-01-25 10:30:45.123 GMT] [customerror-blade0-1-appserver-20260125.log]
Error in OrderMgr.placeOrder at /app_storefront/cartridge/scripts/checkout.js:42

WARN [2026-01-25 10:29:12.456 GMT] [error-blade0-1-appserver-20260125.log]
Slow query detected in product search
```

JSON output (`--json`) returns:

```json
{
  "count": 2,
  "entries": [
    {
      "file": "customerror-blade0-1-appserver-20260125.log",
      "level": "ERROR",
      "timestamp": "2026-01-25 10:30:45.123 GMT",
      "message": "Error in OrderMgr.placeOrder at ./cartridges/app_storefront/cartridge/scripts/checkout.js:42",
      "raw": "[2026-01-25 10:30:45.123 GMT] ERROR ... (full raw line)"
    }
  ],
  "source": "webdav"
}
```

`source` is `webdav` or `api`. Entries from the [Logs API](#logs-api) carry more fields, and the result lists any `unmappedPrefixes` that were skipped.

### Path Normalization

By default, file paths in log messages are converted from server paths to local paths for IDE click-to-open functionality. The command auto-discovers your local cartridge directory structure.

Use `--no-normalize` to disable this feature, or `--cartridge-path` to specify a custom cartridge location.

---

## b2c logs list

List log files available on a B2C Commerce instance.

[![B2C CLI filtering custom error logs and showing their sizes and modification times.](/terminal/log-files.png)](/terminal/log-files.png)

### Usage

```bash
b2c logs list
```

### Flags

| Flag               | Description                                                                                                                                                           | Default  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `--filter`, `-f`   | Filter by log prefix (can specify multiple). Matches the start of the file name or of its category. Use a path like `internal/server` to list logs in a subdirectory. | All logs |
| `--sort`           | Sort field: `name`, `date`, `size`                                                                                                                                    | `date`   |
| `--order`, `-o`    | Sort order: `asc`, `desc`                                                                                                                                             | `desc`   |
| `--columns`, `-c`  | Columns to display (comma-separated). Available: name, prefix, size, modified                                                                                         | -        |
| `--extended`, `-x` | Show all columns including extended fields                                                                                                                            | `false`  |
| `--json`           | Output as JSON                                                                                                                                                        | `false`  |

### Examples

```bash
# List all log files
b2c logs list

# List only error logs
b2c logs list --filter error --filter customerror

# List logs in the internal/ subdirectory (path-like filter)
b2c logs list --filter internal/server

# Sort by size
b2c logs list --sort size --order desc

# JSON output
b2c logs list --json
```

### Output

```
Name                                          Type         Size      Modified
────────────────────────────────────────────────────────────────────────────────
error-blade0-1-appserver-20260125.log        error        245.2 KB  1/25/2026, 10:30 AM
customerror-blade0-1-appserver-20260125.log  customerror  128.5 KB  1/25/2026, 10:28 AM
debug-blade0-1-appserver-20260125.log        debug        1.2 MB    1/25/2026, 10:25 AM
```

---

## b2c logs tail

Tail log files in real-time. This is an interactive command that continuously monitors logs until stopped with Ctrl+C.

### Usage

```bash
b2c logs tail
```

### Flags

| Flag                            | Description                                                                                                                                                                                                          | Default                |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `--filter`, `-f`                | Log prefixes to tail (can specify multiple). Replaces the default rather than adding to it. Matches the start of the file name or of its category. Use a path like `internal/server` to tail logs in a subdirectory. | `error`, `customerror` |
| `--interval`                    | Polling interval in milliseconds                                                                                                                                                                                     | `3000`                 |
| `--last`, `-l`                  | Show last N entries per file on startup (0 to skip)                                                                                                                                                                  | `1`                    |
| `--level`                       | Filter by log level (can specify multiple): ERROR, WARN, INFO, DEBUG, FATAL, TRACE                                                                                                                                   | -                      |
| `--search`, `-g`                | Filter entries containing this text (case-insensitive)                                                                                                                                                               | -                      |
| `--cartridge-path`              | Override cartridge path for path normalization                                                                                                                                                                       | Auto-discovered        |
| `--no-normalize`                | Disable automatic path normalization                                                                                                                                                                                 | `false`                |
| `--no-color`                    | Disable colored output                                                                                                                                                                                               | `false`                |
| `--json`                        | Output as NDJSON (newline-delimited JSON)                                                                                                                                                                            | `false`                |
| `--source` and Logs API filters | See [Logs API](#logs-api)                                                                                                                                                                                            | -                      |

### Examples

```bash
# Tail error and customerror logs (default)
b2c logs tail

# Tail specific log types
b2c logs tail --filter debug --filter error --filter warn

# Tail a log in the internal/ subdirectory (path-like filter)
b2c logs tail --filter internal/server

# Faster polling (1 second)
b2c logs tail --interval 1000

# Start without showing historical entries
b2c logs tail --last 0

# Show last 5 entries per file on startup
b2c logs tail --last 5

# Tail only ERROR and FATAL entries
b2c logs tail --level ERROR --level FATAL

# Tail with text search
b2c logs tail --search "PaymentProcessor"

# Combined filtering
b2c logs tail --filter customerror --level ERROR --search "OrderMgr"

# NDJSON output for streaming parsers
b2c logs tail --json
```

### Notes

- This is an **interactive command** that runs until interrupted with Ctrl+C
- The command discovers and monitors all matching log files, including newly created files during rotation
- JSON mode outputs NDJSON (one JSON object per line) suitable for streaming parsers
- For non-interactive log retrieval, use `b2c logs get` instead
- With the [Logs API](#logs-api), the tail polls the API search (default every 5 seconds, minimum 2) and `--last` shows the last N entries overall instead of per file. Entries reach the API a few seconds after they are written.

---

## b2c logs search

::: tip B2C COMMERCE 27.1
Requires `SFCC_LOGS_API=1`. See [Logs API](#logs-api).
:::

Search log entries with the Logs API by keyword, severity, category, request, session, and time range, up to 15 days back. Results are newest first.

### Usage

```bash
b2c logs search [QUERY...] [--lcql] [--level <level>...] [--from <time>] [--to <time>] [--window <duration>] [--cursor <cursor>]
```

### Arguments

| Argument | Description                                                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `QUERY`  | Words to find in the message or stack trace; all must match, in any order. With `--lcql`, a [LogCenter query](#logcenter-queries) |

### Flags

| Flag            | Description                                                                                                             | Default              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `--lcql`        | Read `QUERY` as a [LogCenter query](#logcenter-queries) instead of words                                                | `false`              |
| `--level`       | Severity to include (repeatable): TRACE, DEBUG, INFO, WARN, ERROR, FATAL                                                | -                    |
| `--from`        | Start of the range: relative (`2h`, `3d`) or ISO 8601                                                                   | 1 hour before `--to` |
| `--to`          | End of the range: relative or ISO 8601                                                                                  | now                  |
| `--window`      | Range duration (`30m`, `2d`). With `--from` or `--to`, derives the other bound; alone, the last `<window>`              | -                    |
| `--count`, `-n` | Maximum entries to return (the page size with `--cursor`)                                                               | `50`                 |
| `--cursor`      | Continue from the `nextCursor` of a previous run to get the next, older page. Replaces `--from`, `--to`, and `--window` | -                    |
| `--details`     | Show category, thread, request, session, activity, and stack trace IDs for each entry                                   | `false`              |

Also accepts the [Logs API filters](#logs-api) except `--query`, `--cartridge-path`, `--no-normalize`, `--no-color`, and `--json`.

### Examples

```bash
# Entries mentioning both words, in the last hour
b2c logs search payment declined

# Errors and fatals from the last 3 days
b2c logs search --level error --level fatal --from 3d

# One logger category over the last 2 hours
b2c logs search --category custom.payments --window 2h

# Everything logged for one request, with correlation IDs
b2c logs search --request-id abc123 --details

# LogCenter query
b2c logs search --lcql 'text:"timeout" AND NOT category:custom*'

# Cross-field OR over the last 3 days
b2c logs search --lcql 'stackTrace:NullPointerException OR text:("payment failed")' --from 3d

# A fixed range as JSON
b2c logs search --from "2026-01-25T10:00:00" --to "2026-01-25T11:00:00" --json

# The next, older page of a search: same query, plus the cursor it printed
b2c logs search --level error --from 1d --cursor <nextCursor>
```

### Paging

Results are newest first. When more entries match than `--count`, the command prints a `--cursor` value for the next page; repeat the same query with it to read the next, older entries, until no cursor is printed. The cursor keeps the original time range, so leave out `--from`, `--to`, and `--window`. A cursor only works with the query it came from.

```bash
# Read every error of the last day, 500 at a time
cursor=""
while :; do
  page=$(b2c logs search --level error --from 1d --count 500 --json ${cursor:+--cursor "$cursor"})
  echo "$page" | jq -c '.entries[]'
  cursor=$(echo "$page" | jq -r '.nextCursor // empty')
  [ -n "$cursor" ] || break
done
```

### Output

JSON output includes `entries`, `count`, `total` (all matching entries; a lower bound when `totalIsApproximate` is true), `truncated` (more entries matched than were returned), `nextCursor` (pass to `--cursor` for the next page; absent on the last page), and `cappedWindows`. With `--cursor`, `total` counts only the days that page started, so the totals of all pages add up. Paging reads through any number of matches; `cappedWindows` lists periods with more than 10,000 matches within one second, which cannot be read completely.

Entries from the Logs API have the same fields as log file entries (`timestamp`, `level`, `file`, `message`, `raw`) plus `category`, `thread`, `requestId`, `sessionId`, `activityId`, `externalId`, `stackTrace`, `stackTraceId`, `logEntryId`, and `source: "api"`. For Logs API entries, `file` is the logger category.

---

## b2c logs entry

::: tip B2C COMMERCE 27.1
Requires `SFCC_LOGS_API=1`. See [Logs API](#logs-api).
:::

Get one log entry with all its fields by the `logEntryId` from an earlier `logs search`, `logs get`, or `logs tail` JSON result. The ID can be used for as long as the entry is kept (15 days).

```bash
b2c logs entry <logEntryId> [--json]
```

LogCenter links can't be looked up through the Logs API. Copy the activity or request ID from the LogCenter entry and use `b2c logs search --activity-id <id>` or `--request-id <id>`.

---

## b2c logs stack-trace

::: tip B2C COMMERCE 27.1
Requires `SFCC_LOGS_API=1`. See [Logs API](#logs-api).
:::

List every log entry that reported the same stack trace, to see how often and where an error occurs. Takes the `stackTraceId` of an entry.

```bash
b2c logs stack-trace <stackTraceId> [--from <time>] [--to <time>] [--window <duration>] [--count <n>] [--cursor <cursor>] [--details] [--json]
```

```bash
# Occurrences over the last 7 days
b2c logs stack-trace fd34c40039060b4b889f182138043a48 --from 7d --count 200

# The next page
b2c logs stack-trace fd34c40039060b4b889f182138043a48 --count 200 --cursor <nextCursor>
```

Pages like [`logs search`](#paging): when more entries match, `--cursor` with the printed `nextCursor` reads the next, older page.

---

## Log File Types

B2C Commerce instances generate various log files:

### Custom Logs (Script-Generated)

| Type          | Generated By     | Default State  |
| ------------- | ---------------- | -------------- |
| `customdebug` | `Logger.debug()` | Disabled       |
| `custominfo`  | `Logger.info()`  | Disabled       |
| `customwarn`  | `Logger.warn()`  | Always enabled |
| `customerror` | `Logger.error()` | Always enabled |
| `customfatal` | `log.fatal()`    | Always enabled |

### Custom Logger Files

Scripts that log through a named logger, such as `Logger.getLogger('PaymentProcessor', 'payment')`, write to their own `custom-<name>-<host>-appserver-<date>.log` file. That file is separate from `customerror`, and `logs get` and `logs tail` don't read it by default. When `logs get` finds no entries, it lists the `custom-*` logs that exist on the instance.

A file's category is the text before the host name. For custom logger files it ends at the second dash, so `custom-MyIntegration-CustomApi-<host>-…log` has the category `custom-MyIntegration`. `--filter` matches the start of either the category or the file name:

```bash
# Every custom logger file
b2c logs get --filter custom-

# One logger, including names that contain a dash
b2c logs get --filter custom-PaymentProcessor
b2c logs get --filter custom-MyIntegration-CustomApi
```

### System Logs

| Type          | Description                                   |
| ------------- | --------------------------------------------- |
| `error`       | System errors in scripts, templates, platform |
| `warn`        | Lock status, slot warnings, servlet warnings  |
| `info`        | System information                            |
| `debug`       | Debug information (when enabled)              |
| `fatal`       | Critical system failures                      |
| `api`         | API problems and violations                   |
| `deprecation` | Usage of deprecated APIs                      |
| `jobs`        | Job status information                        |
| `quota`       | Quota warnings and limit violations           |

---

## Downloading Full Log Files

To download the complete log file for deeper investigation, use `b2c webdav get` with the filename from the log entry (shown in brackets in human output, or the `file` field in JSON output):

```bash
b2c webdav get error-odspod-0-appserver-20260126.log --root=logs -o -
```

See [WebDAV Commands](/cli/webdav#reading-log-files) for more details on log file access.

---

## See Also

- [WebDAV Commands](/cli/webdav) - Direct file access for downloading full log files
- [Configuration](/guide/configuration) - Setting up instance credentials
