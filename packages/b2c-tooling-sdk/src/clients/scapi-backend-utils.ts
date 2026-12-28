/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Shared utilities for SCAPI/OCAPI dual-backend domains.
 *
 * Each domain that supports both OCAPI (legacy) and SCAPI (modern) shares
 * these utilities to keep behavior consistent: backend preference resolution,
 * scope-error detection, and the canonical `ApiBackendPreference` type.
 *
 * @module clients/scapi-backend-utils
 */
import type {AuthStrategy} from '../auth/types.js';
import {getApiErrorMessage} from './error-utils.js';

/**
 * User-facing API backend preference.
 *
 * - `'ocapi'`: force OCAPI (always use the legacy Data API).
 * - `'scapi'`: force SCAPI (requires shortCode + tenantId; fails loudly if scopes missing).
 * - `'auto'`: prefer SCAPI when configured, with temporary safe OCAPI fallback.
 */
export type ApiBackendPreference = 'ocapi' | 'scapi' | 'auto';

/** Platform release used when documenting currently-unavailable SCAPI capabilities. */
export const SCAPI_CAPABILITY_BASELINE_RELEASE = '26.8';

/**
 * Common shape of every dual-backend implementation. Each canonical backend
 * (e.g., `JobsBackend`) extends this so a generic fallback wrapper can read
 * `name` to know which backend served the last call.
 */
export interface BackendBase {
  readonly name: 'ocapi' | 'scapi' | 'webdav';
}

/** Error raised when browser-based Account Manager user auth is passed to a SCAPI Admin client. */
export class ScapiUserAuthUnsupportedError extends Error {
  constructor() {
    super(
      `SCAPI Admin APIs do not currently support browser user authentication as of B2C Commerce release ${SCAPI_CAPABILITY_BASELINE_RELEASE}. ` +
        'Use client credentials or JWT Bearer authentication, or set apiBackend to "ocapi" ' +
        '(CLI: --api-backend ocapi) for now. The tooling will be updated when SCAPI support becomes available.',
    );
    this.name = 'ScapiUserAuthUnsupportedError';
  }
}

/** Reject browser user-auth strategies before a SCAPI request is attempted. */
export function assertScapiAdminAuthSupported(auth: AuthStrategy): void {
  if ('authMethod' in auth && (auth.authMethod === 'user' || auth.authMethod === 'implicit')) {
    throw new ScapiUserAuthUnsupportedError();
  }
}

/**
 * Returns a copy of `auth` with `additionalScopes` merged in, or the original
 * `auth` if the strategy doesn't support scope merging (e.g., basic/api-key
 * auth, or a stored-session strategy where scopes were fixed at acquisition).
 *
 * Centralized so SCAPI client factories don't have to keep extending an
 * `instanceof` chain as new OAuth strategy types are added.
 */
export function withScopes(auth: AuthStrategy, additionalScopes: string[]): AuthStrategy {
  assertScapiAdminAuthSupported(auth);
  if (typeof auth.withAdditionalScopes === 'function') {
    return auth.withAdditionalScopes(additionalScopes);
  }
  return auth;
}

/**
 * Detects an Account Manager `invalid_scope` error.
 *
 * When a client's API client doesn't have the requested scope configured,
 * Account Manager returns `{"error":"invalid_scope", ...}` on the token
 * request. The OAuth strategy surfaces that as an Error whose message
 * contains `invalid_scope`.
 *
 * Used by fallback wrappers to decide whether to downgrade to OCAPI.
 */
export function isInvalidScopeError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('invalid_scope');
}

/**
 * Thrown by SCAPI backends when a requested operation cannot be expressed on
 * SCAPI (e.g., toggling the `disabled` flag via the SCAPI Users PATCH, which
 * the SCAPI schema does not include). The fallback wrapper recognizes this
 * and falls back to OCAPI; in explicit `scapi` mode it propagates so the
 * caller sees the limitation.
 */
export class ScapiCapabilityUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScapiCapabilityUnsupportedError';
  }
}

/** Builds the canonical error for a capability absent from the current live SCAPI schemas. */
export function scapiCapabilityUnsupportedMessage(capability: string): string {
  return (
    `SCAPI does not currently support ${capability} as of B2C Commerce release ${SCAPI_CAPABILITY_BASELINE_RELEASE}. ` +
    'Set apiBackend to "ocapi" (CLI: --api-backend ocapi) for now. ' +
    'The tooling will be updated when SCAPI support becomes available.'
  );
}

