# Authoring and distributing MCP skills

The MCP skill catalog is a superset of native plugin skills. Author shared
content once in the repository's `skills/<plugin>/skills/<entry>/SKILL.md`. Author MCP-specific
workflows in this package's `skills/<entry>/SKILL.md`. Both use `name` and `description` YAML
frontmatter. Supporting Markdown files stay alongside their entrypoint, normally
under `references/`.

This package's `skills/collections.json` selects entire plugin collections by their existing name in
the repository's `skills/plugins.json`; it does not duplicate the per-skill inventory. Collections
can instead name a package-relative directory for MCP-only skills. The `cap-dev` collection is a
directory collection of skills vendored from the public commerce-apps repository; see
[`vendor/cap-dev/README.md`](../vendor/cap-dev/README.md) for how to refresh it. `isGA`
is internal collection metadata; MCP includes every selected collection regardless of it.
`workspaces` only influences ranking. Discovery responses expose only collection
IDs and titles; `isGA` and `workspaces` are absent from the MCP output schema. Neither native
skill installation nor `--docs-topics` defines the skill catalog.

## MCP skills and resources

`resources/list` advertises `skill://index` and selected MCP-specific skills,
chosen by the top-level `featuredResources` IDs in `skills/collections.json`. Featuring
an entry controls listing only. All available skills and references are readable
through the resource template, `resources/directory/read`, and `skills_read`, grouped into `b2c`, `b2c-cli`,
`b2c-ops`, `b2c-agentic`, `storefront-next`, `cap-dev`, and `mcp`. Every tool discovery/read result includes a URI. MCP resources are always registered.
When `skills_read` is omitted from an individual tool selection, the index and
resource template expose only the `mcp` collection; all other collections are
excluded from discovery and direct reads.

The index is generated from the filtered manifest at read time: collection,
skill ID, entrypoint URI, and a short summary per entry. Summaries come from
`skills/index-summaries.json` (at most 100 code points, keyed by entry ID) and are
used only in the index; skill descriptions, `skills_read` results, the skills
extension, and search keep the full `description`. An entry without a summary
falls back to its description truncated to 120 code points; a test requires
every bundled skill to have one, so add a summary when you add a skill.
It includes no skill bodies or reference inventory. Current bundled index content
stays below 24 KiB; the runtime resource ceiling is 64 KiB. It is not another
authored skill and does not increase the skill count. Clients can discover files
through the index or tool search without template argument completion.
Passing the index URI to `skills_read` returns its normal paginated catalog
listing, equivalent to an empty-argument call.

## Skills extension (SEP-2640)

The server serves skills through the MCP SDK's `SkillsExtension`
(`@modelcontextprotocol/server/ext/skills`), attached by `B2CDxMcpServer.serveSkills`
with a `SkillSource` over the bundled catalog (`src/guidance.ts`). The extension owns
the `skill://{+path}` resource template, `skills/list`, `skills/get`, and
`resources/directory/read`, and declares `io.modelcontextprotocol/skills` with
`directoryRead: true` in `capabilities.extensions`:

- `skills/list` returns the featured MCP skills, with no pagination. Each entry has
  the entrypoint `uri`, the verbatim YAML `frontmatter` as JSON, and every bundled
  file of the skill as a `{uri, digest, size}` resource. A `cursor` is rejected.
- `skills/get` returns any skill served by the current catalog, listed or not.
  URIs that are not an available `SKILL.md` return `-32602`.

- `resources/directory/read` lists the direct children of `skill://` (collections),
  `skill://<collection>` (skills), and `skill://<collection>/<skill>[/<folder>]`
  (folders as `inode/directory`, files with their size), from
  `GuidanceCatalog.directory()`. Other URIs and any `cursor` return `-32602`.
  Reading a directory URI with `resources/read` names the directory method.

Modern-era results (protocol 2026-07-28 and later) also carry `ttlMs: 300000` and
`cacheScope: "private"`, as the stable extension page requires.

Digests (`sha256:<hex>`) and sizes are computed at generation time over the exact
bundled bytes, which `resources/read` returns unchanged. The catalog rejects a
packaged file whose size no longer matches. Resource `name` is the frontmatter
`name`; the description is the full frontmatter description.

`generate:guidance` enforces the extension's skill rules, plus link rules for
portable skills:

- Frontmatter parses as a YAML mapping that round-trips through JSON. `name`
  follows the Agent Skills naming rules, equals the skill directory, and is unique
  across all collections. MCP-specific skills use the `b2c-mcp-` prefix.
- Relative links resolve to a file in the same skill. Other skills are referenced
  by name or `skill://` URI.
