---
description: B2C Commerce MCP tool names, capabilities, and required access.
---

# MCP Tools

Use B2C Commerce documentation, deployment, debugging, and API tools from your
assistant. The [plugin installation](./#setup) includes all toolsets;
connected capabilities use your existing [B2C configuration](../guide/configuration).

These tables list tool names for reference and for your client's tool controls.
Optional [toolset customization](./configuration#toolset-selection) is covered
at the end of this page.

## Documentation and skills {#documentation}

**Toolsets:** All

**Find answers across Salesforce B2C Commerce references and guides from your assistant.**

Look up Script API behavior, storefront patterns, API setup, standard job steps,
and XML import/export formats. Salesforce Help adds Business Manager guidance
for administrators and merchants: jobs, replication, access, catalogs, pricing,
promotions, search, and content. Ask for an explanation applied to your task and
links to the source documentation.

No B2C Commerce credentials required.

| Tool                  | Capability                                                                   |
| --------------------- | ---------------------------------------------------------------------------- |
| `skills_read`         | Find development, operations, CLI, Storefront Next, and MCP workflow skills. |
| `docs_search`         | Find platform references, guides, Salesforce Help, and tooling docs.         |
| `docs_read`           | Read a documentation article.                                                |
| `docs_list`           | Browse documentation categories and titles.                                  |
| `docs_schema_search`  | Find XML import/export schemas.                                              |
| `docs_schema_read`    | Read an XML schema.                                                          |
| `docs_schema_list`    | List available XML schemas.                                                  |
| `validate_xml_schema` | Check import/export XML files against the schemas.                           |

The included [skill collections](../guide/agent-skills) complement documentation
with development patterns and operational workflows. No separate skills
installation is needed. Skills are also served as MCP resources (`skill://` URIs),
and assistants that support the [MCP Skills extension](https://modelcontextprotocol.io/extensions/skills/overview)
list the server's MCP workflow skills (`b2c-mcp-server`, `b2c-mcp-config`,
`b2c-mcp-scapi`, `b2c-mcp-cip`, `b2c-mcp-logs`, `b2c-mcp-debugger`, `b2c-mcp-site-import`,
`b2c-mcp-claude-artifacts`, and `b2c-setup`) alongside their own skills, fetch any other
skill by URI, and browse the catalog folder by folder from `skill://`.

<ExamplePrompt>

> Check this catalog import XML for errors and tell me which existing product data it would replace.

</ExamplePrompt>

Documentation search is also available through the [B2C CLI](../cli/docs).
See [documentation topic settings](./configuration#documentation-tools-restriction)
to customize coverage.

## SCAPI Development {#scapi}

**Toolsets:** `SCAPI`, `PWAV3`, `STOREFRONTNEXT`

Requires OAuth, the instance short code, and tenant ID.
See [authentication and scopes](../guide/authentication#configuring-scopes).

| Tool                           | Capability                                       | OAuth scope          |
| ------------------------------ | ------------------------------------------------ | -------------------- |
| `scapi_schemas_list`           | Browse and read standard and custom API schemas. | `sfcc.scapi-schemas` |
| `scapi_custom_apis_get_status` | Check custom endpoint registration.              | `sfcc.custom-apis`   |

## SCAPI Code Mode {#scapi-code-mode}

**Toolsets:** `SCAPI`, `PWAV3`, `STOREFRONTNEXT`

**Explore nearly 600 Salesforce Commerce API operations and work with your instance's data.**

Explore products, catalogs, orders, customers, inventory, pricing, and more.
SCAPI code mode lets your assistant work across APIs in a single task: create a
product and assign it to a category, review a campaign's promotions, or investigate
failed jobs. Describe the outcome you want in your own words; you do not need to
write code or choose API calls.

| Tool                  | Capability                                                                |
| --------------------- | ------------------------------------------------------------------------- |
| `scapi_search`        | Find Admin and Shopper API operations by task, and their requirements.    |
| `scapi_execute`       | Read and manage B2C Commerce data through standard and custom Admin APIs. |
| `scapi_snippet_save`  | Save a workflow for reuse across sessions.                                |
| `site_archive_import` | Import site archives, or XML for data SCAPI cannot write (promotions).    |

`site_archive_import` imports site archive XML given as text,
for data with no SCAPI write such as promotion discount rules, or a site archive
directory or `.zip` inside the project, such as a dataset or an earlier export.
It validates every XML file against the bundled schemas, uploads nothing if one
fails, then zips the files and runs the `sfcc-site-archive-import` job. A directory
over the instance's archive size limit is imported in several parts, as with
`b2c job import --split`. Imports merge into existing data. It
requires reading `skill://mcp/b2c-mcp-site-import/SKILL.md` first (`skillRead: true`)
and the same job permissions as `b2c job import`. The tool reports validation,
upload and job status as MCP progress and waits up to 15 minutes; if the job is
still running after that, the call returns an error naming the job execution,
and the import continues on the instance.

The standard API reference works offline without credentials. Ask your assistant to
search your instance's live schemas to include your custom attributes, custom APIs,
and APIs released after your installed version; this uses the Schemas API
(`sfcc.scapi-schemas` scope), and the assistant can then call what it found. Working with your
instance's data requires [OAuth credentials and scopes](../guide/authentication#configuring-scopes)
for the requested operations.

**Review changes before they happen.** With [Safety Mode](../guide/safety), you can
let your assistant inspect data while asking for approval before selected changes.
For example, review a new product before it is created, then approve its category
assignment separately. Your assistant app must support these approval prompts;
otherwise, the change is blocked. Declining stops the task without undoing earlier
changes. [Set up product approvals](../guide/safety.md#scapi-code-mode-example).

Custom attributes and custom Admin APIs are supported. Discovering your instance's
custom definitions requires the `sfcc.scapi-schemas` scope; custom APIs also require
their declared scopes. See [code mode access](./security#scapi-code-mode).

Shopper APIs run as a guest shopper using your SLAS client (`slasClientId`, and
`slasClientSecret` for private clients) and site. A Storefront Next project's `.env`
provides these. The guest session lasts for the MCP server session, so a basket
created in one request is available to later ones.

**Current limits:** Code mode does not yet run registered-shopper-only operations,
trusted-system or trusted-agent on-behalf operations, or upload and download binary files.

<ExamplePrompt>

> Create a test product in my catalog and keep it offline while I finish setting it up.

</ExamplePrompt>

Ready-to-use workflows cover product creation and category assignment, campaign
reviews, job history and step inspection, code-version checks, and site cartridge
path checks. Products created with the built-in workflow
start offline unless you request otherwise.

[![ChatGPT creating an offline test product after checking its ID is unused, then verifying the saved product and its storefront catalog category assignment.](/screenshots/mcp-product-creation.png)](/screenshots/mcp-product-creation.png)

<ExamplePrompt>

> Which jobs failed this week, and what needs attention?

</ExamplePrompt>

<ExamplePrompt>

> Summarize the promotions attached to this campaign, including enabled status
> and schedules.

</ExamplePrompt>

Ask your assistant to save a useful workflow so you can repeat it for other products,
campaigns, or dates. [Saved workflows](./configuration#saved-workflows) remain
available across sessions and use the credentials and safety settings of the
project where you run them.

## Logs {#logs}

Logs may contain sensitive data; see [data handling](./security#protect-credentials-and-data).

### Instance logs

**Toolsets:** `CARTRIDGES`, `DIAGNOSTICS`, `SCAPI`

| Tool              | Capability                                   |
| ----------------- | -------------------------------------------- |
| `logs_list_files` | Browse instance log files by prefix.         |
| `logs_get_recent` | Read and filter recent instance logs.        |
| `logs_watch`      | Start, list, or stop instance log watches.   |
| `logs_watch_poll` | Retrieve entries from an instance log watch. |

Instance logs need only your instance hostname; you'll be asked to sign in the first time.

<ExamplePrompt>

> Watch my sandbox logs while I reproduce this checkout error and help me find the cause.

</ExamplePrompt>

### Logs API {#logs-api}

**Toolsets:** `CARTRIDGES`, `DIAGNOSTICS`, `SCAPI`

Search application logs on the server, up to 15 days back, with the [Logs API](/cli/logs#logs-api). The Logs API is releasing in B2C Commerce 27.1. It needs a short code, tenant ID, and an API client with the OAuth scope `sfcc.logs`; browser sign-in is not supported.

`logs_get_recent` and `logs_watch` read from the Logs API when the instance has an API client, short code, and tenant ID, and read log files otherwise. They accept a `source` input (`auto`, `api`, or `webdav`) and server-side filters (`category`, `excludeCategory`, `thread`, `requestId`, `sessionId`, `activityId`, `externalId`, `advanced`), and report the `source` they used.

The `b2c-mcp-logs` skill (`skill://mcp/b2c-mcp-logs/SKILL.md`) shows assistants which tool to use, how to write keyword and LogCenter (LCQL) queries, and how to trace a failed request.

| Tool               | Capability                                                                        |
| ------------------ | --------------------------------------------------------------------------------- |
| `logs_search`      | Search log entries by keyword, severity, category, request, session, or activity. |
| `logs_get_entry`   | Get the full text of a truncated entry by its `ref`.                              |
| `logs_stack_trace` | List entries that reported the same stack trace.                                  |

`logs_search` and `logs_stack_trace` return a `nextCursor` when more entries match; passing it back as `cursor` reads the next, older page. Results are sized to stay readable in your assistant: messages are cut at 2,000 characters by default and shortened further when a result has many long entries, and a result that still would not fit returns fewer entries with a cursor for the rest.

<ExamplePrompt>

> Find every log entry for request ID abc123 from yesterday and explain what failed.

</ExamplePrompt>

### Managed Runtime logs {#mrt}

**Toolsets:** `DIAGNOSTICS`, `MRT`, `PWAV3`, `STOREFRONTNEXT`

| Tool                  | Capability                                 |
| --------------------- | ------------------------------------------ |
| `mrt_logs_watch`      | Start, list, or stop live MRT log streams. |
| `mrt_logs_watch_poll` | Retrieve entries from an MRT log stream.   |

MRT logs require an API key, project, and environment; historical MRT logs are
not available.

## Debugging {#diagnostics}

**Toolsets:** `CARTRIDGES`, `DIAGNOSTICS`, `SCAPI`

Let your assistant investigate what happens inside a running cartridge. It can
pause at a breakpoint, inspect the call stack and variable values, and step
through controllers, hooks, jobs, and custom API code to explain unexpected behavior.

Requires a Business Manager user
or access key with `WebDAV_Manage_Customization`; OAuth is unsupported.

| Tool                          | Capability                                                   |
| ----------------------------- | ------------------------------------------------------------ |
| `debug_start_session`         | Connect the debugger and map local cartridge sources.        |
| `debug_end_session`           | Disconnect and release the debugger slot.                    |
| `debug_list_sessions`         | Find active sessions, breakpoints, and paused threads.       |
| `debug_set_breakpoints`       | Set or clear breakpoints.                                    |
| `debug_wait_for_stop`         | Wait for execution to pause.                                 |
| `debug_control`               | Continue execution or step into, over, or out of a function. |
| `debug_inspect`               | Inspect stacks, frame variables, and object members.         |
| `debug_evaluate`              | Evaluate JavaScript in a paused frame.                       |
| `debug_capture_at_breakpoint` | Capture debugger state at a selected line.                   |

Breakpoints pause requests; evaluation can change application state. Use a
sandbox and end sessions when finished. See [debugger access](./security#debugger).

<ExamplePrompt>

> This controller returns the wrong price in my sandbox. Help me find out why while I reproduce the issue.

</ExamplePrompt>

[See debugging with an assistant or IDE](../guide/script-debugger).

## Deployment {#cartridges}

### Cartridge deployment

**Toolsets:** `CARTRIDGES`

| Tool               | Capability                                                                            |
| ------------------ | ------------------------------------------------------------------------------------- |
| `cartridge_deploy` | Upload cartridges or selected files to a code version; optionally activate/reload it. |

Uploading cartridges needs only your instance hostname; code goes to the active
code version. Like `b2c code deploy`, it deploys the `cartridges` listed in your
configuration and skips the `exclude-cartridges`, unless your assistant names
cartridges for the call. Activating or reloading a code version needs an API client with the
`sfcc.scripts.rw` scope, plus `short-code` and `tenant-id`.
Check [deployment permissions](./security#deployments) before connecting.

Clients that show MCP progress, such as Claude Code and Codex, show each deploy
phase (archiving, uploading, unzipping) while a cartridge deploy runs.

## Instance files {#webdav}

**Toolsets:** `CARTRIDGES`, `SCAPI`, `DIAGNOSTICS` (browse and download only)

Browse instance directories, read exact job logs, and upload or download files
without installing the CLI separately. Upload text directly or transfer files
from the machine running the MCP server.

| Tool                 | Capability                                                               |
| -------------------- | ------------------------------------------------------------------------ |
| `webdav_list`        | List a directory with file sizes and modification dates.                 |
| `webdav_get`         | Read part of a text file, or its end (`tail`), without writing locally.  |
| `webdav_get_to_file` | Download a whole file, including binary archives, to a new local file.   |
| `webdav_put`         | Upload text or a local file; replace existing files only when requested. |

With only a hostname configured, the first call asks you to
[sign in](../guide/authentication#webdav-access) with your Account Manager account,
and your Business Manager roles decide what you can access. This also applies to logs
and cartridge uploads. Run `b2c auth logout` to sign out. `webdav_get` returns up to 32,000
bytes per call; whole-file downloads have no size limit, and uploads are limited to 64 MiB.
Upload folders must already exist; local downloads require a new filename.
Local files must be inside the project directory.
Selected cartridge uploads support up to 100 files / 64 MiB total.
See [file access](./security#instance-files).

<ExamplePrompt>

> Download the log for this failed import and help me find what went wrong.

</ExamplePrompt>

## Project code and security {#project}

**Toolsets:** `CARTRIDGES`, `STOREFRONTNEXT`

| Tool              | Capability                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project_inspect` | Find controller endpoints, then show what runs for one across the cartridge path; hooks in cartridge path order, Custom APIs, and custom job steps. |
| `security_scan`   | Find security problems in cartridge code and site data, such as POST routes without CSRF checks and OCAPI settings for the demo client ID.          |

Your assistant can answer questions about your storefront code from its source: which cartridge serves an endpoint, which middleware and handlers run for it and in what order, whether an override dropped a security check, why a hook doesn't run, and where a Custom API is implemented. It can also scan the project for security problems specific to B2C Commerce and help fix them. Both tools read the cartridges and site data in your project directory.

Results follow your site's cartridge path. When the `cartridges` value isn't set in your configuration and SCAPI is configured (`shortCode`, `tenantId`, and an API client with a secret), the tools read the path live from the instance: the configured `siteId`, or the site whose path best matches your cartridges. Your assistant can pass `siteId` to read a specific site's path, which also overrides `cartridges`. Without SCAPI, the tools fall back to a site import file in the project (`sites/<site-id>/site.xml`), then a guess. Every result lists the cartridges it used, in order, in `cartridgePath`, and which source the order came from in `cartridgePathSource`. A site's path is read once and reused for 10 minutes.

Only cartridges on the path are used. Cartridges in the project that aren't on it are listed in `cartridgePathSource.notOnPath` and left out of endpoints, hooks, and route rules, because the site doesn't run them; security findings in them are marked `notOnPathCartridge`. Your assistant can pass `allCartridges` to include them after the path cartridges. The same information is available with [`b2c project`](../cli/project) and [`b2c security scan`](../cli/security); see [Code Security](../guide/code-security).

<ExamplePrompt>

> What runs when a shopper posts to Cart-AddProduct on RefArch, and which cartridge does each step come from?

</ExamplePrompt>

<ExamplePrompt>

> Check my cartridges for security issues and fix the high-severity ones.

</ExamplePrompt>

## Object types {#object-types}

**Toolsets:** `CARTRIDGES`, `SCAPI`

| Tool                    | Capability                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `object_types_describe` | List system object types, or an object type's attribute definitions, enum values, and attribute groups. |

Your assistant can check which custom attributes exist (for example `c_color` on
Product), their value types, and their enum values before it writes code that uses
them. Requires an API client with the `sfcc.object-definitions` scope, plus
`short-code` and `tenant-id`. Enum values need `sfcc.object-definitions.rw`
and a safety level that allows the attribute search, which is a POST request. When
the search is blocked, the tool returns the definitions without values and says
why. Custom object types aren't covered. To change
definitions, use [`b2c object-types`](../cli/object-types).

<ExamplePrompt>

> Which custom attributes does Product have for colors, and what values can they take?

</ExamplePrompt>

## Analytics reports {#cip}

**Toolsets:** `CIP`

**Turn B2C Commerce analytics into answers for your site.**

Compare sales and average order value, find searches with no results, review
promotions and payment methods, or identify slow and failing APIs. CIP/CCAC
reports give your assistant a starting point; custom analysis supports questions
that go beyond them. No separate CLI or SQL client is needed.

<ExamplePrompt>

> Which SCAPI endpoints had the highest 5xx error rates last week? Include request volume so I can distinguish recurring problems from isolated failures.

</ExamplePrompt>

| Tool           | Capability                                                                          |
| -------------- | ----------------------------------------------------------------------------------- |
| `cip_discover` | Find reports, inspect their inputs and SQL, or browse available tables and columns. |
| `cip_query`    | Run sales, merchandising, and technical reports or custom SQL analyses.             |

Requires Account Manager client credentials and the **Salesforce Commerce API**
role for the selected tenant.
Production and non-production availability, host selection, and setup are covered
in the [analytics guide](../guide/analytics-reports-cip-ccac).

Results contain up to 500 rows and may be limited further by response size.
Use [CLI exports](../guide/analytics-reports-cip-ccac#quick-start) for larger local
datasets. Keep queries focused on a chosen period; long-running analyses may time out.
Analytics can lag storefront activity; use logs or live APIs for immediate state.
See [analytics access](./security#cip).

## Observability metrics (closed beta) {#metrics}

**Toolsets:** `SCAPI`

`metrics_get` reads B2C Commerce metrics. Requires tenant access
to the Metrics API closed beta and OAuth scope `sfcc.metrics`.
Pass `summarize: true` to get per-series statistics (point count, sum, min, max,
average, peak time) instead of every data point, which keeps long windows readable.

## Configuration inspection

**Toolsets:** `DIAGNOSTICS`, `CIP`

| Tool             | Capability                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `config_inspect` | Check resolved configuration, targets, and authentication; secrets are masked by default. |

## Toolsets for customization

| Toolset          | Capabilities                                                     |
| ---------------- | ---------------------------------------------------------------- |
| `CARTRIDGES`     | Cartridge deployment and instance diagnostics.                   |
| `DIAGNOSTICS`    | Debugging, instance/MRT logs, and configuration inspection.      |
| `MRT`            | Managed Runtime log streaming.                                   |
| `PWAV3`          | Shared MRT log and SCAPI tools for PWA Kit projects.             |
| `SCAPI`          | API development, instance diagnostics, and optional metrics.     |
| `STOREFRONTNEXT` | Shared MRT log and SCAPI tools for Storefront Next projects.     |
| `CIP`            | Analytics report discovery, warehouse metadata, and SQL queries. |

Skills and documentation are included in every toolset. Shared tools appear once.
