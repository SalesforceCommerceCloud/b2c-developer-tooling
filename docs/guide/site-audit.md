---
description: Check whether a Storefront Next storefront is ready to launch. Your AI assistant measures the deployed home, category, and product pages, checks performance, SEO, security, and best-practice rules against the measurements and your source code, and reports launch readiness in a local dashboard.
---

# Site Audit

Check whether your Storefront Next storefront is ready to launch. Ask your AI assistant to audit the deployed storefront from your project folder. The assistant measures representative pages and checks the results, together with your source code, against performance, SEO, security, and best-practice rules. You get a launch-readiness report with findings, measured values, and where to fix each problem.

Run an audit before you launch, and again after significant changes such as a new theme, new integrations, or an SDK upgrade.

<ExamplePrompt>

> We plan to launch our storefront at https://www.example.com. Run a site audit and tell me what we need to fix before launch.

</ExamplePrompt>

## What the Audit Checks

The audit covers three pages of your deployed storefront: the home page, a category page (product listing page, or PLP), and a product page (product detail page, or PDP). It measures each page in a browser with Lighthouse and also inspects your project's source code and production build.

| Category       | Examples                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Performance    | Core Web Vitals budgets (LCP, CLS, TBT), time to first byte, JavaScript and page data size, image sizing and priority, font loading, caching, compression |
| SEO            | Page titles, meta descriptions, canonical URLs, language and region links (`hreflang`), structured data, search engine indexing                           |
| Security       | Security headers, Content Security Policy, HTTPS-only header (HSTS), secrets exposed to the browser, unsanitized HTML, known dependency vulnerabilities   |
| Best practices | Server-side data loading, error pages, B2C Commerce API calls through the SDK clients, no mock or demo integrations left in production                    |

Scripts decide the rules that measurements can answer, such as performance budgets and response headers. Your assistant evaluates the rest, such as how the source code loads data, against the same rule definitions.

The report gives a launch result (go, go with fixes, or no-go) and lists its findings by severity. It also lists rules it couldn't verify, such as bundle checks when the project wasn't built, and pages that couldn't be measured.

## Prerequisites

