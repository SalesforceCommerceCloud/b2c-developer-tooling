# Supported validations

This version has 59 native BM data checks. These are tool checks, not a percentage of all onboarding requirements.

File-reading, parsing and input-selection errors are CLI diagnostics, not report findings. They stop `b2c agentic-search readiness check` with exit code 2, and no report is written.

A check runs only when its required files and scope are available. Missing information is shown separately from data findings. The report's correction steps include valid exceptions and requests to confirm the source before changing Business Manager.

Accepted sources are the Business Manager site-export ZIP and separate catalog, inventory-list and price book XML exports (`.xml` or `.xml.gz`).

All checks are local and deterministic. There is no model call, network request or live storefront access. Internal whitespace and other non-ASCII product IDs are compatibility warnings; missing IDs, surrounding whitespace, control characters and emoji in IDs follow the blocking matching policy. Unicode or emoji in product text are not identifier defects. Price book presence does not prove effective shopper-specific pricing. A valid image reference does not prove the image is reachable.

The selected review completes when its supplied-data checks complete. Unassessed checks remain coverage limitations, not passes or an endless required task list. The HTML report is one results.html with expandable evidence; WARNING and BLOCKING severity is separate from the report's review order.

Parenthesized SRC references are stable validation IDs. Include the error code and the reference when asking for help.

## Check the exports first

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| link_duplicate (`SRC-LINK-DUPLICATE`) | Repeated variant or group reference | Repeated definitions or references may come from overlapping exports or an unintended source setup. |
| category_id_duplicate (`SRC-CATEGORY-DUPLICATE`) | Category ID is defined more than once | Repeated category definitions can make product-to-category assignments ambiguous which impacts contextual search results. |

## Review product setup

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| empty_id (`SRC-ID-EMPTY`) | Missing Product ID | Missing product IDs can prevent products in a catalog from showing the correct prices, stock and product families. |
| leading_trailing_whitespace (`SRC-ID-WHITESPACE`) | Product ID has whitespace | Extra spaces around product IDs can prevent products in a catalog from showing the correct prices, stock and product families. |
| product_id_duplicate (`SRC-ID-DUPLICATE`) | Duplicate Product ID | Multiple products with same product ID within a catalog can make it unclear which product information should be used and prevent consistent matching with prices, stock and product relationships. |
| attribute_type_mismatch (`SRC-ATTR-TYPE`) | Custom attribute value conflicts with its declared type | An unintended attribute type can make product information inconsistent. |
| attribute_enum_value_invalid (`SRC-ATTR-ALLOWED`) | Custom attribute enum value is outside the configured choices | An unintended attribute value can make product information inconsistent. |
| attribute_constraint_mismatch (`SRC-ATTR-BOUNDS`) | Custom attribute value is outside declared numeric or minimum-length bounds | An unintended attribute constraint mismatch can make product information inconsistent. |
| attribute_pattern_mismatch (`SRC-ATTR-PATTERN`) | Custom attribute does not match its validation pattern | An unintended validation-pattern mismatch can make product information inconsistent. |
| required_attribute_value_missing (`SRC-ATTR-REQUIRED`) | Missing Mandatory Product Attribute Value | A genuinely required missing attribute value can leave product information incomplete. |
| link_self (`SRC-LINK-SELF`) | Product refers to itself | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| link_cycle (`SRC-LINK-CYCLE`) | Product relationships form a cycle | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| variant_definition_missing (`SRC-LINK-VARIANT-MISSING`) | Variant or group definition is missing | A missing product relationship can prevent a clear product family from being identified. |
| component_definition_missing (`SRC-LINK-COMPONENT-MISSING`) | Bundle or set member definition is missing | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| internal_whitespace (`SRC-ID-INTERNAL-WHITESPACE`) | Product ID contains internal whitespace | Intentional identifier formats need consistent representation across product-related data and integrations. |
| emoji (`SRC-ID-EMOJI`) | Product ID contains emoji or pictographic characters | Unclear product IDs can prevent catalog records, prices, stock and product families from matching. |
| control_char (`SRC-ID-CONTROL`) | Product ID contains control characters | Invisible control characters make product IDs difficult to inspect and can prevent catalog records, prices, stock and product families from matching consistently. |
| non_ascii (`SRC-ID-NON-ASCII`) | Product ID contains other non-ASCII characters | Intentional identifier formats need consistent representation across product-related data and integrations. |
| variation_definition_invalid (`SRC-VAR-DEFINITION`) | Variation definitions are empty, repeated or inconsistent | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variant_value_missing (`SRC-VAR-VALUE-MISSING`) | A referenced variant has no value for a defined dimension | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variation_value_invalid (`SRC-VAR-VALUE-INVALID`) | A variant or group value is outside the explicit allowed values | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variation_group_mismatch (`SRC-VAR-GROUP-MISMATCH`) | An explicitly linked variant contradicts its group restrictions | Inconsistent variation definitions or values can make product options and family relationships unclear. |

