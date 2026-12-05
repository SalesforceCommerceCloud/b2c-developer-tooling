---
description: Search, tail, and trace B2C Commerce application logs from the CLI, VS Code, and AI assistants with the Logs API.
---

# Logs

Find out why a storefront page, SCAPI call, or job failed without downloading log files. The Logs API searches an instance's application logs on the server, up to 15 days back, by words, severity, logger category, or the request and session that wrote them. You can use it from the CLI, the VS Code extension, and AI assistants through the MCP server.

::: tip B2C COMMERCE 27.1
The Logs API is releasing in B2C Commerce 27.1. Until then, turn it on with `SFCC_LOGS_API=1` in the CLI and the **B2C DX > Logs: Use Logs API** setting in VS Code.
:::

Without the Logs API, `b2c logs get`, `b2c logs tail`, log tailing in VS Code, and the MCP log tools read the instance log files over WebDAV instead.

## Set up access

| Requirement | How to provide                                                                           |
| ----------- | ---------------------------------------------------------------------------------------- |
| Short code  | `--short-code`, `SFCC_SHORTCODE`, or `short-code` in `dw.json`                           |
| Tenant ID   | `--tenant-id`, `SFCC_TENANT_ID`, or `tenant-id` in `dw.json` (for example `zzxy_prd`)    |
| API client  | Client credentials or JWT, with the `sfcc.logs` OAuth scope and a filter for your tenant |

Browser sign-in is not supported for the Logs API. For creating an API client and adding scopes, see the [Authentication guide](/guide/authentication). Run `b2c setup inspect` to check what's configured.

## Where you can use it

| Surface       | What it does                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| CLI           | `b2c logs search`, `logs entry`, and `logs stack-trace`; `logs get` and `logs tail` read from the Logs API when it's configured           |
| VS Code       | The Logs Explorer for searching and charting logs, saved searches, links from log entries to your code, and **Search Logs for This Line** |
| AI assistants | MCP tools to search logs, read an entry, and count an error, plus a skill that shows the assistant how to write log queries               |

### CLI

Search the last hour, newest first:

```bash
b2c logs search TypeError --level error
```

Search further back with `--from` (a relative time such as `3d`, or an ISO 8601 date) and `--window` for the length of the range:

```bash
b2c logs search --level error --level fatal --from 3d
b2c logs search --level error --from 3d --to 2d
```

Add `--details` to show each entry's category, thread, and request, session, and stack trace IDs. Add `--json` for scripts. When more entries match than were shown, the command prints a `--cursor` value that continues with the next, older page.

`b2c logs get` and `b2c logs tail` take the same filters, so you can tail just the entries you care about:

```bash
b2c logs tail --level error --category custom
```

