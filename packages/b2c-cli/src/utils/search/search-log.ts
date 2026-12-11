/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {SEARCH_LOG_WEBDAV_CAVEAT, type SearchLog} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

/** What `search storefront log read` and `parse` return with `--json`. */
export interface SearchLogCommandResult {
  output: string;
  searches: number;
  storefront: number;
  api: number;
  files: SearchLog['source']['files'];
  nextMark?: string;
  /** Where a read got the lines: the Logs API or the debug log over WebDAV. */
  via?: 'api' | 'webdav';
  /** Why the read fell back from the Logs API to WebDAV. */
  fallback?: string;
  /** The caveat of the WebDAV read, when it was used. */
  warnings?: string[];
}

/**
 * The lines printed when the debug log is read over WebDAV: why the Logs API was not used, if it
 * was tried or could have been, and the caveat.
 *
 * @param fallback - Why the Logs API was not used
 * @returns The lines
 */
export function searchLogWebDavNotes(fallback?: string): string[] {
  return [...(fallback ? [`NOTE: Not using the Logs API: ${fallback}`] : []), `NOTE: ${SEARCH_LOG_WEBDAV_CAVEAT}`];
}

const mb = (bytes: number) => (bytes / 2 ** 20).toFixed(0);

/**
 * The lines the search-log script printed after a read or a parse: what was read, then a warning
 * per file that stopped early, skipped parts or was capped, a note on a large log, and a warning
 * when no search line was found.
 *
 * @param log - The search log
 * @param options - How it was read
 * @param options.mode - `read` or `parse`
 * @param options.maxMb - The MB limit of a read
 * @param options.fileCount - The number of files parsed
 * @param options.via - Where a read got the lines
 * @param options.fallback - Why a read fell back to WebDAV
 * @returns The lines, in order
 */
export function searchLogReport(
  log: SearchLog,
  options: {fallback?: string; fileCount?: number; maxMb?: number; mode: 'parse' | 'read'; via?: 'api' | 'webdav'},
): string[] {
  const files = log.source.files ?? [];
  const lines: string[] = [];
  const read = files.reduce((a, f) => a + (f.bytes ?? 0), 0);
  const api = options.mode === 'read' && options.via === 'api';
  const what = api
    ? `${files.reduce((a, f) => a + (f.entries ?? 0), 0)} log entries from the Logs API in ${log.source.seconds} s`
    : options.mode === 'read'
      ? `${mb(read)} MB from ${files.length} files in ${log.source.seconds} s`
      : `${options.fileCount} files`;
  lines.push(
    `Read ${what}: ` +
      `${log.searches.length} searches (${log.searches.filter((s) => s.source === 'storefront').length} storefront, ` +
      `${log.searches.filter((s) => s.source === 'api').length} API).`,
  );
  for (const f of files) {
    const of = (f.size ?? 0) > 0 ? ` of ${mb(f.size!)} MB` : '';
    if (f.error) lines.push(`WARN: ${f.name}: read ${mb(f.bytes ?? 0)} MB${of}, then ${f.error}`);
    if (f.skippedParts)
      lines.push(
        `WARN: ${f.name}: ${f.skippedParts} parts (${mb(f.skippedBytes ?? 0)} MB) failed 3 times and were skipped (${f.partError}); searches in them are missing.`,
      );
    if (f.capped)
      lines.push(
        api
          ? `WARN: ${f.name}: stopped at the entry limit; later searches may be missing.`
          : `WARN: ${f.name}: read the first ${options.maxMb} MB${of} (--max-mb); later searches are missing.`,
      );
  }
  if (options.mode === 'read' && options.via === 'webdav') lines.push(...searchLogWebDavNotes(options.fallback));
  const written = files.reduce((a, f) => a + (f.size ?? 0), 0) / 2 ** 20;
  if (written > 500)
    lines.push(
      `NOTE: ${written.toFixed(0)} MB were written to the server log during the searches. Debug logging in Business Manager\n` +
        '  covers every system logger, not only search, so log fewer searches (--log-query) for a faster read.',
    );
  const failed = files.some((f) => f.error || f.skippedParts);
  if (log.searches.length === 0)
    lines.push(
      failed
        ? 'WARN: no search lines found in the part that was read; the read did not finish (see above).'
        : 'WARN: no search lines found. Debug logging must be on for the server log while the searches run.',
    );
  return lines;
}

/**
 * The `--json` result of a read or a parse.
 *
 * @param log - The search log
 * @param output - The file it was written to
 * @param nextMark - The file the next mark was written to
 * @param read - Where a read got the lines, and why it fell back
 * @param read.via - The Logs API or WebDAV
 * @param read.fallback - Why the Logs API was not used
 * @returns The result
 */
export function searchLogResult(
  log: SearchLog,
  output: string,
  nextMark?: string,
  read?: {fallback?: string; via: 'api' | 'webdav'},
): SearchLogCommandResult {
  return {
    output,
    searches: log.searches.length,
    storefront: log.searches.filter((s) => s.source === 'storefront').length,
    api: log.searches.filter((s) => s.source === 'api').length,
    files: log.source.files,
    ...(nextMark && {nextMark}),
    ...(read && {via: read.via}),
    ...(read?.fallback && {fallback: read.fallback}),
    ...(read?.via === 'webdav' && {warnings: [SEARCH_LOG_WEBDAV_CAVEAT]}),
  };
}
