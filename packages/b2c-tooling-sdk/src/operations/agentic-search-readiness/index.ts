/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Agentic search readiness review of downloaded Business Manager exports (beta).
 *
 * Reviews catalog, price book, inventory, site and metadata exports for data
 * problems that affect Agentic Commerce Search: product identifiers, online and
 * searchable flags, product links and variations, categories, content, images,
 * prices, inventory, activation dates, custom attributes, and search
 * refinement and sorting settings. Everything runs locally on the downloaded
 * XML, XML.gz or site archive (ZIP) files; nothing is changed or uploaded.
 *
 * This module is in beta. Its API and the report format can change between
 * minor releases.
 *
 * ## Operations
 *
 * - {@link inspectExports} - List the catalogs, price books, inventory lists and sites in a set of exports
 * - {@link reviewExports} - Run every check and write an HTML, JSON and CSV report
 * - {@link readReport} - Read `results.json` from a written report
 * - {@link findingRows} - The flagged checks of a report, in the order the report lists them
 * - {@link affectedExtent} - How much of the data a flagged check affects, as the report states it
 *
 * ## Usage
 *
 * ```typescript
 * import {inspectExports, reviewExports} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';
 *
 * const inventory = await inspectExports(['./exports']);
 * console.log(inventory.gaps);
 *
 * const {reportDirectory, report} = await reviewExports(['./exports'], {siteId: 'RefArch'});
 * console.log(reportDirectory, report.counts);
 * ```
 *
 * @module operations/agentic-search-readiness
 */
export {inspectExports} from './inspect.js';
export type {
  ExportedCatalog,
  ExportedInventoryList,
  ExportedPricebook,
  ExportedSite,
  ExportInventory,
  InspectExportsOptions,
} from './inspect.js';

export {DEFAULT_MAX_BYTES, DEFAULT_MAX_FILES, readReport, reviewExports} from './review.js';
export type {ReadinessReport, ReviewExportsOptions, ReviewExportsResult} from './review.js';

export {InputError, RULES_VERSION} from './engine.js';
export type {ReportCheck, ReviewScope} from './engine.js';

export {affectedExtent, findingRows, partialAssessmentSummary} from './reporting.js';
export type {FindingRow} from './reporting.js';

export type {CheckStatus, InputDiagnostic, SourceRecord} from './model.js';
