/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Import site archive files supplied as text, for hosts without a local
 * archive folder (agent tools, desktop apps).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import JSZip from 'jszip';
import type {B2CInstance} from '../../instance/index.js';
import {validateXmlContent} from '../../xml-validation/validate.js';
import type {XmlValidationResult} from '../../xml-validation/types.js';
import {JobExecutionError, type JobExecution, type WaitForJobOptions} from './run.js';
import {
  siteArchiveImport,
  siteArchiveImportSplit,
  type SiteArchiveImportResult,
  type SiteArchiveImportStage,
} from './site-archive.js';

/** Most files accepted by {@link importSiteArchiveFiles}. */
export const SITE_ARCHIVE_FILES_MAX = 50;
/** Most bytes, across all files, accepted by {@link importSiteArchiveFiles}. */
export const SITE_ARCHIVE_FILES_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Size, in bytes across all files, above which {@link importSiteArchivePath}
 * splits a directory into several archives. Instances reject an import archive
 * above about 200 MB.
 */
export const SITE_ARCHIVE_SPLIT_BYTES = 190 * 1024 * 1024;

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** One file in the archive, relative to its root (e.g. `sites/RefArch/promotions.xml`). */
export interface SiteArchiveFile {
  path: string;
  content: string;
}

export interface ImportSiteArchiveFilesOptions {
  /**
   * Archive name, used for the zip in `Impex/src/instance/`. Letters, digits,
   * `.`, `_` and `-`. Default: `import-<timestamp>`.
   */
  archiveName?: string;
  /** Validate and report only; nothing is uploaded or imported. Default `false`. */
  dryRun?: boolean;
  /** Keep the zip on the instance after the import. Default `false`. */
  keepArchive?: boolean;
  waitOptions?: WaitForJobOptions;
  /**
   * Called as the import moves through its steps: validating the XML files,
   * building the archive, uploading it and starting the job. Job status after
   * that comes through `waitOptions.onPoll`.
   */
  onStage?: (stage: SiteArchiveFilesStage) => void;
  /**
   * Awaited once validation has passed, before the archive is built and
   * uploaded; not called on a dry run or when validation fails. A rejection
   * stops the import. Use it to sign in before the upload, for example with
   * `instance.authenticate(['webdav', 'api'])`.
   */
  beforeUpload?: () => Promise<void>;
  /**
   * Cancels the upload, the job start and the wait (throws the abort reason).
   * A job that already started keeps running on the instance.
   */
  signal?: AbortSignal;
}

/** A step of {@link importSiteArchiveFiles} or {@link importSiteArchivePath}. */
export type SiteArchiveFilesStage = SiteArchiveImportStage | {stage: 'validating'; xmlFiles: number};

/** Validation outcome for one file. `skip` means no bundled schema applies; the file is still imported. */
export interface SiteArchiveFileCheck {
  path: string;
  status: XmlValidationResult['status'];
  schema?: string;
  reason?: string;
  errors: Array<{line: number; column?: number; message: string}>;
}

export interface ImportSiteArchiveFilesResult {
  /**
   * `invalid`: a file failed validation, nothing was uploaded.
   * `validated`: dry run passed. `imported`: the job finished OK.
   * `failed`: the job ran and failed; read the log at `execution.logFilePath`.
   */
  outcome: 'failed' | 'imported' | 'invalid' | 'validated';
  files: SiteArchiveFileCheck[];
  archiveName?: string;
  execution?: {
    id?: string;
    status?: string;
    exitStatus?: string;
    exitMessage?: string;
    logFilePath?: string;
  };
}

/** Thrown for a request that can never succeed (bad paths, too many files); fix the input before retrying. */
export class SiteArchiveFilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteArchiveFilesError';
  }
}

/**
 * Check archive file paths and sizes. Paths are relative to the archive root,
 * use `/`, and contain only letters, digits, `.`, `_` and `-` per segment.
 *
 * @throws SiteArchiveFilesError
 */
export function checkSiteArchiveFiles(files: readonly SiteArchiveFile[]): void {
  if (files.length === 0) throw new SiteArchiveFilesError('Supply at least one file.');
  if (files.length > SITE_ARCHIVE_FILES_MAX)
    throw new SiteArchiveFilesError(`At most ${SITE_ARCHIVE_FILES_MAX} files per import.`);
  const seen = new Set<string>();
  let bytes = 0;
  for (const file of files) {
    const segments = file.path.split('/');
    if (segments.length < 2 || !segments.every((segment) => SEGMENT.test(segment) && segment !== '..'))
      throw new SiteArchiveFilesError(
        `Invalid archive path "${file.path}". Use a path under the archive root, e.g. sites/RefArch/promotions.xml.`,
      );
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new SiteArchiveFilesError(`Duplicate archive path "${file.path}".`);
    seen.add(key);
    bytes += Buffer.byteLength(file.content);
  }
  if (bytes > SITE_ARCHIVE_FILES_MAX_BYTES)
    throw new SiteArchiveFilesError(`Files exceed ${SITE_ARCHIVE_FILES_MAX_BYTES} bytes in total.`);
}

