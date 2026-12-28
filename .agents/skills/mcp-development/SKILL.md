---
name: mcp-development
description: Develop B2C MCP tools, resources, workflow skills, and runbooks. Use when changing MCP contracts, context usage, configuration, or agent-facing guidance in this repository.
---

# B2C MCP Development

## Scope and owners

- `packages/b2c-dx-mcp`: tool registration, adapters, resources, and session lifecycles.
- SDK `guidance`: shared offline catalog, search, section reads, and exposure filters.
- `packages/b2c-dx-mcp/skills`: shipped MCP skills and collection manifest. Native collections live under `skills/`.
- `docs/mcp`: user capabilities, installation, configuration, and security.
  Tool references use capability/tool-name tables with shared access requirements.
  Keep parameters and agent choreography in schemas and skills.
  Lead public setup with the agent plugin for compatible clients; put direct
  registration and toolset customization second. Lead capabilities with developer
  tasks, followed by administrator/merchant use cases and example prompts.
  Use a short product description followed immediately by quick install. Put
  full client setup on Installation and optional launch defaults under advanced
  manual configuration. Public prose explains user outcomes, setup, access, and
  limitations; omit routine agent decisions, discovery, and invocation procedures.
  Changing a tool name to "ask your assistant" does not make agent choreography
  user-facing. Keep tool names in reference tables and customization examples.
  Sidebar labels identify destinations tersely (Introduction, Installation,
  Tool Reference); page headings can be more descriptive. Order navigation by
  user tasks and reuse the same MCP navigation across site sections.
  Explain included native skills by linking to the Agent Skills & Plugins catalog.
  MCP-specific operating skills are agent instructions, not a public capability
  needing a separate page.
  Name the platform B2C Commerce in public prose; preserve official product names
  such as Salesforce Commerce API.

For skill/runbook content, read [workflow authoring](references/workflows.md).
For packaging and protocol details, read [the catalog contract](../../../packages/b2c-dx-mcp/docs/skills.md).

Native skill changes use an agent-plugin changeset; the SDK's bundled
`workspace:*` dependency automatically triggers an SDK patch release, which
cascades to the MCP and CLI. Keep it in the SDK's `dependencies` and
`bundledDependencies`, not `devDependencies`. The skill bundle is built and
shipped by the SDK (`data/guidance`), so MCP-specific skills and collection
changes need an SDK changeset. Every bundled skill needs a
short `skill://index` line in `packages/b2c-dx-mcp/skills/index-summaries.json`;
add one when you add a skill (a test enforces this).

## Tools and context

Keep tool descriptions useful without a skill read: purpose, significant effects,
blocking behavior, prerequisites, and critical input interactions. Attribute
descriptions own defaults and constraints; avoid repeating them in the tool text.
Omit attribute prose when the name and type suffice. Combine operations with
shared inputs and effects; validate action-specific inputs before loading config.
Move extended examples, decision tables, and procedures into a focused skill.
Use one exact skill URI on complex workflow entry tools. Small self-explanatory
tools need no pointer or prerequisite read; `config_inspect` stays direct.

Use `createToolAdapter` and the SDK resolver. Accept per-call project/configuration
context where relevant; preserve `attachResolution` and validate output after
enrichment. Sessions retain their original target. Skills never resolve a project.
All tools are enabled by default; explicit selection customizes availability.
Do not gate tool or skill availability behind release-maturity launch flags.
Client tool discovery may be deferred: discover before recommending reconfiguration.
Startup instructions must say to load skills through the client when it lists
them (MCP skills extension), otherwise as MCP resources or with
`skills_read({uri: "<URI>"})`. Do not imply URI paths or MCP server names map to
native client skill commands. Keep read parameter names
explicit in tool descriptions; discover schemas before invoking deferred tools.

MCP skill resources and their index/template access remain available independently
of `skills_read`. That tool's selection enables the broader native collections.
Apply the same exposure filter to indexing, listing, and direct URI reads.
Return whole skill files or explicit sections by default. Optional read paging
uses character offset/maxLength and totalLength/nextOffset, like docs_read.
No content cursors. Split files over 64 KiB into authored references.
Skill content assumes all toolsets are enabled; do not qualify links by tool or
collection availability.

The server implements the `io.modelcontextprotocol/skills` extension
(`skills/list` for featured MCP skills, `skills/get` for any served skill), with
generated per-file digests. Skill `name` equals its directory (MCP skills use
the `b2c-mcp-` prefix). Reference other skills by name or `skill://` URI, never
by relative path; link tooling docs to `.md` pages with their docs ID for
`docs_read`. The SDK `generate:guidance` script enforces these rules; see
[MCP skill authoring](../../../packages/b2c-dx-mcp/docs/skills.md).

