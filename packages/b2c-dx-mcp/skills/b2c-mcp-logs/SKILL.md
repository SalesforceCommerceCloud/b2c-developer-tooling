---
name: b2c-mcp-logs
description: Instance logs. Pick logs_search, logs_get_recent, or logs_watch; write keyword and LCQL queries; trace one failed request.
---

# Instance logs

Use these tools for application logs of a B2C instance (storefront, SCAPI,
jobs, custom loggers). For Managed Runtime (PWA Kit, Storefront Next) use
`mrt_logs_watch`. For response times and error rates use `metrics_get`.

The Logs API is releasing in **B2C Commerce 27.1**. It searches up to 15 days of
entries on the server. Without it, the file tools read the instance log files
over WebDAV.

## Choose a tool

| Task                                                                                | Tool                                                   |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Recent errors, quick look                                                           | `logs_get_recent`                                      |
| Search by words, severity, category, or correlation ID; anything older than an hour | `logs_search`                                          |
| One entry with every field and the full message                                     | `logs_get_entry`                                       |
| How often and where one exception occurs                                            | `logs_stack_trace`                                     |
| Catch entries an action is about to write                                           | `logs_watch` before the action, then `logs_watch_poll` |
| Which log files exist (files only)                                                  | `logs_list_files`                                      |

`logs_get_recent` and `logs_watch` take `source`: `auto` (the default) reads
the Logs API when the instance is configured for it and log files otherwise,
and reports `source` plus the reason when it fell back (`fallbackReason`;
`fallback_reason` on `logs_watch`). `api` fails
instead of falling back. `webdav` always reads files. The API-only filters
(`category`, `excludeCategory`, `thread`, `requestId`, `sessionId`,
`activityId`, `externalId`, `advanced`) always use the Logs API.

`logs_search`, `logs_get_entry`, and `logs_stack_trace` use only the Logs API.

## Write a query

- `keywords`: whole words, all must match, in the message and stack trace.
  `"timeout checkout"` finds entries with both words.
