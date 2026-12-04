/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Logs API client for B2C Commerce (Observability).
 *
 * Provides a fully typed client for the SCAPI Observability Logs API
 * (`observability/logs/v1`) using openapi-fetch with OAuth authentication
 * middleware. The API searches an organization's application log entries with
 * a typed query grammar, fetches single entries, and lists the entries
 * correlated with a stack trace.
 *
 * @module clients/logs
 */
import type {Client} from 'openapi-fetch';
import {createHttpClient} from './http-transport.js';
import type {AuthStrategy} from '../auth/types.js';
import type {paths, components} from './logs.generated.js';
import {createAuthMiddleware, createLoggingMiddleware} from './middleware.js';
import {globalMiddlewareRegistry, type MiddlewareRegistry} from './middleware-registry.js';
import {buildTenantScope} from './custom-apis.js';
import {withScopes} from './scapi-backend-utils.js';
import {getScapiOrigin} from './scapi-origin.js';

/**
 * Re-export generated types for external use.
 */
export type {paths, components};

/**
 * The typed Logs API client.
 *
 * ## Endpoints
 *
 * | Method | Path | Description |
 * |--------|------|-------------|
 * | POST | `/organizations/{organizationId}/{category}/log-entries/search` | Search log entries |
 * | GET | `/organizations/{organizationId}/{category}/log-entries/{logEntryId}` | Get one log entry |
 * | GET | `/organizations/{organizationId}/{category}/stack-traces/{stackTraceId}/log-entries` | Entries for a stack trace |
 *
 * In v1 the only `category` is `application`.
 *
 * @example
 * ```typescript
 * import { createLogsClient, toOrganizationId } from '@salesforce/b2c-tooling-sdk/clients';
 *
 * const client = createLogsClient({ shortCode: 'kv7kzm78', tenantId: 'zzxy_prd' }, auth);
 * const now = Math.floor(Date.now() / 1000);
 * const { data } = await client.POST('/organizations/{organizationId}/{category}/log-entries/search', {
 *   params: { path: { organizationId: toOrganizationId('zzxy_prd'), category: 'application' } },
 *   body: { from: now - 3600, to: now, severity: ['error'] },
 * });
 * ```
 *
 * @see {@link createLogsClient} for instantiation
 */
export type LogsClient = Client<paths>;

/** A log entry as returned by the Logs API. `timestamp` is epoch milliseconds. */
export type LogsApiEntry = components['schemas']['LogEntry'];

/** A page of log entries with totals. */
export type LogsApiEntryResult = components['schemas']['LogEntryResult'];

/** Search request body. `from`/`to` are epoch seconds. */
export type LogsApiSearchRequest = components['schemas']['LogEntrySearchRequest'];

/** Typed filter used for `filter` and `notFilter`. */
export type LogsApiTypedFilter = components['schemas']['TypedFilter'];

/** Log entry severity (lowercase). */
export type LogsApiSeverity = components['schemas']['LogSeverity'];

/** RFC 7807 problem-details error response. */
export type LogsApiError = components['schemas']['ErrorResponse'];

/** Default OAuth scope required for the Logs API (read-only). */
export const LOGS_DEFAULT_SCOPES = ['sfcc.logs'];

/**
 * Configuration for creating a Logs API client.
 */
export interface LogsClientConfig {
  /**
   * The SCAPI short code that serves the Logs API for this organization.
   * @example "kv7kzm78"
   */
  shortCode: string;

  /**
   * The tenant ID (with or without f_ecom_ prefix).
   * @example "zzxy_prd"
   */
  tenantId: string;

  /**
   * Optional scope override. Defaults to `sfcc.logs` plus the tenant scope
   * (`SALESFORCE_COMMERCE_API:{tenant}`).
   */
  scopes?: string[];

  /** Middleware registry to use. Defaults to the global registry. */
  middlewareRegistry?: MiddlewareRegistry;
}

/**
 * Creates a typed Logs API client with OAuth scope handling
 * (`sfcc.logs` + tenant scope) and logging middleware.
 *
 * @param config - Short code and tenant ID
 * @param auth - Authentication strategy
 * @returns Typed openapi-fetch client
 */
export function createLogsClient(config: LogsClientConfig, auth: AuthStrategy): LogsClient {
  const registry = config.middlewareRegistry ?? globalMiddlewareRegistry;

  const client = createHttpClient<paths>(
    {
      baseUrl: `${getScapiOrigin(config.shortCode)}/observability/logs/v1`,
    },
    auth,
  );

  const requiredScopes = config.scopes ?? [...LOGS_DEFAULT_SCOPES, buildTenantScope(config.tenantId)];
  client.use(createAuthMiddleware(withScopes(auth, requiredScopes)));

  for (const middleware of registry.getMiddleware('logs')) {
    client.use(middleware);
  }

  client.use(createLoggingMiddleware('LOGS'));

  return client;
}
