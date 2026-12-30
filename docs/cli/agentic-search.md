---
description: Check an Agentic Commerce Search discovery questionnaire with b2c agentic-search questionnaire, and review downloaded Business Manager exports for data problems with b2c agentic-search readiness.
---

# Agentic Search Commands

::: warning Beta
The `agentic-search` commands are in beta. Checks, output fields, and flags may change before they are stable.
:::

Tools for onboarding a site to Agentic Commerce Search. The `agentic-search questionnaire` commands check the discovery questionnaire that a customer or partner fills in before onboarding. They read the form, find missing, placeholder, and invalid answers, and write a report of what to fill in and why, then a completed copy once every required answer is filled in.

The commands run locally on the file you give them. They need no credentials or instance, and they don't read or change any configuration. Storefront usernames and passwords are kept as written, because the form asks for them; an answer that they won't be shared, or will be shared separately, is accepted. API keys, client secrets, and tokens, which the form doesn't ask for, are replaced with `<provided, redacted>` when the form is read and never appear in any output. Keep the form and the files the commands write out of version control: they contain site configuration and contact details.

The `agentic-search-questionnaire` skill in the `b2c-agentic` plugin uses these commands to check a form and work through the gaps in chat.

The `agentic-search readiness` commands review a site's downloaded Business Manager exports. See [Readiness review](#readiness-review).

## Reading the form

The commands read `.docx`, `.html`, and Markdown (`.md`) files of the current questionnaire template. They match each answer to its question by the Ref number and the question text, and they read answers the way people fill in the form:

- Placeholder text left unchanged, such as `Name / email` or `Month, year`, counts as missing.
- A checkbox can be ticked (`[x]`, `☒`, `✓`), or an option can be shown as chosen by bold, highlighting, striking through the other options, or deleting them.
- Questions that only apply after a specific answer, such as the vendor when the current search is third-party, are marked not applicable otherwise.
- Answers such as `[TBD]`, "pending", or "will be provided" are incomplete.
- Lines starting with `TO DO` are notes for the form's preparers and are ignored.

When an answer can't be read with confidence, for example two options ticked with a note, its status is `unsure` with a reason. Pass a decision for it with `--decisions`.

## Common questionnaire flags

`questionnaire check`, `report`, and `complete` accept these flags:

| Flag          | Description                                                                                            | Default |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------- |
| `--answers`   | Markdown file of answers given in chat: a table with `Ref`, `Field`, `Form said`, and `Answer` columns |         |
| `--decisions` | JSON file of decisions for answers marked `unsure`                                                     |         |
| `--date`      | Date to check against, as `YYYY-MM-DD` (for example, whether the go-live date is in the past)          | today   |

A chat answer is used only while the form still says what the `Form said` column records. Once the form changes, the form's answer is used and the field's `chatAnswerIgnored` explains why. Each answer starts with `Added:`, `Corrected:`, or `Open:`; an `Open:` answer keeps the field incomplete.

A decisions file sets the status of a field by its ID:

```json
{
  "fields": {
    "activity.source": {"status": "complete", "reason": "The note says which source to use first."}
  }
}
```

## b2c agentic-search questionnaire read

Print the questionnaire as Markdown. With `--json`, print the parsed sections and rows.

### Usage

```bash
b2c agentic-search questionnaire read <form>
```

### Arguments

| Argument | Description                                     | Required |
| -------- | ----------------------------------------------- | -------- |
| `form`   | Questionnaire file (`.docx`, `.html`, or `.md`) | Yes      |

## b2c agentic-search questionnaire check

Check every question and print the ones still to fill in. With `--json`, print the full result: the status (`complete` or `incomplete`), counts, and for every field its `ref`, `id`, `status`, `key` (required), `formSays`, `reason`, `toFill`, `ask`, `whyItMatters`, `whereToFind`, and `whomToAsk`, plus the answers to review and follow-ups.

A field's status is `complete`, `incomplete`, `invalid`, `missing`, `not-applicable`, or `unsure`. The form is complete when every required field that applies is complete.

### Usage

```bash
b2c agentic-search questionnaire check <form> [--answers <file>] [--decisions <file>]
```

### Examples

```bash
# Check a form
b2c agentic-search questionnaire check questionnaire.docx

# Check it again with the answers given in chat and the decisions for unsure answers
b2c agentic-search questionnaire check questionnaire.docx --answers answers-from-chat.md --decisions decisions.json --json
```

## b2c agentic-search questionnaire report

Write a self-contained HTML report that can be shared with the teams who need to fill something in. It lists the fields to fill in grouped by whom to ask, required ones first, each with why it matters and where to find the answer, then the answers to review, the answers that will lead to follow-up questions, and the complete questions. Each run writes a new file, `validation-report-<YYYY-MM-DD>.html`, adding `-2`, `-3`, and so on instead of overwriting an earlier report.

