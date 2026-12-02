/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * E2E Test Utilities - Centralized helpers for all E2E tests
 *
 * This module provides standardized utilities for running CLI commands with automatic
 * retry logic, state polling, error handling, and proper timeouts.
 *
 * Key principles:
 * - All CLI commands should use runCLI() or runCLIWithRetry()
 * - Never duplicate runCLI functions in individual test files
 * - Use operation-specific timeouts (TIMEOUTS constants)
 * - Retry transient network errors automatically
 * - Provide verbose logging for CI debugging
 */

import {execa, type Result as ExecaReturnValue} from 'execa';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(__dirname, '../../../bin/run.js');

/**
 * Standard timeouts for different operation types (in milliseconds)
 * These can be overridden per-operation as needed
 */
export const TIMEOUTS = {
  /** Standard CLI operation (list, get, etc.) */
  DEFAULT: 30_000,
  /** ODS operations (create, start, stop with --wait) */
  ODS_OPERATION: 1_440_000, // 24 minutes
  /** Job execution with --wait */
  JOB_EXECUTION: 600_000, // 10 minutes
  /** WebDAV upload/download */
  WEBDAV_TRANSFER: 120_000, // 2 minutes
  /** Site import/export */
  SITE_IMPORT: 900_000, // 15 minutes
  /** Code deployment */
  CODE_DEPLOY: 300_000, // 5 minutes
  /** MRT deployment */
  MRT_DEPLOY: 600_000, // 10 minutes
  /** Authentication */
  AUTH: 15_000,
} as const;

/**
 * Network error patterns that should trigger automatic retry
 */
const RETRYABLE_ERROR_PATTERNS = [
  /fetch failed/i,
  /network/i,
  /timeout/i,
  /ETIMEDOUT/i,
  /ECONNREFUSED/i,
  /ECONNRESET/i,
  /ENOTFOUND/i,
  /ECONNABORTED/i,
  /socket hang up/i,
  /rate.?limit/i,
  /too many requests/i,
  /429/,
  /5\d{2}/, // 5xx server errors
  /temporarily unavailable/i,
  /service unavailable/i,
];

/**
 * Special error patterns that need specific handling
 */
const SPECIAL_ERROR_PATTERNS = {
  JOB_ALREADY_RUNNING: /already running|is currently running/i,
  PERMISSIONS: /not\s+allowed|unauthorized|forbidden|401|403/i,
  NOT_FOUND: /not found|404/i,
};

/**
 * Options for CLI command execution
 */
export interface CLIOptions {
  /** Command timeout in milliseconds */
  timeout?: number;
  /** Environment variables */
  env?: Record<string, string>;
  /** Working directory */
  cwd?: string;
}

/**
 * Options for runCLIWithRetry
 */
export interface RetryOptions extends CLIOptions {
  /** Maximum number of retry attempts (default: 3) */
  maxRetries?: number;
  /** Custom retryable error patterns (default: common network errors) */
  retryableErrors?: RegExp[];
  /** Initial delay in ms before first retry (default: 1000) */
  initialDelay?: number;
  /** Maximum delay in ms between retries (default: 10000) */
  maxDelay?: number;
  /** Enable verbose logging for debugging (default: false) */
  verbose?: boolean;
}

/**
 * Sleep helper - Promise-based delay
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Convert stdout/stderr to string (handles arrays and undefined)
 */
export function toString(value: string | string[] | Uint8Array | undefined | unknown[]): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join('\n');
  return String(value);
}

/**
 * Run CLI command with basic execution (no retry)
 * Use this for simple operations that don't need retry logic.
 * For operations that may fail due to network issues, use runCLIWithRetry().
 *
 * @param args CLI arguments
 * @param options Additional options (timeout, env, cwd)
 * @returns Execution result
 *
 * @example
 * ```typescript
 * const result = await runCLI(['sites', 'list', '--server', hostname, '--json']);
 * const result = await runCLI(['ods', 'create', '--realm', 'zzzx'], {timeout: TIMEOUTS.ODS_OPERATION});
 * ```
 */
export async function runCLI(args: string[], options: CLIOptions = {}): Promise<ExecaReturnValue> {
  const {timeout = TIMEOUTS.DEFAULT, env = {}, cwd} = options;

  const result = await execa('node', [CLI_BIN, ...args], {
    env: {
      ...process.env,
      ...env,
      SFCC_LOG_LEVEL: env.SFCC_LOG_LEVEL || process.env.SFCC_LOG_LEVEL || 'debug',
      // Keep e2e runs out of production telemetry unless a caller opts back in.
      SFCC_DISABLE_TELEMETRY: env.SFCC_DISABLE_TELEMETRY ?? process.env.SFCC_DISABLE_TELEMETRY ?? 'true',
    },
    // Preserve stderr for assertions while also showing diagnostics in CI logs.
    stderr: ['pipe', 'inherit'],
    reject: false,
    timeout,
    cwd,
  });

  const normalizedExitCode =
    typeof result.exitCode === 'number' ? result.exitCode : ((result as any).code ?? (result as any).status ?? 1);

  return {
    ...result,
    exitCode: normalizedExitCode,
  };
}

