/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Offline workflow guidance catalogs, bounded reads, and ranked discovery.
 * Native skill installation remains in the separate skills module.
 * @module guidance
 */
export * from './types.js';
export {
  GuidanceCatalog,
  guidanceUri,
  GUIDANCE_DIRECTORY_MIME_TYPE,
  GUIDANCE_INDEX_URI,
  GUIDANCE_MAX_FILE_BYTES,
} from './catalog.js';
export {
  BUNDLED_GUIDANCE_DIR,
  PLUGIN_GUIDANCE_COLLECTIONS,
  loadBundledGuidanceCatalog,
  type BundledGuidanceOptions,
} from './bundled.js';
export {guidanceHeadings, type GuidanceHeading} from './markdown.js';
export {
  bundleGuidance,
  type BundleGuidanceOptions,
  type BundleGuidanceResult,
  type GuidanceCollectionSource,
} from './bundle.js';
