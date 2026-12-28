---
description: The official Salesforce B2C Commerce IDE Extension for VS Code, Cursor, and other VS Code-compatible editors — code sync, sandbox management, API exploration, and debugging.
---

<script setup>
import overviewImage from './images/overview.png';
import debuggerImage from './images/script-debugger.png';
import sandboxImage from './images/sandbox-explorer.png';
import libraryImage from './images/library-explorer.png';
import apiImage from './images/api-browser.png';
import logsImage from './images/logs-explorer.png';
</script>

# B2C Commerce IDE Extension

Build and debug B2C Commerce projects in **VS Code, Cursor, and other VS Code-compatible editors** with the official extension published by Salesforce. Manage sandboxes, sync cartridges, browse content libraries and SCAPI schemas, debug server-side scripts, and scaffold new projects from your editor. If your project already works with the [B2C CLI](../cli/overview), the extension picks up the same connection automatically.

Available on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=Salesforce.b2c-vs-extension) and [Open VSX Registry](https://open-vsx.org/extension/salesforce/b2c-vs-extension). See [installation](./installation) for your editor.

<a :href="overviewImage">

![Salesforce B2C Commerce activity bar](./images/overview.png)

</a>

## Highlights

### ISML and Script API Editor Support

Write storefront code with ISML syntax highlighting, snippets, formatting, tag completion, diagnostics, and Emmet support. Cartridge JavaScript files automatically provide autocomplete and hover documentation for `dw/*` modules without writing a `jsconfig.json` into your project, and legacy `.ds` scripts under `cartridge/scripts/` are treated as JavaScript so they get the same support. See the [Script API IntelliSense guide](../guide/ide-integration#script-api-intellisense) for more detail.

### B2C Script Debugger

Step through anything that runs server-side: cartridge controllers, jobs, custom scripts, SCAPI hooks, and Custom APIs. Set breakpoints, drop log points, watch variables, and step in and out — the full debugger experience you'd expect from any other Node project.

<a :href="debuggerImage">

![B2C Script Debugger](./images/script-debugger.png)

</a>

### Scaffolding

Generate new cartridges, controllers, hooks, jobs, and other boilerplate from a curated set of templates. Available from **File → New File...** or by right-clicking a folder in the Explorer.

### Sandbox Realm Explorer

Spin up, start, stop, clone, and clean up your on-demand sandboxes from a tree view. Cloned sandboxes are clearly marked, and the right-click menu only shows actions that make sense for the sandbox's current state. From the Command Palette, **Start/Stop/Restart Sandbox** targets the active status-bar instance (OAuth + ODS sandbox hostname required).

<a :href="sandboxImage">

![Sandbox Realm Explorer](./images/sandbox-explorer.png)

</a>

### Library Explorer

Find Page Designer pages and components fast, with one-click export (with assets, without assets, or assets only), live editing of component XML, and round-trip imports of site archives. The library tree is filterable when you have hundreds of pages.

**Content blocks** (reusable, shared `fragment.*` content) get a dedicated **Content Blocks** group under each library — the single source of truth where a block and its full child tree live. Wherever a page or component links a block, it appears as a reference (↗) that reveals the canonical block in the group when clicked, so a shared block is only ever edited in one place. (Converting a component into a content block is done in Business Manager / Page Designer.)

<a :href="libraryImage">

![Library Explorer](./images/library-explorer.png)

</a>

### Site Archive Export

Build site archive exports interactively from the **Export** view. Select site,
global, catalog, inventory, assignment, and composable storefront data units,
then download and extract the generated archive. Storefront exports are selected
by storefront name and limited to one storefront per export, matching the B2C
Commerce platform contract.

### Cartridge Management and Code Watch/Upload

Edit cartridges locally and have changes show up on your sandbox automatically. Deploy on demand, diff against the active code version, and manage code versions without leaving the editor.

Code sync needs only your instance hostname: start it, paste the hostname when asked, and sign in with your Account Manager account. See [Code sync with only a server](./configuration#code-sync-with-only-a-server).

The **Cartridges** view lists cartridges in cartridge path order, which IntelliSense and ISML template links follow. The order comes from the order you set in the view (drag and drop), your `cartridges` configuration, a site's cartridge path on your instance, or a site's cartridge path from a site import in the workspace, in that order. See [cartridge order](../cli/project.md#cartridge-order).

### Endpoints

The **Endpoints** view shows what your cartridges expose and what runs for each request, using the same cartridge order as the **Cartridges** view. Only cartridges on the cartridge path are included unless you turn on **Include Cartridges Not on the Path** (see [cartridge order](../guide/ide-integration.md)):

- **Controllers**: every SFRA and SiteGenesis controller endpoint (`Cart-AddProduct`) with the methods it accepts and whether it requires HTTPS, a logged-in customer, and a CSRF token. Expand an SFRA endpoint to see the middleware and handlers that run, in order and with the cartridge each comes from; the route event listeners they register with `this.on('route:BeforeComplete', ...)`, which run after the chain; and the `server.get`/`post`/`append`/`prepend`/`replace` statements across cartridges that built it. Endpoints that accept POST without a CSRF check, or whose `server.replace()` dropped security middleware, are marked with a warning.
- **Custom APIs**: each API's endpoints with method, path, security scheme, and scopes from `schema.yaml`, linked to the implementing function. Missing operations, missing `.public = true`, and APIs defined in more than one cartridge are flagged.
- **Hooks**: each extension point's registrations in cartridge path order. For system extension points (`dw.*`, including OCAPI/SCAPI hooks), an implementation that returns a value skips the later registrations and the system implementation, so the view flags implementations that can return one. Custom extension points run every registration.

Click any row to open the code. Use **Filter** to narrow by name and **Show Only Endpoints with Issues** to focus on warnings. The **Cartridges** view shows the same information per cartridge: its controllers and route statements (noting when another cartridge replaces, prepends to, or appends to a route), the hooks it registers and where each falls in the run order, its Custom APIs, and its custom job steps from `steptypes.json`. Custom job steps open the function that runs. Custom hooks expand into the functions the project calls (from `HookMgr.callHook()`), each opening the function and listing its call sites; right-click one and choose **Open Registration** to jump to its `hooks.json` or `steptypes.json` entry. Right-click a Custom API and choose **Open in API Browser** to try it on the connected instance once it's deployed.

In controller files, a line above each route statement summarizes the endpoint (its methods, how many steps run, and which cartridges change it). Click it to show the endpoint in the Endpoints view. Turn it off with the `b2c-dx.endpoints.codeLens` setting. Turn the view off with the `b2c-dx.features.endpoints` setting. The same information is available from the command line and to AI assistants with [`b2c project`](../cli/project.md).

### SCAPI API Explorer

Explore every SCAPI API your instance exposes and try requests against them in a built-in Swagger UI. Authentication is handled for you using the same credentials your CLI already has.

<a :href="apiImage">

![SCAPI API Explorer](./images/api-browser.png)

</a>

### Object Types

Browse system object types (Product, Order, Customer, and others), their custom and system attributes, and attribute groups in the **B2C-DX: APIs** sidebar. Expand an enum attribute to see its values, copy an attribute's ID (the plain form scripts use, such as `myAttribute`; the tooltip shows the `c_` form used in OCAPI and SCAPI), open its full definition, or export an object type as metadata XML. **Write Custom Attribute Types to Project** in the view toolbar adds the attributes to Script API IntelliSense.

To change a custom attribute, open its definition, edit the JSON, and save. The extension compares your edit with the instance and asks you to confirm before it changes anything. Properties such as the display name, flags, and lengths are updated through the Object Definitions API. Enum values and default values, which that API cannot set, are imported with a site import that runs the site archive import job. That needs the instance hostname and WebDAV and job access. Values you leave out of the list are kept. Remove values in Business Manager. The value type and attribute ID cannot be changed. System attributes open read-only.

Right-click an object type, or its **Custom Attributes** folder, and choose **New Custom Attribute...** to create one. Pick an ID, a value type, and a display name, then confirm. The new definition opens so you can set more properties and save.

To manage the values of a custom enum attribute without editing JSON, right-click it and choose **Add Value...**, or right-click one of its values and choose **Edit Display Value...**, **Set as Default Value**, or **Remove Value...**. Each change asks for confirmation and runs a site import. Display value edits change the default locale and keep other translations. A removed value is no longer offered in Business Manager; objects that already use it keep it stored.

Viewing needs an Account Manager API client with the `sfcc.object-definitions` scope. Showing enum values and making changes need `sfcc.object-definitions.rw`. Nothing is requested until you select **Load Object Types**, and access problems are shown in the view. Hide it with the `b2c-dx.features.objectTypesExplorer` setting.

### WebDAV Browser

Browse your sandbox's catalogs, libraries, and IMPEX folders right inside your editor. Open remote files like local ones, drag-and-drop to upload, or mount a remote folder as a workspace folder.

### Log Tailing

Stream live `error-*.log`, `warn-*.log`, and `info-*.log` files from your sandbox into your editor's output panel. Use **Start Tailing Logs** to begin and **Stop Tailing Logs** to end. The prefix picker also lists the custom logger files (`custom-*.log`) found on the instance, plus `custom-` to tail all of them. Cartridge paths in tailed entries, such as `app_custom/cartridge/controllers/Cart.js:93`, are links: <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+click one to open that line of the file in your workspace.

### Logs Explorer

With the **B2C DX > Logs: Use Logs API** setting (`b2c-dx.logs.useLogsApi`) enabled, **Open Logs Explorer** searches up to 15 days of application logs through the [Logs API](../cli/logs#logs-api) by words, severity, logger category, or request, session, activity, or external ID. Turn on **LCQL** to write a LogCenter query instead; field names, operators, and category and thread values are suggested as you type (<kbd>Ctrl</kbd>+<kbd>Space</kbd> shows them all). Pick a preset period or a UTC start and end within the last 15 days, add or exclude filters, and click a bar in the chart to zoom in on that interval. The search and chart stay in place while the entry list scrolls; use the arrow keys to move through entries. **Show** sets how many entries load at a time; scrolling to the end loads the next, older page, and the chart fills in as pages load. While you scroll, a line on the chart marks where you are, the status line shows how far back the loaded entries go, and **Newest** returns to the top. Select an entry to see all its fields, filter on or exclude any of them, find other entries with the same stack trace, or open it in a read-only editor. Cartridge paths in an entry's message link to that file and line in your workspace; paths to cartridges that aren't in the workspace are underlined with dots. **Peek frames** shows each workspace stack frame in a peek view so you can step through them.

The bookmark menu next to **Search** saves the current search, with its words or query, severities, and filters, and runs saved and recent searches again. A saved search keeps its relative period (such as the last 24 hours) so it runs over the latest logs, or an exact range if you choose. Save a search to **This workspace**, or **Shared** to write it to the `b2c-dx.logs.savedSearches` setting in `.vscode/settings.json` so your team can commit and use it. **Run Saved Log Search** runs one from the Command Palette. When more than one instance is configured, the **Instance** menu searches another instance with the same search without changing the workspace's active instance.

#### Metrics and jobs in the Logs Explorer

The Logs Explorer shows logs only until you turn on **Metrics**. With the `sfcc.metrics` scope on the API client, that draws [Metrics API](../cli/metrics) charts on the same time axis as the entry chart. Pick a category (overall, controllers, SCAPI, OCAPI, third-party services, and others), then tick the metrics to chart; each gets its own small line chart with its own scale, and hovering reads every chart at the same time. Click a chart to search a shorter interval around that time, or drag across it to search the period you select (<kbd>Esc</kbd> cancels). To search the logs behind a series over the same time range, for example a controller's requests or the SCAPI requests of one API family, select its name in a chart with several series, or choose **Show logs** on a chart with one. Logs are matched through the thread name, so this is an approximation, and it isn't offered for metrics without a matching thread, such as eCDN.

**Jobs**, off by default, marks job runs on the charts. It reads job executions (the `sfcc.jobs` scope, or OCAPI job execution search) and doesn't need the Metrics API. A run spans its start to its end and is coloured by outcome. Finished platform jobs (`sfcc-` jobs such as catalog statistics) are left out because they run every few minutes, except site archive imports and exports and search indexing; failures and running jobs always show, and **System jobs** adds the rest. Select a job run to search that job's logs over the run.

Select an entry and **Around this entry** shows the metrics for the part of the platform its thread belongs to (a controller, an SCAPI API family, or an OCAPI category) for 30 minutes either side, with the entry's time marked and the value then compared with the typical value. For an entry written by a job, it shows the job run when **Jobs** is on, with or without **Metrics**.

Metrics turn themselves off, with a note and a **Retry** button, when the API client is refused the `sfcc.metrics` scope or access to the tenant, when the organization isn't enrolled in the Metrics API, or when the instance has no short code, tenant ID, and API client. A category that isn't enabled for the organization shows the same note for that category only; the others keep working. They are checked again when the configuration changes. Hide the **Metrics** toggle with `b2c-dx.logs.explorerMetrics`.

In a cartridge script, right-click and choose **Search Logs for This Line** to find errors whose stack traces or messages cite the line under the cursor, or right-click a file in the Explorer and choose **Search Logs for This File**. These searches show errors and fatal errors; add other severities in the Logs Explorer to widen them.

Log tailing also reads from the Logs API when the instance has an API client, short code, and tenant ID, and falls back to log files otherwise. The Logs API needs the `sfcc.logs` OAuth scope; browser sign-in is not supported.

<a :href="logsImage">

![Logs Explorer](./images/logs-explorer.png)

</a>

### Active Instance Status Bar

The bottom-left of the window shows your active instance — the name, the hostname, and a pin icon if you've locked a particular folder as the project root. Click it to switch instances; every view updates instantly. Palette **Start/Stop/Restart Sandbox** commands use this active instance.

### B2C CLI Plugin Support

The extension runs the [B2C CLI](../cli/overview) under the hood, so any plugin you've installed via `b2c plugins install` automatically applies here too. Add a plugin that introduces a new config source, a custom sandbox command, or middleware, and the extension picks it up the next time the workspace loads — no separate plugin registry. See [CLI extensions](../guide/third-party-plugins) for available integrations.

## Next Steps

- [Installation](./installation) — download and install the extension.
- [Connecting to your sandbox](./configuration#connecting-to-a-b2c-instance) — what each feature needs.