## Tool effects

Every tool requires `effect`, `idempotent`, and `openWorld`. Registration derives
all four MCP annotations; do not maintain separate hints in factories. Classify
advertised operations: reads, non-destructive state changes, or explicit deletion/
overwriting of user data or deployed code. Use destructive sparingly: deleting a
REST resource or overwriting deployed files qualifies; publishing a new MRT bundle
does not. Debugger control/capture is a write,
not destructive merely because application code could have side effects. Read
delivery may maintain watches, drain buffers, or update caches/activity timestamps.
Read [annotation semantics](references/tool-effects.md) when adding or changing
operations. Verify emitted `tools/list` hints, including optional tools. Hints
inform client approvals; they neither authorize calls nor enforce server policy.

## File workflows

Use managed SDK WebDAV requests for instance files; local paths refer to the MCP
host. Prefer simple local-file and inline-text inputs over session file caches.
Text file reads use bounded HTTP byte ranges, total byte size, and nextOffset at
a complete UTF-8 boundary. Test ignored ranges, empty/truncated files, and binary
downloads. Keep character paging for already-local documentation/skills.
Selected cartridge uploads validate the entire selection before writing and use
the shared SDK archive pipeline. Preserve upload success when cleanup/reload fails;
never suggest replaying a write to fix a later stage. Simple file tools need no
skill acknowledgment. Prefer task maps and reusable snippets over wrappers for
already-supported SCAPI operations.

## CIP analytics

Reuse SDK reports, SQL builders, metadata, and the native CIP client. Keep offline
report discovery ungated; require `skill://mcp/b2c-mcp-cip/SKILL.md` acknowledgment before
query configuration/authentication. Link existing CLI CIP guidance conditionally
for configuration, production/staging availability, and larger exports. Resolve
tenant-scoped client credentials and per-project Safety Mode while retaining
installed CIP middleware. Analytics tools are reads; HTTP POST still follows
the shared safety policy. Do not bypass it or add a homegrown SQL parser.
Bound rows, serialized output, transport responses, and request duration. Preserve
cancellation through authentication; attempt bounded connection cleanup after
failure. Report truncation and incomplete results explicitly. Teach warehouse
site identifiers, date windows, freshness limits, and aggregation in SQL.
Report details should include complete warehouse dependencies and concise metric
definitions where needed, so ordinary execution needs no SQL preview. Return
shared table/schema context once, with compact column details and useful page
sizes. Route interpretation questions to a focused reference; do not send a
successful report workflow through a general SQL tutorial. Keep source examples
scoped by site/date; LIMIT bounds output, not database work. Public analytics docs
lead with business/developer questions, example prompts, access, and exports;
query mechanics and acknowledgment belong in agent skills.

## Prompts

MCP prompts are workflows the user starts from the client's slash commands or
prompt picker; the model never starts one. Keep them scarce: each one takes a
permanent slot in every user's command menu, and its name and arguments become a
public contract (removing or renaming it is breaking). Default to a skill. Propose
a prompt only for a user-started, task-shaped workflow with a few string arguments
that users would otherwise have to phrase from scratch. Reference guidance and
"read before this tool" content stay skills.

A new prompt, or exposing one by default, needs additional review beyond the
usual code review: agree with the MCP maintainers that the workflow warrants a
command, that its name and arguments are stable, and that it does not duplicate
an existing prompt or skill. Record that decision in the pull request.

- Define an `McpPrompt` in `src/prompts/` and add it to `PROMPTS`. Keep the
  workflow in a skill and point `skill` at its `SKILL.md`; the prompt embeds it as
  a resource ahead of a short instruction built from the arguments.
- `tools` lists every tool the workflow needs. The prompt is served only when all
  of them are registered, so it follows `--toolsets` and `--tools`.
- Exposure is opt-in and experimental: the hidden `--prompts` flag
  (`SFCC_PROMPTS`) names prompts or `all`; the default serves none. The SDK
  declares the `prompts` capability only when one is registered, so default
  servers advertise no prompts.
- `prompts/get` sends `PROMPT_GET` telemetry and a `CONTENT_READ` for the
  embedded skill (`via: prompts/get`).
- No prompt ships yet; `PROMPTS` is empty. The `check-setup` example in the git
  history of `src/prompts/` shows a complete definition.