/**
 * Prevents an OCAPI-only compatibility operation from silently contacting
 * OCAPI when the caller explicitly selected SCAPI. `auto` remains eligible
 * for the temporary compatibility path, while explicit OCAPI is always
 * allowed.
 */
export function assertOcapiCompatibilityAllowed(
  preference: ApiBackendPreference | undefined,
  capability: string,
): void {
  if (preference === 'scapi') {
    throw new ScapiCapabilityUnsupportedError(scapiCapabilityUnsupportedMessage(capability));
  }
}

/**
 * HTTP statuses that prove SCAPI rejected a request before performing it.
 *
 * These are safe for the temporary `auto` compatibility mode to retry over
 * OCAPI. Ambiguous responses (`429`, `5xx`) and network failures are excluded
 * because a mutating request might already have reached the platform.
 * `400` is excluded too: the request was authenticated and understood well
 * enough to be validated, so the body/params are wrong and OCAPI would only
 * hide that error (or fail differently). Fix the request instead.
 */
export const SAFE_SCAPI_FALLBACK_STATUSES = new Set([401, 403, 404, 405, 406, 415]);

/**
 * A structured SCAPI response failure. Backends must retain the response
 * status so the shared fallback policy can distinguish a definite rejection
 * from an ambiguous transport/server failure.
 */
export class ScapiRequestError extends Error {
  constructor(
    message: string,
    /** HTTP status returned by SCAPI. */
    public readonly status: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ScapiRequestError';
  }
}

/** Creates a structured SCAPI error using the repository's common formatter. */
export function createScapiRequestError(
  error: unknown,
  response: Response | {status: number; statusText: string},
  fallbackMessage: string,
): ScapiRequestError {
  const message = error ? getApiErrorMessage(error, response) : fallbackMessage;
  return new ScapiRequestError(message || fallbackMessage, response.status, {cause: error});
}

/**
 * Detects whether an error should trigger an OCAPI fallback. Currently:
 *   - {@link isInvalidScopeError}: AM rejected the requested scope.
 *   - {@link ScapiCapabilityUnsupportedError}: the SCAPI surface lacks the
 *     capability the caller asked for.
 *   - {@link ScapiRequestError}: SCAPI definitively rejected the request with
 *     a safe client-error status.
 */
export function isFallbackTrigger(error: unknown): boolean {
  return (
    isInvalidScopeError(error) ||
    error instanceof ScapiCapabilityUnsupportedError ||
    (error instanceof ScapiRequestError && SAFE_SCAPI_FALLBACK_STATUSES.has(error.status))
  );
}

/**
 * Runs the OCAPI half of a SCAPI → OCAPI fallback and keeps the SCAPI failure
 * visible if OCAPI also fails.
 *
 * Without this, a SCAPI rejection that reveals a real request problem (for
 * example a 400 body-shape error) is replaced by an unrelated OCAPI error
 * (typically "access isn't allowed for the current client"), which sends
 * callers chasing the wrong cause. The OCAPI error is rethrown (type
 * preserved) with the SCAPI rejection appended to its message and attached as
 * `scapiError`.
 *
 * When SCAPI was rejected because the API client lacks the required scopes
 * (`invalid_scope`), that is the fix to make, so its message leads and the
 * OCAPI failure follows. Callers that show only the first line (status bars,
 * notifications) then name the missing scope instead of the OCAPI fallback.
 */
export async function runOcapiFallback<T>(scapiError: unknown, ocapi: () => Promise<T>): Promise<T> {
  try {
    return await ocapi();
  } catch (ocapiError) {
    const scapiMessage = scapiError instanceof Error ? scapiError.message : String(scapiError);
    if (ocapiError instanceof Error) {
      ocapiError.message = isInvalidScopeError(scapiError)
        ? `${scapiMessage}\nThe OCAPI fallback also failed: ${ocapiError.message}`
        : `${ocapiError.message}\nThe SCAPI attempt was rejected first: ${scapiMessage}\nThe SCAPI error is usually the actionable one; retry with the SCAPI backend only (--api-backend scapi, or api-backend "scapi" in config / SFCC_API_BACKEND=scapi) to see only it.`;
      (ocapiError as Error & {scapiError?: unknown}).scapiError = scapiError;
    }
    throw ocapiError;
  }
}

