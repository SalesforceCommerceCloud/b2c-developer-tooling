# Supported validations

This version has 60 native BM data checks. These are tool checks, not a percentage of all onboarding requirements.

File-reading, parsing and input-selection errors are CLI diagnostics, not report findings. They stop `b2c agentic-search readiness check` with exit code 2, and no report is written.

A check runs only when its required files and scope are available. Missing information is shown separately from data findings. The report's correction steps include valid exceptions and requests to confirm the source before changing Business Manager.

Accepted sources are the Business Manager site-export ZIP and separate catalog, inventory-list and price book XML exports (`.xml` or `.xml.gz`).

All checks are local and deterministic. There is no model call, network request or live storefront access. Internal whitespace and other non-ASCII characters in product IDs are compatibility warnings. Missing IDs, surrounding whitespace, control characters, and emoji in IDs are blocking, because they can keep records from matching. Unicode or emoji in product text are not identifier defects. Price book presence does not prove effective shopper-specific pricing. A valid image reference does not prove the image is reachable.

The selected review completes when its supplied-data checks complete. A check not assessed is a coverage limitation: it is neither a pass nor a task that must be cleared. The HTML report is one results.html with expandable evidence; WARNING and BLOCKING severity is separate from the report's review order.

Each check uses one canonical error code, serialized as `error_code` in reports. Use it with `show --check` and include it when asking for help.

## Check the exports first

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| link_duplicate_reference | Repeated variant or group reference | Repeated definitions or references may come from overlapping exports or an unintended source setup. |
| category_duplicate | Category ID is defined more than once | Repeated category definitions can make product-to-category assignments ambiguous which impacts contextual search results. |

## Review product setup

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| missing_id | Missing product ID | Missing product IDs can prevent products in a catalog from showing the correct prices, stock and product families. |
| invalid_id_format | Product ID has whitespace | Extra spaces around product IDs can prevent products in a catalog from showing the correct prices, stock and product families. |
| id_duplicate | Duplicate product ID | Multiple products with same product ID within a catalog can make it unclear which product information should be used and prevent consistent matching with prices, stock and product relationships. |
| attribute_type_mismatch | Custom attribute value conflicts with its declared type | An unintended attribute type can make product information inconsistent. |
| attribute_value_not_allowed | Custom attribute enum value is outside the configured choices | An unintended attribute value can make product information inconsistent. |
| attribute_value_out_of_bounds | Custom attribute value is outside declared numeric or minimum-length bounds | An unintended attribute constraint mismatch can make product information inconsistent. |
| attribute_value_pattern_mismatch | Custom attribute does not match its validation pattern | An unintended validation-pattern mismatch can make product information inconsistent. |
| attribute_required_missing | Missing mandatory product attribute value | A genuinely required missing attribute value can leave product information incomplete. |
| link_self_reference | Product refers to itself | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| variation_graph_cycle | Product relationships form a cycle | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| variant_definition_missing | Variant or group definition is missing | A missing product relationship can prevent a clear product family from being identified. |
| link_component_missing | Bundle or set member definition is missing | An unresolved or circular product relationship can prevent a clear product family from being identified. |
| id_whitespace | Product ID contains internal whitespace | Intentional identifier formats need consistent representation across product-related data and integrations. |
| id_emoji | Product ID contains emoji or pictographic characters | Unclear product IDs can prevent catalog records, prices, stock and product families from matching. |
| id_control_char | Product ID contains control characters | Invisible control characters make product IDs difficult to inspect and can prevent catalog records, prices, stock and product families from matching consistently. |
| id_non_ascii | Product ID contains other non-ASCII characters | Intentional identifier formats need consistent representation across product-related data and integrations. |
| variation_attribute_missing | A variation family has no variation attribute definitions | Missing variation definitions prevent interpreting product options and comparing variant values. |
| variation_definition_invalid | Variation definitions are empty, repeated or inconsistent | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variation_value_missing | A referenced variant has no value for a defined dimension | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variation_value_invalid | A variant or group value is outside the explicit allowed values | Inconsistent variation definitions or values can make product options and family relationships unclear. |
| variation_group_mismatch | An explicitly linked variant contradicts its group restrictions | Inconsistent variation definitions or values can make product options and family relationships unclear. |

