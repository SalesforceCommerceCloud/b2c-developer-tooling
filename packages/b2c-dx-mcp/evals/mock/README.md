# Eval mock backend

An in-process stand-in for Account Manager, SCAPI (including the Metrics and Logs APIs) and the instance's WebDAV files (log files and deployed cartridges), so `tier1` eval cases can exercise instance tools, including writes and incident triage, without credentials or a live instance.

`launch.mjs` starts the server with `node --import evals/mock/preload.mjs` when a case sets `EVAL_MCP_MOCK`. The preload replaces `globalThis.fetch`, which the SDK uses for Account Manager, SCAPI and WebDAV requests. Requests to any other host fail like an unreachable network, so an unmodeled path shows up as an error instead of reaching the internet. OCAPI is not mocked: tools use SCAPI, and OCAPI requests to the instance host return `404` and log `[eval mock] ... (OCAPI is not mocked)` to stderr. A case that needs OCAPI points to a tool or runbook to move to SCAPI.

## How a request is answered

1. **Account Manager token** (`/dwsso/oauth2/access_token`). Returns an unsigned JWT whose `scope` claim holds the requested scopes plus the defaults Account Manager always adds. If any requested scope is in the scenario's `deniedScopes`, the whole request fails with `400 invalid_scope` listing every requested scope, as Account Manager does.
2. **SCAPI routing**. The URL is matched against the bundled SCAPI contracts (`findScapiOperation`), so the mock accepts exactly the paths and methods the server knows about.
3. **Contract checks**, in order: organization ID, bearer token, token scopes against the operation's `security` entries, and query parameters the contract doesn't declare.
4. **Handler** for the operation ID: catalog and site operations in `scapi-handlers.mjs`, working on a per-process copy of the scenario seed, Metrics and Logs operations in `observability.mjs`, and code versions (`dx/scripts/v1`) in `code.mjs`. Operations without a handler return `501` and log `[eval mock] <operationId> ... is not modeled` to stderr. When a case hits one, record the real response and add a handler.

WebDAV requests on the instance host are answered from a read-only file tree (`webdav.mjs`: `PROPFIND`, `GET`, ranged `GET`, the HTML `404` page): `Sites/Logs` holds log files built from the same entries the Logs API returns, and `Sites/Cartridges` holds each code version's cartridges and the server's `.version` file. Methods that change files return `405` and log that they are not modeled.

Set `EVAL_MOCK_LOG=<file>` to append one JSON line per request.

## Observability model

Metrics, Logs API entries and WebDAV log files come from one time-based model, so `metrics_get`, `logs_search` and `logs_get_recent` agree with each other. "Now" is frozen when the server starts, and every value is a deterministic hash of the series and timestamp, so repeated calls in a run return the same data.

- **Metrics**: `metrics` holds each category's recorded definitions and series. A series with a `profile` replays a daily, per-UTC-hour profile built from a recorded day at the recorded step and coverage, so gaps and zero-filled series behave as on the tenant. A series without one returns `data: []`, as recorded for categories with no traffic. Windows over one day fail with the recorded `400`.
- **SCAPI metrics**: the recorded tenants had no headless traffic, so `scapiTraffic` generates the `scapi` category from a small model (families, shares, latency, cache hit share) in the shapes the metrics signals reference documents: per-family series, an `aggregation=overall` rollup, `statusClass` and `cacheStatus` series, and `apiFamily` drill-down by filter value (`products`, not the `product` label). The response to an unknown filter value (empty placeholders) is extrapolated.
- **Incidents**: `metricIncidents` and `scapiIncidents` change values from an offset before now (`"start": "5h"`), optionally ramping in. They set, scale or add to a series selected by metric and tags.
- **Logs**: `logTemplates` describe entries (file prefix, severity, category, thread, message, rate per hour, optional start and stack trace), modeled on recorded entries with customer data, IPs and IDs replaced by generated values. The Logs API searches them (severity, keywords, category filters, paging, newest first) and returns single entries and stack traces by ID; WebDAV serves them as per-server, per-day files in the recorded line formats.

## Fidelity

Response shapes and error bodies are copied from recordings of a real B2C Commerce sandbox running the Market Street demo site. Handler comments say when a behaviour was extrapolated instead of recorded (for example the organization-mismatch `403`). When you add behaviour, record it first.

## Identity

Every scenario uses the placeholder instance in `identity.mjs` (`mock-instance.example.com`, short code `mockcode`, organization `f_ecom_zzmk_prd`). The matching project is `fixtures/mock-instance/dw.json`.

## Scenarios

`scenarios/<name>.json`:

| Field          | Meaning                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `description`  | What the scenario models.                                                                                                                        |
| `extends`      | Another scenario to start from; fields here override it.                                                                                         |
| `deniedScopes` | Scopes Account Manager refuses for this API client.                                                                                              |
| `seed`         | `sites`, `catalogs`, `categories` (by catalog, then ID), `products`, and optionally `rules` (dynamic category rules, by catalog, then category). |
| `codeVersions` | Code versions in the server's order, each with an optional `dir` under `mock/` holding its cartridges (see `code.mjs`).                          |

`marketstreet-catalog` has the Market Street sites, catalogs, categories and the products the catalog cases touch, and two code versions: the active `version1` deploys `code/marketstreet` (an `app_custom` that differs from the `mock-instance` fixture's copy, and `app_marketstreet`), and `version2` is the empty rollback version. `marketstreet-catalog-no-write` is the same data with `sfcc.catalogs.rw` denied.

`marketstreet-observability` adds a production tenant's metrics and logs with ordinary traffic and background errors. Two incidents extend it:

- `marketstreet-tax-timeouts`: the external tax provider has been timing out for about five hours.
- `marketstreet-cache-drop`: the product APIs' cache hit share fell about two hours ago, and their latency rose.

The observability fields are described at the top of `observability.mjs` and `scapi-metrics.mjs`.

## Recording and rebuilding a scenario

Recordings contain instance data. Keep them outside the repository (for example under `/tmp`) and commit only the built scenario.

```bash
# 1. Record real responses through scapi_execute (the server runs READ_ONLY)
node evals/mock/record.mjs /tmp/rec/catalog.jsonl evals/mock/scenarios/marketstreet-catalog.record.mjs \
  --project-directory ~/path/to/project --instance my-sandbox

# 2. Build the scenario seed from one or more recordings
node evals/mock/build-scenario.mjs evals/mock/scenarios/marketstreet-catalog.json /tmp/rec/*.jsonl
```

A recording step can also call any tool, which records exactly the requests that tool sends. For observability, record 24-hour `metrics_get` calls for each category and build the metric catalog from them, naming the placeholder for each recorded third-party host in order:

```bash
# steps like {name: 'third-party', tool: 'metrics_get', arguments: {category: 'third-party', window: '24h'}}
node evals/mock/record.mjs /tmp/rec/observability.jsonl /tmp/rec/observability.mjs --toolsets ALL --instance my-production
node evals/mock/build-observability.mjs evals/mock/scenarios/marketstreet-observability.json /tmp/rec/observability.jsonl \
  --host api.taxprovider.example.com
```

Log templates are written by hand from recorded entries; don't copy messages with customer data, addresses or IPs.

The recorder drops credentials and secret headers. The builder rewrites the organization ID and instance hostnames to the mock identity, keeps only demo cartridges and default locales, and drops fields the cases don't use (image groups, sorting rules) to keep the file small. `test/evals-mock.test.ts` fails if a committed scenario contains an instance hostname or another organization ID, and checks the recorded behaviours above.
