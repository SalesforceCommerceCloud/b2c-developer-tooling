---
name: b2c-production-triage
description: Investigate B2C Commerce incidents using B2C MCP logs, SCAPI code-mode job/data reads, and CLI fallbacks. Route error spikes, stale data, or checkout failures to focused runbooks and produce a team or Support handoff.
---

# Production triage

Connect the toolkit's logs, job executions, business data, and configuration
into an evidence-backed assessment and next action. Investigation does not
authorize remediation. Use the symptom routes below rather than collecting
every available signal.

## Scope and impact

- Resolve the task's project/instance with `config_inspect`; CLI: `b2c setup inspect`.
  Preserve the resolved target across calls. Ask for missing site, time window,
  timezone, symptom, or expected behavior; never invent IDs or silently switch tenants.
- Start with the reported interval; if unspecified, propose the last two hours
  and label that assumption. Use fixed UTC boundaries for comparisons and paging.
- Record current impact (sites, checkout availability, order/data integrity,
  workaround) and the incident owner. Apply the team's severity policy; do not
  invent a priority or support SLA. Escalate active material impact early without
  waiting for root cause; agree who communicates and the next update time.
- Size the impact, not only the error. When asked how widespread a failure is,
  which other pages or APIs are affected, or how much traffic it hits, call
  `metrics_get` (`controller` for SFRA routes, `scapi` for headless API
  families) over the window with `summarize: true` before concluding from logs:
  it counts every request, so it shows which routes fail and their share of
  calls, while a log search shows only what was logged and has no denominator.
  Try it rather than listing it as not checked; if it is refused, record the
  access gap and say the share of traffic is unknown. Then search each failing
  route's logs by `thread` ([signal joins](references/signal-joins.md)).

## Access and tools