/**
 * Run CLI command with automatic retry for transient network errors
 * This is the RECOMMENDED way to run CLI commands in E2E tests.
 *
 * Features:
 * - Automatic retry for network errors (fetch failed, timeouts, etc.)
 * - Exponential backoff between retries
 * - Configurable retry count and delays
 * - Verbose logging for CI debugging
 *
 * @param args CLI arguments
 * @param options Retry configuration and CLI options
 * @returns Execution result
 *
 * @example
 * ```typescript
 * // Standard usage with defaults (3 retries, 1-10s backoff)
 * const result = await runCLIWithRetry(['sites', 'list', '--server', hostname, '--json']);
 *
 * // Custom retry configuration for long operations
 * const result = await runCLIWithRetry(
 *   ['job', 'import', archivePath, '--server', hostname],
 *   {maxRetries: 5, initialDelay: 2000, maxDelay: 15000, verbose: true}
 * );
 *
 * // With custom timeout
 * const result = await runCLIWithRetry(
 *   ['ods', 'create', '--realm', 'zzzx', '--wait'],
 *   {timeout: TIMEOUTS.ODS_OPERATION, verbose: true}
 * );
 * ```
 */
export async function runCLIWithRetry(args: string[], options: RetryOptions = {}): Promise<ExecaReturnValue> {
  const {
    maxRetries = 3,
    retryableErrors = RETRYABLE_ERROR_PATTERNS,
    initialDelay = 1000,
    maxDelay = 10_000,
    verbose = false,
    timeout,
    env,
    cwd,
  } = options;

  let lastResult: ExecaReturnValue | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (verbose) {
      console.log(`  → CLI: b2c ${args.join(' ')} (attempt ${attempt + 1}/${maxRetries + 1})`);
    }

    // eslint-disable-next-line no-await-in-loop
    const result = await runCLI(args, {timeout, env, cwd});

    // Success - return immediately
    if (result.exitCode === 0) {
      if (verbose && attempt > 0) {
        console.log(`  ✓ CLI command succeeded after ${attempt} ${attempt === 1 ? 'retry' : 'retries'}`);
      }
      return result;
    }

    lastResult = result;

    // Check if error is retryable. Treat execa timeouts as retryable since
    // they kill the child process and produce empty stderr (no signal in text).
    const errorMsg = toString(result.stderr) || toString(result.stdout);
    const isTimeout = Boolean(result.timedOut) || result.signal === 'SIGTERM';
    const isRetryable = isTimeout || retryableErrors.some((pattern) => pattern.test(errorMsg));

    // If not retryable or last attempt, return result. Always surface what
    // happened on CI so failures aren't silent (empty stderr on timeout).
    if (!isRetryable || attempt === maxRetries) {
      if (verbose) {
        if (isRetryable) {
          console.log(`  ✗ Exhausted ${maxRetries + 1} attempts; giving up`);
        } else {
          console.log(`  ✗ Non-retryable failure; giving up`);
        }
        console.log(`    ${getErrorDetails(result).split('\n').join('\n    ')}`);
      }
      return result;
    }

    // Calculate delay with exponential backoff
    const delay = Math.min(initialDelay * 2 ** attempt, maxDelay);

    if (verbose) {
      const reason = isTimeout ? 'execa timeout' : 'transient error';
      console.log(`  ⚠ ${reason} (attempt ${attempt + 1}/${maxRetries + 1}); retrying in ${delay}ms...`);
      console.log(`    ${getErrorDetails(result).split('\n').join('\n    ')}`);
    }

    // eslint-disable-next-line no-await-in-loop
    await sleep(delay);
  }

  return lastResult!;
}

/**
 * Check if error indicates "job already running" condition
 */
export function isJobAlreadyRunning(result: ExecaReturnValue): boolean {
  const errorMsg = toString(result.stderr) || toString(result.stdout);
  return SPECIAL_ERROR_PATTERNS.JOB_ALREADY_RUNNING.test(errorMsg);
}

/**
 * Check if error indicates permissions issue
 */
export function isPermissionsError(result: ExecaReturnValue): boolean {
  const errorMsg = toString(result.stderr) || toString(result.stdout);
  return SPECIAL_ERROR_PATTERNS.PERMISSIONS.test(errorMsg);
}

/**
 * Check if error is retryable network error
 */
export function isRetryableError(result: ExecaReturnValue): boolean {
  const errorMsg = toString(result.stderr) || toString(result.stdout);
  return RETRYABLE_ERROR_PATTERNS.some((pattern) => pattern.test(errorMsg));
}

/**
 * Enhanced error information extractor
 * @param result CLI execution result
 * @returns Formatted error details
 */
