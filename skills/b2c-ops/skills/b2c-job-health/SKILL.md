---
name: b2c-job-health
description: Review B2C Commerce scheduled jobs during routine operations or investigate failed jobs, missing runs, stale imports, and green executions with incomplete results. Check logs and business data before proposing a rerun.
---

# Job health

Outcome: identify which scheduled work completed its business purpose, what is
late/failed/partial, and whether intervention or a developer handoff is needed.

## Scope and impact

Resolve instance/site and a fixed UTC interval with `config_inspect` (CLI:
`b2c setup inspect`). Obtain the expected jobs, schedule/timezone, and intended
updates from the user or available configuration. No matching execution is
"missing" only when a run was actually expected.
Record the business deadline, affected data/sites, and owner. For material impact,
use the team's incident severity/update process; a routine review need not declare
an incident. Do not invent impact from a red status alone.

## Access and tools

Any source below can be refused for this client or user, fallbacks included.
Check each when you first use it. If one is refused, record the gap and use
another. When no source for a check answers, report that the check could not be
made and name the access it needs; don't assume the result
([access checks](skill://b2c-ops/b2c-production-triage/references/signal-joins.md#check-what-is-available-first)).

| Evidence                     | Preferred MCP path                                                                                                     | CLI fallback                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Execution history and steps  | `builtin/job-execution-review` / `builtin/job-execution-inspect` in code mode                                          | `b2c job search`; check `--help` for filters                   |
| A run's log entries          | `logs_search` `advanced: 'thread:"<jobId>"'` from the run's start to a minute after its end, when the Logs API answers | `b2c logs search --lcql 'thread:"JOB_ID"' --from ... --to ...` |
| Known execution log          | `webdav_get` with the returned `logFilePath`                                                                           | `b2c job log JOB_ID EXECUTION_ID`                              |
| Expected product/data change | Discover the relevant Admin operation and select affected fields                                                       | Relevant CLI/data workflow if supported                        |
| Code-version clues           | `builtin/code-version-inspect` in code mode                                                                            | `b2c code list`; modification time is not activation history   |

Read `skill://mcp/b2c-mcp-scapi/SKILL.md` before code mode. Use its search/discovery
contract; project/instance context belongs on tool calls. Authentication is
managed. Do not export tokens or use ambient fetch inside code mode.

## Checks and decisions

1. Describe/run `builtin/job-execution-review` for a small page in the interval. For routine review, include
   successful and unfinished runs, not only failures. Compare against the expected
   schedule; inspect relevant steps/duration and time zone before calling a run late.
2. For failure-only review, reuse `builtin/failed-job-triage`: inspect with
   `codemode.describe`, then `codemode.run` with fixed `from`, `to`, and `limit`
   (maximum 3). Continue using its returned offset/window only as needed. Keep
   errors and partial results. The snippet returns selected execution fields,
   not `stepExecutions`; use `builtin/job-execution-inspect` if steps matter.
   A POST search can be blocked by Safety Mode;
   explain the denied read operation rather than weakening policy.
3. When the Logs API answers, search the run's entries first:
   `thread:"<jobId>"` over the run's `start_time` to a minute after its
   `end_time`, with `level` to find the first error. It returns a `total` and
   works after the log file has rotated
   ([signal joins](skill://b2c-ops/b2c-production-triage/references/signal-joins.md#job-runs-and-logs)).
   Otherwise, or for the file exactly as written, read the selected
   execution's `logFilePath` with `webdav_get`; it accepts
   `/Sites/LOGS/...` paths. Inspect size via `webdav_list`; read a bounded range
   and continue via byte `nextOffset` only as needed, or use `tail: true` for the
   end. Download with `webdav_get_to_file` for local analysis. Use recent-log
   tools for filtering and watches, not an exact raw-file read. [Job-log details](references/job-logs.md).
4. Identify the first relevant fault, processed/skipped records, and which steps
   actually ran. Job transitions can continue after errors; do not assume every
   later step was skipped. Green status can also hide skipped or incomplete work.
5. Verify a small sample of the expected data and one healthy comparison. Correlate
   changes without claiming causation from matching timestamps alone.

## Mitigation and recovery

Before an authorized rerun, check for an active execution, partial writes,
idempotency, duplicate exports/messages, and rollback limits. Inspect uncertain
outcomes before retrying; never replay a whole code-mode program after writes.
Verify business data as well as terminal job status after intervention.

To start a rerun (for example a search-index rebuild) from MCP, use code mode
`createJobExecution`; system jobs need their own body, not `parameters`:
`skill://mcp/b2c-mcp-scapi/references/jobs.md#start-a-job`. CLI:
`b2c job run ID --wait --body '{"site_scope":["Site"]}'` (see `b2c-cli:b2c-job`).

## Escalation and handoff

Summarize job/execution/step IDs, impact/window, status, affected inputs, log
evidence, observed data, unknowns, and next owner/action. Use the administrator
for custom schedule/access issues, developer for custom-step defects, and
Salesforce Support for suspected platform/system-job problems. Native skill:
`b2c-production-triage`; MCP [case template](skill://b2c-ops/b2c-production-triage/references/escalation.md).
No source access is required; case submission needs authorization.

CLI-specific detail when needed: native `b2c-job`, MCP
`skill://b2c-cli/b2c-job/SKILL.md`, or the
[Jobs reference](https://salesforcecommercecloud.github.io/b2c-developer-tooling/cli/jobs.md) (`b2c docs read cli-jobs`).
