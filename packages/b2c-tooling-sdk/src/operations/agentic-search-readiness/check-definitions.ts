/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Registered readiness checks. Each check's text is shown in reports as written here.
 */
import type {CheckDefinition} from './model.js';

export const DESCRIPTION_EQUALS_NAME: CheckDefinition = {
  group: 'product_information',
  title: 'Content field only repeats the product name',
  description: "A product field repeats the product's name in the same locale.",
  recommendation: 'Review the field in Business Manager and replace the value with details about the product.',
  errorCode: 'description_equals_name',
  steps: [
    'Find the product in Business Manager.',
    'Select the indicated locale.',
    'Review the field listed in the example.',
    'After confirming the field value, replace the value with details about the product.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact:
      "Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const CONTENT_PLACEHOLDER: CheckDefinition = {
  group: 'product_information',
  title: 'Content field contains placeholder text',
  description: 'A product field contains placeholder text.',
  recommendation: 'Review the field in Business Manager and replace placeholder text.',
  errorCode: 'content_placeholder',
  steps: [
    'Find the product in Business Manager.',
    'Select the indicated locale.',
    'Review the field listed in the example.',
    'After confirming the field value, replace the placeholder text with a description of the product.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      "Agentic commerce search uses text fields to improve search results. A product with placeholder text doesn't provide useful product detail, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const CONTENT_MEDIA_ONLY: CheckDefinition = {
  group: 'product_information',
  title: 'Content field contains only media',
  description:
    'A product field contains only media without readable text. The field may contain an HTML block that only has an image or video. Media availability and shopper presentation were not checked.',
  recommendation:
    'Review the field for the product in Business Manager. Confirm whether the media is intentional and add text only if needed.',
  errorCode: 'content_media_only',
  steps: [
    'Find the product in Business Manager.',
    'Select the indicated locale.',
    'Review the field listed in the example.',
    'Confirm that the referenced media is intentional.',
    'Review the product with the site owner and confirm whether the media in the field is intentional and whether descriptive text is needed.',
    'After confirming the field requires text, add descriptive information about the product to the field.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact:
      "Agentic commerce search uses text fields to improve search results. A product with only media doesn't provide product details, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const MISSING_ID: CheckDefinition = {
  group: 'product_setup',
  title: 'Missing product ID',
  description: 'A product has an empty product ID.',
  recommendation: 'Add an ID to the product.',
  errorCode: 'missing_id',
  steps: ['Find the product in Business Manager and review the product ID.', 'If missing, add an ID to the product.'],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Missing product IDs can prevent products in a catalog from showing the correct prices, stock and product families.',
    actionKind: 'review_in_bm',
  },
  blocking: true,
};

export const INVALID_ID_FORMAT: CheckDefinition = {
  group: 'product_setup',
  title: 'Product ID has whitespace',
  description: 'A product has a product ID that contain leading or trailing whitespace.',
  recommendation:
    'Confirm the intended identifier before changing it; coordinate inventory, pricebook and product references. Unicode itself is valid.',
  errorCode: 'invalid_id_format',
  steps: [
    'Find the product in Business Manager and review the product ID.',
    'Remove any extra spaces before and after the ID.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Extra spaces around product IDs can prevent products in a catalog from showing the correct prices, stock and product families.',
    actionKind: 'review_in_bm',
  },
  blocking: true,
};

export const ID_DUPLICATE: CheckDefinition = {
  group: 'product_setup',
  title: 'Duplicate product ID',
  description:
    'A catalog contains the same product ID multiple times. The same product ID may appear in separate catalogs.',
  recommendation:
    'Check whether files were supplied twice or represent different snapshots before correcting any source definitions.',
  errorCode: 'id_duplicate',
  steps: [
    'Check whether the same export was supplied twice or files came from different snapshots.',
    'If the duplicate exists in the selected Business Manager catalog, resolve it there and export again. The same ID in base and storefront catalogs can be valid.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Multiple products with same product ID within a catalog can make it unclear which product information should be used and prevent consistent matching with prices, stock and product relationships.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const ATTRIBUTE_TYPE_MISMATCH: CheckDefinition = {
  group: 'product_setup',
  title: 'Custom attribute value conflicts with its declared type',
  description: 'A product attribute contains a value that does not match its configured data type in the data set.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_type_mismatch',
  steps: [
    'In Business Manager, compare the product value with the Product custom-attribute definition, including type and multiple selection.',
    'Confirm matching exports and correct an unintended value or definition. Required missing values are not assessed by this source review.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unintended attribute type can make product information inconsistent.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ATTRIBUTE_VALUE_NOT_ALLOWED: CheckDefinition = {
  group: 'product_setup',
  title: 'Custom attribute enum value is outside the configured choices',
  description:
    'A product attribute contains a value that is not in the list of allowed values in the data set. This does not necessarily prevent the product from being imported or saved.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_value_not_allowed',
  steps: [
    'Confirm that the product export and Product attribute definitions are current and from the same site and instance.',
    "In BM, compare the affected attribute's allowed value IDs, rather than translated display labels. Correct a confirmed unintended value or outdated definition, then export again.",
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unintended attribute value can make product information inconsistent.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ATTRIBUTE_VALUE_OUT_OF_BOUNDS: CheckDefinition = {
  group: 'product_setup',
  title: 'Custom attribute value is outside declared numeric or minimum-length bounds',
  description:
    'A product attribute contains a value outside its configured numeric limits or shorter than its minimum length.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_value_out_of_bounds',
  steps: [
    "Compare the example value with the Product attribute's applicable numeric bounds or minimum-length setting under the selected validation policy.",
    'Confirm that both exports are current, then correct a genuine mismatch. Keep intentional zero values and valid Unicode unchanged.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unintended attribute constraint mismatch can make product information inconsistent.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ATTRIBUTE_VALUE_PATTERN_MISMATCH: CheckDefinition = {
  group: 'product_setup',
  title: 'Custom attribute does not match its validation pattern',
  description:
    'A product attribute contains a value that does not match its configured validation pattern in the data set.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_value_pattern_mismatch',
  steps: [
    "Compare the example value with the Product attribute's intended Java regular expression in Business Manager.",
    'Confirm the definition and current export, then correct an unintended mismatch. A pattern that could not be evaluated is reported as missing evidence, not a data defect.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unintended validation-pattern mismatch can make product information inconsistent.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ATTRIBUTE_REQUIRED_MISSING: CheckDefinition = {
  group: 'product_setup',
  title: 'Missing mandatory product attribute value',
  description: 'A product has no value for an attribute marked as mandatory.',
  recommendation:
    'Review the field value and provide a value, if necessary. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_required_missing',
  steps: [
    'Find the product in Business Manager.',
    'Review the attribute listed in the example.',
    'Review the product with the site owner and confirm whether the attribute should have a value.',
    'After confirming the attribute requires a value, add the value to the attribute.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'A genuinely required missing attribute value can leave product information incomplete.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const CONFIG_REFINEMENT_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Refinement definition has invalid settings',
  description: 'A search refinement has invalid settings in the data set.',
  recommendation:
    'Confirm the same site and export snapshot in Business Manager before correcting the indicated setting.',
  errorCode: 'config_refinement_invalid',
  steps: [
    "Open the indicated category's Search Refinements in Business Manager and confirm the refinement type and attribute.",
    'Review the indicated sort mode or direction, then export the same catalog again. Keep intentional inherited and blocked refinements.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An invalid refinement setting can affect product discovery.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const CONFIG_SORT_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Sorting rule has invalid settings',
  description: 'A sorting rule has a missing attribute or an invalid sort direction in the data set.',
  recommendation:
    'Confirm the same site and export snapshot in Business Manager before correcting the indicated setting.',
  errorCode: 'config_sort_invalid',
  steps: [
    'Open the example Sorting Rule in Business Manager for the confirmed site and review the indicated criterion.',
    'Confirm the intended attribute and direction, then export the rule again. Built-in price, relevance and availability criteria do not need custom product fields.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An invalid sorting setting can affect product ordering.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const CONFIG_SORT_REFERENCE: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Sorting reference cannot be resolved',
  description:
    'A sorting assignment or rule contains a reference that is missing or invalid in the data set. Confirm the referenced sorting rule or dynamic attribute in Business Manager before making changes.',
  recommendation:
    'Confirm matching site/global exports from the same snapshot, then review the indicated assignment or dynamic attribute reference in Business Manager. Correct a genuinely missing reference rather than inventing a product field.',
  errorCode: 'config_sort_reference',
  steps: [
    'Include matching complete site and global sorting exports before changing any reference in BM.',
    'If the referenced rule or dynamic attribute is genuinely absent, correct the assignment or reference and export again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unresolved sorting reference can affect product ordering.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const FLAG_ONLINE_INVALID_BOOL: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Invalid online/offline settings',
  description: 'The Online/Offline settings are invalid or unknown.',
  recommendation:
    "Verify the product's online settings and correct any invalid or incorrect values. Do not turn products online just to remove a warning",
  errorCode: 'flag_online_invalid_bool',
  steps: [
    'Find the product in Business Manager',
    "Review the product's Online/Offline settings.",
    'Correct any invalid Online, Online From and Online To settings.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid Online/Offline setting may affect the availability of the product in context search results.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const FLAG_SEARCHABLE_INVALID_BOOL: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Invalid source searchable flag',
  description:
    'Explicit searchable flags must contain a supported boolean value; omitted flags are not treated as false.',
  recommendation:
    'Verify the source/export value and correct malformed boolean values. This does not determine live storefront eligibility.',
  errorCode: 'flag_searchable_invalid_bool',
  steps: [
    "Check the indicated product's searchable setting in Business Manager.",
    'Correct a genuinely malformed source value and export again. Keep intentionally unsearchable products unchanged.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const LINK_SELF_REFERENCE: CheckDefinition = {
  group: 'product_setup',
  title: 'Product refers to itself',
  description: 'A variant, group, bundle or set relationship refers back to the same product.',
  recommendation:
    'Review the identified product(s) and remove all self-references. Ensure product structure represents business intent.',
  errorCode: 'link_self_reference',
  steps: [
    'Find the product identified in the example in Business Manager.',
    "Review the indicated relationship: variants under Variations > Variation Products, variation groups under Variations > Variation Groups, bundle components under Bundles > Bundled Products, or set members on the owning product set's Products tab.",
    'Confirm that the association is unintended, then lock the owning product for editing.',
    'For variants or variation groups, select the association and click Unassign. For bundle components or set members, select the association in the corresponding list and click Delete. Do not delete the underlying product.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved or circular product relationship can prevent a clear product family from being identified.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const LINK_DUPLICATE_REFERENCE: CheckDefinition = {
  group: 'exports',
  title: 'Repeated variant or group reference',
  description:
    'A variant or variation group is repeated multiple times. Multiple groups containing the same variant are not treated as invalid.',
  recommendation:
    'Review duplicate source references or overlapping export snapshots before removing an unintended duplicate.',
  errorCode: 'link_duplicate_reference',
  steps: [
    'First check that the same catalog snapshot was not included more than once.',
    "Review the product's repeated references in Business Manager and remove only unintended duplicates. A variant in several groups can be valid.",
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Repeated definitions or references may come from overlapping exports or an unintended source setup.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const VARIATION_GRAPH_CYCLE: CheckDefinition = {
  group: 'product_setup',
  title: 'Product relationships form a cycle',
  description:
    'A product references a variant that references the same product, containing a cycle involving the same product IDs.',
  recommendation: 'Review the variations and break an unintended cycle.',
  errorCode: 'variation_graph_cycle',
  steps: [
    'Find the example product in Business Manager.',
    'Review the Variations Products and Variation Groups in the Variations tab.',
    "Open each product in the Variation Products section.Make sure the example product is not found within it's Variations.Continue with checking each subsequent variants in the Variations tab.The cycle may be multiple levels deep: A -> B -> C -> A",
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved or circular product relationship can prevent a clear product family from being identified.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const VARIANT_DEFINITION_MISSING: CheckDefinition = {
  group: 'product_setup',
  title: 'Variant or group definition is missing',
  description:
    'A product references a variant or variation group whose definition is missing from the supplied data set.',
  recommendation:
    'Confirm the exports include the referenced variant or variation group before changing an association in Business Manager.',
  errorCode: 'variant_definition_missing',
  steps: [
    'Confirm that all relevant base and storefront catalogs were exported in full.',
    'Find the owning product identified in the example in Business Manager. Review variants under Variations > Variation Products or variation groups under Variations > Variation Groups.',
    'Confirm whether the referenced product should exist. If it exists but was omitted from the exports, include its definition before reassessing the finding.',
    'If the association is unintended, lock the owning product for editing, select the association, and click Unassign. Do not delete the underlying product.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact: 'A missing product relationship can prevent a clear product family from being identified.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const LINK_COMPONENT_MISSING: CheckDefinition = {
  group: 'product_setup',
  title: 'Bundle or set member definition is missing',
  description: 'A bundle or product set references a product whose definition is missing from the supplied data set.',
  recommendation:
    'Confirm the exports include the referenced product before changing bundle or product set membership in Business Manager.',
  errorCode: 'link_component_missing',
  steps: [
    'Confirm that all relevant base and storefront catalogs were exported in full.',
    "Find the owning bundle or product set identified in the example in Business Manager. Review bundle components under Bundles > Bundled Products or set members on the product set's Products tab.",
    'Confirm whether the referenced product should exist. If it exists but was omitted from the exports, include its definition before reassessing the finding.',
    'If the membership is unintended, lock the owning bundle or product set for editing, select the association in the corresponding list, and click Delete. Do not delete the underlying product.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved or circular product relationship can prevent a clear product family from being identified.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const CATEGORY_DUPLICATE: CheckDefinition = {
  group: 'exports',
  title: 'Category ID is defined more than once',
  description: 'A category ID is defined more than once within a catalog in the supplied data set.',
  recommendation:
    'Check for duplicate files or overlapping snapshots of the same catalog before changing category definitions.',
  errorCode: 'category_duplicate',
  steps: [
    'Check for duplicate files or overlapping snapshots of the same catalog.',
    'Use the catalog and category IDs in the example to locate the repeated definitions in the supplied files. Confirm which definition should be retained and provide a single, consistent catalog snapshot.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Repeated category definitions can make product-to-category assignments ambiguous which impacts contextual search results.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const CATEGORY_UNKNOWN: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Assignment references a missing category',
  description: 'A product references a category missing from the data set.',
  recommendation:
    "Include the catalog's category definitions; if the reference is genuinely invalid in Business Manager, correct the assignment.",
  errorCode: 'category_unknown',
  steps: [
    "Confirm the export contains the selected catalog's category definitions.",
    'If the reference is invalid in Business Manager, correct that assignment. Avoid creating a new category solely to hide an incomplete export.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Missing or inconsistent intended categories, refinements, sorting or language settings may affect product discovery.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const CATEGORY_PRODUCT_UNKNOWN: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Category references a missing product',
  description: 'A category assignment references a product absent from the data set.',
  recommendation:
    'Include the base catalog when needed; correct the source assignment only after the missing definition is confirmed.',
  errorCode: 'category_product_unknown',
  steps: [
    "Include the site's base catalogs as well as its storefront catalog when validating.",
    'After confirming the complete set, correct a genuinely missing product or obsolete category assignment in Business Manager.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent categories may affect product discovery.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const CATEGORY_MISSING_UNKNOWN: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Product has no category assignment',
  description:
    'No category assignment was found for the identified product or its related base product, variants, or variation groups in the supplied data.',
  recommendation:
    'Confirm the relevant exports were supplied, then review whether the identified product or a related product should have a category assignment in Business Manager.',
  errorCode: 'category_missing_unknown',
  steps: [
    'Confirm the relevant catalogs and category assignments were included in the exports.',
    'Find the product identified in the example in Business Manager. Review its category assignments and those of its related base product, variants, or variation groups.',
    'Confirm whether a category assignment is intended. An assignment on a related product can satisfy this check; do not assign every variant solely to clear the finding.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent categories may affect product discovery.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRODUCT_NAME_MISSING: CheckDefinition = {
  group: 'product_information',
  title: 'Missing product name',
  description: 'A product is missing a name. Variant/group inheritance has been taken into account.',
  recommendation: 'Update product in Business Manager to include a product name.',
  errorCode: 'product_name_missing',
  steps: [
    'Find the product in Business Manager',
    'After confirming the product name is missing, fill in the product name.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Agentic commerce search uses product name to improve search results. A missing name may lower the quality of contextual search results.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const CONTENT_SHORT_DESCRIPTION_COVERAGE: CheckDefinition = {
  group: 'product_information',
  title: 'Missing description',
  description:
    'A product is missing a description. Variant/group inheritance has been taken into account. An empty description may not indicate an error as some sites use a different field for describing a product.',
  recommendation: 'Confirm the product has product description if needed.',
  errorCode: 'content_short_description_coverage',
  steps: [
    'Find the product in Business Manager.',
    'Review the product with the site owner and confirm whether the description should be populated.',
    'After confirming the Description field should have a value and is empty or only whitespace, fill in the description.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Agentic commerce search uses description text to improve search results. A missing description impacts search quality.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const CONTENT_LONG_DESCRIPTION_COVERAGE: CheckDefinition = {
  group: 'product_information',
  title: 'Missing product details',
  description:
    'A product is missing product details. Variant/group inheritance has been taken into account. An empty product details field may not indicate an error as some sites use a different field for details of a product.',
  recommendation: 'Confirm the product has product details.',
  errorCode: 'content_long_description_coverage',
  steps: [
    'Find the product in Business Manager.',
    'Review the product with the site owner and confirm whether the product details should be populated.',
    'After confirming the Product Details field should have a value and is empty or only whitespace, fill in the details.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Agentic commerce search uses product details text to improve search results. Missing product details impacts search quality.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const MISSING_IMAGE_URL: CheckDefinition = {
  group: 'product_information',
  title: 'Product has no images',
  description:
    'No images were found for the product in any image view, including supplied base-product inheritance. Images are not downloaded.',
  recommendation:
    'Review the product and inherited base-product image assignments in Business Manager, then add an image where needed.',
  errorCode: 'missing_image_url',
  steps: [
    'Find the product in Business Manager',
    'Review all images assigned to the product.',
    'If the product is a variant of a base product, make sure the base product has images.',
    'Add images to the product where appropriate.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Agentic commerce search may use images to increase contextual search quality.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const IMAGE_PATH_INVALID: CheckDefinition = {
  group: 'product_information',
  title: 'Image reference is empty or malformed',
  description:
    'An explicit image reference is empty, contains control characters or has an unsupported/malformed URL. Relative native image paths are accepted.',
  recommendation:
    'Correct the source image reference. A valid-looking path does not establish that an asset exists or is publicly reachable.',
  errorCode: 'image_path_invalid',
  steps: [
    'Find the product in Business Manager',
    'Review all images assigned to the product.',
    'Make sure each image has a valid path and/or URL.',
    'Check the image in a browser if needed as a well-formed image path does not prove that the image exists or is reachable.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'A missing required image or malformed reference may reduce usable image information if images are used for this site.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const IMAGE_MISSING_EXTENSION: CheckDefinition = {
  group: 'product_information',
  title: 'Image path needs a compatibility review',
  description: 'An image path contains a query string but has no supported file extension before it.',
  recommendation:
    'Ask Salesforce to verify the intended Agentic Commerce Search image selection and image-pipeline configuration using these source paths. Keep intentional Business Manager images; this warning alone does not require changing them. Image reachability and training use were not tested.',
  errorCode: 'image_missing_extension',
  steps: [
    'Share the affected product IDs and image paths with your Salesforce representative or Commerce Cloud engineer.',
    'Ask Salesforce to verify the intended Agentic Commerce Search image selection and pipeline configuration. Keep intentional Business Manager images unchanged; all exported views, including swatches and offline products, may be represented.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Some source image paths may need Salesforce to review the intended image selection and pipeline configuration.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const SORT_ATTR_MISSING: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Sorting field has no source value',
  description:
    "A product is missing a value for a field used by its category's sorting rule. Variant/group inheritance has been taken into account.",
  recommendation:
    "Review the product, sorting rule and exported field selection. Missing values may be intentional; supply values only where the site's sorting requirements call for them.",
  errorCode: 'sort_attr_missing',
  steps: [
    'Review the reported product, category assignment, sorting rule and any dynamic-attribute fallback.',
    'Confirm the field was exported and whether a value is intended before changing Business Manager data.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Missing or inconsistent categories, refinements, sorting or language settings may affect product discovery.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ID_WHITESPACE: CheckDefinition = {
  group: 'product_setup',
  title: 'Product ID contains internal whitespace',
  description: 'Product IDs containing internal whitespace require review.',
  recommendation:
    'Review whether these identifiers are intentional. Ask Salesforce to review the product ID for compatibility if needed; this warning alone does not require renaming IDs.',
  errorCode: 'id_whitespace',
  steps: [
    'Review the affected product IDs with the site owner and confirm whether the spaces are intentional.',
    'Keep intentional IDs unchanged. Ask Salesforce to review compatibility if needed; this warning alone does not require renaming IDs.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Intentional identifier formats need consistent representation across product-related data and integrations.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const ID_EMOJI: CheckDefinition = {
  group: 'product_setup',
  title: 'Product ID contains emoji or pictographic characters',
  description: 'Product IDs containing emoji or pictographic characters require compatibility resolution.',
  recommendation:
    'Resolve identifier compatibility with your Commerce Cloud engineer before proceeding. Confirm the intended IDs and coordinate dependent catalog, inventory and pricebook references; do not rename IDs in isolation.',
  errorCode: 'id_emoji',
  steps: [
    'Review the exact affected IDs and code points with your Commerce Cloud engineer before proceeding.',
    'Coordinate any required source correction across catalogs, inventory, price books and product references; do not rename IDs in isolation.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Unclear product IDs can prevent catalog records, prices, stock and product families from matching.',
    actionKind: 'review_in_bm',
  },
  blocking: true,
};

export const ID_CONTROL_CHAR: CheckDefinition = {
  group: 'product_setup',
  title: 'Product ID contains control characters',
  description: 'Product IDs containing control characters require compatibility resolution.',
  recommendation:
    'Resolve the unintended control characters with your Commerce Cloud engineer before proceeding. Confirm the intended IDs and update dependent references consistently; do not rename IDs in isolation.',
  errorCode: 'id_control_char',
  steps: [
    'Review the displayed raw ID and code points with your Commerce Cloud engineer before proceeding.',
    'Resolve unintended control characters at the source and keep all dependent catalog, inventory and price book references consistent.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Invisible control characters make product IDs difficult to inspect and can prevent catalog records, prices, stock and product families from matching consistently.',
    actionKind: 'review_in_bm',
  },
  blocking: true,
};

export const ID_NON_ASCII: CheckDefinition = {
  group: 'product_setup',
  title: 'Product ID contains other non-ASCII characters',
  description:
    'Product IDs containing other non-ASCII characters require compatibility review. International identifiers can be legitimate; their presence alone does not establish a data defect.',
  recommendation:
    'Review whether these identifiers are intentional and used consistently in the catalog, inventory and price books. Preserve legitimate international identifiers; this warning alone does not require renaming IDs.',
  errorCode: 'id_non_ascii',
  steps: [
    'Confirm that the value of the product ID is intentional and represented consistently in catalog, inventory and price book exports.',
    'Preserve legitimate international IDs. Ask Salesforce to review the characters for compatibility if needed; this warning does not require an ASCII-only rename.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Intentional identifier formats need consistent representation across product-related data and integrations.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const INVENTORY_DUPLICATE_RECORDS: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Conflicting repeated inventory records',
  description: 'Conflicting stock records make the intended inventory value unclear.',
  recommendation: 'Check the inventory and resolve unintended duplicate records.',
  errorCode: 'inventory_duplicate_records',
  steps: [
    'Check that full and incremental exports or different snapshots were not combined.',
    'Review the indicated product in the selected Business Manager inventory list and correct unintended duplicate records.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent stock information can affect whether products are available for sale.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const INVENTORY_MISSING_ID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Inventory records without product identifiers',
  description: 'A stock record without a product ID cannot be associated with a product.',
  recommendation: 'Correct missing source product references and export the inventory list again.',
  errorCode: 'inventory_missing_id',
  steps: [
    'Locate the incomplete record in the selected inventory list.',
    'Correct its source product reference and export the inventory list again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent stock information can affect whether products are available for sale.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const INVALID_QUANTITY_TYPE: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Inventory quantities are not valid numbers',
  description: 'A malformed number cannot be interpreted as an inventory quantity.',
  recommendation: 'Correct the invalid source quantity.',
  errorCode: 'invalid_quantity_type',
  steps: [
    'Review the indicated quantity in the selected Business Manager inventory list and correct its format.',
    'Preserve valid zero stock and intended stock settings.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent stock information can affect whether products are available for sale.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const INVENTORY_AVAILABILITY_INVALID_BOOL: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Invalid inventory availability settings',
  description: 'An invalid stock flag cannot be interpreted consistently.',
  recommendation: 'Review the availability flag.',
  errorCode: 'inventory_availability_invalid_bool',
  steps: [
    'Review the indicated availability flag and export again.',
    'Do not turn on Default In Stock or perpetual stock as a general workaround.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent stock information can affect whether products are available for sale.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const INVENTORY_EMPTY_BLACKOUT: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Assigned inventory list is empty with Default In Stock turned off',
  description:
    'The assigned inventory list contains no stock records and has Default In Stock turned off. Confirm that the data set includes the complete inventory list before making changes.',
  recommendation:
    'Confirm this is the intended complete stock source. Populate or correct the assigned source list if required. Do not turn on Default In Stock just to remove a warning.',
  errorCode: 'inventory_empty_blackout',
  steps: [
    'Open Merchant Tools > Products and Catalogs > Inventory in Business Manager.',
    'Select the indicated inventory list and open the General tab.',
    'Review the Default In Stock setting. Keep it turned off if this is intentional.',
    'Confirm the data set includes the complete inventory list.',
    "Add missing stock records or correct the site's inventory list assignment if needed. Do not turn on Default In Stock just to remove a warning.",
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact: 'Missing or inconsistent stock information can affect whether products are available for sale.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_RECORD_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Price entries have missing IDs or nonnumeric values',
  description: 'A missing product ID or malformed amount prevents reliable interpretation of a price record.',
  recommendation:
    'Correct malformed source IDs or numeric values and re-export. Amount and percentage entries are supported; a zero price is not treated as missing.',
  errorCode: 'price_record_invalid',
  steps: [
    'Review the indicated product entry in its Business Manager price book.',
    'Correct the ID or numeric value and export again. A valid zero price is not treated as missing.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unresolved price book setup can affect available prices or which products can be sold.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_TIER_QTY_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Price tier quantities are invalid',
  description: 'An invalid tier quantity makes it unclear when that price should apply.',
  recommendation: 'Review the source price tier and supply a positive numeric quantity.',
  errorCode: 'price_tier_qty_invalid',
  steps: [
    "Review the product's price tiers in the selected Business Manager price book.",
    'Supply a valid positive numeric tier quantity and export again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unresolved price book setup can affect available prices or which products can be sold.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_CURRENCY_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Price book currency is absent or malformed',
  description: 'The supplied price book does not identify its currency in the expected three-letter format.',
  recommendation:
    'Supply the source price book currency. This checks the three-letter format, not a live currency registry.',
  errorCode: 'price_currency_invalid',
  steps: [
    'Confirm the intended currency in Business Manager and review the original price book export.',
    'Correct a genuinely malformed source currency.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unresolved price book setup can affect available prices or which products can be sold.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_DUPLICATE_ENTRY: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Repeated price entries for the same product and tier',
  description: 'Repeated entries for the same product, tier and validity period make the intended price unclear.',
  recommendation:
    'Review overlapping source files/records and keep the intended price for each product, tier and date interval.',
  errorCode: 'price_duplicate_entry',
  steps: [
    'Check for overlapping files or snapshots of the same price book.',
    'Review the indicated entries in Business Manager and retain the intended price records.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'An unresolved price book setup can affect available prices or which products can be sold.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_PARENT_CYCLE: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Price book parent references contain a cycle',
  description: 'A circular price book hierarchy cannot resolve to a clear parent chain.',
  recommendation: 'Correct the unintended source price book parent relationship.',
  errorCode: 'price_parent_cycle',
  steps: [
    'Review the selected price books and their parents in Business Manager.',
    'Correct the unintended parent relationship that leads back to an earlier price book.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved intended price book setup can affect available prices or which products can be sold.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_PARENT_MISSING: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Referenced parent price book is missing from the supplied exports',
  description:
    'A supplied price book references a parent that is not represented in the data set, preventing review of the full price book hierarchy. This does not establish that the parent is missing or incorrectly configured in Business Manager.',
  recommendation:
    'Export the referenced parent price books and rerun the review. Their absence from the supplied files does not prove they are missing in Business Manager; do not change valid parent assignments to match an incomplete export set.',
  errorCode: 'price_parent_missing',
  steps: [
    'Locate the referenced parent price books in Business Manager and include their exports in the same review.',
    'Rerun with the full parent chain. Change a parent reference only if it is independently confirmed to be wrong in Business Manager.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Omitted parent exports limit review of inherited price information.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_BASE_QTY_ONE_MISSING: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Exported product price entries lack a current quantity-one amount',
  description:
    'A product has price entries in the data set but no valid price for a quantity of one at the time of review. Parent price books have been taken into account.',
  recommendation:
    'Review the indicated exported pricebook and its ancestors, quantities and entry validity dates. Correct genuinely missing current source amounts. Presence does not establish an online pricebook, effective storefront pricing, promotions, shopper-specific prices or the deployed search index.',
  errorCode: 'price_base_qty_one_missing',
  steps: [
    'Review the indicated exported pricebook and its ancestors, product entries and price validity dates.',
    'Correct a genuinely missing current quantity-one amount in Business Manager, then export fresh pricebooks.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact: 'Exported product price entries may lack a current quantity-one amount in their supplied chain.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const VARIATION_ATTRIBUTE_MISSING: CheckDefinition = {
  group: 'product_setup',
  title: 'A variation family has no variation attribute definitions',
  description:
    'A supplied base product declares variants or variation groups but supplies no variation attribute definitions. This finding describes the exports, not the live Business Manager configuration.',
  recommendation:
    'Verify the exports are complete, then review the indicated base product in Business Manager. Supply its local or shared variation attribute declarations before comparing variant values.',
  errorCode: 'variation_attribute_missing',
  steps: [
    'Confirm the supplied catalog exports are complete and from one snapshot.',
    "Open the indicated base product's Variations tab in Business Manager and verify its local or shared variation attributes. Correct genuinely missing declarations, then export fresh files.",
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing variation definitions prevent interpreting product options and comparing variant values.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const VARIATION_DEFINITION_INVALID: CheckDefinition = {
  group: 'product_setup',
  title: 'Variation definitions are empty, repeated or inconsistent',
  description: 'A supplied base product has empty or repeated variation dimension identifiers or allowed-value IDs.',
  recommendation: "In Business Manager, open the base product's Variations tab and review the variation attributes.",
  errorCode: 'variation_definition_invalid',
  steps: [
    'Confirm the original exports are complete and from one snapshot. If not, export the site again and rerun the checks.',
    'See the example for the product, failure reason and available identifiers.',
    'Find the product in Business Manager.',
    "Open the product's Variations tab.",
    'Review the variation attributes.',
    'Correct the missing or repeated identifiers, or invalid value definitions.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Inconsistent variation definitions or values can make product options and family relationships unclear.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const VARIATION_VALUE_MISSING: CheckDefinition = {
  group: 'product_setup',
  title: 'A referenced variant has no value for a defined dimension',
  description:
    'A variant is missing a value for a variation attribute in the data set. Base-product inheritance has been taken into account. Confirm the value in Business Manager before making changes.',
  recommendation:
    'Verify the supplied exports and intended fallback, then review Variant Values in Business Manager. Assign a value only if it is genuinely missing there. A variation group may intentionally specify only some dimensions.',
  errorCode: 'variation_value_missing',
  steps: [
    "Open the indicated variant in Business Manager and review Variant Values for the base product's dimensions.",
    'Verify the supplied exports and intended fallback; assign a value only if it is genuinely missing in Business Manager. A variation group may intentionally specify only some dimensions.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Inconsistent variation definitions or values can make product options and family relationships unclear.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const VARIATION_VALUE_INVALID: CheckDefinition = {
  group: 'product_setup',
  title: 'A variant or group value is outside the explicit allowed values',
  description: 'A variant or group contains a value that is not in the list of allowed values.',
  recommendation:
    "Compare the indicated value with the base product's local or shared variation attribute in Business Manager. Correct a mistaken value or add an intended allowed value; use the value ID rather than its translated display label.",
  errorCode: 'variation_value_invalid',
  steps: [
    "Compare the indicated value with the base product's local or shared variation attribute in Business Manager.",
    'Correct a mistaken value or add an intended allowed value.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Inconsistent variation definitions or values can make product options and family relationships unclear.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const VARIATION_COMBINATION_DUPLICATE: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Several variants share a complete dimension combination',
  description:
    'A variant in the data set shares the same variation values as another variant. Review is needed to ensure that this is intentional.',
  recommendation:
    "Review the indicated SKUs together in the base product's Variations tab. Confirm which variants should be active and whether another dimension distinguishes them. Preserve intentional configurations until the business intent is confirmed.",
  errorCode: 'variation_combination_duplicate',
  steps: [
    "Review the indicated SKUs together in the base product's Variations tab.",
    'Confirm which variants should be active and whether another dimension distinguishes them. Preserve intentional configurations until the business intent is confirmed.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact: 'The supplied choice may affect availability or product selection, but may also be intentional.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const VARIATION_GROUP_MISMATCH: CheckDefinition = {
  group: 'product_setup',
  title: 'An explicitly linked variant contradicts its group restrictions',
  description: "A variant value conflicts with the group's restriction in the data set.",
  recommendation:
    "Review the group's variation values and its explicitly represented variant relationships in Business Manager. Correct an unintended restriction or membership. Groups may leave other dimensions unrestricted.",
  errorCode: 'variation_group_mismatch',
  steps: [
    "Review the group's variation values and its represented variant relationships in Business Manager.",
    'Correct an unintended restriction or membership. Groups may leave other dimensions unrestricted.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Inconsistent variation definitions or values can make product options and family relationships unclear.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const ACTIVATION_DATE_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Product activation dates are malformed',
  description: 'A product has an invalid Online From or Online To date.',
  recommendation:
    'Open the indicated product and site-specific online settings in Business Manager. Confirm the intended dates and re-export. Keep an intentionally cleared or open-ended date unchanged.',
  errorCode: 'activation_date_invalid',
  steps: [
    'Open the indicated product and site-specific online settings in Business Manager.',
    'Confirm the intended dates and re-export. Keep an intentionally cleared or open-ended date unchanged.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ACTIVATION_ORDER_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Product activation date range is inverted',
  description: "A product's Online From date is after its Online To date.",
  recommendation:
    "Review the indicated product's online-from and online-to values for the selected site. Correct an unintended inverted range, then export the catalog again.",
  errorCode: 'activation_order_invalid',
  steps: [
    "Review the indicated product's online-from and online-to values for the selected site.",
    'Correct an unintended inverted range, then export the catalog again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const ACTIVATION_TIMING_EXCLUDED: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Product schedule excludes the assessment time',
  description:
    "A product's Online From or Online To date places it outside its scheduled online period at the time of review. This may be intentional for a future launch or a product that is no longer available.",
  recommendation:
    'Compare the displayed assessment time with the intended product launch or retirement date in Business Manager. Keep an intentional schedule unchanged. Adjust it only if this product should be online at that time.',
  errorCode: 'activation_timing_excluded',
  steps: [
    'Compare the displayed assessment time with the intended product launch or retirement date in Business Manager.',
    'Keep an intentional schedule unchanged. Adjust it only if this product should be online at that time.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact: 'The supplied choice may affect availability or product selection, but may also be intentional.',
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const PRICE_ACTIVATION_FLAG_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Exported price book online flag is invalid',
  description:
    'A price book has an invalid Online setting in the data set. This check does not determine whether the price book is selected or active on the storefront.',
  recommendation:
    "Review the indicated price book's online flag in Business Manager. Correct a genuinely malformed value and export again. Do not enable an intentionally offline book automatically.",
  errorCode: 'price_activation_flag_invalid',
  steps: [
    "Review the indicated price book's online flag in Business Manager.",
    'Correct a genuinely malformed value and export again; do not enable an intentionally offline book automatically.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_ACTIVATION_DATE_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Exported price book activation dates are malformed',
  description:
    'A price book has an invalid Online From or Online To date in the data set. This check does not determine whether the price book is selected or active on the storefront.',
  recommendation:
    'Open the indicated exported price book in Business Manager and confirm its dates. Correct a genuinely malformed value and download a fresh price book export.',
  errorCode: 'price_activation_date_invalid',
  steps: [
    'Open the indicated exported price book in Business Manager and confirm its dates.',
    'Correct the unintended value or export selection and download a fresh price book export.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const PRICE_ACTIVATION_ORDER_INVALID: CheckDefinition = {
  group: 'search_and_selling',
  title: 'Exported price book activation range is inverted',
  description: "A price book's Online From date is after its Online To date.",
  recommendation:
    "Review the indicated price book's online-from and online-to dates in Business Manager. Correct an unintended inverted range and export again.",
  errorCode: 'price_activation_order_invalid',
  steps: [
    "Review the indicated price book's online-from and online-to dates in Business Manager.",
    'Correct an unintended inverted range and export again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'An invalid product setting or schedule may prevent the intended availability from being interpreted correctly.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

/** All registered checks, in registration order. */
export const CHECK_DEFINITIONS: ReadonlyMap<string, CheckDefinition> = new Map(
  [
    DESCRIPTION_EQUALS_NAME,
    CONTENT_PLACEHOLDER,
    CONTENT_MEDIA_ONLY,
    MISSING_ID,
    INVALID_ID_FORMAT,
    ID_DUPLICATE,
    ATTRIBUTE_TYPE_MISMATCH,
    ATTRIBUTE_VALUE_NOT_ALLOWED,
    ATTRIBUTE_VALUE_OUT_OF_BOUNDS,
    ATTRIBUTE_VALUE_PATTERN_MISMATCH,
    ATTRIBUTE_REQUIRED_MISSING,
    CONFIG_REFINEMENT_INVALID,
    CONFIG_SORT_INVALID,
    CONFIG_SORT_REFERENCE,
    FLAG_ONLINE_INVALID_BOOL,
    FLAG_SEARCHABLE_INVALID_BOOL,
    LINK_SELF_REFERENCE,
    LINK_DUPLICATE_REFERENCE,
    VARIATION_GRAPH_CYCLE,
    VARIANT_DEFINITION_MISSING,
    LINK_COMPONENT_MISSING,
    CATEGORY_DUPLICATE,
    CATEGORY_UNKNOWN,
    CATEGORY_PRODUCT_UNKNOWN,
    CATEGORY_MISSING_UNKNOWN,
    PRODUCT_NAME_MISSING,
    CONTENT_SHORT_DESCRIPTION_COVERAGE,
    CONTENT_LONG_DESCRIPTION_COVERAGE,
    MISSING_IMAGE_URL,
    IMAGE_PATH_INVALID,
    IMAGE_MISSING_EXTENSION,
    SORT_ATTR_MISSING,
    ID_WHITESPACE,
    ID_EMOJI,
    ID_CONTROL_CHAR,
    ID_NON_ASCII,
    INVENTORY_DUPLICATE_RECORDS,
    INVENTORY_MISSING_ID,
    INVALID_QUANTITY_TYPE,
    INVENTORY_AVAILABILITY_INVALID_BOOL,
    INVENTORY_EMPTY_BLACKOUT,
    PRICE_RECORD_INVALID,
    PRICE_TIER_QTY_INVALID,
    PRICE_CURRENCY_INVALID,
    PRICE_DUPLICATE_ENTRY,
    PRICE_PARENT_CYCLE,
    PRICE_PARENT_MISSING,
    PRICE_BASE_QTY_ONE_MISSING,
    VARIATION_ATTRIBUTE_MISSING,
    VARIATION_DEFINITION_INVALID,
    VARIATION_VALUE_MISSING,
    VARIATION_VALUE_INVALID,
    VARIATION_COMBINATION_DUPLICATE,
    VARIATION_GROUP_MISMATCH,
    ACTIVATION_DATE_INVALID,
    ACTIVATION_ORDER_INVALID,
    ACTIVATION_TIMING_EXCLUDED,
    PRICE_ACTIVATION_FLAG_INVALID,
    PRICE_ACTIVATION_DATE_INVALID,
    PRICE_ACTIVATION_ORDER_INVALID,
  ].map((definition) => [definition.errorCode, definition]),
);