### Usage

```bash
b2c agentic-search questionnaire report <form> [--output-dir <dir>]
```

### Flags

| Flag                 | Description                      | Default                       |
| -------------------- | -------------------------------- | ----------------------------- |
| `--output-dir`, `-o` | Directory to write the report to | The questionnaire's directory |

## b2c agentic-search questionnaire complete

Write a completed copy of the form as `questionnaire-completed.docx` and `questionnaire-completed.html`. The copy keeps the form's sections and rows, adds each chat answer to its row, and lists the changes from the original and any answers that don't match a question. The command fails while the form is incomplete or a required answer is `unsure`.

### Usage

```bash
b2c agentic-search questionnaire complete <form> [--answers <file>] [--output-dir <dir>] [--force]
```

### Flags

| Flag                 | Description                              | Default                       |
| -------------------- | ---------------------------------------- | ----------------------------- |
| `--output-dir`, `-o` | Directory to write the completed copy to | The questionnaire's directory |
| `--force`, `-f`      | Overwrite an existing completed copy     | `false`                       |

---

## Readiness review

The `agentic-search readiness` commands review a site's downloaded Business Manager exports before Agentic Commerce Search onboarding. They check product IDs, product links and variations, categories, content, images, prices, inventory, activation schedules, custom attributes, and search refinement and sorting settings: 47 checks in rules version 1.3.0.