function check(path: string, result: XmlValidationResult): SiteArchiveFileCheck {
  return {
    path,
    status: result.status,
    ...(result.schema ? {schema: result.schema} : {}),
    ...(result.reason ? {reason: result.reason} : {}),
    errors: result.errors
      .slice(0, 20)
      .map(({line, column, message}) => ({line, ...(column ? {column} : {}), message: message.slice(0, 500)})),
  };
}

function summarize(execution: JobExecution): NonNullable<ImportSiteArchiveFilesResult['execution']> {
  return {
    id: execution.id,
    status: execution.execution_status,
    exitStatus: execution.exit_status?.code,
    exitMessage: execution.exit_status?.message,
    logFilePath: execution.log_file_path,
  };
}

/**
 * Validate site archive files given as text, then zip and import them with
 * the `sfcc-site-archive-import` job. Nothing is uploaded unless every XML file
 * passes validation (files with no bundled schema are skipped, not failed).
 * Files that are not XML are imported without validation.
 *
 * Import merges by default: a file that carries only some elements (for
 * example a promotion's discount rule) updates those and keeps the rest.
 *
 * @throws SiteArchiveFilesError for invalid paths, duplicates or size limits
 *
 * @example
 * ```typescript
 * const result = await importSiteArchiveFiles(instance, [
 *   {path: 'sites/RefArch/promotions.xml', content: promotionsXml},
 * ]);
 * if (result.outcome !== 'imported') console.log(result.files, result.execution);
 * ```
 */
export async function importSiteArchiveFiles(
  instance: B2CInstance,
  files: readonly SiteArchiveFile[],
  options: ImportSiteArchiveFilesOptions = {},
): Promise<ImportSiteArchiveFilesResult> {
  checkSiteArchiveFiles(files);
  options.signal?.throwIfAborted();
  const archiveName = options.archiveName ?? `import-${Date.now()}`;
  if (!SEGMENT.test(archiveName))
    throw new SiteArchiveFilesError('archiveName may contain only letters, digits, ".", "_" and "-".');

  options.onStage?.({
    stage: 'validating',
    xmlFiles: files.filter((file) => file.path.toLowerCase().endsWith('.xml')).length,
  });
  const checks: SiteArchiveFileCheck[] = [];
  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.xml')) {
      checks.push({path: file.path, status: 'skip', reason: 'Not an XML file', errors: []});
      continue;
    }

    checks.push(check(file.path, await validateXmlContent(file.content, {}, {explicit: false, filePath: file.path})));
  }
  if (checks.some((entry) => entry.status === 'fail')) return {outcome: 'invalid', files: checks};
  if (options.dryRun) return {outcome: 'validated', files: checks};
  await options.beforeUpload?.();

  options.onStage?.({stage: 'archiving'});
  const zip = new JSZip();
  const root = zip.folder(archiveName)!;
  for (const file of files) root.file(file.path, file.content);
  const buffer = await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'});

  try {
    const {execution} = await siteArchiveImport(instance, buffer, {
      archiveName,
      keepArchive: options.keepArchive,
      waitOptions: options.waitOptions,
      signal: options.signal,
      onStage: options.onStage,
    });
    return {outcome: 'imported', files: checks, archiveName, execution: summarize(execution)};
  } catch (error) {
    if (error instanceof JobExecutionError)
      return {outcome: 'failed', files: checks, archiveName, execution: summarize(error.execution)};
    throw error;
  }
}

export interface ImportSiteArchivePathOptions extends ImportSiteArchiveFilesOptions {
  /**
   * Split a directory whose files exceed this many bytes in total into several
   * archives (XML first, static assets after). Default {@link SITE_ARCHIVE_SPLIT_BYTES}.
   * A zip file above it is rejected, since a zip is not split.
   */
  maxBytes?: number;
}

export interface ImportSiteArchivePathResult extends ImportSiteArchiveFilesResult {
  /** Counts for the source. `files` lists only the XML files that did not pass. */
  summary: {files: number; xmlFiles: number; passed: number; failed: number; skipped: number};
  /** Each archive part in import order, when the directory was split. */
  parts?: Array<{archiveName: string; execution: NonNullable<ImportSiteArchiveFilesResult['execution']>}>;
}

interface SourceEntry {
  path: string;
  size: number;
  read(): Promise<string>;
}

/** Regular files under a directory, as zipped by {@link siteArchiveImport}; symlinks are not followed. */
async function directoryEntries(root: string): Promise<SourceEntry[]> {
  const entries: SourceEntry[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const dirent of await fs.promises.readdir(dir, {withFileTypes: true})) {
      const full = path.join(dir, dirent.name);
      const rel = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) await walk(full, rel);
      else if (dirent.isFile()) {
        const {size} = await fs.promises.stat(full);
        entries.push({path: rel, size, read: () => fs.promises.readFile(full, 'utf8')});
      }
    }
  }
  await walk(root, '');
  return entries;
}

