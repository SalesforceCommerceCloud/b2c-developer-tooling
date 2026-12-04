/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Feature flag for the Logs API backend.
 *
 * The Logs API is opt-in until it is generally available. Set
 * `SFCC_LOGS_API=1` (or `true`) to enable the API-backed log commands, tools,
 * and backend selection. When the flag is removed, delete this module and its
 * call sites (search for `isLogsApiEnabled`).
 */

/** Environment variable that enables the Logs API backend. */
export const LOGS_API_FLAG_ENV = 'SFCC_LOGS_API';

/**
 * Whether the Logs API backend is enabled.
 *
 * @param env - Environment to read (defaults to `process.env`)
 */
export function isLogsApiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[LOGS_API_FLAG_ENV]?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}