The review runs locally on the files you supply. It needs no credentials or instance, makes no network requests, and changes nothing. It reads the exports as Business Manager writes them: catalog, price book, and inventory list XML (`.xml` or `.xml.gz`), and site archives (`.zip`) from Site Import & Export or [`b2c job export`](./jobs.md#b2c-job-export).

Product ID findings for emoji, control characters, and other non-ASCII characters show Unicode code points, such as `U+1F600`, rather than character names. Internal whitespace findings use labels such as `contains regular spaces`.

A typical review:

```bash
# 1. Export the site settings, then the catalogs, price books, and inventory
b2c job export --site RefArch \
  --site-data site_descriptor,site_preferences,search_settings,sorting_rules \
  --global-data meta_data,sorting_rules \
  --output ./exports/round-1/site.zip
b2c job export --catalog storefront-catalog,master-catalog \
  --price-book all --inventory-list all \
  --output ./exports/round-1/catalog-data.zip

# 2. See what the exports hold and what a complete review still needs
b2c agentic-search readiness inspect ./exports/round-1 --site-id RefArch

# 3. Run the review
b2c agentic-search readiness check ./exports/round-1 --site-id RefArch --output ./reports/round-1

# 4. Read the results
b2c agentic-search readiness show ./reports/round-1
b2c agentic-search readiness show ./reports/round-1 --check missing_image_url
```

Keep `site.zip` in the working folder and don't send it on: its site preferences can hold API keys. The catalog, price book, and inventory files in `catalog-data.zip` are the ones to share when the onboarding team asks for the exports.

The `agentic-search-catalog-readiness` skill in the `b2c-agentic` plugin walks through the same steps, including the Business Manager screens for exporting by hand. See [Agent Skills](/guide/agent-skills).

---

## b2c agentic-search readiness inspect

List the catalogs, price books, inventory lists, and sites in a set of exports, and what a complete review still needs. Run it before `check` to find missing exports.

### Usage

```bash
b2c agentic-search readiness inspect <paths...>
```

### Arguments

| Argument | Description                                                                           | Required |
| -------- | ------------------------------------------------------------------------------------- | -------- |
| `paths`  | Export files (`.xml`, `.xml.gz`, `.zip`) or directories that hold them. Accepts many. | Yes      |

### Flags

In addition to [global flags](./index#global-flags):

| Flag              | Description                                                    | Default               |
| ----------------- | -------------------------------------------------------------- | --------------------- |
| `--site-id`, `-s` | Compare only this site's assignments with the supplied exports |                       |
| `--max-bytes`     | Largest total of decompressed XML to read, in bytes            | `536870912` (512 MiB) |
| `--max-files`     | Most XML files to read, including archive members              | `1000`                |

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

| Argument | Description                                                                           | Required |
| -------- | ------------------------------------------------------------------------------------- | -------- |
| `paths`  | Export files (`.xml`, `.xml.gz`, `.zip`) or directories that hold them. Accepts many. | Yes      |

### Flags

In addition to [global flags](./index#global-flags):

| Flag                 | Description                                                                                                                  | Default                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `--site-id`, `-s`    | Site to review. When the exports hold more than one site and none is selected, the checks that need a site are not assessed. |                                                  |
| `--catalog-id`, `-c` | Catalog to review. Repeatable.                                                                                               | Every supplied catalog                           |
| `--output`, `-o`     | New directory for the report. When the directory exists, the command stops before reading the exports.                       | `reports/<time>-<random>` next to the first path |
| `--max-bytes`        | Largest total of decompressed XML to read, in bytes                                                                          | `536870912` (512 MiB)                            |
| `--max-files`        | Most XML files to read, including archive members                                                                            | `1000`                                           |

### Report

The report directory holds:

| File                    | Contents                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `results.html`          | The report to read: flagged checks by area, with evidence, the affected share, and correction steps, and the checks that could not be assessed |
| `results.json`          | Every check result, for tools. Read it with `b2c agentic-search readiness show`.                                                               |
| `checks.csv`            | One row per check: status, severity, and counts                                                                                                |
| `affected-products.csv` | Every affected item per check. Written only when a check has affected items.                                                                   |

Each check is identified by its canonical `error_code` in JSON and CSV reports and by the same error code with `--check`. Short and long description checks have distinct codes: `content_short_description_coverage` and `content_long_description_coverage`.

The `attribute_type_mismatch` check compares custom attribute values with their declared types, including numeric, boolean, date, and email types, and checks single-value and multiple-selection constraints.

The `variant_definition_missing` check flags a product's references to variants or variation groups whose definitions are absent from the supplied catalogs. It does not check whether a variant's parent is missing. Confirm that all relevant catalogs were exported before changing product relationships.

The `image_path_invalid` check flags empty image references, control characters, and unsupported or malformed URLs. Native relative image paths are accepted. This check does not establish whether an image exists or is reachable.

A review that completes with no flagged checks is not a launch approval. The exports cannot show customer intent, such as launch languages or which products must be in stock, and a passed check says nothing about data that was not supplied.

### Numeric Comparisons

Quantity and price validation, numeric enum matching, and numeric bounds comparisons accept plain ASCII decimals such as `-12.50`, with optional surrounding whitespace. They use standard JavaScript number precision, so very precise values can round and extremely small values can become zero. Exponent notation (`1e3`), underscores, non-ASCII digits, and values that overflow to infinity are not supported by these comparisons. Attribute type validation is separate: a valid double written with an exponent is left unassessed for bounded comparison, not reported as out of bounds.

### Finding Status

Each check can be in one of the following states:

| Status             | Description                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **passed**         | The check processed all comparison units (for example, products or variants) in the data set and successfully validated all.                    |
| **failed**         | One or more units in the data set failed with a blocking finding.                                                                               |
| **to review**      | One or more units in the data set failed with a non-blocking finding.                                                                           |
| **partial**        | One or more units passed but one or more units could not be checked due to a data gap or missing business decision.                             |
| **not assessed**   | The check could not check any units due to a data gap or missing business decision. Not assessed does not mean that the check passed or failed. |
| **not applicable** | The check did not run because it was not applicable against the data set.                                                                       |

### Exit Codes

| Code | Meaning                                                                 |
| ---- | ----------------------------------------------------------------------- |
| `0`  | The review ran and flagged no checks                                    |
| `1`  | The review ran and flagged at least one check                           |
| `2`  | An input problem or an error stopped the review. No report was written. |

With `--json`, the command returns the report directory and the full report (`{reportDirectory, report}`) and uses the same exit codes.

---

## b2c agentic-search readiness show

Summarize a report in the terminal, or show the details of one check.

### Usage

```bash
b2c agentic-search readiness show <report>
```

### Arguments

| Argument | Description                                                                              | Required |
| -------- | ---------------------------------------------------------------------------------------- | -------- |
| `report` | Report directory written by `agentic-search readiness check`, or its `results.json` file | Yes      |

### Flags

In addition to [global flags](./index#global-flags):

| Flag      | Description                                                                  | Default |
| --------- | ---------------------------------------------------------------------------- | ------- |
| `--check` | Show the details of this check (error code, for example `missing_image_url`) |         |

### Output

The summary shows whether the review is complete, the count of checks by status, the flagged checks in report order (BLOCKING first) with the share of the data each affects, and the checks that were not assessed with what each needs. It marks a flagged check that covers only part of the data, and a check that named items stopped.

With `--check`, it shows the check's description, impact, affected share and examples, the correction steps, and every missing input. With `--json`, it returns the report, or the one check.

The command exits with status 2 when the report cannot be read or has no such check.

Reports use schema version 2. If a report was generated with an earlier version, run `b2c agentic-search readiness check` again with the original exports to generate a new report.