- Try one locally with `pnpm sandbox claude --prompts <name>`; Claude Code shows it
  as `/mcp__b2c-dx-local__<name>`.
- Before making a prompt default, check over the wire how Claude Code and Codex
  show it, then document it in `docs/mcp` with a changeset.

## Background tasks

The server serves the `io.modelcontextprotocol/tasks` extension (2026-07-28)
unless started with `--disable-tasks` (`SFCC_DISABLE_TASKS`). With it, a long tool
call can finish in the background: the client gets a task, polls `tasks/get` for
its status and result, and can stop it with `tasks/cancel`.

- A tool opts in by calling `context.continueAsTask()` after validation and
  after signing in: call `instance.authenticate(['webdav', 'api'])` (only the
  request types the rest of the call uses) when `continueAsTask` is present, so
  a sign-in the server can predict comes while the user waits on the call.
  `site_archive_import` signs in through the SDK's `beforeUpload` hook and
  `cartridge_deploy` before deploying. An import continues as a task when it is
  still running 10 seconds after sign-in (`IMPORT_BACKGROUND_AFTER_MS`): archive
  size says little about an import, because XML compresses well and the job's
  time depends on the data. A deploy continues as its upload starts when the
  archive is over 25 MiB (`DEPLOY_BACKGROUND_BYTES`), since its unzip is quick.
  Both live in `src/tools/background.ts`; shorter calls stay in the foreground.
- Input needed after the switch (a refresh Account Manager rejects, a second
  client's sign-in, a confirmation) still reaches the client: an input-required
  tool result moves the task to `input_required` with the requests in
  `tasks/get`, and `tasks/update` continues the call with the answers, as a
  client retry would. A call resumed after a foreground sign-in reports to the
  retry's progress, task and cancellation (`CallChannel` in `src/server.ts`).
- Report each step with `reportProgress`, and repeat it during long waits with no
  natural updates (an upload), so neither progress nor task status goes quiet.
- `continueAsTask` exists only when the request declared the extension. Other
  clients wait for the result as before, with progress notifications.
- After the switch, `reportProgress` sets the task's status message (tasks have
  no progress notifications) and `signal` aborts on `tasks/cancel`, so pass
  `signal` to the SDK operation; otherwise stopping the task stops nothing.
- The task result is the tool result the call would have returned; thrown errors
  become `isError` results, also after input continues the call. Tasks live in
  memory while they run and for an hour after they finish, and end with the
  server.
- Interactive Claude Code declares the extension and shows tasks as background
  MCP tasks (status, stop), including sign-in and form prompts from a task. Headless `claude -p` (and so the evals) and Codex do
  not, so they take the ordinary path.
- Try it with `pnpm sandbox claude`; `--no-tasks` starts the server without it.

## Conditional result guidance

Add guidance when an observed condition changes the next action: source warnings,
unmapped breakpoints, capture timeouts. Preserve the outcome and a concise actionable
warning; add optional `skillReferences: [{uri, section}]` for detail. Declare targets
in `src/skill-references.ts`; verify each resolves to nonempty MCP skill content.
Resources read the file URI; `skills_read` can narrow with `section` when available.
Do not invent URI fragment support or require the fallback tool.

Avoid boilerplate guidance on normal results. A successful write with a warning
remains successful; a failed call remains an MCP error. Before retrying a write,
determine whether it took effect. Keep typed output schemas consistent with added
fields and preserve provenance. Do not embed entire skills in responses.

## Lifecycle and validation

Use SDK v2 `serveStdio` with a fresh server/state factory. It serves current and
earlier clients; direct `connect(new StdioServerTransport())` only serves the
earlier protocol. Use Zod 4 schema objects at SDK registration, including output
schemas. Await instance cleanup before shutdown. Cache only stable discovery and
skill resources, privately; never advertise cached live tool results. SCAPI
confirmations use `input_required` with form elicitation and retained workers;
the SDK bridges older clients. Keep bounded terminal results only to deduplicate
continuations. Test both protocol paths.

Bound waits and returned data. A tool must not await work that requires another
tool call to release it: debugger capture returns while its trigger is halted.
Explain pending work, retained breakpoints, cleanup, and resume behavior precisely.
Skill acknowledgment is separate from mutation authorization. Code-mode tools
require `skillRead: true` after reading `skill://mcp/b2c-mcp-scapi/SKILL.md` by resource or
`skills_read`. Check before configuration loading or execution. Put the URI once
in each tool description; the flag refers to it. Use self-attestation, no dynamic
receipt or tool-only read tracking. Keep simple inspection ungated. Add further
gates only for justified complex workflows. Request permissions remain enforced
at execution time.

