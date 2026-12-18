# Signal joins: metrics, logs and jobs

Shared reference for the b2c-ops runbooks: how to move between a Metrics API
series, the log entries behind it, and the job runs around it, and what each
source can and cannot prove. Read the [metrics signals catalog](metrics-signals.md)
for what each metric means; this page is about joining them.

Metrics say where and when (a route, an API family, a host, a minute). Logs say
what happened in one request or run. Job executions say what was running. None
of them names the other's keys, so the join is by time window plus the log
`thread`.

## Check what is available first

Don't assume any source answers, including the fallbacks. Each depends on
configuration, scopes and permissions that this client or user may not have.
Check a source when you first need it, and record a refusal as an access gap,
not as "no errors" or "no runs":

- **Metrics API**: a closed beta. It needs the organization enrolled, an API
  client with `sfcc.metrics` and the tenant, and the category enabled (a 404 is
  one category, not all).
- **Logs API**: releases in B2C Commerce 27.1 and needs `sfcc.logs`.
- **Log files**: need WebDAV access to the logs folder, which a client or
  Business Manager user may not have. Compared with the Logs API:
  - No LCQL `thread` queries and no server-side `total`.
  - A `search` on `logs_get_recent` (CLI `b2c logs get --search`) matches the
    raw line, which includes the thread, so a route, API family path or job ID
    still finds entries. The result is a sample, not a count.
- **Job executions**: need job read access (the `sfcc.jobs` scope, or OCAPI job
  execution search) and, for code mode, Safety Mode allowing the search.
- **CIP**: needs its own access and is delayed.

Use whichever sources answer; the sections below say what each join needs.
When none of the sources for a question answers, stop that line of inquiry.
Report that it can't be answered with the current access, and name the access
that would answer it. Don't infer the missing evidence.

## Metric series to logs

Log entries have no controller, API family or host field. The link is the
`thread` name, which embeds the route or job:

| Source          | Thread looks like                                                                 |
| --------------- | --------------------------------------------------------------------------------- |
| SFRA controller | `PipelineCallServlet\|<id>\|<site>\|<Controller-Action>\|PipelineCall\|<session>` |
| SCAPI request   | `ShopAPIServlet\|<id>\|<site>\|/_scapi/<family>/<api>/v1/...\|<METHOD>\|...`      |
| Job run         | `CustomJobThread\|<id>\|<jobId>` or `SystemJobThread\|<id>\|<jobId>`              |

When the Logs API answers, use these LCQL queries in `logs_search` `advanced`
(CLI `b2c logs search --lcql`) over the same UTC window as the metric. Without
it, search log files for the route (`Product-Show`), the path
(`/_scapi/checkout/`) or the job ID as words over the same window:

| Metric series                                    | Logs query                                                        |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `controller` series for `Product-Show`           | `thread:"Product-Show" AND thread:PipelineCallServlet*`           |
| `scapi` series for family `checkout`             | `thread:"_scapi/checkout"`                                        |
| All SCAPI requests                               | `thread:ShopAPIServlet*`                                          |
| A job's run (`job_id`, `start_time`..`end_time`) | `thread:"<jobId>"` from the run's start to a minute after its end |
| Error metrics (`totalErrors`, `errors5xx`)       | the same query with `level: ["ERROR", "FATAL"]`                   |

`thread` is tokenized in the Logs API:

- Quote the route or family as a phrase. A leading wildcard (`thread:*Show`) is
  rejected with a 400.
- A regular expression matches one token, so a pattern that spans `|` finds
  nothing.
- `PipelineCallServlet*` is a prefix on the first token. It keeps a controller
  name from also matching job or SCAPI threads that contain the same words.

OCAPI threads are expected to contain `/dw/shop/` or `/dw/data/`, but this join
was not verified because the test tenants had no OCAPI traffic. Confirm it with
one known request before relying on it. The `third-party`, `ecdn`, `sales` and
`mrt` series have no thread join; see the integration notes below.

## Log entry to metrics

From one failure, ask whether it is isolated or systemic before reading more
entries:

1. Read the entry's `thread` and map it back with the table above: a controller,
   an SCAPI family, or a job.
2. If the Metrics API is available, call `metrics_get` for that category over
   30 minutes either side of the entry, with `summarize: true`:
   - For a controller, use `controller`. There is no controller filter, so pick
     the series by `tags.controller`.
   - For an SCAPI family, use `scapi` with `apiFamily`.
   - For anything else, use `overall`.
3. Compare the error and latency series at the entry's minute with the window's
   median, and with volume:
   - A spike that lines up says systemic. Go to the [performance runbook](skill://b2c-ops/b2c-performance-triage/SKILL.md).
   - Flat series with one entry says an isolated request or input. Follow the
     request in logs.

   If metrics are unavailable, say so and judge spread from logs instead:
   compare the thread query's `total` with an equal window the day before, or,
   with log files only, how many sampled entries share the thread. With no log
   access either, report the single entry as all the evidence there is.

4. Get how often it happens from `logs_stack_trace` (same exception) or the
   query's `total` (Logs API), not from metric counts. Log file reads give
   samples only.

## Job runs and logs

When the Logs API answers, a job run's entries are a search, not a file read:
use `thread:"<jobId>"` from the run's `start_time` to a minute after its
`end_time`:

- The search returns a server-side `total`.
- It works for runs whose log file has rotated or been deleted.
- It works across both custom and system job threads.

Without the Logs API, or when you need the job log file exactly as written, use
the execution's `logFilePath` with `webdav_get`, if WebDAV access to the logs is
granted. Job executions need their own access. Without it, the run times come
only from whoever scheduled the job.

Overlap matters both ways:

- A long or failed run inside a metric change is a lead: workload, `sessions`
  without `requests`, or third-party calls from a feed.
- A metric change with no job, code activation or traffic change nearby points
  at a dependency or the platform.
- Without metrics, a run's start and end still bound when to look in logs, and
  its exit status and duration are evidence on their own.

## What each source can prove

- **Metrics, when available, are aggregates over all requests**, logged or not. They count every
  call; they don't show which customer, order or request.
- **Logs hold only what code or the platform chose to log.** No entries does not
  mean no requests, and an `INFO` entry may not exist for a healthy call.
- **The counts won't match.** A metric `totalCalls` and a log `total` for the
  same thread and window measure different things. A log `total` is exact only
  for that query, and `totalIsApproximate` makes it a lower bound.
- **Job executions show what ran and its exit status**, not whether the business
  data is right. Check the data too (see [job health](skill://b2c-ops/b2c-job-health/SKILL.md)).
- **Matching timestamps are a lead, not a cause.** Report the join (series,
  query, run ID, window) so another person can repeat it.

## Integrations

`third-party` series name the outbound host. Log entries usually don't:

- On the test tenants, the host name matched no log entries.
- `category:service*` returned none.

Find the integration's logs another way:

- Read the `category` of one of its error entries, or the custom logger
  category its code uses (`Logger.getLogger('<category>')`). With the Logs API,
  filter with `category`, which matches hierarchically. With log files, read
  that logger's `custom-<name>` files.
- Search for the service ID from the service definition as words.
- Service framework communication logs exist only when logging is enabled for
  that service.
