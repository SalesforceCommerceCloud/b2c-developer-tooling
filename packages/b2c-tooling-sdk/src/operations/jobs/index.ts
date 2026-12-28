/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Job execution operations for B2C Commerce.
 *
 * SDK consumers should call SCAPI ops directly via the free functions
 * exported from `./scapi-ops` (or, for legacy code, the OCAPI free
 * functions exported from `./run`). The CLI's `BackendDispatcher`
 * arbitrates between them based on the user's `apiBackend` preference;
 * that policy lives in the CLI layer.
 *
 * Ordered import sets are exported from `./import-set` and continue to use
 * the site-archive/WebDAV workflow.
 *
 * @module operations/jobs
 */

// OCAPI ops (legacy — will be removed when OCAPI is deprecated)
export {
  executeJob,
  getJobExecution,
  waitForJob,
  searchJobExecutions,
  findRunningJobExecution,
  getJobLog,
  getJobErrorMessage,
  JobExecutionError,
} from './run.js';

export type {
  JobExecution,
  JobStepExecution,
  JobExecutionStatus,
  JobExecutionParameter,
  ExecuteJobOptions,
  WaitForJobOptions,
  WaitForJobPollInfo,
  SearchJobExecutionsOptions,
  JobExecutionSearchResult,
} from './run.js';

// SCAPI ops + canonical types (primary surface)
export {
  executeJob as scapiExecuteJob,
  getJobExecution as scapiGetJobExecution,
  searchJobExecutions as scapiSearchJobExecutions,
  deleteJobExecution as scapiDeleteJobExecution,
  getJobLog as scapiGetJobLog,
  ScapiJobStartError,
} from './scapi-ops.js';
export type {ExecuteJobScapiOptions, SearchJobExecutionsScapiOptions} from './scapi-ops.js';
export type {JobExecutionInfo, JobStepExecutionResult, JobExecutionSearchResults} from './types.js';

// Backend-agnostic helpers
export {waitForJobExecution, CanonicalJobExecutionError} from './wait-canonical.js';
export {mapOcapiExecution, mapOcapiSearchResult, mapCanonicalToOcapiExecution} from './ocapi-mapping.js';
export {runSystemJob} from './run-system-job.js';
export type {SystemJobSpec} from './run-system-job.js';

// Site archive import/export (uses OCAPI WebDAV path)
export {
  siteArchiveImport,
  siteArchiveImportSplit,
  siteArchiveExport,
  siteArchiveExportToBuffer,
  siteArchiveExportToPath,
} from './site-archive.js';

// Site archive files supplied as text (validate, zip, import)
export {
  importSiteArchiveFiles,
  importSiteArchivePath,
  checkSiteArchiveFiles,
  SiteArchiveFilesError,
  SITE_ARCHIVE_FILES_MAX,
  SITE_ARCHIVE_FILES_MAX_BYTES,
  SITE_ARCHIVE_SPLIT_BYTES,
} from './site-archive-files.js';
export type {
  SiteArchiveFile,
  SiteArchiveFileCheck,
  ImportSiteArchiveFilesOptions,
  ImportSiteArchiveFilesResult,
  ImportSiteArchivePathOptions,
  ImportSiteArchivePathResult,
  SiteArchiveFilesStage,
} from './site-archive-files.js';

// Ordered, idempotent import sets
export {discoverImportSet, siteArchiveImportSet, ImportSetStateError} from './import-set.js';

export type {
  DiscoverImportSetOptions,
  ImportSetItem,
  ImportSetReceipt,
  ImportSetItemResult,
  ImportSetResult,
  ImportSetEvent,
  ImportSetLockOwner,
  SiteArchiveImportSetOptions,
} from './import-set.js';

export type {
  SiteArchiveImportOptions,
  SiteArchiveImportResult,
  SiteArchiveImportSplitOptions,
  SplitImportPlanInfo,
  SplitImportPartInfo,
  SiteArchiveExportOptions,
  SiteArchiveExportResult,
  ExportDataUnitsConfiguration,
  ExportSitesConfiguration,
  ExportGlobalDataConfiguration,
} from './site-archive.js';

// Exportable data unit discovery
export {discoverExportableUnits} from './discover.js';

export type {ExportableUnits} from './discover.js';