- `level`: `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, `FATAL`, any case.
- Filters: values within one field are OR; different fields are AND.
  `category` matches hierarchically: `custom` matches `custom.payments`.
- `advanced`: a LogCenter query (LCQL), combined with the other filters.
  Fields: `text`, `stackTrace`, `stackTraceUUID`, `category`, `thread`,
  `activityID`, `requestID`, `sessionID`, `externalID`. Field names are
  corrected to the case the API needs. Operators are uppercase `AND`, `OR`,
  `NOT`; lowercase `and`, `or`, and `not` are searched as words. Quote phrases
  and use `*` for prefixes.

Log file prefixes become filters on the Logs API: `error` (and the other
severities) means system entries at that severity, `customerror` means script
logger entries at that severity, `custom-` means all script loggers, and
`jobs` and `sysevent` map to their categories. Named custom files
(`custom-payments`) have no equivalent and come back in `unmappedPrefixes`;
filter by the logger category instead (`category: ["custom.payments"]`).

### Examples

Errors from the last day, without script loggers:

```json
{"level": ["ERROR", "FATAL"], "excludeCategory": ["custom"], "window": "1d"}
```

A phrase in one logger category over the last week:

```json
{"advanced": "text:\"connection timed out\" AND category:custom.payments*", "from": "7d"}
```

Everything one request logged:

```json
{"requestId": ["<requestId from an entry>"], "from": "2026-12-01T10:00:00Z", "window": "2h"}
```

Errors whose message does not mention a known noisy word:

```json
{"level": ["ERROR"], "advanced": "NOT text:deprecated", "window": "6h"}
```

## Follow a failure

1. `logs_search` for the error: words from the message, `level: ["ERROR"]`,
   and a window around when it happened.
2. Take the entry's `requestId` (or `sessionId`, `activityId`) and search again
   with only that filter and no level, to see everything around the failure in
   order.
3. `logs_get_entry` with the entry's `ref` for the full message and stack
   trace. Only truncated entries (`truncatedChars`) carry one; the others are
   already complete.
4. `logs_stack_trace` with the entry's `stackTraceId` to see how often the same
   exception occurs and in which requests.
5. Isolated or systemic? Read the entry's `thread`: a controller
   (`PipelineCallServlet|...|Product-Show|...`), an SCAPI family
   (`.../_scapi/checkout/...`), or a job (`CustomJobThread|...|<jobId>`). If
   the Metrics API is available, call `metrics_get` for that category over 30
   minutes either side, with `summarize: true`, and compare its errors and
   latency at that minute with the window. `controller` has no route filter;
   pick the series by `tags.controller`. If `metrics_get` fails (not enrolled,
   403, 404), note it and compare the `total` for that thread (below) with an
   equal earlier window instead.

## Search by route, API family, or job

Entries have no controller or API field; the `thread` carries them. With the
Logs API, query it in `advanced`. `thread` is tokenized, so quote the name as a
phrase, and don't start with `*` (a 400):

| Logs of                     | `advanced`                                              |
| --------------------------- | ------------------------------------------------------- |
| One SFRA controller         | `thread:"Product-Show" AND thread:PipelineCallServlet*` |
| One SCAPI API family        | `thread:"_scapi/checkout"`                              |
| All SCAPI requests          | `thread:ShopAPIServlet*`                                |
| One job, over a run's times | `thread:"ErpOrderExport"`                               |

Without the Logs API, and with WebDAV access to the logs, `logs_get_recent` with the route, the path
(`/_scapi/checkout/`) or the job ID as `search` matches the raw line, which
includes the thread; it returns a sample, not a `total`.

Metrics, where available, count every request; logs hold only what was logged,
so the two counts won't match, and no entries does not mean no requests. The ops runbooks'
[signal joins](skill://b2c-ops/b2c-production-triage/references/signal-joins.md)
reference covers joining metrics, logs and job runs.

A `ref` (such as `e12`) lasts for the MCP server session. `logs_get_entry` also
takes a `logEntryId`, such as one from `b2c logs search --json`. LogCenter links
cannot be looked up; search by the activity or request ID shown on the entry
instead.

## Limits and result fields

- Retention is 15 days. An older `from` is moved forward and `hint` says so.
- Time: `from` and `to` take relative (`"2h"`, `"3d"`) or ISO 8601 times;
  `window` alone means the last `<window>`. The default is the last hour.
- `count` defaults to 20 (max 1000), newest first. `truncated: true` means more
  entries matched. `total` is the match count; `totalIsApproximate` means it is
  a lower bound. To count something, prefer `total`, a narrower query or
  `logs_stack_trace` over reading many entries.
- Pages: when more entries match, `logs_search` and `logs_stack_trace` return
  `nextCursor`. Repeat the same call with `cursor: nextCursor` (and without
  `from`, `to`, `window`) for the next, older page; the cursor keeps the range.
  A cursor's `total` counts only what that page started, so page totals add up.
  Narrowing the query is usually better than reading many pages.
- `cappedWindows` lists periods with more than 10,000 matches in one second,
  which cannot be read completely; narrow the query.
- Messages include the stack trace and are cut at `maxMessageLength`
  (default 2000); `truncatedChars` is the remainder. When a result would be
  too large to read, long messages are shortened further and `messageLimit`
  says to what; if it is still too large, the result holds fewer entries than
  `count` and `hint` says so (page with `nextCursor`). `maxMessageLength: 0`
  removes the cap but not this fitting; `logs_get_entry` returns the full
  message.
- `logs_list_files` returns the newest 50 files (`limit`) and a summary of every
  prefix, with its file count and last change.

## Access

The Logs API needs a SCAPI short code, a tenant ID, and an API client
(client credentials or JWT) with the OAuth scope `sfcc.logs`. Browser sign-in
is not supported. Check what is configured with `config_inspect`;
[MCP configuration](skill://mcp/b2c-mcp-config/SKILL.md) explains where values
come from.

Without such a client, or before the instance has the Logs API, read log files
instead: `logs_get_recent` and `logs_watch` (with `source: "auto"`) and
`logs_list_files` work with WebDAV access (Basic auth, an API client, or browser
sign-in). `logs_search`, `logs_get_entry`, and `logs_stack_trace` return an
error that says so.

A 401 or 403, or a token request refused for `sfcc.logs`, usually means the
client lacks the scope or the tenant; a 404 can mean the instance does not have
the API yet. With `source: "auto"`, the file tools fall back to log files on
these errors. An empty result is not proof
that nothing was logged: check the window, filters, and the fallback reason.
