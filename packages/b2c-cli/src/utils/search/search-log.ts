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
  /** The caveat of the WebDAV read, after a read. */
  warnings?: string[];
}

/**
 * Stops with what to set when the WebDAV access key is missing: the server log is read over WebDAV
 * with a Business Manager user and its access key only.
 *
 * @param values - The resolved configuration
 * @param values.username - The Business Manager user
 * @param values.password - Its WebDAV access key
 * @param error - Reports the missing login
 */
export function requireWebDavAccessKey(
  values: {password?: string; username?: string},
  error: (message: string) => never,
): void {
  if (!values.username || !values.password)
    error(
      'The server log is read over WebDAV with a Business Manager user and its WebDAV access key: set SFCC_USERNAME and SFCC_PASSWORD (the access key) in your shell, or username and password in dw.json.',
    );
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
 * @returns The lines, in order
 */
export function searchLogReport(
  log: SearchLog,
  options: {fileCount?: number; maxMb?: number; mode: 'parse' | 'read'},
): string[] {
  const files = log.source.files ?? [];
  const lines: string[] = [];
  const read = files.reduce((a, f) => a + (f.bytes ?? 0), 0);
  const what =
    options.mode === 'read'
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
      lines.push(`WARN: ${f.name}: read the first ${options.maxMb} MB${of} (--max-mb); later searches are missing.`);
  }
  if (options.mode === 'read') lines.push(`NOTE: ${SEARCH_LOG_WEBDAV_CAVEAT}`);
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
 * @param read - Whether it was a read over WebDAV (adds its caveat)
 * @returns The result
 */
export function searchLogResult(
  log: SearchLog,
  output: string,
  nextMark?: string,
  read = false,
): SearchLogCommandResult {
  return {
    output,
    searches: log.searches.length,
    storefront: log.searches.filter((s) => s.source === 'storefront').length,
    api: log.searches.filter((s) => s.source === 'api').length,
    files: log.source.files,
    ...(nextMark && {nextMark}),
    ...(read && {warnings: [SEARCH_LOG_WEBDAV_CAVEAT]}),
  };
}