- Every `skill://` token is `skill://index` or a bundled file.
- Links to the tooling docs site end in `.md` (or are `llms.txt`). Add the docs
  ID next to them so agents can read the page offline with `docs_read`.

Entrypoints use `skill://<collection>/<entry>/SKILL.md` (for example,
`skill://mcp/b2c-mcp-debugger/SKILL.md`); references use their relative path in place of
`SKILL.md`. URIs preserve collection, skill, and file identity. Resource
descriptions state the task covered. Server instructions point to server setup,
B2C configuration, debugging, and the index; none requires a universal read.
`b2c-mcp-server` opens with a skill index (task to skill URI) that the other MCP
skills link back to.

Use "skills" in tool descriptions, resource metadata, and public documentation.
`skills_read` and the resource template access the full catalog. Internal catalog
code remains in the SDK `guidance` module, separate
from the existing `skills` module that installs native plugin skills.

Feature an MCP skill when it teaches a non-obvious tool interaction, lifecycle,
or execution model. Do not create one per tool or duplicate its schema. Keep
resource entrypoints concise; link broader skills by exact ID.

| Candidate                        | Decision                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| MCP server                       | Optional resource: installation, toolset customization, tool choice, and discovery.                                |
| B2C configuration                | Optional resource: shared sources, project/instance selection, masked inspection, and setup troubleshooting.       |
| Debugger                         | Optional resource: bounded capture, external triggers, side effects, cleanup.                                      |
| SCAPI code mode                  | Required acknowledgment: discovery, authentication, execution limits, and mutation semantics.                      |
| Site archive import              | Required acknowledgment: when to import instead of SCAPI, archive layout, merge semantics, and verification.       |
| Log watches                      | Keep existing skills; add a resource only if real use exposes lifecycle mistakes not covered by tool descriptions. |
| Configuration inspection         | Direct tool; no prerequisite skill or acknowledgment.                                                              |
| Platform development, CLI skills | Discover through the index or tool search; read through the resource template or tool.                             |

Resource featuring and required acknowledgment are independent. SCAPI code-mode
tools require `skillRead: true` after a resource or tool read of `mcp/b2c-mcp-scapi`;
`site_archive_import` requires it after a read of `mcp/b2c-mcp-site-import`.
Other tools remain ungated. A gate belongs to a specific tool and names
one skill; resource and tool reads satisfy the same requirement. General skills
linked for extra detail are not automatically prerequisites.

## Workflow authoring

Common tool, context, and result-guidance patterns live in the
[MCP development skill](../../../.agents/skills/mcp-development/SKILL.md). Its
[workflow authoring reference](../../../.agents/skills/mcp-development/references/workflows.md)
owns the skill/runbook template, concrete choice/exception pattern, MCP/CLI
tie-breaks, and conditional reference routing. Existing imported skills migrate
incrementally; do not fabricate tool equivalents.

Only inventoried Markdown is served; executable helpers, assets, hidden folders,
and `evals/` are not a runtime filesystem interface.

## Build and release contract

The SDK `generate:guidance` script (`packages/b2c-tooling-sdk/scripts/generate-guidance.ts`)
copies source Markdown byte-for-byte and emits a deterministic manifest with
relative provenance, file sizes, and search metadata. The SDK `build`, `pretest`
and `prepack` run it. Generated prose in `packages/b2c-tooling-sdk/data/guidance/`
is ignored by Git but included in the SDK npm tarball. Source errors fail
generation before replacing the previous bundle. The MCP, the CLI
(`b2c docs skill`, plugin collections only) and SDK hosts all read this one
bundle through `loadBundledGuidanceCatalog()`; the authored MCP skills and the
manifest stay in this package.

Run the SDK build (or `pnpm --filter @salesforce/b2c-dx-mcp run generate:guidance`,
which delegates to it) after source changes, including before development-mode tests.
The distribution test verifies every imported source against the bundle. New
collections belong in the manifest, not the generator. Native installer APIs
remain in the SDK `skills` module; runtime catalogs use `guidance`.

Source-skill changes need an agent-plugin changeset. The SDK depends on
`@salesforce/b2c-agent-plugins` through `workspace:*`, so every plugin release
automatically triggers an SDK patch release, which cascades to the MCP and CLI.
The private package is included through `bundledDependencies`; installation
needs no registry copy. MCP-specific skills and collection changes ship in the
SDK bundle, so they need an SDK changeset (add the MCP when its behavior changes). Changes
to SDK APIs/search or the generated tooling documentation index need an SDK
changeset. List directly changed packages only; dependency bumps cascade through
Changesets.

## Protocol and budgets

