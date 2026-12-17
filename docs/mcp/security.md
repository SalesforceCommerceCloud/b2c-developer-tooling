---
description: Control MCP tool access, protect B2C Commerce credentials, and understand deployment, debugging, and data access.
---

# Security and Access

The MCP server runs on your computer and uses the access available to your local
user account. Connected tools use your configured B2C Commerce or Managed Runtime credentials.
Start with a sandbox and grant only the access needed for your work. Review
changes through your client's approval controls and use Safety Mode to restrict
supported operations.

## Review access and changes

Use your client's tool approval controls for operations you want to review.
Approval behavior varies by client. Approvals do not replace account permissions
or Safety Mode restrictions.
These controls apply within that client; your assistant may also have access to
other MCP servers or a terminal.

The default installation includes all toolsets, but connected operations still
require credentials. To limit the available tools, see
[advanced tool selection](./configuration#toolset-selection).

## Protect credentials and data

Use sandbox credentials for development and grant only the scopes needed by
the selected tools. Keep credential-bearing `dw.json` and `.env` files out of
version control and avoid placing secrets directly in shared MCP launch arguments.

Logs, debugger variables, and API responses can contain customer data, session
identifiers, or secrets. Once returned to your assistant, that data is subject
to the assistant provider's storage and data-use settings. Review those settings
before connecting sensitive environments, and review results before sharing them.

See [authentication setup](../guide/authentication) for API scopes and account
permissions.

To keep credentials out of your assistant's environment, control which hosts
and operations it can reach, and keep an audit log of its requests, run the MCP
server in a sandbox. See [Agent Sandboxing](../guide/agent-sandboxing).

## Project folders {#project-folders}

Tools that read or write local files work inside the project directory. Your
assistant can choose that directory for each call. The folders you chose bound
that choice: `--project-directory` (or `SFCC_PROJECT_DIRECTORY`) and the workspace
folders your client shares as MCP roots. The server's working directory does not
count, because plugin installs often start the server in the plugin's folder or
your home directory.

If the assistant selects a project outside those folders, the client asks you to
approve it. Approval lasts until the MCP server restarts. Clients that cannot ask
reject the call; set `--project-directory` to a folder that contains the project.
When neither `--project-directory` nor client roots are available, any project
directory is accepted.

## Deployments {#deployments}

Cartridge deployment writes to the selected code version. Confirm the instance
and code version before requesting a deployment.
Selected cartridge uploads overwrite matching files and preserve other files.
Code-version reload can briefly activate another version before activating the target.

## Instance files

File reads and transfers require WebDAV permissions for the requested directory,
using configured Business Manager credentials/access keys or OAuth WebDAV access.
Grant read access for log investigation and write access only where uploads are needed.
See [WebDAV permissions](../guide/authentication#webdav-access).

Remote uploads can replace files when explicitly requested. `webdav_get` only returns
text to the client; `webdav_get_to_file` writes a new file on the machine running the
MCP server and never overwrites an existing file. Local upload sources and download
destinations must resolve, after following symlinks, inside the project directory.
The configured Safety Mode applies to remote WebDAV requests, including uploads.
Local download destinations use that machine's filesystem permissions.

## Debugger access {#debugger}

Debugging requires a Business Manager username and WebDAV access key (used as
the password) with `WebDAV_Manage_Customization` permission. OAuth is not supported. Prefer a
development sandbox: breakpoints can pause application requests, and expression
evaluation can change application state.

If debugging leaves a request paused, ask your assistant to disconnect the debugger.
See [script debugging](../guide/script-debugger) for CLI and IDE alternatives.

## Safety settings

Use [Safety Mode](../guide/safety) to keep investigations read-only, block selected
actions, or require approval before changes. It uses the same settings as the CLI
and IDE Extension. Rules can make exceptions to the selected safety level, so
review both when checking what is allowed.

Production and staging instances have
[default protections](../guide/safety#instance-defaults): production is read-only
and staging changes need your approval, until you configure Safety Mode
yourself.

For [SCAPI Code Mode](./toolsets#scapi-code-mode) data tasks, your assistant can
show the target and proposed change for review before proceeding. Other B2C MCP
tools ask before a request that needs approval; approving covers other changes
held for the same reason for the rest of that tool call, and DELETE requests are
approved separately. Your assistant app must support these approval
prompts. If it cannot show one, the change is blocked. Permission to use a tool,
which your app may request separately, does not approve the specific change or
override a block.

Declining stops the task; changes already made remain in place. You can also ask
your assistant to cancel a pending task. The B2C tools do not set a time limit
for your answer, but your assistant app may. Keep the session connected while
you decide.

Start with the [product approval example](../guide/safety.md#scapi-code-mode-example)
or [shared SCAPI policy](../guide/safety.md#global-scapi-confirmation). `READ_ONLY`
allows [known POST searches](../guide/safety#read-only-searches); other POST reads
need a [rule](../guide/safety#allow-a-search-without-enabling-other-writes).

Use your existing `dw.json`, global safety configuration, or environment variables;
SCAPI Code Mode needs no separate safety setup. See
[how settings combine](../guide/safety#configuration-merge).

Changes to `dw.json` and safety policy files apply to the next tool call, including
cartridge deployments, without restarting the MCP server. Restart the server when
changing its launch environment variables. A less restrictive instance level does
not override a stricter global or environment level.

Safety Mode controls supported B2C requests. It does not restrict all local file
changes, debugger actions, or other tools your assistant can access. Use
[tool selection](./configuration#toolset-selection) if you only want to provide
documentation or skills.

## SCAPI code mode

SCAPI code mode can create, update, or delete B2C Commerce records using your
Account Manager credentials and granted API scopes. The configured
[Safety Mode policy](../guide/safety) applies to its Salesforce Commerce API requests.
Multi-step tasks can partially complete: review completed changes before
retrying a failed or interrupted task.

Code mode runs code written by your assistant on your computer, with limits on
file access and starting other programs. These limits do not provide complete
isolation. Safety Mode checks its supported API requests, not everything that
code could do.

Custom Admin APIs use the same safety policy. Grant `sfcc.scapi-schemas` to read
your instance's API definitions and the API's declared `c_*` scope to call it.
The `sfcc.custom-apis` scope lets you check whether an API is registered; calling
that API requires its own permissions.

SCAPI requests authenticate automatically, and their tokens and request headers
stay in the MCP server; the assistant sees only the response status and body.
Code mode never exports Account Manager tokens. Use `b2c auth token` when you
need one for a separate HTTP client. When a SLAS client is configured, code mode
can export a SLAS shopper token on request. Exported tokens are credentials and
may appear in your assistant's conversation history. Requests made by an external
client are outside MCP Safety Mode.

Save or install only workflows you trust, and keep credentials out of their source.
Saved workflows use the credentials and safety policy of the project where you
run them.

## Analytics access {#cip}

CIP uses Account Manager client credentials with the **Salesforce Commerce API**
role and a tenant filter for the selected instance. It does not require a SCAPI
short code. Non-production analytics requires supported Reports & Dashboards
data tracking; see the [analytics configuration guide](../guide/analytics-reports-cip-ccac).

Reports and SQL can return business-sensitive data. Request only the sites,
dates, and fields needed, and review your assistant provider's data-use settings.

CIP uses POST even for analytics reads. Safety Mode treats queries to the standard
CIP hosts as reads, so `READ_ONLY` and the production default allow reports and
live table discovery. A custom CIP host is not recognized; for one, configure an
explicit allow rule for POST requests to the selected CIP tenant path, such as
`/abcd_prd`, instead of permitting POST everywhere. The
[Safety Mode guide](../guide/safety) explains rule precedence and confirmation
behavior.