## Improve product information

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| description_repeats_name (`SRC-CONTENT-REPEATED-NAME`) | Description only repeats the product name | Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results. |
| description_placeholder (`SRC-CONTENT-PLACEHOLDER`) | Description contains placeholder text | Agentic commerce search uses description text to improve search results. A product with placeholder text doesn't provide useful product detail, which may lower the quality of contextual search results. |
| description_media_only (`SRC-CONTENT-MEDIA-ONLY`) | Description contains media | Agentic commerce search uses description text to improve search results. A product with media in the description doesn't provide product detail, which may lower the quality of contextual search results. |
| product_name_missing (`SRC-CONTENT-NAME`) | Missing Product Name | Agentic commerce search uses product name to improve search results. A missing name may lower the quality of contextual search results.. |
| short_description_missing (`SRC-CONTENT-SHORT`) | Missing Description | Agentic commerce search uses description text to improve search results. A missing description impacts search quality. |
| long_description_missing (`SRC-CONTENT-LONG`) | Missing Product Details | Agentic commerce search uses product details text to improve search results. Missing product details impacts search quality. |
| image_view_missing (`SRC-IMAGE-REQUIRED`) | Product has no images | Agentic commerce search may use images to increase contextual search quality. |
| image_path_invalid (`SRC-IMAGE-PATH`) | Image reference is empty or malformed | A missing required image or malformed reference may reduce usable image information if images are used for this site. |
| image_url_pipeline_hostile (`SRC-IMAGE-COMPATIBILITY`) | Image path needs a compatibility review | Some source image paths may need Salesforce to review the intended image selection and pipeline configuration. |

## Review search and selling settings

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| refinement_settings_invalid (`SRC-CONFIG-REFINEMENT`) | Refinement definition has invalid settings | An invalid refinement setting can affect product discovery. |
| sorting_settings_invalid (`SRC-CONFIG-SORT`) | Sorting rule has invalid settings | An invalid sorting setting can affect product ordering. |
| sorting_reference_missing (`SRC-CONFIG-SORT-REFERENCE`) | Sorting reference cannot be resolved | An unresolved sorting reference can affect product ordering. |
| online_flag_invalid (`SRC-FLAG-ONLINE`) | Invalid Online/Offline Settings | An invalid Online/Offline setting may affect the availability of the product in context search results. |
| searchable_flag_invalid (`SRC-FLAG-SEARCHABLE`) | Invalid source searchable flag | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| category_assignment_unknown (`SRC-CATEGORY-UNKNOWN`) | Assignment references a missing category | Missing or inconsistent intended categories, refinements, sorting or language settings may affect product discovery. |
| category_product_unknown (`SRC-CATEGORY-PRODUCT-UNKNOWN`) | Category references a missing product | Missing or inconsistent categories may affect product discovery. |
| category_assignment_required (`SRC-CATEGORY-REQUIRED`) | Product has no category assignment | Missing or inconsistent categories may affect product discovery. |
| sort_values_missing (`SRC-SORT-VALUES`) | Sorting field has no source value | Missing or inconsistent categories, refinements, sorting or language settings may affect product discovery. |
| inventory_records_conflict (`SRC-INV-001`) | Conflicting repeated inventory records | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_product_id_missing (`SRC-INV-002`) | Inventory records without product identifiers | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_quantity_invalid (`SRC-INV-003`) | Inventory quantities are not valid numbers | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_flag_invalid (`SRC-INV-004`) | Invalid Inventory Availability Settings | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_list_empty (`SRC-INV-005`) | Assigned inventory list is empty with Default In Stock turned off | Missing or inconsistent stock information can affect whether products are available for sale. |
| price_record_invalid (`SRC-PRICE-001`) | Price entries have missing IDs or nonnumeric values | An unresolved price book setup can affect available prices or which products can be sold. |
| price_tier_quantity_invalid (`SRC-PRICE-002`) | Price tier quantities are invalid | An unresolved price book setup can affect available prices or which products can be sold. |
| pricebook_currency_invalid (`SRC-PRICE-003`) | Price book currency is absent or malformed | An unresolved price book setup can affect available prices or which products can be sold. |
| price_record_duplicate (`SRC-PRICE-004`) | Repeated price entries for the same product and tier | An unresolved price book setup can affect available prices or which products can be sold. |
| pricebook_parent_cycle (`SRC-PRICE-005`) | Price book parent references contain a cycle | An unresolved intended price book setup can affect available prices or which products can be sold. |
| parent_pricebook_missing (`SRC-PRICE-006`) | Referenced parent price book is missing from the supplied exports | Omitted parent exports limit review of inherited price information. |
| base_price_missing (`SRC-PRICE-008`) | Exported product price entries lack a current quantity-one amount | Exported product price entries may lack a current quantity-one amount in their supplied chain. |
| duplicate_variant_combination (`SRC-VAR-COMBINATION-DUPLICATE`) | Several variants share a complete dimension combination | The supplied choice may affect availability or product selection, but may also be intentional. |
| product_online_date_invalid (`SRC-ACTIVATION-DATE`) | Product activation dates are malformed | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| product_online_window_inverted (`SRC-ACTIVATION-ORDER`) | Product activation date range is inverted | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| product_online_schedule_review (`SRC-ACTIVATION-TIMING`) | Product schedule excludes the assessment time | The supplied choice may affect availability or product selection, but may also be intentional. |
| pricebook_online_flag_invalid (`SRC-PRICE-ACTIVATION-FLAG`) | Exported price book online flag is invalid | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| pricebook_online_date_invalid (`SRC-PRICE-ACTIVATION-DATE`) | Exported price book activation dates are malformed | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| pricebook_online_window_inverted (`SRC-PRICE-ACTIVATION-ORDER`) | Exported price book activation range is inverted | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
