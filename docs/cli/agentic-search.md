---
description: Review downloaded Business Manager exports for data problems that affect Agentic Commerce Search, offline and without changing the instance.
---

# Agentic Search Commands

Commands for preparing B2C Commerce data for Agentic Commerce Search.

::: warning Beta
The `agentic-search readiness` commands are in beta. Their output, the report format, and the checks they run can change between minor releases.
:::

The `agentic-search readiness` commands review a site's downloaded Business Manager exports before Agentic Commerce Search onboarding. They check product IDs, online and searchable flags, product links and variations, categories, content, images, prices, inventory, activation dates, custom attributes, and search refinement and sorting settings: 60 checks in rules version 1.2.0.

The review runs locally on the files you supply. It needs no credentials or instance, makes no network requests, and changes nothing. It reads the exports as Business Manager writes them: catalog, price book, and inventory list XML (`.xml` or `.xml.gz`), and site archives (`.zip`) from Site Import & Export or [`b2c job export`](./jobs.md#b2c-job-export).

A typical review:

```bash
# 1. Export the site settings, price books, and inventory, then the catalogs
b2c job export --site RefArch \
  --site-data site_descriptor,site_preferences,search_settings,sorting_rules \
  --global-data meta_data,sorting_rules \
  --price-book all --inventory-list all \
  --output ./exports/round-1/site.zip
b2c job export --catalog storefront-catalog,master-catalog --output ./exports/round-1/catalogs.zip

# 2. See what the exports hold and what a complete review still needs
b2c agentic-search readiness inspect ./exports/round-1 --site-id RefArch

# 3. Run the review
b2c agentic-search readiness check ./exports/round-1 --site-id RefArch --output ./reports/round-1

# 4. Read the results
b2c agentic-search readiness show ./reports/round-1
b2c agentic-search readiness show ./reports/round-1 --check missing_image_url
```

The `b2c-agentic-search-readiness` agent skill walks through the same steps, including the Business Manager screens for exporting by hand. See [Agent Skills](/guide/agent-skills).

---

## b2c agentic-search readiness inspect

List the catalogs, price books, inventory lists, and sites in a set of exports, and what a complete review still needs. Run it before `check` to find missing exports.

### Usage

```bash
b2c agentic-search readiness inspect <paths...>
```

### Arguments

| Argument | Description | Required |
|----------|-------------|----------|
| `paths` | Export files (`.xml`, `.xml.gz`, `.zip`) or directories that hold them. Accepts many. | Yes |

### Flags

In addition to [global flags](./index#global-flags):

| Flag | Description | Default |
|------|-------------|---------|
| `--site-id`, `-s` | Compare only this site's assignments with the supplied exports | |
| `--max-bytes` | Largest total of decompressed XML to read, in bytes | `536870912` (512 MiB) |
| `--max-files` | Most XML files to read, including archive members | `1000` |

### Output

The command lists each file it read, then the catalogs (with product, category, and assignment counts), price books (with currency and parent), inventory lists, and sites (with their assigned catalog, price books, inventory list, and locales). It ends with the gaps it can see, such as an assigned catalog, price book, parent price book, or inventory list that is not in the exports, no product attribute definitions, or no catalog that defines products.

Files that `check` cannot read are listed under **Errors**, and the command exits with status 2. With `--json`, it returns the same inventory as an object.

---

## b2c agentic-search readiness check

Run every check on the supplied exports and write a report.

### Usage

```bash
b2c agentic-search readiness check <paths...>
```

### Arguments

| Argument | Description | Required |
|----------|-------------|----------|
| `paths` | Export files (`.xml`, `.xml.gz`, `.zip`) or directories that hold them. Accepts many. | Yes |

### Flags

In addition to [global flags](./index#global-flags):

| Flag | Description | Default |
|------|-------------|---------|
| `--site-id`, `-s` | Site to review. When the exports hold more than one site and none is selected, the checks that need a site are not assessed. | |
| `--catalog-id`, `-c` | Catalog to review. Repeatable. | Every supplied catalog |
| `--output`, `-o` | New directory for the report. The command refuses to write into a directory that exists. | `reports/<time>-<random>` next to the first path |
| `--max-bytes` | Largest total of decompressed XML to read, in bytes | `536870912` (512 MiB) |
| `--max-files` | Most XML files to read, including archive members | `1000` |

### Report

The report directory holds:

| File | Contents |
|------|----------|
| `results.html` | The report to read: flagged checks by area, with evidence, the affected share, and correction steps, and the checks that could not be assessed |
| `results.json` | Every check result, for tools. Read it with `b2c agentic-search readiness show`. |
| `checks.csv` | One row per check: status, severity, and counts |
| `affected-products.csv` | Every affected item per check. Written only when a check has affected items. |

Each check is identified by its canonical `error_code` in JSON and CSV reports and by the same error code with `--check`. Short and long description checks have distinct codes: `content_short_description_coverage` and `content_long_description_coverage`.

The `price_record_invalid` check flags price entries with missing product IDs or malformed numeric amounts or percentages. It does not flag a price solely because it is negative.

The `attribute_type_mismatch` check compares custom attribute values with their declared types, including numeric, boolean, date, and email types, and checks single-value and multiple-selection constraints.

The `variant_definition_missing` check flags a product's references to variants or variation groups whose definitions are absent from the supplied catalogs. It does not check whether a variant's parent is missing. Confirm that all relevant catalogs were exported before changing product relationships.

The `image_path_invalid` check flags empty image references, control characters, and unsupported or malformed URLs. Native relative image paths are accepted. This check does not establish whether an image exists or is reachable.

A review that completes with no flagged checks is not a launch approval. The exports cannot show customer intent, such as launch languages or which products must be in stock, and a passed check says nothing about data that was not supplied.

### Finding Status

Each check can be in one of the following states:

| Status | Description |
|---|---|
| **passed** | The check processed all comparison units (for example, products or variants) in the data set and successfully validated all. |
| **failed** | One or more units in the data set failed with a blocking finding. |
| **to review** | One or more units in the data set failed with a non-blocking finding. | 
| **partial** | One or more units passed but one or more units could not be checked due to a data gap or missing business decision. |
| **not assessed** | The check could not check any units due to a data gap or missing business decision. Not assessed does not mean that the check passed or failed. |
| **not applicable** | The check did not run because it was not applicable against the data set. |


### Exit Codes

| Code | Meaning |
|------|---------|
| `0` | The review ran and flagged no checks |
| `1` | The review ran and flagged at least one check |
| `2` | An input problem or an error stopped the review. No report was written. |

With `--json`, the command returns the report directory and the full report (`{reportDirectory, report}`) and uses the same exit codes.

---

## b2c agentic-search readiness show

Summarize a report in the terminal, or show the details of one check.

### Usage

```bash
b2c agentic-search readiness show <report>
```

### Arguments

| Argument | Description | Required |
|----------|-------------|----------|
| `report` | Report directory written by `agentic-search readiness check`, or its `results.json` file | Yes |

### Flags

In addition to [global flags](./index#global-flags):

| Flag | Description | Default |
|------|-------------|---------|
| `--check` | Show the details of this check (error code, for example `missing_image_url`) | |

### Output

The summary shows whether the review is complete, the count of checks by status, the flagged checks in report order (BLOCKING first) with the share of the data each affects, and the checks that were not assessed with what each needs. It marks a flagged check that covers only part of the data, and a check that named items stopped.

With `--check`, it shows the check's description, impact, affected share and examples, the correction steps, and every missing input. With `--json`, it returns the report, or the one check.

The command exits with status 2 when the report cannot be read or has no such check.

Reports use schema version 2. If a report was generated with an earlier version, run `b2c agentic-search readiness check` again with the original exports to generate a new report.