- **A deployed storefront** reachable over HTTPS. The audit measures the live site, not a local development server. To deploy, see [Work with Deployments](./storefront-next#work-with-deployments).
- **The storefront's Storefront Next project** on your machine, using `@salesforce/storefront-next-dev` 1.5.0 or later. This package provides the [`sfnext` CLI](https://developer.salesforce.com/docs/commerce/sfnext/guide/sfnext-cli.html), which runs the audit.
- **Node.js and pnpm** at the versions your project requires. Current Storefront Next projects require Node.js 24 or later.
- **An AI assistant that can run shell commands**, such as Claude Code, Codex, Cursor, or GitHub Copilot, with the B2C MCP or the Storefront Next skills (see the next section).
- **About 180 MB of disk space and network access** for the first audit on a machine, which downloads a Chromium browser for measurement.

## Give Your Assistant the Audit Skill

The audit is the `sfnext-site-audit` skill in the `storefront-next` skill collection. Use either option:

- **The [B2C MCP](/mcp/).** It gives your assistant the Storefront Next skills, including the audit, with no separate skills installation.
- **The `storefront-next` skills**, installed directly in your assistant. For example, in Claude Code:

  ```bash
  claude plugin marketplace add SalesforceCommerceCloud/b2c-developer-tooling
  claude plugin install storefront-next@b2c-developer-tooling
  ```

  For Codex, Cursor, GitHub Copilot, and other assistants, see [Agent Skills](./agent-skills#quick-start). Start a new assistant session after installing.

## Prepare Your Project

Run these commands from your project's root folder.

1. **Check that your project includes the audit.** This command prints its help when your `sfnext` CLI version supports the audit:

   ```bash
   pnpm exec sfnext audit prepare --help
   ```

   If it prints `Command audit:prepare not found`, upgrade `@salesforce/storefront-next-dev` to 1.5.0 or later. An upgrade can include other changes, so check `docs/COMPATIBILITY.md` in your project first.

2. **Exclude the audit folder from source control.** The audit stores its data in `.site-audit/` in your project. Projects created with version 1.5.0 or later already exclude it. For older projects, add this line to `.gitignore`:

   ```text
   .site-audit/
   ```

## Run the Audit

::: tip Start from your project folder
Open your AI assistant in the root folder of your storefront's Storefront Next project. The audit checks the project's source code and build as well as the deployed pages, so the findings can point to the files to fix. Use the project version that's deployed. The audit doesn't compare your source with the live site, so if they differ, findings can point to code that isn't deployed.
:::

Ask your assistant to audit your storefront's address:

<ExamplePrompt>

> Run a site audit of our storefront at https://www.example.com.

</ExamplePrompt>

The assistant finds a category page and a product page from your home page and tells you which three pages it will audit. You can replace any of them before the audit starts, or name the pages in your request. A full audit takes about 30 minutes. During that time, the assistant:

1. Opens a local dashboard in your browser, at `http://localhost:8787` by default, where you can follow progress.
2. Asks before installing the project's dependencies and building it. The build replaces the contents of the project's `build/` folder. If you prefer not to build, say so: the report then lists the JavaScript bundle checks as not verified.
3. Measures each page, which takes about five minutes per page.
4. Evaluates the remaining rules against your source code.
5. Opens the final report and summarizes the launch result and the most important findings.

For more consistent performance measurements, ask the assistant to measure each page three times. This lengthens the audit.

The audit reports problems but doesn't change your code. After the audit, ask your assistant to fix the findings you choose:

<ExamplePrompt>

> Fix the Total Blocking Time finding on the home page. Explain the cause and show me the proposed change before you edit any files.

</ExamplePrompt>

### Review Earlier Audits

To reopen the dashboard, run this command from the project's root folder:

```bash
pnpm exec sfnext audit serve
```

It opens the latest audit. Use the dashboard's run list to view or delete earlier audits.

## Troubleshooting

| Problem                                                            | Solution                                                                                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Command audit:prepare not found`                                  | Upgrade `@salesforce/storefront-next-dev` to 1.5.0 or later. See [Prepare Your Project](#prepare-your-project).                                                                               |
| The Chromium download fails                                        | A proxy or firewall usually blocks it. Set `HTTPS_PROXY`. If your proxy inspects TLS traffic, also set `NODE_EXTRA_CA_CERTS` to your organization's CA certificate. Then run the audit again. |
| On Linux, every page fails because Chromium can't start            | Install Chromium's system libraries with `sudo pnpm exec playwright install-deps chromium`, then run the audit again.                                                                         |
| Port 8787 is in use                                                | The assistant starts the dashboard on another port, such as 8788. Open the URL it gives you.                                                                                                  |
| A page couldn't be measured                                        | The report lists the page as a coverage gap. Check that the page loads in a browser, then run the audit again.                                                                                |
| The build fails                                                    | The audit continues and lists the bundle checks as not verified. Fix the build, then run the audit again.                                                                                     |
| The assistant stops because `.site-audit/` isn't excluded from git | Add `.site-audit/` to `.gitignore`. If files in that folder are already tracked, stop tracking them with `git rm -r --cached .site-audit`, then run the audit again.                          |

## Privacy and Data

- The audit reads your project without changing your source code. It only installs dependencies and rebuilds `build/`, and asks before doing either.
- Measurements and reports stay on your machine in `.site-audit/`. Don't commit that folder.
- The `sfnext audit prepare` and `sfnext audit finalize` commands send anonymous usage data to Salesforce: the command and its duration, counts such as the number of pages and findings by severity, the launch result, the operating system and Node.js version, and an anonymous installation ID. They don't send URLs, page names, file paths, finding details, or error messages. To turn this off, set the `SF_DISABLE_TELEMETRY` or `SFCC_DISABLE_TELEMETRY` environment variable to `true` before you run the audit.

## Next Steps

- [Storefront Next](./storefront-next) - Manage environment variables, tail logs, and work with deployments.
- [Launch Your Storefront Next](https://developer.salesforce.com/docs/commerce/sfnext/guide/sfnext-mrt-launch-storefront.html) - Configure vanity domains and routing, and launch to production.
- [Agent Skills](./agent-skills) - Install the Storefront Next skills in your assistant.