/**
 * Inputs to `resolveScapiOrOcapi`.
 */
export interface ResolveBackendOptions {
  /** User preference (from `--api-backend` flag or `apiBackend` config). */
  preference: ApiBackendPreference;
  /** True iff shortCode + tenantId + auth are all available. */
  hasScapiConfig: boolean;
  /** Domain name used in error messages, e.g. `'Jobs'`, `'Scripts'`. */
  domainName: string;
}

/**
 * Message for when explicit SCAPI is requested but the instance can't reach it.
 *
 * Names both reasons the SCAPI client config can be unavailable — missing
 * coordinates OR an auth flow that can't request scopes — because a user who
 * hits this in explicit `--api-backend scapi` mode often *does* have shortCode
 * and tenantId configured; the real blocker can be browser user auth, which
 * SCAPI Admin APIs do not currently support, or a fixed-scope stored token.
 * The old message only mentioned missing credentials, which was misleading.
 */
export function scapiUnavailableMessage(domainName: string): string {
  return (
    `${domainName} SCAPI backend requires shortCode, tenantId, and a stateless OAuth flow ` +
    `(client-credentials or JWT Bearer) that can request the required scopes. ` +
    `Browser user auth (Authorization Code + PKCE or implicit) is not supported by SCAPI Admin APIs ` +
    `as of B2C Commerce release ${SCAPI_CAPABILITY_BASELINE_RELEASE} and is currently OCAPI/WebDAV-only; ` +
    `fixed-token stored sessions cannot request SCAPI scopes — ` +
    `use client-credentials/JWT, or set --api-backend ocapi for now. ` +
    `The tooling will be updated when SCAPI support becomes available.`
  );
}

/** Inputs to {@link resolvePreferredBackend}. */
export interface ResolvePreferredBackendOptions<TPrimary extends string> {
  /** User preference: `'auto'`, `'scapi'`, or the primary (non-SCAPI) backend. */
  preference: 'auto' | 'scapi' | TPrimary;
  /** The non-SCAPI backend this domain falls back to, e.g. `'ocapi'` or `'legacy'`. */
  primary: TPrimary;
  /** True iff shortCode + tenantId + auth are all available. */
  hasScapiConfig: boolean;
  /** Builds the error thrown when explicit `'scapi'` is requested without config. */
  unavailableMessage: () => string;
}

/**
 * Generic tri-state backend resolver shared by SCAPI-vs-OCAPI and SCAPI-vs-legacy
 * domains — the single definition of the preference/availability precedence.
 *
 * - Explicit primary → primary.
 * - Explicit `'scapi'` → `'scapi'`, throwing `unavailableMessage()` when the SCAPI
 *   config is missing (fail loud; never silently downgrade).
 * - `'auto'` → `'scapi'` when config is available, otherwise the primary backend.
 */
export function resolvePreferredBackend<TPrimary extends string>(
  opts: ResolvePreferredBackendOptions<TPrimary>,
): 'scapi' | TPrimary {
  const {preference, primary, hasScapiConfig, unavailableMessage} = opts;

  if (preference === primary) return primary;

  if (preference === 'scapi') {
    if (!hasScapiConfig) {
      throw new Error(unavailableMessage());
    }
    return 'scapi';
  }

  // auto
  return hasScapiConfig ? 'scapi' : primary;
}

/**
 * Resolves a user preference + config availability into a concrete backend choice.
 *
 * - Explicit `'ocapi'` always returns `'ocapi'`.
 * - Explicit `'scapi'` requires SCAPI config and throws if missing.
 * - `'auto'` returns `'scapi'` if SCAPI config is available, otherwise `'ocapi'`.
 *
 * Throws an error with the domain name in the message when explicit SCAPI is
 * requested without the required configuration. The error identifies release
 * 26.8 as the current platform capability baseline so it can be revised when
 * SCAPI adds support.
 */
export function resolveScapiOrOcapi(opts: ResolveBackendOptions): 'ocapi' | 'scapi' {
  const {preference, hasScapiConfig, domainName} = opts;
  return resolvePreferredBackend({
    preference,
    primary: 'ocapi',
    hasScapiConfig,
    unavailableMessage: () => scapiUnavailableMessage(domainName),
  });
}
