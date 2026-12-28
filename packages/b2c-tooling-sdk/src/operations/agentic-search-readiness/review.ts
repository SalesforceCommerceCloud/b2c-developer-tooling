/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Runs the export review end to end and reads written reports back.
 *
 * @internal
 */
import {randomBytes} from 'node:crypto';
import {lstat, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {analyze, InputError, type ReadinessResult} from './engine.js';
import {writeReports} from './reporting.js';
import {loadInputs} from './xml-inputs.js';

/** The default limit on decompressed XML read in one review. */
export const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;

/** The default limit on XML files (including archive members) read in one review. */
export const DEFAULT_MAX_FILES = 1000;

/** The contents of `results.json`. Affected identifiers are in the separate CSV file. */
export type ReadinessReport = Omit<ReadinessResult, '_affected_entities'>;

export interface ReviewExportsOptions {
  /** The site to review. Required when the exports contain more than one site. */
  siteId?: string;
  /** Catalogs to review; by default every supplied catalog. */
  catalogIds?: string[];
  /** A new directory for the report. By default `reports/<UTC time>-<random>` next to the first input. */
  output?: string;
  /** Total decompressed XML bytes allowed (default 512 MiB). */
  maxBytes?: number;
  /** XML files allowed, including archive members (default 1000). */
  maxFiles?: number;
  /** The assessment time used for activation windows (default: now). */
  startedAt?: Date;
}

export interface ReviewExportsResult {
  /** The directory the report was written to. */
  reportDirectory: string;
  /** The review result, as written to `results.json`. */
  report: ReadinessReport;
}

const SUPPORTED_EXTENSIONS = ['.xml', '.xml.gz', '.zip'];

function timestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replaceAll(/[-:]/g, '').replace('T', '-');
}

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
  } catch {
    return false;
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

/** A new report directory name next to the exports, for example `exports/reports/20260115-120000-1a2b3c`. */
export async function defaultReportDirectory(inputs: string[], now = new Date()): Promise<string> {
  const first = path.resolve(inputs[0] ?? '.');
  const base = (await isDirectory(first)) ? first : path.dirname(first);
  return path.join(base, 'reports', `${timestamp(now)}-${randomBytes(3).toString('hex')}`);
}

function publicReport(result: ReadinessResult): ReadinessReport {
  const {_affected_entities: _omitted, ...report} = result;
  return report;
}

/**
 * Reviews downloaded Business Manager exports (XML, XML.gz or site archive ZIP
 * files, or directories of them) and writes an HTML, JSON and CSV report to a
 * new directory. The exports are read locally and never changed.
 *
 * @throws InputError when an input cannot be read, or the selected site or catalogs were not supplied.
 *   No report is written then.
 * @throws Error when `options.output` already exists, before any export is read.
 */
export async function reviewExports(
  inputs: string[],
  options: ReviewExportsOptions = {},
): Promise<ReviewExportsResult> {
  const startedAt = options.startedAt ?? new Date();
  if (inputs.length === 0) {
    throw new InputError([
      {
        source: 'downloaded exports',
        code: 'native_exports_missing',
        detail: 'No exported files were selected. Supply at least a catalog, inventory or price book export.',
      },
    ]);
  }
  const unsupported = [];
  for (const input of inputs) {
    const name = input.toLowerCase();
    if (!SUPPORTED_EXTENSIONS.some((extension) => name.endsWith(extension)) && !(await isDirectory(input))) {
      unsupported.push({
        source: input,
        code: 'unsupported_file',
        detail: 'Use XML, XML.gz or ZIP exports from Business Manager, or a directory of them.',
      });
    }
  }
  if (unsupported.length > 0) throw new InputError(unsupported);
  // Fail before the exports are read, which can take minutes for a large catalog.
  // writeReports still refuses an existing directory, for one created in the meantime.
  if (options.output !== undefined && (await pathExists(options.output))) {
    throw new Error(`The report directory ${options.output} already exists. Write the report to a new directory.`);
  }
  const parsed = await loadInputs(inputs, {
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
  });
  const result = await analyze(parsed, {
    siteId: options.siteId ?? '',
    catalogIds: [...new Set(options.catalogIds ?? [])],
    startedAt,
  });
  const reportDirectory = await writeReports(
    result,
    options.output ?? (await defaultReportDirectory(inputs, startedAt)),
  );
  return {reportDirectory, report: publicReport(result)};
}

/** Reads `results.json` from a report directory (or the file itself). */
export async function readReport(location: string): Promise<ReadinessReport> {
  const MINIMUM_ALLOWED_SCHEMA_VERSION = 2;
  const file = (await isDirectory(location)) ? path.join(location, 'results.json') : location;
  let report: ReadinessReport;
  try {
    report = JSON.parse(await readFile(file, 'utf8')) as ReadinessReport;
  } catch (error) {
    throw new Error(`No readable results.json at ${file}: ${(error as Error).message}`);
  }
  if (report?.schema_version === undefined || report.schema_version < MINIMUM_ALLOWED_SCHEMA_VERSION) {
    throw new Error(
      'Failed to load report since it is earlier than the minimum supported. Run the readiness check again to generate a new report.',
    );
  }
  if (!Array.isArray(report.checks)) {
    throw new Error('Malformed readiness report: "checks" must be an array.');
  }
  return report;
}
