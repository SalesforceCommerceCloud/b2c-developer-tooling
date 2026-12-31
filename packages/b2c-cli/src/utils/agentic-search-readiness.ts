/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {InputError, type InputDiagnostic} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';

/**
 * Replaces control characters with `?`. Export files and archive member names
 * are untrusted, so their text must not move the cursor or recolor the terminal.
 */
export function safe(value: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(value ?? '').replaceAll(/[\u0000-\u001F\u007F]/g, '?');
}

/** `1 check`, `2 checks`. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : pluralForm}`;
}

/** One `[code] source: detail` line per diagnostic, sanitized. */
export function diagnosticLines(diagnostics: InputDiagnostic[]): string[] {
  return diagnostics.map(
    (diagnostic) => `  ${safe(`[${diagnostic.code || 'input_error'}] ${diagnostic.source}: ${diagnostic.detail}`)}`,
  );
}

/** The message for a review that could not run. No report is written in either case. */
export function reviewFailureMessage(error: unknown): string {
  if (error instanceof InputError) {
    return [
      'Cannot run export review:',
      ...diagnosticLines(error.errors),
      'No report was generated. Correct the input problems and rerun.',
    ].join('\n');
  }
  const message = error instanceof Error ? error.message : String(error);
  return [
    `Could not complete this review: ${safe(message)}`,
    'Check your export files and folder permissions, then try again.',
  ].join('\n');
}

/**
 * An error the command's error handler reports with exit code 2, so scripts can
 * tell a review that could not run from one that ran and flagged checks (exit 1).
 */
export function reviewFailure(message: string): Error & {exitCode: number} {
  return Object.assign(new Error(message), {exitCode: 2});
}