See the [Logs commands reference](/cli/logs#logs-api) for every flag.

### VS Code

Turn on **B2C DX > Logs: Use Logs API** (`b2c-dx.logs.useLogsApi`), then run **Open Logs Explorer** from the Command Palette.

- **Search and filter.** Enter words, pick severities and a time range, and add or exclude filters such as a category or request ID. Turn on **LCQL** to write a LogCenter query; fields, operators, and known categories and threads are suggested as you type.
- **Chart.** The chart above the results shows entries over time by severity. Click a bar to zoom in on that interval.
- **Entries.** Select an entry to see every field, filter on or exclude any of them, find other entries with the same stack trace, or open the entry in an editor.
- **Jump to your code.** Cartridge paths in an entry, such as `app_custom/cartridge/controllers/Cart.js:93`, open that line of the file in your workspace. **Peek frames** shows each stack frame from your workspace in a peek view so you can step through them. Paths to cartridges that aren't in your workspace are underlined with dots.
- **Saved searches.** The bookmark menu next to **Search** saves the current search and runs saved and recent searches again. A saved search keeps its relative period, such as the last 24 hours, so it always runs over the latest logs. Save to **Shared** to write it to `.vscode/settings.json` for your team. **Run Saved Log Search** runs one from the Command Palette.
- **Other instances.** When more than one instance is configured, the **Instance** menu runs the same search on another instance, for example production after reproducing on a sandbox.
- **Search from your code.** In a cartridge script, right-click and choose **Search Logs for This Line** to find errors that cite the line under the cursor. Right-click a file in the Explorer and choose **Search Logs for This File** for the whole file.

Log tailing (**Start Tailing Logs**) also links cartridge paths to your workspace files.

A shared search in `.vscode/settings.json`:

```json
{
  "b2c-dx.logs.savedSearches": [
    {
      "name": "Script errors",
      "levels": ["ERROR", "FATAL"],
      "filters": [{"field": "category", "value": "custom"}],
      "window": "24h"
    }
  ]
}
```

See [VS Code configuration](/vscode-extension/configuration#logs) for the settings.

### AI assistants

With the [MCP server](/mcp/), an assistant can search logs, read the full entry, and count how often an error occurs with the `logs_search`, `logs_get_entry`, and `logs_stack_trace` tools. `logs_get_recent` and `logs_watch` use the Logs API when it's configured. The `b2c-mcp-logs` skill shows the assistant how to write queries and follow a failed request. See [Logs API tools](/mcp/toolsets#logs-api).

<ExamplePrompt>

> Find the errors on my sandbox from the last day that aren't from our custom loggers, group them by message, and show me where the most common one comes from in our cartridges.

</ExamplePrompt>

<ExamplePrompt>

> A shopper got an error on checkout around 10:15 UTC. Find the failing request in the logs and explain what went wrong.

</ExamplePrompt>

## Write a search

A search has words to find, severities, filters, and a time range. All of them must match.

- **Words** match whole words in the message and stack trace, and all must appear: `payment declined` finds entries with both words.
- **Severities** are `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, and `FATAL`. Pick more than one to include each.
- **Category** is the logger that wrote the entry. Categories match the logger and everything under it: `custom` matches `custom.payments` and `custom.hooks`. Script loggers (`Logger.getLogger('payments')`) write under `custom`.
- **Request, session, activity, and external IDs** tie together everything one request, shopper session, or job run logged.
- **Time range** goes back up to 15 days. Without one, the last hour is searched.

### Examples

Errors and fatal errors from the last day:

```bash
b2c logs search --level error --level fatal --window 1d
```

Errors, without your own script loggers:

```bash
b2c logs search --level error --exclude-category custom --window 1d
```

Only your script loggers, at warning and above:

```bash
b2c logs search --category custom --level warn --level error --window 1d
```

One logger:

```bash
b2c logs search --category custom.payments --window 2h
```

Entries with a word in the message or stack trace:

```bash
b2c logs search TypeError --level error --window 1d
```

### LogCenter queries

For phrases, OR, NOT, and prefixes, write a LogCenter query (LCQL), the same syntax as the LogCenter search box. Use `--lcql` with `logs search`, `--query` with `logs get` and `logs tail`, and the **LCQL** switch in the Logs Explorer.

| Field                                                | Matches                                         |
| ---------------------------------------------------- | ----------------------------------------------- |
| `text`                                               | The message                                     |
| `stackTrace`                                         | The stack trace                                 |
| `category`                                           | The logger category                             |
| `thread`                                             | The thread, which names the site and controller |
| `requestID`, `sessionID`, `activityID`, `externalID` | Correlation IDs                                 |
| `stackTraceUUID`                                     | Entries with the same stack trace               |

- Quote phrases: `text:"Cannot call method"`.
- Combine with uppercase `AND`, `OR`, and `NOT`, and group with parentheses. Lowercase `and`, `or`, and `not` are searched as words.
- End a value with `*` to match a prefix: `category:job*`. A value can't start with `*`.
- Severity is not a query field. Pick severities with `--level` or the severity buttons; they combine with the query.

A phrase in the message:

```bash
b2c logs search --lcql 'text:"Cannot call method"' --window 1d
```

Either of two errors:

```bash
b2c logs search --lcql 'text:"Unknown property" OR text:"Cannot call method"' --level error --window 1d
```

Timeouts, however they're worded:

```bash
b2c logs search --lcql 'text:timeout OR text:"timed out"' --from 7d
```

Errors that mention a file of yours, in the message or the stack trace:

```bash
b2c logs search --lcql 'stackTrace:"app_custom/cartridge/controllers/Cart.js" OR text:"app_custom/cartridge/controllers/Cart.js"' --level error --window 1d
```

An exception class in stack traces:

```bash
b2c logs search --lcql 'stackTrace:NullPointerException' --level error --from 3d
```

Script loggers other than one noisy logger:

```bash
b2c logs search --lcql 'category:custom* AND NOT category:custom.hooks' --level error --window 1d
```

Job errors:

```bash
b2c logs search --lcql 'category:job*' --level error --window 1d
```

Errors from storefront requests:

```bash
b2c logs search --lcql 'thread:PipelineCallServlet*' --level error --window 1d
```

Errors that don't mention a known, harmless message:

```bash
b2c logs search --lcql 'NOT text:deprecated' --level error --window 6h
```

## Follow a failed request

1. Find the error. Search by a word from the error message, or by severity around the time it happened, with `--details` to show the IDs:

   ```bash
   b2c logs search --level error --from 2026-12-01T10:00:00Z --window 30m --details
   ```

2. See everything that request logged, in order, by its request ID:

   ```bash
   b2c logs search --request-id <requestId> --window 1d
   ```

   To see what the shopper did before and after it, search by the session ID instead: `--session-id <sessionId>`.

3. Read the whole entry, with its full message and stack trace, by its `logEntryId` (shown with `--json`):

   ```bash
   b2c logs entry <logEntryId>
   ```

4. See how often the same error happened, and when, by its stack trace ID:

   ```bash
   b2c logs stack-trace <stackTraceId> --from 7d
   ```

In VS Code, select the entry in the Logs Explorer and filter on its request or session ID, or choose to find entries with the same stack trace.

## Related

- [Logs commands](/cli/logs) - every flag of the `b2c logs` commands
- [Operations](/guide/operations) - investigate incidents with an assistant
- [Metrics](/guide/metrics) - response times and error rates
