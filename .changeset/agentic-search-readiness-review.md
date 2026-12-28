---
'@salesforce/b2c-tooling-sdk': minor
'@salesforce/b2c-cli': minor
'@salesforce/b2c-agent-plugins': minor
'@salesforce/b2c-dx-docs': patch
---

Add `b2c agentic-search readiness inspect`, `check`, and `show` (beta) to review downloaded Business Manager exports before Agentic Commerce Search onboarding. The review runs 60 local checks on catalog, price book, inventory, site, and metadata exports (product IDs, online and searchable flags, variations, categories, content, images, prices, stock, activation dates, custom attributes, and search refinement and sorting settings) and writes an HTML, JSON, and CSV report. It needs no credentials, makes no network requests, and changes nothing. Checks that couldn't run list what they need, and `show` marks checks that named items stopped. Reports use schema version 2 and identify checks solely by `error_code`; use the same canonical error code with `show --check`. Regenerate earlier reports by running the readiness check again. The SDK adds the `operations/agentic-search-readiness` module, and the new `b2c-agentic-search-readiness` skill walks agents through getting the exports, running the review, and explaining each finding.

Reports with a missing or non-array `checks` field are rejected with a malformed-report error in all output modes.

The `price_record_invalid` error code identifies price entries with missing product IDs or malformed numeric values; negative prices alone are not flagged.

The `attribute_type_mismatch` error code identifies custom attribute values that conflict with their declared type or single-value and multiple-selection constraints, not just numeric types. Custom datetime attribute checks accept native Business Manager compact timezone offsets, avoiding false type findings without requiring changes to valid catalog exports.

The `variant_definition_missing` error code identifies references to variants or variation groups missing from the supplied catalogs, not variants with missing parents.

The `image_path_invalid` error code identifies empty or malformed image references and unsupported URL schemes; native relative image paths remain accepted.

Variation checks report missing variation attribute definitions as `variation_attribute_missing` and retain results for families that can be checked, with explicit scope exclusions. Group checks are not applicable when no groups exist, and readiness reports avoid duplicate missing-value requests. Invalid-value coverage limitations identify the variant and missing variation attribute after checking the base-product fallback.

Variation readiness checks use explicit `partial` status when some comparisons passed but gaps remain. JSON, HTML, and terminal summaries preserve assessed counts and distinguish partial assessment from checks that could not run. HTML reports separate partially assessed and not assessed checks into matching expandable sections so coverage limitations are easier to review.
