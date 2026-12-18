/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {AccountManagerTokenError} from '../../auth/errors.js';
import {getApiErrorMessage} from '../../clients/error-utils.js';

/**
 * Why the Metrics API can't be used for an organization, when a request failed for
 * a reason that retrying the same request won't fix:
 *
 * - `scope`: Account Manager refused the token request for the `sfcc.metrics` or
 *   tenant scope, or the API answered 401/403 for this tenant.
 * - `organization`: the organization is not enrolled for the Metrics API.
 * - `category`: the API answered 404 for this category: it isn't enabled for the
 *   organization. Other categories may still work.
 */
export type MetricsUnavailableReason = 'category' | 'organization' | 'scope';

/**
 * Error from a Metrics API request. The message keeps the
 * `Failed to get <category> metrics: <detail>` form; `status` and
 * {@link unavailableReason} let callers tell "no access to metrics for this
 * tenant" apart from a bad request or a passing outage.
 */
export class MetricsRequestError extends Error {
  /** The server's explanation (problem `detail`), or the HTTP status text. */
  readonly detail: string;
  /** HTTP status, or 403 for a token request refused for its scopes. */
  readonly status: number;

  constructor(message: string, options: {cause?: unknown; detail: string; status: number}) {
    super(message, {cause: options.cause});
    this.name = 'MetricsRequestError';
    this.status = options.status;
    this.detail = options.detail;
  }

  /**
   * Set when retrying won't help until the configuration changes: the API client or
   * organization can't use the Metrics API (`scope`, `organization`), or this
   * category isn't enabled (`category`). Undefined for bad requests (400), rate
   * limits, and server errors.
   */
  get unavailableReason(): MetricsUnavailableReason | undefined {
    if (this.status === 401 || this.status === 403) {
      // The API answers 403 both for a client without access and for an
      // organization that is not enrolled; the second names the organization.
      return /not enrolled|organization/i.test(this.detail) && !/scope/i.test(this.detail) ? 'organization' : 'scope';
    }
    if (this.status === 404) return 'category';
    return undefined;
  }
}

/** Builds a {@link MetricsRequestError} from an openapi-fetch error body and response. */
export function toMetricsRequestError(category: string, error: unknown, response: Response): MetricsRequestError {
  const detail = getApiErrorMessage(error, response);
  return new MetricsRequestError(`Failed to get ${category} metrics: ${detail}`, {
    status: response.status,
    detail,
    cause: error,
  });
}

/**
 * Runs a Metrics API request, reporting a token request Account Manager refused
 * for its scopes (`invalid_scope`) as a 403 {@link MetricsRequestError}: that
 * happens before any request is made when the API client lacks `sfcc.metrics` or
 * access to the tenant.
 */
export async function withMetricsToken<R>(category: string, call: () => Promise<R>): Promise<R> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AccountManagerTokenError && error.oauthError === 'invalid_scope') {
      throw new MetricsRequestError(`Failed to get ${category} metrics: ${error.message}`, {
        status: 403,
        detail: error.message,
        cause: error,
      });
    }
    throw error;
  }
}
