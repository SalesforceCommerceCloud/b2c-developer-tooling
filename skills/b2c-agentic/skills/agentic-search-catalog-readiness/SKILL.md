---
name: agentic-search-catalog-readiness
description: Review a B2C Commerce site's catalog data before Agentic Commerce Search (ACS) onboarding with the beta `b2c agentic-search readiness` commands. Helps the user get one matching set of Business Manager exports for one site (files they already have, an export with `b2c job export`, or Business Manager downloads step by step), runs the local read-only review (47 checks on product IDs, variations, categories, attributes, images, prices, stock, and search settings), summarizes the report, then walks through each finding and each check it could not assess, one at a time. Use this skill whenever the user wants to check, validate, audit, or assess a catalog, product data, or site exports before Agentic Commerce Search onboarding, has a site.zip, catalog.xml, pricebooks.xml, or inventory.xml to check, or asks "is the catalog ready", "what does this readiness report mean", or "why was this check not assessed".
---

# Catalog data readiness

Agentic Commerce Search reads a site's products, categories, attributes, prices, stock, and search settings from B2C Commerce. This skill checks, before onboarding starts, that a site's exports can be read that way. It uses three beta CLI commands that run on the user's local files, make no network calls, and change nothing:

| Command                                           | What it does                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `b2c agentic-search readiness inspect <paths...>` | Lists the catalogs, price books, inventory lists, and sites in the exports, and what a complete review still needs |
| `b2c agentic-search readiness check <paths...>`   | Runs the review (rules version 1.3.0) and writes the report folder                                                 |
| `b2c agentic-search readiness show <report>`      | Summarizes a report, or one check with `--check <error_code>`                                                      |

> **Tip:** If `b2c` is not installed globally, use `npx @salesforce/b2c-cli` instead (for example, `npx @salesforce/b2c-cli agentic-search readiness inspect ./exports`).

The report is the result. This skill gets the review the right inputs, explains what the report says and what it can't say, and ends with what to send the onboarding team. It doesn't replace the onboarding team's own review.

## Rules for the whole run

- Read only. Never change Business Manager or the customer's data. The only jobs the skill runs on the instance are the exports in step 2 (route B), and only when the user agrees.
- Report what the commands report. Don't re-score results or write your own checks in their place. When the report leaves something open, say so.
- Keep exports and reports in the working folder, outside any repository. Never upload or post them. Don't paste raw XML or whole CSV files into the chat: use `inspect` and `show`. Product, category, catalog, and price book IDs are fine.
- Never ask for passwords, client secrets, or access keys in the chat. When instance setup is missing, give the user the command to run in their own terminal, and wait until they say it's done.
- Read what the files and the instance can tell you instead of asking for it: the site IDs from `b2c sites list`, and the site's catalog, price books, and inventory list from `b2c agentic-search readiness inspect`.
- One site, one environment, one export window. Don't mix files from different instances, and don't combine full and incremental catalog exports or two downloads of the same catalog.
- Use the original exports. Don't unzip, rename inside, convert, or edit them; the review reads XML, XML.gz, and ZIP files as they are.
- Never reuse a report folder. `check` refuses to write into one that exists.
- A completed review, exit code 0, or no findings is not launch approval and says nothing about search quality.
- Follow the review gate in step 4 exactly.

## Step 1: Working folder

Use an empty folder outside any repository, for example `catalog-check` in the user's home folder, and work from there. Each round of exports gets its own folder, `exports/<round>`, and each run its own report folder, `reports/<round>`, where `<round>` is the date and time, for example `20261211-1430`.

Check that `b2c agentic-search readiness --help` lists the `inspect`, `check`, and `show` commands. When it doesn't, the installed CLI predates them: update it, or use `npx @salesforce/b2c-cli`.

## Step 2: Get the exports

Ask which route fits:

- **A. The user already has exports.** Native Business Manager files: `site.zip` (Site Import & Export with the site's settings and the metadata), the catalog XML files, `pricebooks.xml`, `inventory.xml`, or a site archive that holds them. Ask which instance and when each file was exported. Copy them unchanged into `exports/<round>`.
- **B. Export with the b2c CLI.** You run the exports with the user's agreement (below).
- **C. Download from Business Manager by hand.** Give the user the screens in [references/EXPORTS.md](references/EXPORTS.md), part 1, and wait for the files in `exports/<round>`.

Ask which instance to review: the one onboarding will read, usually production. A staging catalog can differ from what shoppers see. Every file must come from that instance.

When the user intends to supply only some export types, run the review anyway, and say up front that the report will list the checks it couldn't assess. A file that wasn't supplied is not proof that the data is missing in Business Manager.

### Route B: export with the b2c CLI

Each export runs a job on the instance, usually production, and the CLI deletes the archive from the instance after downloading it. Say so and wait for a yes before the first export. For a large catalog, suggest running the exports off-peak.

1. **Check the instance.** Run `b2c setup inspect --json` and confirm the hostname is the instance to review. When it shows no instance or the wrong one, put this command in your reply (not a pointer to another skill) for the user to run in their own terminal, and wait until they say it's done:

   ```bash
   cd <working folder>
   b2c setup instance create <name> --active
   ```

   It prompts for the instance hostname and the API client ID and secret, and saves them in `dw.json` in the working folder. The API client comes from Account Manager: the customer's admin creates one or names one. It needs the `sfcc.jobs.rw` and `sfcc.sites` scopes, and WebDAV access to Impex. Then run `b2c setup inspect` again. When it still shows no hostname, the command was probably run in another folder; ask the user to run it again from the working folder.
2. **Pick the site.** Run `b2c sites list`, show the IDs, and ask which one.
3. **Export the site settings.** This doesn't need the catalog IDs:

   ```bash
   b2c job export --site <site-id> \
     --site-data site_descriptor,site_preferences,search_settings,sorting_rules \
     --global-data meta_data,sorting_rules \
     --output ./exports/<round>/site.zip
   ```

   This selects only the units the review reads. Don't add `--global-data all` or other site units: they bring users, service credentials, and customer data into the folder and add nothing to the review. The site preferences in this archive can hold API keys, so keep it in the working folder and don't send it on.
4. **Read the site's catalog.** Run `b2c agentic-search readiness inspect ./exports/<round> --site-id <site-id>`. It shows the site's assigned catalog, price books, and inventory list; until step 5 it also lists them as not supplied. The assigned catalog is the storefront catalog. Its products are often defined in a separate master catalog, which the site settings don't name. Ask the user for the master catalog IDs (Business Manager > Merchant Tools > Products and Catalogs > Catalogs lists every catalog). When the user doesn't know, run step 5 with the storefront catalog only. When `inspect` then shows it defines no products, a master catalog is missing: export it on its own with `b2c job export --catalog <master-catalog-id> --output ./exports/<round>/master-catalog.zip`.
5. **Export the catalogs, price books, and inventory.**

   ```bash
   b2c job export --catalog <storefront-catalog-id>,<master-catalog-id> \
     --price-book all --inventory-list all \
     --output ./exports/<round>/catalog-data.zip
   ```

   `all` exports every price book and inventory list on the instance, which catches parent price books. [references/EXPORTS.md](references/EXPORTS.md), part 2, says how to narrow it.

Add `-i <instance>` to each `b2c` command when the CLI has more than one instance set up. A large catalog can take many minutes to export. Run the command in the background when your agent supports that, and don't start a second export while one is running. For errors and sizes, see [references/EXPORTS.md](references/EXPORTS.md), part 2.

### Check the folder before running

For every route, run:

```bash
b2c agentic-search readiness inspect ./exports/<round> --site-id <site-id>
```

With files the user supplied (route A or C), run it first without `--site-id`: it lists the sites in the exports, so you can show them and ask which one rather than asking for the ID. It lists the catalogs (with product counts), price books (with parents), inventory lists, the site's assignments, and, under "Still needed for a complete review", the gaps it can see: an assigned catalog, price book, parent price book, or inventory list that isn't in the folder, no metadata file, or no catalog that defines products. Tell the user about each gap and offer to get the missing export. When the user goes ahead without it, the checks that need it come back "not assessed". An "Errors" section means `check` would stop on those files; fix them first.

## Step 3: Run the review

```bash
b2c agentic-search readiness check ./exports/<round> --site-id <site-id> --output ./reports/<round>
```

Always pass `--site-id`. Without it, when the exports hold more than one site, the review doesn't stop: the checks that need the site come back not assessed, asking to rerun with `--site-id`. The review uses every catalog in the folder. Add `--catalog-id <id>` (repeatable) only to leave out a catalog that doesn't belong to this site, and confirm the list with the user first. Large exports can take many minutes; run it in the background when your agent supports that. `--json` prints the report directory and the full report for scripts.

The exit code says what happened:

| Exit code | Meaning                                                    | What to do                                                               |
| --------- | ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| 0         | The review ran and flagged no checks                       | Go to step 4. Checks can still be not assessed.                          |
| 1         | The review ran and flagged checks                          | Go to step 4.                                                            |
| 2         | An input problem stopped the review; no report was written | Read the message and fix the input (below). Rerun with a new `--output`. |

Common exit 2 messages:

- **The report directory … already exists.** The `--output` folder is already there. Use a new round name; don't delete the earlier report.
- **`site_scope_missing` or `catalog_scope_missing`.** The `--site-id` or `--catalog-id` doesn't match the files. Compare it with the `inspect` output.
- **`conflicting_site_settings`.** Two site exports that disagree are in the folder, usually from different rounds or instances. Keep one matching set.
- **`native_exports_missing`.** The folder holds no native exports. Check the folder path and the files in it.
- **The decompressed XML byte limit was exceeded** (512 MiB by default). Rerun with `--max-bytes <bytes>` set just above the total, after telling the user the size: the review holds much of the catalog in memory, and a multi-gigabyte export can need several times its size in RAM. For **the XML file-count limit was exceeded**, more than 1,000 XML files, set `--max-files`.
- **A file isn't a native export, or a catalog lacks a `catalog-id`.** The file was edited, converted, or produced by another tool. Get the original export again; don't fix the file.
- **`invalid_xml`, or a file can't be read.** It is truncated or still downloading. Download it again.

## Step 4: Summarize, then the review gate

Run:

```bash
b2c agentic-search readiness show ./reports/<round>
```

Tell the user, briefly:

- whether the review completed, and the counts of checks: failed, to review, passed, not assessed, not applicable;
- how many flagged checks are BLOCKING and how many are WARNING, without listing them;
- how many checks were not assessed, and the warnings, if any, in one line;
- where the report is: `reports/<round>/results.html`, to open in a browser.

Don't list the findings one by one, recommend fixes, or suggest more exports yet. `check` prints its own next steps when it finishes; don't repeat them here. Then ask exactly this question:

> The review is complete. Would you like help reviewing the findings and coverage limitations one by one?

Ask it even when nothing was flagged: the checks that weren't assessed still need a review.

## Step 5: One item at a time

When the user says yes, go through the items in the order `show` lists them: the flagged checks (BLOCKING first), then the checks not assessed (the ones marked "required for this review" first). For each item, run:

```bash
b2c agentic-search readiness show ./reports/<round> --check <error_code>
```

Then:

1. State the report's evidence: what the check found, how many of how many, a few example IDs, and the catalog or site. When a flagged check also shows "Not verified; still needs", it covers only part of the data; say the rest wasn't verified.
2. Say what that establishes and what it doesn't, using [references/REVIEW.md](references/REVIEW.md) and the check's row in [references/VALIDATIONS.md](references/VALIDATIONS.md).
3. Ask whether to go on to the next item.

Don't prescribe Business Manager changes unless the user asks what to do next. When they ask, start from the check's "What to do" steps. A WARNING can be intentional setup: don't tell the user to rename IDs or change settings just because one exists. For the full list of affected items, point to `reports/<round>/affected-products.csv` rather than printing it.

For a check not assessed, say which of these it is (REVIEW.md has the details):

- **An export is missing.** Name the export, and offer to get it and run again.
- **The data doesn't record it.** Customer intent, such as the launch languages, the primary price book, or which products must be in stock, isn't in the exports. Running again won't change it; note it as a question for the merchant or the onboarding team.
- **Specific products stopped the check.** The summary shows "stopped by N named items": the missing inputs name products, not a whole export. The check ran, and these products kept it from completing. Say so plainly, rather than letting "not assessed" sound like it never ran, and name the products. Variation checks use explicit JSON status `partial` when some comparisons passed but gaps remain. When the report shows "partially assessed", state the retained assessed counts and that no issues were found in those comparisons; other comparisons remain unverified. Otherwise, do not infer how much was checked. Do not call the full catalog passed.

"Not assessed" is neither a pass nor a fail.

The HTML report lists optional coverage limitations in separate expandable **Checks partially assessed** and **Checks not assessed** sections, omitting empty sections. Required missing information stays under **Information Needed**.

## Step 6: Wrap up

Tell the user what is in the working folder: the exports in `exports/<round>`, and the report in `reports/<round>` (`results.html`, `results.json`, `checks.csv`, and `affected-products.csv` when a check has affected items).

**Send to the onboarding team:** `results.html` (or `checks.csv`), the rules version (1.3.0, shown by `show`), the site ID, the instance, and the export date. When they ask for the exports, send only the catalog, price book, and inventory files (from route B, `catalog-data.zip`). Don't send the site archive: its site preferences can hold API keys, and a full Business Manager site export also holds users and service credentials.

**After fixes:** export fresh files into a new `exports/<round>` and run again into a new `reports/<round>`. Keep the earlier rounds. Take any configuration question the report can't settle to the site owner or the onboarding team.

The folder holds customer data: keep it out of version control, and delete it when the customer asks. `dw.json` in the working folder holds the API client secret. When the instance was set up only for this review, the user removes it from `dw.json` with `b2c setup instance remove <name>` when it's no longer needed.

## Related Skills

- `b2c-cli:b2c-config` - Instance setup, credentials, and configuration precedence
- `b2c-cli:b2c-job` - Job runs, job logs, and site archive exports
- `b2c-cli:b2c-site-import-export` - Site archive structure and metadata XML
