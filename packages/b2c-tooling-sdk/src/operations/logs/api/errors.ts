/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {getApiErrorMessage} from '../../../clients/error-utils.js';

/**
 * Error returned by a Logs API request, carrying the RFC 7807 problem fields.
 */
export class LogsApiRequestError extends Error {
  /** Advanced-query rejection reason (e.g. `unknown-field`), when present. */
  readonly reason?: string;
  /** HTTP status code. */
  readonly status: number;
  /** Offending advanced-query token, when present. */
  readonly token?: string;
  /** Last path segment of the problem `type` URI (e.g. `invalid-time-range`), when present. */
  readonly type?: string;

  constructor(
    message: string,
    options: {cause?: unknown; reason?: string; status: number; token?: string; type?: string},
  ) {
    super(message, {cause: options.cause});
    this.name = 'LogsApiRequestError';
    this.status = options.status;
    this.type = options.type;
    this.reason = options.reason;
    this.token = options.token;
  }

  /**
   * Whether this error means the Logs API is not usable for this instance at all
   * (missing scope, not deployed, wrong short code), as opposed to a bad query.
   * `auto` backend selection falls back to WebDAV on these.
   */
  get isUnavailable(): boolean {
    if (this.status === 401 || this.status === 403) return true;
    if (this.status === 404 && this.type !== 'log-entry-not-found') return true;
    return this.status === 502 || this.status === 503;
  }
}

function problemType(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const segment = value.split(/[/#]/).findLast(Boolean);
  return segment || undefined;
}

/**
 * Builds a {@link LogsApiRequestError} from an openapi-fetch error body and response,
 * adding hints for the problem types users can act on.
 */
export function toLogsApiError(error: unknown, response: Response, shortCode?: string): LogsApiRequestError {
  const body = (error && typeof error === 'object' ? error : {}) as Record<string, unknown>;
  const type = problemType(body.type);
  const reason = typeof body.reason === 'string' ? body.reason : undefined;
  const token = typeof body.token === 'string' ? body.token : undefined;
  let message = getApiErrorMessage(error, response);

  if (type === 'invalid-advanced-query' && (reason || token)) {
    message += ` (${[reason, token && `token: ${token}`].filter(Boolean).join(', ')})`;
  } else if (type === 'organization-not-found' || (response.status === 404 && !type)) {
    message +=
      `\nThe Logs API did not recognize this organization on short code "${shortCode ?? 'unknown'}".` +
      ' Check that the short code serves the Logs API for this realm.';
  } else if (response.status === 403) {
    message += '\nThe API client needs the "sfcc.logs" scope and access to this tenant.';
  }

  return new LogsApiRequestError(`Logs API request failed (${response.status}): ${message}`, {
    status: response.status,
    type,
    reason,
    token,
    cause: error,
  });
}