## Improve product information

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| description_equals_name | Content field only repeats the product name | Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results. |
| content_placeholder | Content field contains placeholder text | Agentic commerce search uses text fields to improve search results. A product with placeholder text doesn't provide useful product detail, which may lower the quality of contextual search results. |
| content_media_only | Content field contains only media | Agentic commerce search uses text fields to improve search results. A product with only media doesn't provide product details, which may lower the quality of contextual search results. |
| product_name_missing | Missing product name | Agentic commerce search uses product name to improve search results. A missing name may lower the quality of contextual search results. |
| content_short_description_coverage | Missing description | Agentic commerce search uses description text to improve search results. A missing description impacts search quality. |
| content_long_description_coverage | Missing product details | Agentic commerce search uses product details text to improve search results. Missing product details impacts search quality. |
| missing_image_url | Product has no images | Agentic commerce search may use images to increase contextual search quality. |
| image_path_invalid | Image reference is empty or malformed | A missing required image or malformed reference may reduce usable image information if images are used for this site. |
| image_missing_extension | Image path needs a compatibility review | Some source image paths may need Salesforce to review the intended image selection and pipeline configuration. |

## Review search and selling settings

| Error code | What is checked | Potential impact |
| --- | --- | --- |
| config_refinement_invalid | Refinement definition has invalid settings | An invalid refinement setting can affect product discovery. |
| config_sort_invalid | Sorting rule has invalid settings | An invalid sorting setting can affect product ordering. |
| config_sort_reference | Sorting reference cannot be resolved | An unresolved sorting reference can affect product ordering. |
| flag_online_invalid_bool | Invalid online/offline settings | An invalid Online/Offline setting may affect the availability of the product in context search results. |
| flag_searchable_invalid_bool | Invalid source searchable flag | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| category_unknown | Assignment references a missing category | Missing or inconsistent intended categories, refinements, sorting or language settings may affect product discovery. |
| category_product_unknown | Category references a missing product | Missing or inconsistent categories may affect product discovery. |
| category_missing_unknown | Product has no category assignment | Missing or inconsistent categories may affect product discovery. |
| sort_attr_missing | Sorting field has no source value | Missing or inconsistent categories, refinements, sorting or language settings may affect product discovery. |
| inventory_duplicate_records | Conflicting repeated inventory records | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_missing_id | Inventory records without product identifiers | Missing or inconsistent stock information can affect whether products are available for sale. |
| invalid_quantity_type | Inventory quantities are not valid numbers | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_availability_invalid_bool | Invalid inventory availability settings | Missing or inconsistent stock information can affect whether products are available for sale. |
| inventory_empty_blackout | Assigned inventory list is empty with Default In Stock turned off | Missing or inconsistent stock information can affect whether products are available for sale. |
| price_record_invalid | Price entries have missing IDs or nonnumeric values | An unresolved price book setup can affect available prices or which products can be sold. |
| price_tier_qty_invalid | Price tier quantities are invalid | An unresolved price book setup can affect available prices or which products can be sold. |
| price_currency_invalid | Price book currency is absent or malformed | An unresolved price book setup can affect available prices or which products can be sold. |
| price_duplicate_entry | Repeated price entries for the same product and tier | An unresolved price book setup can affect available prices or which products can be sold. |
| price_parent_cycle | Price book parent references contain a cycle | An unresolved intended price book setup can affect available prices or which products can be sold. |
| price_parent_missing | Referenced parent price book is missing from the supplied exports | Omitted parent exports limit review of inherited price information. |
| price_base_qty_one_missing | Exported product price entries lack a current quantity-one amount | Exported product price entries may lack a current quantity-one amount in their supplied chain. |
| variation_combination_duplicate | Several variants share a complete dimension combination | The supplied choice may affect availability or product selection, but may also be intentional. |
| activation_date_invalid | Product activation dates are malformed | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| activation_order_invalid | Product activation date range is inverted | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| activation_timing_excluded | Product schedule excludes the assessment time | The supplied choice may affect availability or product selection, but may also be intentional. |
| price_activation_flag_invalid | Exported price book online flag is invalid | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| price_activation_date_invalid | Exported price book activation dates are malformed | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
| price_activation_order_invalid | Exported price book activation range is inverted | An invalid product setting or schedule may prevent the intended availability from being interpreted correctly. |