- `skills_read` lists, searches, or reads. Exact reads never fuzzy-substitute.
- `id` and `uri` are alternatives. `file` and `section` narrow an exact read.
  Search/list use entry `offset`; reads accept character `offset`/`maxLength`
  and return full content by default. Read results include `totalLength` and
  `offset`, plus `truncated`/`nextOffset` when more content remains. Positions
  refer to the selected file or section, matching `docs_read` conventions.
- Results have an object root with a discriminated `result.kind`. Successful
  tool responses contain identical JSON in text and `structuredContent`.
  Errors use `isError` plus `error.code`, `message`, and recovery suggestions.
  `SECTION_NOT_FOUND` instead supplies `error.sections` (IDs/titles from the
  selected accessible file) for an exact retry without reading full content.
- All skill resources retain the MCP resource shape and full-file semantics.
  Tool reads return the same complete file, or an explicitly selected section.
  Generation rejects files over 64 KiB; split oversized skills into references.
  Runtime reads enforce the same file limit.
- Directory/search responses stay below 16 KiB including both JSON copies;
  the 64 KiB skill limit measures file content, excluding response metadata and
  serialization. Default pages are at most 20 entries,
  default searches at most five. Descriptions are condensed for discovery.
- Reads use the same manifest/exposure rules without content hashes or cursors.
- `skill://` reads go through the SDK template, which URL-normalizes the URI first.
  That cannot leave the first segment (the URL host), and the catalog then serves
  only manifest files within the exposed collections, so traversal tests cover real
  escapes rather than alternate spellings.
- New tools can publish titles, annotations, and object-root output schemas.
  Code-mode tools return text-only JSON without an output schema; their arbitrary
  results retain resolution and error references without a duplicate payload.
  The MCP SDK validates final output after `attachResolution` enrichment.
  Existing tools retain their existing output behavior.

## Implementation checkpoints

1. Contract and vertical slice: read-only catalog, native/fallback access, shared
   resolver, result metadata, representative authored skill, and packaging.
2. Releasable distribution: all selected collections, search reuse, full-file and section
   reads, exposure checks, source parity, stdio tests, and external
   tarball validation. This is the current implementation scope.
3. Content and catalog migration: consistent equivalence tables for all skills,
   validated structured mappings, concise legacy descriptions, and audited tool
   effects. Remove the dedicated PWA Kit guidelines tool and its content without
   a replacement skill. Remove the custom API scaffold tool; local scaffolding
   remains available through `b2c scaffold generate custom-api`. Review remaining tools for
   retirement and record replacement workflows and compatibility/release impact.
4. Selective acknowledgment: introduce a gate only when observed misuse or a
   complex execution contract warrants it. The debugger skill remains optional;
   SCAPI code mode now uses fixed `skillRead: true`, with
   the exact skill ID once in the tool description. Property description:
   `True after reading the referenced skill.` No rotating receipt or forced
   reread when the same skill has already been read.
5. Safety and confirmation: settle policy precedence, operator read-only ceilings,
   and operation-bound mutation approval independently from skill reading.
6. SCAPI handoff: introduce `mcp/scapi-code-mode` with actual code-mode tools;
   reuse ranking in an independent API index, exposure, bounded results, metadata,
   and the later acknowledgment/effect seams. No placeholder code tool ships here.

These are reviewable progress points, not automatic approval stops. See the
[isolated Codex test guide](./testing.md) for the packaged checkpoint.

## Public documentation scope

The 2.0 website addresses MCP users: capabilities, installation, configuration,
and security. Keep protocol internals, implementation rationale, contributor
checkpoints, and agent evaluation procedures in contributor documentation.
Embedded workflow skills address agents and may explain tool sequences;
that content is not a template for the public website.

## Tool availability and storefront detection

All toolsets are enabled by default; `--toolsets` and `--tools` customize
that selection. Startup workspace detection must not hide tools. Keep the SDK's
storefront detection for operations with an explicitly resolved project, such
as selecting PWA Kit or Storefront Next bundle defaults. The directory used to
launch an MCP server need not be the user's project.

The public MCP section is consolidated into overview, installation,
configuration, capabilities, skills, and security. Previous tool-reference
URLs redirect to capability sections. Exact parameter contracts remain in the
installed tool catalog; agent sequences belong in embedded skills.

Documentation search/read/list accept an absolute `projectDirectory` for
per-call storefront detection. An explicit `workspace`
overrides detection; `all` disables it. Without a supplied project, the normal
server does not infer context from its launch directory. Detection is bounded
and does not cache one task's project into another.

Skills are directory-agnostic: search terms, `collection`, and an optional
explicit `workspace` rank/filter its catalog without filesystem detection.
