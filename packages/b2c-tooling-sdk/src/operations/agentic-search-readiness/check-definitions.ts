/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Registered readiness checks. Each check's text is shown in reports as written here.
 */
import type {CheckDefinition} from './model.js';

export const SRC_CONTENT_REPEATED_NAME: CheckDefinition = {
  validationId: 'SRC-CONTENT-REPEATED-NAME',
  group: 'product_information',
  title: 'Description only repeats the product name',
  description: "A product description repeats the product's name in the same locale.",
  recommendation:
    'Review the description field in Business Manager. Update the description to include details about the product.',
  errorCode: 'description_repeats_name',
  steps: [
    'Find the product in Business Manager and review the description.',
    'Update the description to include details about the product.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact:
      "Agentic commerce search uses description text to improve search results. A product with repeated text doesn't provide additional product detail, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const SRC_CONTENT_PLACEHOLDER: CheckDefinition = {
  validationId: 'SRC-CONTENT-PLACEHOLDER',
  group: 'product_information',
  title: 'Description contains placeholder text',
  description: 'A product description contains placeholder text.',
  recommendation: 'Review the description in Business Manager and replace placeholder text.',
  errorCode: 'description_placeholder',
  steps: [
    "Open the indicated product and locale's description in Business Manager.",
    'Replace the placeholder with a description of the product.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      "Agentic commerce search uses description text to improve search results. A product with placeholder text doesn't provide useful product detail, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const SRC_CONTENT_MEDIA_ONLY: CheckDefinition = {
  validationId: 'SRC-CONTENT-MEDIA-ONLY',
  group: 'product_information',
  title: 'Description contains media',
  description: 'A product description contains media without readable text.',
  recommendation:
    'Preview the named description in Business Manager. Confirm the media is intentional and useful and add text only if needed. Media availability and shopper presentation were not checked.',
  errorCode: 'description_media_only',
  steps: [
    'Preview the indicated description in Business Manager or the storefront and confirm that the referenced media is intentional.',
    'Add readable text only if the business requires it. This tool does not fetch media or declare media-only content invalid.',
  ],
  reviewPolicy: {
    importance: 'Low',
    potentialImpact:
      "Agentic commerce search uses description text to improve search results. A product with media in the description doesn't provide product detail, which may lower the quality of contextual search results.",
    actionKind: 'review_in_bm',
  },
  blocking: false,
};

export const SRC_ID_EMPTY: CheckDefinition = {
  validationId: 'SRC-ID-EMPTY',
  group: 'product_setup',
  title: 'Missing Product ID',
  description: 'A product has an empty product ID.',
  recommendation: 'Add an ID to the product.',
  errorCode: 'empty_id',
  steps: ['Find the product in Business Manager and review the product ID.', 'If missing, add an ID to the product.'],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Missing product IDs can prevent products in a catalog from showing the correct prices, stock and product families.',
    actionKind: 'review_in_bm',
  },
  blocking: true,
};

export const SRC_ID_WHITESPACE: CheckDefinition = {
  validationId: 'SRC-ID-WHITESPACE',
  group: 'product_setup',
  title: 'Product ID has whitespace',
  description: 'A product has a product ID that contain leading or trailing whitespace.',
  recommendation:
    'Confirm the intended identifier before changing it; coordinate inventory, pricebook and product references. Unicode itself is valid.',
  errorCode: 'leading_trailing_whitespace',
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

export const SRC_ID_DUPLICATE: CheckDefinition = {
  validationId: 'SRC-ID-DUPLICATE',
  group: 'product_setup',
  title: 'Duplicate Product ID',
  description:
    'A catalog contains the same product ID multiple times. The same product ID may appear in separate catalogs.',
  recommendation:
    'Check whether files were supplied twice or represent different snapshots before correcting any source definitions.',
  errorCode: 'product_id_duplicate',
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

export const SRC_ATTR_TYPE: CheckDefinition = {
  validationId: 'SRC-ATTR-TYPE',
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

export const SRC_ATTR_ALLOWED: CheckDefinition = {
  validationId: 'SRC-ATTR-ALLOWED',
  group: 'product_setup',
  title: 'Custom attribute enum value is outside the configured choices',
  description:
    'A product attribute contains a value that is not in the list of allowed values in the data set. This does not necessarily prevent the product from being imported or saved.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_enum_value_invalid',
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

export const SRC_ATTR_BOUNDS: CheckDefinition = {
  validationId: 'SRC-ATTR-BOUNDS',
  group: 'product_setup',
  title: 'Custom attribute value is outside declared numeric or minimum-length bounds',
  description:
    'A product attribute contains a value outside its configured numeric limits or shorter than its minimum length.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_constraint_mismatch',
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

export const SRC_ATTR_PATTERN: CheckDefinition = {
  validationId: 'SRC-ATTR-PATTERN',
  group: 'product_setup',
  title: 'Custom attribute does not match its validation pattern',
  description:
    'A product attribute contains a value that does not match its configured validation pattern in the data set.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'attribute_pattern_mismatch',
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

export const SRC_ATTR_REQUIRED: CheckDefinition = {
  validationId: 'SRC-ATTR-REQUIRED',
  group: 'product_setup',
  title: 'Missing Mandatory Product Attribute Value',
  description: 'A product attribute marked mandatory has no value in the data set.',
  recommendation:
    'Confirm the current attribute definition and original export, then correct an unintended value or constraint. Do not change business requirements solely to clear a finding.',
  errorCode: 'required_attribute_value_missing',
  steps: [
    'Confirm matching current product and Product metadata exports, then review the example product, locale and attribute in BM, including classification, applicable attribute groups and inherited values. Metadata defaults do not populate missing product data.',
    'Supply a genuinely required missing value or correct an inaccurate applicability expectation. Do not populate unrelated master and variant fields automatically.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'A genuinely required missing attribute value can leave product information incomplete.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_CONFIG_REFINEMENT: CheckDefinition = {
  validationId: 'SRC-CONFIG-REFINEMENT',
  group: 'search_and_selling',
  title: 'Refinement definition has invalid settings',
  description: 'A search refinement has invalid settings in the data set.',
  recommendation:
    'Confirm the same site and export snapshot in Business Manager before correcting the indicated setting.',
  errorCode: 'refinement_settings_invalid',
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

export const SRC_CONFIG_SORT: CheckDefinition = {
  validationId: 'SRC-CONFIG-SORT',
  group: 'search_and_selling',
  title: 'Sorting rule has invalid settings',
  description: 'A sorting rule has a missing attribute or an invalid sort direction in the data set.',
  recommendation:
    'Confirm the same site and export snapshot in Business Manager before correcting the indicated setting.',
  errorCode: 'sorting_settings_invalid',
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

export const SRC_CONFIG_SORT_REFERENCE: CheckDefinition = {
  validationId: 'SRC-CONFIG-SORT-REFERENCE',
  group: 'search_and_selling',
  title: 'Sorting reference cannot be resolved',
  description:
    'A sorting assignment or rule contains a reference that is missing or invalid in the data set. Confirm the referenced sorting rule or dynamic attribute in Business Manager before making changes.',
  recommendation:
    'Confirm matching site/global exports from the same snapshot, then review the indicated assignment or dynamic attribute reference in Business Manager. Correct a genuinely missing reference rather than inventing a product field.',
  errorCode: 'sorting_reference_missing',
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

export const SRC_FLAG_ONLINE: CheckDefinition = {
  validationId: 'SRC-FLAG-ONLINE',
  group: 'search_and_selling',
  title: 'Invalid Online/Offline Settings',
  description: 'The Online/Offline settings are invalid or unknown.',
  recommendation:
    "Verify the product's online settings and correct any invalid or incorrect values. Do not turn products online just to remove a warning",
  errorCode: 'online_flag_invalid',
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

export const SRC_FLAG_SEARCHABLE: CheckDefinition = {
  validationId: 'SRC-FLAG-SEARCHABLE',
  group: 'search_and_selling',
  title: 'Invalid source searchable flag',
  description:
    'Explicit searchable flags must contain a supported boolean value; omitted flags are not treated as false.',
  recommendation:
    'Verify the source/export value and correct malformed boolean values. This does not determine live storefront eligibility.',
  errorCode: 'searchable_flag_invalid',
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

export const SRC_LINK_SELF: CheckDefinition = {
  validationId: 'SRC-LINK-SELF',
  group: 'product_setup',
  title: 'Product refers to itself',
  description: 'A variant, group, bundle or set relationship refers back to the same product.',
  recommendation:
    'Review the identified product(s) and remove all self-references. Ensure product structure represents business intent.',
  errorCode: 'link_self',
  steps: [
    'Find the product in Business ManagerReview the Variations Products and Variation Groups in the Variations tab.',
    'Remove any unintended references back to the same product.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved or circular product relationship can prevent a clear product family from being identified.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_LINK_DUPLICATE: CheckDefinition = {
  validationId: 'SRC-LINK-DUPLICATE',
  group: 'exports',
  title: 'Repeated variant or group reference',
  description:
    'A variant or variation group is repeated multiple times. Multiple groups containing the same variant are not treated as invalid.',
  recommendation:
    'Review duplicate source references or overlapping export snapshots before removing an unintended duplicate.',
  errorCode: 'link_duplicate',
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

export const SRC_LINK_CYCLE: CheckDefinition = {
  validationId: 'SRC-LINK-CYCLE',
  group: 'product_setup',
  title: 'Product relationships form a cycle',
  description:
    'A product references a variant that references the same product, containing a cycle involving the same product IDs.',
  recommendation: 'Review the variations and break an unintended cycle.',
  errorCode: 'link_cycle',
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

export const SRC_LINK_VARIANT_MISSING: CheckDefinition = {
  validationId: 'SRC-LINK-VARIANT-MISSING',
  group: 'product_setup',
  title: 'Variant or group definition is missing',
  description: 'A product has no definition in the supplied data set.',
  recommendation:
    'Confirm the export includes all relevant base/storefront catalogs; then correct a genuinely dangling source reference.',
  errorCode: 'variant_definition_missing',
  steps: [
    'Confirm that all relevant base and storefront catalogs were exported in full.',
    'If the product is still absent from that complete set, correct the genuinely dangling variation or group reference in Business Manager.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact: 'A missing product relationship can prevent a clear product family from being identified.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const SRC_LINK_COMPONENT_MISSING: CheckDefinition = {
  validationId: 'SRC-LINK-COMPONENT-MISSING',
  group: 'product_setup',
  title: 'Bundle or set member definition is missing',
  description: 'A bundle or set references a product not found in the data set.',
  recommendation:
    'Confirm the export includes all relevant base/storefront catalogs; then correct all bundles or sets with missing members.',
  errorCode: 'component_definition_missing',
  steps: [
    'Include all relevant base and storefront catalogs before changing product relationships.',
    'If a referenced product is genuinely absent, correct the bundle or set membership in Business Manager.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'An unresolved or circular product relationship can prevent a clear product family from being identified.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const SRC_CATEGORY_DUPLICATE: CheckDefinition = {
  validationId: 'SRC-CATEGORY-DUPLICATE',
  group: 'exports',
  title: 'Category ID is defined more than once',
  description: 'A catalog ID is found multiple times in the data set.',
  recommendation: 'Check for overlapping files/snapshots before correcting duplicate native category definitions.',
  errorCode: 'category_id_duplicate',
  steps: [
    'Check for duplicate files or overlapping snapshots of the same catalog.',
    'If the duplicate is present in the original catalog, correct the category definitions in Business Manager and export again.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Repeated category definitions can make product-to-category assignments ambiguous which impacts contextual search results.',
    actionKind: 'verify_exports',
  },
  blocking: false,
};

export const SRC_CATEGORY_UNKNOWN: CheckDefinition = {
  validationId: 'SRC-CATEGORY-UNKNOWN',
  group: 'search_and_selling',
  title: 'Assignment references a missing category',
  description: 'A product references a category missing from the data set.',
  recommendation:
    "Include the catalog's category definitions; if the reference is genuinely invalid in Business Manager, correct the assignment.",
  errorCode: 'category_assignment_unknown',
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

export const SRC_CATEGORY_PRODUCT_UNKNOWN: CheckDefinition = {
  validationId: 'SRC-CATEGORY-PRODUCT-UNKNOWN',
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

export const SRC_CATEGORY_REQUIRED: CheckDefinition = {
  validationId: 'SRC-CATEGORY-REQUIRED',
  group: 'search_and_selling',
  title: 'Product has no category assignment',
  description: 'No category assignment was found for a product in the data.',
  recommendation:
    'Review whether this product should have a category assignment. Confirm the relevant exports were supplied before changing Business Manager.',
  errorCode: 'category_assignment_required',
  steps: [
    'Confirm the relevant catalogs and category assignments were included in the exports.',
    'Review whether this family should have a category assignment before changing Business Manager.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact: 'Missing or inconsistent categories may affect product discovery.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_CONTENT_NAME: CheckDefinition = {
  validationId: 'SRC-CONTENT-NAME',
  group: 'product_information',
  title: 'Missing Product Name',
  description: 'The product name is absent for a locale. Variant inheritance is taken into account..',
  recommendation: 'Update product in Business Manager to include a product name.',
  errorCode: 'product_name_missing',
  steps: [
    'Find the product in Business Manager',
    'Select the indicated locale',
    'Confirm inheritance and language fallback settings',
    'After confirming the product name is missing, fill in the product name.',
  ],
  reviewPolicy: {
    importance: 'High',
    potentialImpact:
      'Agentic commerce search uses product name to improve search results. A missing name may lower the quality of contextual search results..',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_CONTENT_SHORT: CheckDefinition = {
  validationId: 'SRC-CONTENT-SHORT',
  group: 'product_information',
  title: 'Missing Description',
  description:
    'A product is missing a description for a locale. Variant/group inheritance has been taken into account.',
  recommendation: 'Confirm the product has product details for the locale.',
  errorCode: 'short_description_missing',
  steps: [
    'Find the product in Business Manager',
    'Select the indicated locale',
    'Confirm inheritance and language fallback settings',
    'After confirming the Description field is empty or only whitespace, fill in the description.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Agentic commerce search uses description text to improve search results. A missing description impacts search quality.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_CONTENT_LONG: CheckDefinition = {
  validationId: 'SRC-CONTENT-LONG',
  group: 'product_information',
  title: 'Missing Product Details',
  description:
    'A product is missing product details for a locale. Variant/group inheritance has been taken into account.',
  recommendation: 'Confirm the product has product details for the locale.',
  errorCode: 'long_description_missing',
  steps: [
    'Find the product in Business Manager',
    'Select the indicated locale',
    'Confirm inheritance and language fallback settings',
    'After confirming the Product Details field is empty or only whitespace, fill in the details.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Agentic commerce search uses product details text to improve search results. Missing product details impacts search quality.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_IMAGE_REQUIRED: CheckDefinition = {
  validationId: 'SRC-IMAGE-REQUIRED',
  group: 'product_information',
  title: 'Product has no images',
  description:
    'No images were found for the product in any image view, including supplied base-product inheritance. Images are not downloaded.',
  recommendation:
    'Review the product and inherited base-product image assignments in Business Manager, then add an image where needed.',
  errorCode: 'image_view_missing',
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

export const SRC_IMAGE_PATH: CheckDefinition = {
  validationId: 'SRC-IMAGE-PATH',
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

export const SRC_IMAGE_COMPATIBILITY: CheckDefinition = {
  validationId: 'SRC-IMAGE-COMPATIBILITY',
  group: 'product_information',
  title: 'Image path needs a compatibility review',
  description: 'An image path contains a query string but has no supported file extension before it.',
  recommendation:
    'Ask Salesforce to verify the intended Agentic Commerce Search image selection and image-pipeline configuration using these source paths. Keep intentional Business Manager images; this warning alone does not require changing them. Image reachability and training use were not tested.',
  errorCode: 'image_url_pipeline_hostile',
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

export const SRC_SORT_VALUES: CheckDefinition = {
  validationId: 'SRC-SORT-VALUES',
  group: 'search_and_selling',
  title: 'Sorting field has no source value',
  description:
    "A product is missing a value for a field used by its category's sorting rule. Variant/group inheritance has been taken into account.",
  recommendation:
    "Review the product, sorting rule and exported field selection. Missing values may be intentional; supply values only where the site's sorting requirements call for them.",
  errorCode: 'sort_values_missing',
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

export const SRC_ID_INTERNAL_WHITESPACE: CheckDefinition = {
  validationId: 'SRC-ID-INTERNAL-WHITESPACE',
  group: 'product_setup',
  title: 'Product ID contains internal whitespace',
  description: 'Product IDs containing internal whitespace require review.',
  recommendation:
    'Review whether these identifiers are intentional. Ask Salesforce to review the product ID for compatibility if needed; this warning alone does not require renaming IDs.',
  errorCode: 'internal_whitespace',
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

export const SRC_ID_EMOJI: CheckDefinition = {
  validationId: 'SRC-ID-EMOJI',
  group: 'product_setup',
  title: 'Product ID contains emoji or pictographic characters',
  description: 'Product IDs containing emoji or pictographic characters require compatibility resolution.',
  recommendation:
    'Resolve identifier compatibility with your Commerce Cloud engineer before proceeding. Confirm the intended IDs and coordinate dependent catalog, inventory and pricebook references; do not rename IDs in isolation.',
  errorCode: 'emoji',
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

export const SRC_ID_CONTROL: CheckDefinition = {
  validationId: 'SRC-ID-CONTROL',
  group: 'product_setup',
  title: 'Product ID contains control characters',
  description: 'Product IDs containing control characters require compatibility resolution.',
  recommendation:
    'Resolve the unintended control characters with your Commerce Cloud engineer before proceeding. Confirm the intended IDs and update dependent references consistently; do not rename IDs in isolation.',
  errorCode: 'control_char',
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

export const SRC_ID_NON_ASCII: CheckDefinition = {
  validationId: 'SRC-ID-NON-ASCII',
  group: 'product_setup',
  title: 'Product ID contains other non-ASCII characters',
  description:
    'Product IDs containing other non-ASCII characters require compatibility review. International identifiers can be legitimate; their presence alone does not establish a data defect.',
  recommendation:
    'Review whether these identifiers are intentional and used consistently in the catalog, inventory and price books. Preserve legitimate international identifiers; this warning alone does not require renaming IDs.',
  errorCode: 'non_ascii',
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

export const SRC_INV_001: CheckDefinition = {
  validationId: 'SRC-INV-001',
  group: 'search_and_selling',
  title: 'Conflicting repeated inventory records',
  description: 'Conflicting stock records make the intended inventory value unclear.',
  recommendation: 'Check the inventory and resolve unintended duplicate records.',
  errorCode: 'inventory_records_conflict',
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

export const SRC_INV_002: CheckDefinition = {
  validationId: 'SRC-INV-002',
  group: 'search_and_selling',
  title: 'Inventory records without product identifiers',
  description: 'A stock record without a product ID cannot be associated with a product.',
  recommendation: 'Correct missing source product references and export the inventory list again.',
  errorCode: 'inventory_product_id_missing',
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

export const SRC_INV_003: CheckDefinition = {
  validationId: 'SRC-INV-003',
  group: 'search_and_selling',
  title: 'Inventory quantities are not valid numbers',
  description: 'A malformed number cannot be interpreted as an inventory quantity.',
  recommendation: 'Correct the invalid source quantity.',
  errorCode: 'inventory_quantity_invalid',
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

export const SRC_INV_004: CheckDefinition = {
  validationId: 'SRC-INV-004',
  group: 'search_and_selling',
  title: 'Invalid Inventory Availability Settings',
  description: 'An invalid stock flag cannot be interpreted consistently.',
  recommendation: 'Review the availability flag.',
  errorCode: 'inventory_flag_invalid',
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

export const SRC_INV_005: CheckDefinition = {
  validationId: 'SRC-INV-005',
  group: 'search_and_selling',
  title: 'Assigned inventory list is empty with Default In Stock turned off',
  description:
    'The assigned inventory list contains no stock records and has Default In Stock turned off. Confirm that the data set includes the complete inventory list before making changes.',
  recommendation:
    'Confirm this is the intended complete stock source. Populate or correct the assigned source list if required. Do not turn on Default In Stock just to remove a warning.',
  errorCode: 'inventory_list_empty',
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

export const SRC_PRICE_001: CheckDefinition = {
  validationId: 'SRC-PRICE-001',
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

export const SRC_PRICE_002: CheckDefinition = {
  validationId: 'SRC-PRICE-002',
  group: 'search_and_selling',
  title: 'Price tier quantities are invalid',
  description: 'An invalid tier quantity makes it unclear when that price should apply.',
  recommendation: 'Review the source price tier and supply a positive numeric quantity.',
  errorCode: 'price_tier_quantity_invalid',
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

export const SRC_PRICE_003: CheckDefinition = {
  validationId: 'SRC-PRICE-003',
  group: 'search_and_selling',
  title: 'Price book currency is absent or malformed',
  description: 'The supplied price book does not identify its currency in the expected three-letter format.',
  recommendation:
    'Supply the source price book currency. This checks the three-letter format, not a live currency registry.',
  errorCode: 'pricebook_currency_invalid',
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

export const SRC_PRICE_004: CheckDefinition = {
  validationId: 'SRC-PRICE-004',
  group: 'search_and_selling',
  title: 'Repeated price entries for the same product and tier',
  description: 'Repeated entries for the same product, tier and validity period make the intended price unclear.',
  recommendation:
    'Review overlapping source files/records and keep the intended price for each product, tier and date interval.',
  errorCode: 'price_record_duplicate',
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

export const SRC_PRICE_005: CheckDefinition = {
  validationId: 'SRC-PRICE-005',
  group: 'search_and_selling',
  title: 'Price book parent references contain a cycle',
  description: 'A circular price book hierarchy cannot resolve to a clear parent chain.',
  recommendation: 'Correct the unintended source price book parent relationship.',
  errorCode: 'pricebook_parent_cycle',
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

export const SRC_PRICE_006: CheckDefinition = {
  validationId: 'SRC-PRICE-006',
  group: 'search_and_selling',
  title: 'Referenced parent price book is missing from the supplied exports',
  description:
    'A supplied price book references a parent that is not represented in the data set, preventing review of the full price book hierarchy. This does not establish that the parent is missing or incorrectly configured in Business Manager.',
  recommendation:
    'Export the referenced parent price books and rerun the review. Their absence from the supplied files does not prove they are missing in Business Manager; do not change valid parent assignments to match an incomplete export set.',
  errorCode: 'parent_pricebook_missing',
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

export const SRC_PRICE_008: CheckDefinition = {
  validationId: 'SRC-PRICE-008',
  group: 'search_and_selling',
  title: 'Exported product price entries lack a current quantity-one amount',
  description:
    'A product has price entries in the data set but no valid price for a quantity of one at the time of review. Parent price books have been taken into account.',
  recommendation:
    'Review the indicated exported pricebook and its ancestors, quantities and entry validity dates. Correct genuinely missing current source amounts. Presence does not establish an online pricebook, effective storefront pricing, promotions, shopper-specific prices or the deployed search index.',
  errorCode: 'base_price_missing',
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

export const SRC_VAR_DEFINITION: CheckDefinition = {
  validationId: 'SRC-VAR-DEFINITION',
  group: 'product_setup',
  title: 'Variation definitions are empty, repeated or inconsistent',
  description: 'A supplied base product has empty or repeated variation dimension identifiers or allowed-value IDs.',
  recommendation:
    "In Business Manager, open the base product's Variations tab and review its local/shared variation attributes. Confirm the original exports are complete and from one snapshot, then correct genuinely empty or repeated dimension identifiers or value definitions.",
  errorCode: 'variation_definition_invalid',
  steps: [
    "In Business Manager, open the base product's Variations tab and review its local/shared variation attributes.",
    'Confirm the original exports are complete and from one snapshot, then correct genuinely empty or repeated dimension identifiers or value definitions.',
  ],
  reviewPolicy: {
    importance: 'Medium',
    potentialImpact:
      'Inconsistent variation definitions or values can make product options and family relationships unclear.',
    actionKind: 'check_in_bm',
  },
  blocking: false,
};

export const SRC_VAR_VALUE_MISSING: CheckDefinition = {
  validationId: 'SRC-VAR-VALUE-MISSING',
  group: 'product_setup',
  title: 'A referenced variant has no value for a defined dimension',
  description:
    'A variant is missing a value for a variation attribute in the data set. Base-product inheritance has been taken into account. Confirm the value in Business Manager before making changes.',
  recommendation:
    'Verify the supplied exports and intended fallback, then review Variant Values in Business Manager. Assign a value only if it is genuinely missing there. A variation group may intentionally specify only some dimensions.',
  errorCode: 'variant_value_missing',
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

export const SRC_VAR_VALUE_INVALID: CheckDefinition = {
  validationId: 'SRC-VAR-VALUE-INVALID',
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

export const SRC_VAR_COMBINATION_DUPLICATE: CheckDefinition = {
  validationId: 'SRC-VAR-COMBINATION-DUPLICATE',
  group: 'search_and_selling',
  title: 'Several variants share a complete dimension combination',
  description:
    'A variant in the data set shares the same variation values as another variant. Review is needed to ensure that this is intentional.',
  recommendation:
    "Review the indicated SKUs together in the base product's Variations tab. Confirm which variants should be active and whether another dimension distinguishes them. Preserve intentional configurations until the business intent is confirmed.",
  errorCode: 'duplicate_variant_combination',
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

export const SRC_VAR_GROUP_MISMATCH: CheckDefinition = {
  validationId: 'SRC-VAR-GROUP-MISMATCH',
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

export const SRC_ACTIVATION_DATE: CheckDefinition = {
  validationId: 'SRC-ACTIVATION-DATE',
  group: 'search_and_selling',
  title: 'Product activation dates are malformed',
  description: 'A product has an invalid Online From or Online To date.',
  recommendation:
    'Open the indicated product and site-specific online settings in Business Manager. Confirm the intended dates and re-export. Keep an intentionally cleared or open-ended date unchanged.',
  errorCode: 'product_online_date_invalid',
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

export const SRC_ACTIVATION_ORDER: CheckDefinition = {
  validationId: 'SRC-ACTIVATION-ORDER',
  group: 'search_and_selling',
  title: 'Product activation date range is inverted',
  description: "A product's Online From date is after its Online To date.",
  recommendation:
    "Review the indicated product's online-from and online-to values for the selected site. Correct an unintended inverted range, then export the catalog again.",
  errorCode: 'product_online_window_inverted',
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

export const SRC_ACTIVATION_TIMING: CheckDefinition = {
  validationId: 'SRC-ACTIVATION-TIMING',
  group: 'search_and_selling',
  title: 'Product schedule excludes the assessment time',
  description:
    "A product's Online From or Online To date places it outside its scheduled online period at the time of review. This may be intentional for a future launch or a product that is no longer available.",
  recommendation:
    'Compare the displayed assessment time with the intended product launch or retirement date in Business Manager. Keep an intentional schedule unchanged. Adjust it only if this product should be online at that time.',
  errorCode: 'product_online_schedule_review',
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

export const SRC_PRICE_ACTIVATION_FLAG: CheckDefinition = {
  validationId: 'SRC-PRICE-ACTIVATION-FLAG',
  group: 'search_and_selling',
  title: 'Exported price book online flag is invalid',
  description:
    'A price book has an invalid Online setting in the data set. This check does not determine whether the price book is selected or active on the storefront.',
  recommendation:
    "Review the indicated price book's online flag in Business Manager. Correct a genuinely malformed value and export again. Do not enable an intentionally offline book automatically.",
  errorCode: 'pricebook_online_flag_invalid',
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

export const SRC_PRICE_ACTIVATION_DATE: CheckDefinition = {
  validationId: 'SRC-PRICE-ACTIVATION-DATE',
  group: 'search_and_selling',
  title: 'Exported price book activation dates are malformed',
  description:
    'A price book has an invalid Online From or Online To date in the data set. This check does not determine whether the price book is selected or active on the storefront.',
  recommendation:
    'Open the indicated exported price book in Business Manager and confirm its dates. Correct a genuinely malformed value and download a fresh price book export.',
  errorCode: 'pricebook_online_date_invalid',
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

export const SRC_PRICE_ACTIVATION_ORDER: CheckDefinition = {
  validationId: 'SRC-PRICE-ACTIVATION-ORDER',
  group: 'search_and_selling',
  title: 'Exported price book activation range is inverted',
  description: "A price book's Online From date is after its Online To date.",
  recommendation:
    "Review the indicated price book's online-from and online-to dates in Business Manager. Correct an unintended inverted range and export again.",
  errorCode: 'pricebook_online_window_inverted',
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
    SRC_CONTENT_REPEATED_NAME,
    SRC_CONTENT_PLACEHOLDER,
    SRC_CONTENT_MEDIA_ONLY,
    SRC_ID_EMPTY,
    SRC_ID_WHITESPACE,
    SRC_ID_DUPLICATE,
    SRC_ATTR_TYPE,
    SRC_ATTR_ALLOWED,
    SRC_ATTR_BOUNDS,
    SRC_ATTR_PATTERN,
    SRC_ATTR_REQUIRED,
    SRC_CONFIG_REFINEMENT,
    SRC_CONFIG_SORT,
    SRC_CONFIG_SORT_REFERENCE,
    SRC_FLAG_ONLINE,
    SRC_FLAG_SEARCHABLE,
    SRC_LINK_SELF,
    SRC_LINK_DUPLICATE,
    SRC_LINK_CYCLE,
    SRC_LINK_VARIANT_MISSING,
    SRC_LINK_COMPONENT_MISSING,
    SRC_CATEGORY_DUPLICATE,
    SRC_CATEGORY_UNKNOWN,
    SRC_CATEGORY_PRODUCT_UNKNOWN,
    SRC_CATEGORY_REQUIRED,
    SRC_CONTENT_NAME,
    SRC_CONTENT_SHORT,
    SRC_CONTENT_LONG,
    SRC_IMAGE_REQUIRED,
    SRC_IMAGE_PATH,
    SRC_IMAGE_COMPATIBILITY,
    SRC_SORT_VALUES,
    SRC_ID_INTERNAL_WHITESPACE,
    SRC_ID_EMOJI,
    SRC_ID_CONTROL,
    SRC_ID_NON_ASCII,
    SRC_INV_001,
    SRC_INV_002,
    SRC_INV_003,
    SRC_INV_004,
    SRC_INV_005,
    SRC_PRICE_001,
    SRC_PRICE_002,
    SRC_PRICE_003,
    SRC_PRICE_004,
    SRC_PRICE_005,
    SRC_PRICE_006,
    SRC_PRICE_008,
    SRC_VAR_DEFINITION,
    SRC_VAR_VALUE_MISSING,
    SRC_VAR_VALUE_INVALID,
    SRC_VAR_COMBINATION_DUPLICATE,
    SRC_VAR_GROUP_MISMATCH,
    SRC_ACTIVATION_DATE,
    SRC_ACTIVATION_ORDER,
    SRC_ACTIVATION_TIMING,
    SRC_PRICE_ACTIVATION_FLAG,
    SRC_PRICE_ACTIVATION_DATE,
    SRC_PRICE_ACTIVATION_ORDER,
  ].map((definition) => [definition.validationId, definition]),
);
