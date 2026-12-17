/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Typed authentication errors.
 *
 * @module auth/errors
 */

/**
 * Thrown by a non-interactive user-auth strategy when it has no usable access
 * token and cannot renew one silently (no stored session, or the refresh token
 * expired or was revoked). The host decides when to ask the user to sign in
 * again; the strategy never opens a browser on its own.
 */
export class AuthRequiredError extends Error {
  /** Client the sign-in is for. */
  readonly clientId: string;
  /** Account Manager host the sign-in is for. */
  readonly accountManagerHost: string;
  /** Why sign-in is needed: there was no session, or the refresh token could not be used. */
  readonly reason: 'no-session' | 'refresh-failed';

  constructor(options: {clientId: string; accountManagerHost: string; reason: 'no-session' | 'refresh-failed'}) {
    super(
      options.reason === 'no-session'
        ? `Sign-in required: no Account Manager session for client ${options.clientId}.`
        : `Sign-in required: the Account Manager session for client ${options.clientId} could not be renewed.`,
    );
    this.name = 'AuthRequiredError';
    this.clientId = options.clientId;
    this.accountManagerHost = options.accountManagerHost;
    this.reason = options.reason;
  }
}

/** Whether `error` is an {@link AuthRequiredError} (also across duplicate SDK copies). */
export function isAuthRequiredError(error: unknown): error is AuthRequiredError {
  return error instanceof AuthRequiredError || (error instanceof Error && error.name === 'AuthRequiredError');
}

/**
 * Thrown when Account Manager rejects a client credentials token request.
 * The message is the same as before (`Failed to get access token: <status> ...`).
 */
export class AccountManagerTokenError extends Error {
  /** HTTP status from the token endpoint. */
  readonly status: number;
  /** OAuth `error` code from the response body (`invalid_client`, `invalid_scope`, ...), when present. */
  readonly oauthError?: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = 'AccountManagerTokenError';
    this.status = status;
    try {
      const parsed = JSON.parse(body) as {error?: unknown};
      if (typeof parsed.error === 'string') this.oauthError = parsed.error;
    } catch {
      // Not JSON; leave oauthError unset.
    }
  }
}

/**
 * Thrown when Account Manager rejects every scope candidate of a SCAPI scope
 * cascade with `invalid_scope`: the API client isn't allowed any of the scopes
 * the operation can use.
 *
 * The message names the scopes to add, so it is actionable on its own. It
 * keeps the `invalid_scope` code so existing detection (fallback triggers,
 * scope-tier downgrade) still recognizes it.
 */
export class ScopeNotGrantedError extends Error {
  /** Client the token was requested for. */
  readonly clientId: string;
  /** Scope candidates that were tried, in order. Any one would have been enough. */
  readonly candidates: string[][];
  /** Scopes requested with every candidate (for example the `SALESFORCE_COMMERCE_API:<tenant>` scope). */
  readonly baseScopes: string[];

  constructor(options: {clientId: string; candidates: string[][]; baseScopes: string[]; cause?: unknown}) {
    const alternatives = options.candidates.map((c) => c.join(' + ')).join(' or ');
    const base = options.baseScopes.length > 0 ? `, plus ${options.baseScopes.join(', ')},` : '';
    super(
      `API client ${options.clientId} isn't allowed the scopes this operation needs (invalid_scope). ` +
        `Add ${alternatives}${base} to the client's allowed scopes in Account Manager.`,
      {cause: options.cause},
    );
    this.name = 'ScopeNotGrantedError';
    this.clientId = options.clientId;
    this.candidates = options.candidates;
    this.baseScopes = options.baseScopes;
  }
}
