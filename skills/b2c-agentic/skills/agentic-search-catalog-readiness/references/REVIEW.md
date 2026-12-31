# Reading the report

How to explain a report written by `b2c agentic-search readiness check` (rules version 1.3.0). Explain only what the report establishes. [VALIDATIONS.md](VALIDATIONS.md) lists every check with its error code and potential impact.

## Contents

- [Statuses](#statuses)
- [Severity](#severity)
- [Is the review complete?](#is-the-review-complete)
- [Input warnings](#input-warnings)
- [Checks not assessed](#checks-not-assessed)
- [What the report can't establish](#what-the-report-cant-establish)
- [Files in the report folder](#files-in-the-report-folder)

## Statuses

| Status         | Meaning                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| failed         | The check found the problem in the supplied data. It is a finding, with a severity.                                                               |
| review         | The check found something to confirm in Business Manager. Shown with the findings.                                                                |
| passed         | The check ran on the supplied data and found nothing. It says nothing about data not supplied.                                                    |
| not assessed   | The check couldn't complete: an export, a setting, or a business decision is missing, or specific products stopped it. Neither a pass nor a fail. |
| not applicable | The supplied data has nothing this check applies to (for example, no product sets).                                                               |

## Severity

- **BLOCKING:** a clear product-ID defect, such as a control character or emoji in an ID, that needs fixing before onboarding goes on.
- **WARNING:** a compatibility risk, or setup that may be intentional. Review it with the site owner. Don't tell the user to rename IDs or change settings only because a warning exists. Duplicate IDs require export verification before correction. Internal spaces and other non-ASCII characters in IDs are warnings; Unicode or emoji in product text are not ID problems.

The report's order within a severity is the checker's own review order. Don't re-rank findings by your own judgment of impact.

## Is the review complete?

`b2c agentic-search readiness show` prints both from `results.json`, as **Review** and **All N checks assessed**:

- **Review complete** (`assessment_complete`): every check in the fixed baseline ran (`review_scope.required_check_ids`), and the checker found no gap in the selected scope. A complete review can still have BLOCKING and WARNING findings.
- **All registered checks assessed** (`all_registered_checks_assessed`): every one of the 47 checks ran. This is often "no" even for a complete review, because some checks need data the exports don't hold.

When the review isn't complete, `review_scope.incomplete_check_ids` lists the baseline checks that didn't run, and `review_scope.scope_gaps` says why. Say so before discussing any finding: the results cover only part of what the files should support.

## Input warnings

Printed under "Warnings" by `show`, and listed in the HTML report. They are about the files, not about the customer's data.

| Code                          | Meaning                                                                                                                                                                                  | What to do                                                                                                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unsupported_xml`             | A file in an archive has a root the checker doesn't read (libraries, promotions, and so on). Its contents weren't used.                                                                  | Usually nothing: site archives hold more than the checker needs.                                                                                                               |
| `unsupported_file`            | A file isn't `.xml`, `.xml.gz`, or `.zip`.                                                                                                                                               | Remove it from the folder, or ignore it.                                                                                                                                       |
| `site_scope_unknown`          | Settings that no site ID or `sites/<site-id>/` path identifies, such as global preferences.                                                                                              | Usually nothing. Don't move files to fix it.                                                                                                                                   |
| `site_instance_scope_unknown` | A site setting differs between instance sections (development, staging, production) of the export.                                                                                       | Ask which instance the onboarding reads; it is not a data finding.                                                                                                             |
| `site_catalog_export_missing` | The site's storefront catalog isn't in the folder.                                                                                                                                       | Export it (step 2), then run again.                                                                                                                                            |
| `site_membership_unconfirmed` | Some product families appear only in catalogs other than the site's storefront catalog, with nothing tying them to this site, so their content, image, and category checks were skipped. | Ask the user whether the site sells those products. When it does, include the storefront catalog that assigns them. Don't suggest a Business Manager change from this warning. |
| `inventory_records_empty`     | An inventory list has a records section with no records.                                                                                                                                 | Confirm with the user that the list is meant to be empty.                                                                                                                      |

## Checks not assessed

Each check not assessed lists its missing inputs (`missing_inputs`, shown as "needs" in the `show` summary and in full with `show --check <error_code>`). Sort it into one of these, and say which:

1. **An export is missing.** The missing input names an export or a setting that one holds: "Supply the site's Business Manager sorting-rule export", "The supplied site export does not identify its assigned inventory list". Getting that export and running again can complete the check. Name the export, and point to [EXPORTS.md](EXPORTS.md).
2. **The data doesn't record it.** The missing input is a business decision: launch languages, content fallback, required attributes, which products must be in stock, the intended inventory list, the primary price book, expected currencies. Exports can't establish customer intent, so running again won't change it. Note it as a question for the merchant or the onboarding team, and don't guess the answer from the settings.
3. **Specific products stopped the check.** The missing inputs name products or values in quotes, for example a referenced product whose definition is ambiguous. The summary marks these "stopped by N named items". The check ran across the supplied data, and these items kept it from completing.
   - Say plainly that the check ran and these items stopped it, and name them (`--check` lists the first 10 and how many more there are).
   - When the report retains assessed counts, explain those counts and the remaining limitations. Otherwise, don't infer how much else was compared. Don't call the full catalog passed.
   - Base products declaring variants or groups without variation attribute definitions are reported once by `variation_attribute_missing`. Other variation checks exclude those families and reference the finding in scope notes; they can pass for the remaining assessed families. If all applicable families are excluded, those checks remain not assessed. Missing shared definitions and conflicting snapshots still require information, not an automatic data correction.

A finding can also carry missing inputs. The summary marks it "also N missing inputs; the rest was not verified", and `--check` lists them under "Not verified; still needs": the finding is real, but it covers only the part of the data the check could compare.

## What the report can't establish

From the checker's own coverage notes:

- A completed review, exit code 0, or no findings is not launch approval and doesn't certify search or model quality.
- The exports can't prove they are complete. A missing reference is not proof that the referenced data is missing in Business Manager.
- Customer intent isn't in the exports: launch languages, content fallback, required content and attributes, stock-managed products, intended inventory assignments, primary price books, and expected currencies.
- A price book entry doesn't prove the price a given shopper sees. A valid image reference doesn't prove the image loads. Image warnings ask for a review of image selection, not a change to every flagged image.
- The exports don't show activity data joins, shopper-specific behavior, or what ingestion, indexing, or training will do.
- A finding doesn't prove lost revenue or a search impact beyond what the report states.

## Files in the report folder

Reports use schema version 2. If `show` rejects a report generated with an earlier version, rerun `b2c agentic-search readiness check` with the original exports to generate a new report.

| File                    | Use                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `results.html`          | The report for people: findings by area, evidence, next steps, and checks not completed. Open it in a browser.                                 |
| `results.json`          | Everything, for tools. Read it with `b2c agentic-search readiness show` (add `--json` for the data), not by printing it.                       |
| `checks.csv`            | One row per check: status, severity, counts. Good for the onboarding team.                                                                     |
| `affected-products.csv` | Every affected product per check (`error_code` column). Point the user to it; don't print it. Present only when a check has affected products. |
