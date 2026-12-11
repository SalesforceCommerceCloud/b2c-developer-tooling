/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {createLogsApiContext, isLogsApiEnabled, LOGS_API_FLAG_ENV} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {
  SEARCH_LOG_NO_LOGS_API,
  type SearchLogClients,
  type SearchLogSource,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import {resolveRequestedSource} from '../logs/api.js';

/**
 * The clients and the source for `search storefront log mark` and `read`, from `--source`: the
 * Logs API only when it is enabled (SFCC_LOGS_API) and not `--source webdav`.
 *
 * @param instance - The instance
 * @param server - Instance host
 * @param requested - The `--source` flag
 * @param error - Reports a flag the Logs API setting does not allow
 * @returns The clients, the source, and why the Logs API is not tried
 */
export function searchLogClients(
  instance: B2CInstance,
  server: string,
  requested: string | undefined,
  error: (message: string) => never,
): {clients: SearchLogClients; notTried?: string; source: SearchLogSource} {
  const source = resolveRequestedSource(requested, false, error);
  const clients: SearchLogClients = {server, webdav: instance.webdav};
  if (source !== 'webdav') clients.logsApi = createLogsApiContext(instance);
  let notTried: string | undefined;
  if (source === 'webdav' && !isLogsApiEnabled())
    notTried = `${LOGS_API_FLAG_ENV} is not set (the Logs API is in closed beta).`;
  else if (source === 'auto' && !clients.logsApi) notTried = SEARCH_LOG_NO_LOGS_API;
  return {clients, source, notTried};
}