- Don't assume access to any source, including fallbacks. The Metrics API, the
  Logs API, log files over WebDAV, job executions, data APIs and CIP each need
  their own scopes or permissions. Check a source when you first need it, and
  record a refusal as an access gap, not as "no errors". When nothing available
  can answer a question, stop that line: report what couldn't be checked and
  the access that would answer it, then continue with the rest. See
  [signal joins](references/signal-joins.md#check-what-is-available-first).
- Establish access: MCP, terminal/CLI, logs, data, source. Operator work does not
  require a cartridge checkout. Credentials/setup issues: MCP `mcp/b2c-mcp-config`
  section `setup-and-access`; native `b2c-config`/`b2c-auth`, or the
  [authentication guide](https://salesforcecommercecloud.github.io/b2c-developer-tooling/guide/authentication.md) (`b2c docs read guide-authentication`).

Metrics are a closed beta; when unavailable (not enrolled, 403/404) record an access gap and continue. The Logs API releases in B2C Commerce 27.1 (scope `sfcc.logs`; CLI needs `SFCC_LOGS_API=1`): when it answers, prefer `logs_search` for server-side search by request, session, or activity ID and for ranges up to 15 days; `logs_stack_trace` counts occurrences of one error. Start with these; use the log file tools (`logs_list_files`, file prefixes) only when the Logs API is unavailable or you need one named file. Queries and the failure-follow workflow: `skill://mcp/b2c-mcp-logs/SKILL.md`. Prefer dedicated MCP tools; discover available names once. Read
`skill://mcp/b2c-mcp-scapi/SKILL.md` before using `scapi_search`/`scapi_execute`, as those
tools require. Read only the matching runbook/reference, not every linked skill.
For any `metrics_get` question, read the matching runbook below before the first
call: the series have traps (sparse latency, placeholders, missing dimensions)
that the runbooks and signals catalog explain.
Native assistants use the installed skill name; MCP can read these URIs or use
`skills_read` with `collection: "b2c-ops"` and a task query.

| Symptom                                                             | Toolkit path                                                                                                                                                                                                                                                                                       | Decision / detail                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Error spike in application logs                                     | `logs_search` with `level`, the reported window and words from the error; then the entry's `requestId` without a level, and `logs_stack_trace` for how often. Without the Logs API: `logs_list_files` -> returned `prefix` -> `logs_get_recent` with `count: 20`, `since`, and a relevant `search` | The Logs API searches server-side and returns a `total`; it can't say which other routes fail or what share of traffic, so size that with `metrics_get` (see Scope and impact). Log file defaults cover error/customerror, not every `custom-*` integration log. External service failures: use integration triage below. CLI: `b2c logs search` / `b2c logs get`. |
| Failed job or stale data                                            | Code mode `codemode.describe("builtin/failed-job-triage")`, then run with fixed `from`/`to` -> execution IDs and `logFilePath` -> log tools                                                                                                                                                        | [Job health](skill://b2c-ops/b2c-job-health/SKILL.md) covers continuation, step details, exact WebDAV logs, and green-but-incomplete runs.                                                                                                                                                                                                                         |
| Checkout failures or orders down                                    | Custom logs -> determine whether failures produce order records -> relevant data/traffic evidence                                                                                                                                                                                                  | [Checkout triage](skill://b2c-ops/b2c-checkout-triage/SKILL.md) distinguishes checkout symptoms from failed-order records.                                                                                                                                                                                                                                         |
| Find/count FAILED orders or investigate affected products           | `metrics_get` `sales` `orders` (`orderStatus: failed`) for counts and onset -> code mode `builtin/order-status-sample` for order numbers -> logs and selected Admin product reads                                                                                                                  | [Failed-order triage](skill://b2c-ops/b2c-order-failure-triage/SKILL.md) owns counts, sampling and the Admin Orders list's status-filter limits.                                                                                                                                                                                                                   |
| Bot, scraper or abusive traffic; edge 403/429 spikes                | Zone protections and available edge traffic evidence via code mode `cdn/zones/v1`                                                                                                                                                                                                                  | [Edge traffic triage](skill://b2c-ops/b2c-edge-traffic-triage/SKILL.md) classifies sources, checks owners, and finds protection gaps before any rule change.                                                                                                                                                                                                       |
| Calls to external services failing, slow or stopped                 | Read [integration triage](skill://b2c-ops/b2c-integration-triage/SKILL.md) before any call; it drives `metrics_get` `third-party` by host, then service logs                                                                                                                                       | Separates provider slowness, stopped calls and non-transport failures, and lists what metrics cannot show.                                                                                                                                                                                                                                                         |
| Slow pages/APIs, rising 4xx/5xx, cache, hook or integration latency | Read [performance triage](skill://b2c-ops/b2c-performance-triage/SKILL.md) before any call; it drives `metrics_get` (closed beta) by category with short windows, then logs                                                                                                                        | Localizes the layer (stack, family, controller, hook, cache, host) and points to the metrics signals catalog.                                                                                                                                                                                                                                                      |
| Suspected code change                                               | Code mode `builtin/code-version-inspect`: active/rollback versions and activation/modification timestamps                                                                                                                                                                                          | Current metadata is not a complete activation history. Corroborate with release records.                                                                                                                                                                                                                                                                           |
| Runtime-only defect                                                 | [MCP debugger](skill://mcp/b2c-mcp-debugger/SKILL.md) on an authorized reproduction target                                                                                                                                                                                                         | Operator handoff is valid without source access. Do not halt production requests for routine triage.                                                                                                                                                                                                                                                               |

## Checks and decisions

1. Carry the returned configuration `resolution` into the evidence record.
   `config_inspect` stays masked; do not read `dw.json` or request tokens merely
   to make managed MCP calls. Pass the same project/instance context to CLI fallbacks.
2. Join signals using execution IDs, log timestamps, and affected record IDs.
   Metrics and logs share no key: when both are available, join a metric
   series to its logs through the log `thread` (controller, SCAPI family, job
   ID) over the same window, and a log entry back to its metrics the same way.
   Either API may be unavailable; record that gap and use the fallbacks in
   [signal joins](references/signal-joins.md), which also covers what each
   source can and cannot prove.
   For exact job logs, pass the returned `logFilePath` to `webdav_get`; use byte
   continuation, `tail: true`, or download locally with `webdav_get_to_file`.
   Recent-log tools remain preferred for filtered samples/watches. A bounded result is not full-interval coverage.
3. Reuse code-mode snippet totals/window/`nextOffset`; do not return entire
   schemas or records. The failed-job snippet omits step details and healthy
   runs: use `builtin/job-execution-inspect` / `builtin/job-execution-review` selectively. Compare expected business data
   with a healthy input before calling a green job healthy.
4. Preserve failed stages: HTTP `ok`/`status` and diagnostics, or thrown
   auth/transport/safety errors. In the CLI, an error from the fallback backend
   may hide an earlier SCAPI rejection; `--api-backend scapi` shows it. POST searches can
   be blocked by Safety Mode despite being reads. Do not infer missing scopes
   from every 403 or treat unavailable counts as zero.

## Mitigation and recovery

Recommend the smallest supported mitigation, its blast radius and rollback limit.
The authorized owner decides; inspecting an incident is not permission to change
it. Restore service when justified without waiting for a full causal explanation.
After intervention, recheck business behavior and comparable signals over an
agreed observation interval. Report recovered, partial, pending, or unknown;
record follow-up prevention separately from immediate recovery.

## Escalation and handoff

Report: target/site; UTC window; observed impact and denominator; evidence
locations (execution IDs, log path/timestamps, minimal excerpts); suspected
component/input/change; alternative explanations; access gaps; next owner/action.
Exclude tokens, payment details, and unnecessary customer data.

Route custom-code evidence to the developer/implementation partner, grant or
schedule issues to the administrator, provider failures to the integration owner,
and suspected platform failures to Salesforce Support. Read
[escalation and case template](references/escalation.md) when preparing a handoff.
Do not submit a case/message without authorization or claim a confirmed cause
when evidence establishes only a lead.