export function getErrorDetails(result: ExecaReturnValue): string {
  const parts: string[] = [];

  parts.push(`Exit code: ${result.exitCode ?? 'unknown'}`);

  if (result.stderr) {
    parts.push(`STDERR: ${toString(result.stderr)}`);
  }

  if (result.stdout) {
    parts.push(`STDOUT: ${toString(result.stdout)}`);
  }

  if (result.signal) {
    parts.push(`Signal: ${result.signal}`);
  }

  if (result.timedOut) {
    parts.push(`Timed out: ${result.timedOut}`);
  }

  return parts.join('\n');
}

/**
 * Parse JSON output with enhanced error handling
 * @param result CLI execution result
 * @returns Parsed JSON object
 */

export function parseJSONOutput(result: ExecaReturnValue): any {
  if (result.exitCode !== 0) {
    throw new Error(`Command failed:\n${getErrorDetails(result)}`);
  }

  const stdout = toString(result.stdout);
  if (!stdout || stdout.trim() === '') {
    throw new Error('Command returned empty output');
  }

  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`Failed to parse JSON output:\n${stdout.slice(0, 500)}${stdout.length > 500 ? '...' : ''}`);
  }
}

interface CLIErrorOutput {
  error: {message?: string; detail?: string; status?: number; code?: number | string};
}

/** Extract the CLI JSON error envelope without treating debug logs as JSON. */
export function parseJSONErrorOutput(result: Pick<ExecaReturnValue, 'stderr' | 'stdout'>): CLIErrorOutput {
  for (const output of [toString(result.stderr), toString(result.stdout)]) {
    // BaseCommand emits the error as one JSON line; also accept standalone formatted JSON.
    for (const candidate of [output, ...output.split(/\r?\n/).reverse()]) {
      try {
        const parsed = JSON.parse(candidate) as CLIErrorOutput;
        if (parsed?.error && typeof parsed.error.message === 'string' && !('level' in parsed)) {
          return parsed;
        }
      } catch {
        // Diagnostic lines are expected alongside the JSON error.
      }
    }
  }
  throw new Error('Command did not return a JSON error object');
}

/**
 * Get sandbox ID from create or get response
 * @param response Parsed JSON response
 * @returns Sandbox ID
 */
export function getSandboxId(response: Record<string, unknown>): string {
  const id = response.id;
  if (typeof id !== 'string' || !id) {
    throw new Error(`Invalid sandbox response: missing or invalid 'id' field`);
  }
  return id;
}

/**
 * Get hostname from sandbox response
 * @param response Parsed JSON response
 * @returns Hostname
 */
export function getHostname(response: Record<string, unknown>): string {
  const hostname = response.hostName || response.hostname;
  if (typeof hostname !== 'string' || !hostname) {
    throw new Error(`Invalid sandbox response: missing or invalid 'hostName' field`);
  }
  return hostname;
}

export interface ScapiReadyOptions {
  hostname: string;
  shortCode: string;
  tenantId: string;
  /** Total time to wait. Defaults to 25 minutes. */
  timeoutMs?: number;
  /** Delay between probes. Defaults to 30 seconds. */
  intervalMs?: number;
}

/**
 * Waits until SCAPI answers for a new sandbox.
 *
 * A sandbox reports started before its SCAPI tenant is provisioned; until then SCAPI
 * returns 404 for the organization, typically for 10-20 minutes. Probes with a
 * read-only SCAPI code version list, which every suite's credentials can call.
 */
export async function waitForScapiReady(options: ScapiReadyOptions): Promise<void> {
  const {hostname, shortCode, tenantId, timeoutMs = 1_500_000, intervalMs = 30_000} = options;
  const startedAt = Date.now();
  const args = [
    'code',
    'list',
    '--server',
    hostname,
    '--api-backend',
    'scapi',
    '--short-code',
    shortCode,
    '--tenant-id',
    tenantId,
    '--json',
  ];
  let attempt = 0;
  /* eslint-disable no-await-in-loop -- Poll sequentially until SCAPI answers. */
  while (true) {
    attempt++;
    const result = await runCLI(args, {timeout: TIMEOUTS.DEFAULT});
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    if (result.exitCode === 0) {
      console.log(`  ✓ SCAPI ready for ${tenantId} after ${elapsed}s (${attempt} probe${attempt === 1 ? '' : 's'})`);
      return;
    }
    if (Date.now() - startedAt + intervalMs > timeoutMs) {
      const lastError =
        toString(result.stderr)
          .split('\n')
          .findLast((line) => /ERROR/.test(line)) ?? '';
      throw new Error(`SCAPI not ready for ${tenantId} after ${elapsed}s: ${lastError.trim()}`);
    }
    console.log(`  … SCAPI not ready for ${tenantId} yet (${elapsed}s); retrying in ${intervalMs / 1000}s`);
    await sleep(intervalMs);
  }
  /* eslint-enable no-await-in-loop */
}

/** Upper bound for a sandbox create followed by {@link waitForScapiReady}. */
export const SANDBOX_READY_TIMEOUT = TIMEOUTS.ODS_OPERATION + 1_560_000;