Test observable contracts: restricted tool selection with readable MCP resources,
excluded collections rejecting direct reads, source/resource/tool parity, emitted
section destinations, clean output without unnecessary pointers, and lifecycle
failures. Use the [testing guide](../../../packages/b2c-dx-mcp/docs/testing.md) for build/packaged
stdio checks. Regenerate skills before source-parity tests. Keep authoring checks
focused; do not test prose by matching whole descriptions.

## SCAPI code mode

Follow Cloudflare's discovery/execution convention: JavaScript async functions,
an async `spec` host API (`apis`, `operations`, `operation`, `resolve`, `search`) for offline discovery, and an authenticated `scapi.request` helper.
Tool descriptions include concise object types and runnable discovery/execution
examples; Commerce procedures belong in the required skill. Expose local refs
expanded in the discovery view, retaining recursive/deep refs; keep source schemas
intact. Code-mode results use text-only JSON without an output schema because
programs choose their result shape. Preserve resolution and error skill references
in compact JSON, including after resolution enrichment; do not duplicate arbitrary
payloads in `structuredContent`. Measure final serialized size, not an intermediate
representation. Teach discovery of operation IDs before selected schema fields;
filter/page/aggregate live data in code and retain errors and partial-list counts.
Warn about large schemas/results in tool descriptions. Introduce code mode in
server instructions as the Commerce API fallback; prefer dedicated tools.
Run programs in the SDK's QuickJS VM (`runScapiCode`); no custom language parser
or evaluator. The VM has no network, file system, modules, process or timers;
every capability is a host call (`__b2c`) that the SDK answers, limits and passes
through interceptors. Keep credentials in the host and apply SDK safety rules for
the resolved target at each helper request. Preserve cancellation and resolution.
Approval pauses end the run; resume by replaying its journal, never by resending
recorded requests. Let SCAPI validate request payloads. These guardrails keep code
mode focused on APIs and result processing. Route local development work to
terminal/file tools; do not expand API blacklists. Test managed calls and denials.
Token-export helpers serve explicit external-client needs;
managed requests authenticate automatically. Resolve prerequisites lazily by
helper, honor configured auth methods, and propagate cancellation through grants.
Never expose configured secrets to the VM or persist tokens in snippet source.
Paused SCAPI executions bind native retries to the original arguments and target,
and an approved retry replays the journal, so recorded requests are never sent
twice. Confirmation exempts only the approved call. Keep hard blocks, unsupported
clients, decline, and cancellation closed. Approval waits have no server deadline
and hold only the journal, not a running program. Bound active executions, support
explicit cancellation, and settle paused work on shutdown.
Forward request context through registration; test cancellation through both
stdio protocols and verify execution stops. Resolve project safety environment
without mutating process.env; launch values win over project .env. Evaluate the
same URL pathname/job ID before auth and in middleware. Test ordered exceptions,
request/concurrency/response limits, and redirects. Keep discovery support flags
aligned with execution; reject unsupported transfers before auth. Safety follows
HTTP methods, including POST searches; document narrow rule exceptions, not bypasses.

Classify authentication per operation from schema security, including mixed
Admin/Shopper alternatives. Expose runtime support separately from configured
access. Resolve credentials only after choosing a supported flow. Distinguish
missing config, rejected credentials/scopes, and unsupported execution; never
advertise configuring a SLAS client as enabling an unimplemented flow. Keep
operation/tenant scopes in actionable auth failures; preserve upstream HTTP
status/body and avoid treating every 403 as proof of missing scopes. Apply this
in the code-mode request wrapper around existing SDK middleware.

Standard OpenAPI JSON belongs in the private `schemas/` workspace, bundled by the
SDK through a regular dependency. Builds/CI use checked-in contracts; live Schemas
API access is optional enrichment. Refreshes need a schema-package changeset so
native Changesets dependency propagation releases the SDK and MCP. Keep the
manifest portable for consumers in other languages.
Refresh without tenant custom-property expansion; test the bundle contains no
tenant `c_*` definitions. Live schema tools default to `custom_properties` expansion
for the selected instance; keep this separate from output collapsing. Standard
Admin bodies pass custom fields to SCAPI for validation without requiring discovery.
Only successful managed Schemas API reads register custom contracts, per execution.
Preserve the host copy and ignore schema server origins. Match endpoint-relative
custom paths under the resolved organization; use declared AmOAuth2 scopes and
the usual safety/auth/transfer checks. Do not enable unsupported Shopper flows.