async function zipEntries(file: string): Promise<SourceEntry[]> {
  const zip = await JSZip.loadAsync(await fs.promises.readFile(file));
  return Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => ({path: entry.name, size: 0, read: () => entry.async('string')}));
}

/**
 * Validate and import a local site archive: a directory laid out like an
 * archive root (`sites/`, `catalogs/`, `libraries/`, ...) or a `.zip` of one.
 * Every XML file is checked against its bundled schema first, and nothing is
 * uploaded unless all pass, as with {@link importSiteArchiveFiles}. A directory
 * whose files exceed `maxBytes` is imported in several parts.
 *
 * Symlinks inside a directory are neither validated nor imported. Callers that
 * take the path from an agent should first confine it to a project directory.
 *
 * @throws SiteArchiveFilesError for a missing, empty or oversized source
 *
 * @example
 * ```typescript
 * const result = await importSiteArchivePath(instance, './marketstreet', {dryRun: true});
 * console.log(result.outcome, result.summary);
 * ```
 */
export async function importSiteArchivePath(
  instance: B2CInstance,
  sourcePath: string,
  options: ImportSiteArchivePathOptions = {},
): Promise<ImportSiteArchivePathResult> {
  options.signal?.throwIfAborted();
  const maxBytes = options.maxBytes ?? SITE_ARCHIVE_SPLIT_BYTES;
  if (options.archiveName !== undefined && !SEGMENT.test(options.archiveName))
    throw new SiteArchiveFilesError('archiveName may contain only letters, digits, ".", "_" and "-".');
  const stat = await fs.promises.stat(sourcePath).catch(() => undefined);
  const isZip = Boolean(stat?.isFile() && sourcePath.toLowerCase().endsWith('.zip'));
  if (!stat?.isDirectory() && !isZip)
    throw new SiteArchiveFilesError(`Source must be a directory or a .zip file: ${sourcePath}`);
  if (isZip && stat!.size > maxBytes)
    throw new SiteArchiveFilesError(
      `${path.basename(sourcePath)} is ${stat!.size} bytes, over the ${maxBytes}-byte limit; import the unpacked directory, which is split into parts.`,
    );

  const entries = isZip ? await zipEntries(sourcePath) : await directoryEntries(sourcePath);
  if (entries.length === 0) throw new SiteArchiveFilesError(`No files found to import under: ${sourcePath}`);

  const xmlEntries = entries.filter((entry) => entry.path.toLowerCase().endsWith('.xml'));
  options.onStage?.({stage: 'validating', xmlFiles: xmlEntries.length});
  const checks: SiteArchiveFileCheck[] = [];
  for (const entry of xmlEntries) {
    options.signal?.throwIfAborted();
    checks.push(
      check(entry.path, await validateXmlContent(await entry.read(), {}, {explicit: false, filePath: entry.path})),
    );
  }
  const count = (status: SiteArchiveFileCheck['status']) => checks.filter((entry) => entry.status === status).length;
  const summary = {
    files: entries.length,
    xmlFiles: checks.length,
    passed: count('pass'),
    failed: count('fail'),
    skipped: count('skip'),
  };
  const files = checks.filter((entry) => entry.status !== 'pass');
  if (summary.failed > 0) return {outcome: 'invalid', files, summary};
  if (options.dryRun) return {outcome: 'validated', files, summary};
  await options.beforeUpload?.();

  const signal = options.signal ?? options.waitOptions?.signal;
  const waitOptions = {...options.waitOptions, signal};
  const archiveName = isZip ? undefined : (options.archiveName ?? `import-${Date.now()}`);
  const split = !isZip && entries.reduce((sum, entry) => sum + entry.size, 0) > maxBytes;
  try {
    if (split) {
      const results = await siteArchiveImportSplit(instance, sourcePath, {
        archiveName,
        keepArchive: options.keepArchive,
        maxBytes,
        waitOptions,
        onStage: options.onStage,
      });
      const parts = results.map((result) => ({archiveName: stem(result), execution: summarize(result.execution)}));
      return {outcome: 'imported', files, summary, archiveName, execution: parts.at(-1)!.execution, parts};
    }
    const result = await siteArchiveImport(instance, sourcePath, {
      archiveName,
      keepArchive: options.keepArchive,
      waitOptions,
      signal,
      onStage: options.onStage,
    });
    return {outcome: 'imported', files, summary, archiveName: stem(result), execution: summarize(result.execution)};
  } catch (error) {
    if (error instanceof JobExecutionError)
      return {outcome: 'failed', files, summary, archiveName, execution: summarize(error.execution)};
    throw error;
  }
}

function stem(result: SiteArchiveImportResult): string {
  return result.archiveFilename.replace(/\.zip$/i, '');
}
