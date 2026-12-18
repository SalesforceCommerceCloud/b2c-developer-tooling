/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Shared middleware for openapi-fetch clients.
 *
 * Provides reusable authentication and logging middleware that can be
 * used across all API clients (OCAPI, SLAS, SCAPI, etc.).
 *
 * @module clients/middleware
 */
import type {Middleware} from 'openapi-fetch';
import type {AuthStrategy} from '../auth/types.js';
import {wrapNetworkError} from '../errors/network-error.js';
import {getLogger} from '../logging/logger.js';
import {getApiFetch} from './http-transport.js';

/**
 * Configuration for extra parameters middleware.
 */
export interface ExtraParamsConfig {
  /** Extra query parameters to add to the URL */
  query?: Record<string, string | number | boolean | undefined>;
  /** Extra body fields to merge into JSON request bodies */
  body?: Record<string, unknown>;
  /** Extra HTTP headers to add to all requests */
  headers?: Record<string, string>;
}

/**
 * Converts Headers to a plain object for logging.
 */
function headersToObject(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

// Track which requests have been retried to prevent infinite loops
const retriedRequests = new WeakSet<Request>();

// Store cloned request bodies for potential retry (body can only be read once)
const requestBodies = new WeakMap<Request, ArrayBuffer | null>();

// Remembers the SCAPI scope mode ('read' or 'write') a request was authorized
// with, so the 401 retry path can re-authorize at the same tier instead of
// hard-coding write.
const requestScopeModes = new WeakMap<Request, 'read' | 'write'>();

/**
 * Creates authentication middleware for openapi-fetch.
 *
 * This middleware intercepts requests and adds OAuth authentication headers
 * using the provided AuthStrategy. It also handles 401 responses by invalidating
 * the token and retrying the request once with a fresh token.
 *
 * @param auth - The authentication strategy to use
 * @returns Middleware that adds auth headers to requests and retries on 401
 */
export function createAuthMiddleware(auth: AuthStrategy): Middleware {
  const logger = getLogger();
  let hasHadSuccess = false;

  return {
    async onRequest({request}) {
      if (auth.getAuthorizationHeader) {
        const authHeader = await auth.getAuthorizationHeader();
        request.headers.set('Authorization', authHeader);
      }

      // Clone the request body before it gets consumed, so we can retry if needed
      if (request.body && auth.invalidateToken && auth.getAuthorizationHeader) {
        const clonedRequest = request.clone();
        const bodyBuffer = await clonedRequest.arrayBuffer();
        requestBodies.set(request, bodyBuffer);
      }

      return request;
    },

    async onResponse({request, response}) {
      if (response.status !== 401) {
        hasHadSuccess = true;
      }

      // Only retry on 401 if we have had a prior successful response (indicating
      // token expiry rather than bad credentials), haven't already retried this
      // request, and the strategy supports token invalidation
      if (
        response.status === 401 &&
        hasHadSuccess &&
        !retriedRequests.has(request) &&
        auth.invalidateToken &&
        auth.getAuthorizationHeader
      ) {
        logger.debug('[AuthMiddleware] Received 401, invalidating token and retrying');

        // Mark this request as retried to prevent infinite loops
        retriedRequests.add(request);

        // Invalidate the cached token
        auth.invalidateToken();

        // Get a fresh token
        const newAuthHeader = await auth.getAuthorizationHeader();

        // Rebuild the request with the new auth header
        const newHeaders = new Headers(request.headers);
        newHeaders.set('Authorization', newAuthHeader);

        // Get the saved body (if any)
        const savedBody = requestBodies.get(request);

        // Create a new request with the fresh token
        const retryRequest = new Request(request.url, {
          method: request.method,
          headers: newHeaders,
          body: savedBody,
          // TypeScript doesn't know about duplex, but it's needed for streaming bodies
          ...(savedBody ? {duplex: 'half'} : {}),
        } as RequestInit);

        // Retry the request
        let retryResponse: Response;
        try {
          retryResponse = await getApiFetch(auth)(retryRequest);
        } catch (err) {
          const host = new URL(request.url).host;
          throw wrapNetworkError(err, {operation: 'Auth middleware retry', host});
        }

        logger.debug({status: retryResponse.status}, `[AuthMiddleware] Retry response: ${retryResponse.status}`);

        return retryResponse;
      }

      return response;
    },
  };
}

/**
 * Scope cascade for a SCAPI domain. The auth middleware picks `read` or
 * `write` based on the per-operation `scopeMode` hint and walks the chosen
 * cascade through the auth strategy until one candidate survives at AM.
 *
 * Each candidate is an array of scopes; the auth strategy adds any base
 * scopes (e.g. tenant scope) automatically.
 */
export interface ScopeCascade {
  /** Scope candidates to try for read operations, in order of preference. */
  read: string[][];
  /** Scope candidates to try for write operations, in order of preference. */
  write: string[][];
}

/**
 * Internal request header read by {@link createScapiAuthMiddleware} to choose
 * a cascade tier. Operations attach `'read'` or `'write'`; the header is
 * stripped before the request leaves the middleware.
 */
export const SCOPE_MODE_HEADER = 'x-b2c-scope-mode';

/**
 * Auth middleware for SCAPI clients with a configured {@link ScopeCascade}.
 *
 * Reads the {@link SCOPE_MODE_HEADER} from the request, picks the matching
 * cascade, and asks the auth strategy to resolve it (cache-first, then AM
 * with `invalid_scope` fallback). Strips the header before the request is
 * sent.
 *
 * Falls back to `getAuthorizationHeader()` when:
 *   - the strategy doesn't implement `getAccessTokenForCascade` (e.g.
 *     stateful sessions, basic auth), or
 *   - the request didn't supply a `scopeMode` header.
 *
 * 401 retry behavior matches {@link createAuthMiddleware}: on a 401 after a
 * prior success, invalidate the token and retry once.
 */
export function createScapiAuthMiddleware(auth: AuthStrategy, cascade: ScopeCascade): Middleware {
  const logger = getLogger();
  let hasHadSuccess = false;

  async function authorize(request: Request): Promise<void> {
    const mode = request.headers.get(SCOPE_MODE_HEADER) as 'read' | 'write' | null;
    request.headers.delete(SCOPE_MODE_HEADER);

    if (mode && auth.getAccessTokenForCascade) {
      requestScopeModes.set(request, mode);
      const candidates = cascade[mode];
      const token = await auth.getAccessTokenForCascade(candidates);
      request.headers.set('Authorization', `Bearer ${token}`);
      return;
    }

    if (auth.getAuthorizationHeader) {
      request.headers.set('Authorization', await auth.getAuthorizationHeader());
    }
  }

  return {
    async onRequest({request}) {
      await authorize(request);

      // Clone body for potential 401 retry (body is single-use).
      if (request.body && auth.invalidateToken) {
        const cloned = request.clone();
        const bodyBuffer = await cloned.arrayBuffer();
        requestBodies.set(request, bodyBuffer);
      }

      return request;
    },

    async onResponse({request, response}) {
      if (response.status !== 401) {
        hasHadSuccess = true;
      }

      if (response.status === 401 && hasHadSuccess && !retriedRequests.has(request) && auth.invalidateToken) {
        logger.debug('[ScapiAuthMiddleware] Received 401, invalidating token and retrying');
        retriedRequests.add(request);
        auth.invalidateToken();

        const newHeaders = new Headers(request.headers);
        // The original scope-mode header was stripped on the way in. Re-run
        // the cascade at the same tier the original request used so a
        // read-only request doesn't get retried as a write (which would fail
        // for clients that only have the read scope).
        const retryRequest = new Request(request.url, {
          method: request.method,
          headers: newHeaders,
          body: requestBodies.get(request) ?? undefined,
          ...(requestBodies.get(request) ? {duplex: 'half'} : {}),
        } as RequestInit);

        if (auth.getAccessTokenForCascade) {
          const originalMode = requestScopeModes.get(request) ?? 'write';
          const token = await auth.getAccessTokenForCascade(cascade[originalMode]);
          retryRequest.headers.set('Authorization', `Bearer ${token}`);
        } else if (auth.getAuthorizationHeader) {
          retryRequest.headers.set('Authorization', await auth.getAuthorizationHeader());
        }

        const retryResponse = await getApiFetch(auth)(retryRequest);
        logger.debug({status: retryResponse.status}, `[ScapiAuthMiddleware] Retry response: ${retryResponse.status}`);
        return retryResponse;
      }

      return response;
    },
  };
}

/**
 * Configuration for rate limiting middleware.
 */
export interface RateLimitMiddlewareConfig {
  /**
   * Maximum number of retry attempts when a rate limit response is received.
   * Defaults to 3.
   */
  maxRetries?: number;

  /**
   * Base delay in milliseconds used for exponential backoff when no Retry-After
   * header is present. Defaults to 1000ms.
   */
  baseDelayMs?: number;

  /**
   * Maximum delay in milliseconds between retries. Defaults to 30000ms.
   */
  maxDelayMs?: number;

  /**
   * HTTP status codes that should trigger rate limit handling.
   * Defaults to [429]. 503 is often used for overload, but is not included
   * by default to avoid surprising retries for maintenance windows.
   */
  statusCodes?: number[];

  /**
   * Optional log prefix (e.g., 'MRT') used in log messages.
   */
  prefix?: string;

  /**
   * Optional fetch implementation used for retries when the middleware context
   * does not provide a re-dispatch helper.
   */
  fetch?: (request: Request) => Promise<Response>;
}

const DEFAULT_RATE_LIMIT_MAX_RETRIES = 3;
const DEFAULT_RATE_LIMIT_BASE_DELAY_MS = 1000;
const DEFAULT_RATE_LIMIT_MAX_DELAY_MS = 30000;
const DEFAULT_RATE_LIMIT_STATUS_CODES = [429];
const DEFAULT_RATE_LIMIT_JITTER_RATIO = 0.2;

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) {
    return true;
  }

  if (signal?.aborted) {
    return false;
  }

  await new Promise<void>((resolve) => {
    function onAbort() {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }

    const timeout = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort);
  });

  return !signal?.aborted;
}

/**
 * Parses the Retry-After header into a delay in milliseconds.
 * Supports both seconds and HTTP date formats. Returns undefined if
 * the header is missing or invalid.
 */
function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }

  const seconds = Number(headerValue);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, Math.round(seconds * 1000));
  }

  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? diff : 0;
  }

  return undefined;
}

/**
 * Returns the next backoff delay based on attempt count.
 */
function computeBackoffDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const delay = baseDelayMs * Math.pow(2, Math.max(0, attempt));
  if (delay <= 0) {
    return 0;
  }

  const jitter = Math.round(delay * DEFAULT_RATE_LIMIT_JITTER_RATIO * Math.random());
  return Math.min(delay + jitter, maxDelayMs);
}

/**
 * Creates rate limiting middleware for openapi-fetch clients.
 *
 * This middleware inspects responses for rate-limit status codes (by default
 * 429 Too Many Requests), uses the Retry-After header when present to
 * determine a delay, and retries the request up to a configurable limit.
 *
 * The middleware is generic and can be used by MRT and other clients. It does
 * not currently read CLI configuration directly; callers should pass
 * configuration via the factory function.
 */
export function createRateLimitMiddleware(config: RateLimitMiddlewareConfig = {}): Middleware {
  const logger = getLogger();
  const {
    maxRetries = DEFAULT_RATE_LIMIT_MAX_RETRIES,
    baseDelayMs = DEFAULT_RATE_LIMIT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_RATE_LIMIT_MAX_DELAY_MS,
    statusCodes = DEFAULT_RATE_LIMIT_STATUS_CODES,
    prefix,
    fetch: configFetch,
  } = config;

  const tag = prefix ? `[${prefix} RATE]` : '[RATE]';

  return {
    async onResponse(ctx) {
      const {request, response} = ctx;
      const ctxFetch = (ctx as {fetch?: (request: Request) => Promise<Response>}).fetch;
      // openapi-fetch passes the client's fetch (the shared transport) via ctx.options.
      const clientFetch = (ctx as {options?: {fetch?: (request: Request) => Promise<Response>}}).options?.fetch;
      // Only handle configured status codes
      if (!statusCodes.includes(response.status) || maxRetries <= 0) {
        return response;
      }

      const fetchFn: ((request: Request) => Promise<Response>) | undefined =
        ctxFetch ??
        configFetch ??
        clientFetch ??
        (typeof globalThis.fetch === 'function' ? getApiFetch(undefined) : undefined);

      if (!fetchFn) {
        return response;
      }

      const reqWithAttempt = request as Request & {_rateLimitAttempt?: number};
      const startingAttempt = reqWithAttempt._rateLimitAttempt ?? 0;

      // If openapi-fetch provides ctx.fetch, it typically re-enters the middleware chain.
      // In that case, do a single retry and let subsequent attempts be handled by
      // subsequent middleware invocations (guarded by _rateLimitAttempt).
      if (ctxFetch) {
        if (startingAttempt >= maxRetries) {
          logger.debug(
            {status: response.status, attempt: startingAttempt, maxRetries},
            `${tag} Max retries reached, not retrying request`,
          );
          return response;
        }

        const retryAfterHeader = response.headers.get('Retry-After');
        let delayMs = parseRetryAfter(retryAfterHeader);

        if (delayMs === undefined) {
          delayMs = computeBackoffDelayMs(startingAttempt, baseDelayMs, maxDelayMs);
        }

        logger.warn(
          {
            status: response.status,
            attempt: startingAttempt + 1,
            maxRetries,
            delayMs,
            retryAfter: retryAfterHeader ?? undefined,
            url: request.url,
          },
          `${tag} Rate limit encountered, retrying request after ${delayMs}ms (attempt ${
            startingAttempt + 1
          }/${maxRetries})`,
        );

        const canRetry = await sleepWithAbort(delayMs, request.signal);
        if (!canRetry) {
          return response;
        }

        reqWithAttempt._rateLimitAttempt = startingAttempt + 1;

        let retryRequest = request;
        try {
          retryRequest = request.clone();
        } catch {
          logger.debug({url: request.url}, `${tag} Could not clone request for retry; retrying with original request`);
        }

        return fetchFn(retryRequest);
      }

      // Fallback path: if ctx.fetch is not provided, handle retries in this invocation.
      let lastResponse = response;
      let attempt = startingAttempt;

      while (statusCodes.includes(lastResponse.status) && attempt < maxRetries) {
        const retryAfterHeader = lastResponse.headers.get('Retry-After');
        let delayMs = parseRetryAfter(retryAfterHeader);

        if (delayMs === undefined) {
          delayMs = computeBackoffDelayMs(attempt, baseDelayMs, maxDelayMs);
        }

        logger.warn(
          {
            status: lastResponse.status,
            attempt: attempt + 1,
            maxRetries,
            delayMs,
            retryAfter: retryAfterHeader ?? undefined,
            url: request.url,
          },
          `${tag} Rate limit encountered, retrying request after ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})`,
        );

        const canRetry = await sleepWithAbort(delayMs, request.signal);
        if (!canRetry) {
          return lastResponse;
        }

        attempt += 1;
        reqWithAttempt._rateLimitAttempt = attempt;

        let retryRequest = request;
        try {
          retryRequest = request.clone();
        } catch {
          logger.debug({url: request.url}, `${tag} Could not clone request for retry; retrying with original request`);
        }

        lastResponse = await fetchFn(retryRequest);
      }

      if (statusCodes.includes(lastResponse.status) && attempt >= maxRetries) {
        logger.debug(
          {status: lastResponse.status, attempt, maxRetries},
          `${tag} Max retries reached, not retrying request`,
        );
      }

      return lastResponse;
    },
  };
}

/**
 * Configuration for logging middleware.
 */
export interface LoggingMiddlewareConfig {
  /**
   * Prefix for log messages (e.g., 'OCAPI', 'SLAS', 'MRT').
   */
  prefix?: string;

  /**
   * Body keys to mask in logs (replaced with '...' placeholder).
   * Useful for large payloads like base64-encoded file data.
   * @example ['data', 'password', 'secret']
   */
  maskBodyKeys?: string[];
  /** Log headers and bodies at trace level. Disable for authentication endpoints. Defaults to true. */
  logDetails?: boolean;
}

/**
 * Masks specified keys in an object for logging.
 * Only masks top-level keys, replaces values with '...' placeholder.
 */
function maskBody(body: unknown, keysToMask?: string[]): unknown {
  if (!keysToMask || keysToMask.length === 0 || typeof body !== 'object' || body === null) {
    return body;
  }

  const masked = {...(body as Record<string, unknown>)};
  for (const key of keysToMask) {
    if (key in masked) {
      masked[key] = '...';
    }
  }
  return masked;
}

/**
 * Creates logging middleware for openapi-fetch clients.
 *
 * Logs request/response details at debug and trace levels.
 *
 * @param config - Logging configuration or prefix string for backwards compatibility
 * @returns Middleware that logs requests and responses
 *
 * @example
 * // Simple usage with just a prefix
 * client.use(createLoggingMiddleware('OCAPI'));
 *
 * @example
 * // With body masking for large payloads
 * client.use(createLoggingMiddleware({
 *   prefix: 'MRT',
 *   maskBodyKeys: ['data']  // Masks base64-encoded bundle data
 * }));
 */
export function createLoggingMiddleware(config?: string | LoggingMiddlewareConfig): Middleware {
  // Support both string (prefix) and config object for backwards compatibility
  const {
    prefix,
    maskBodyKeys,
    logDetails = true,
  } = typeof config === 'string' ? {prefix: config, maskBodyKeys: undefined} : (config ?? {});

  const reqTag = prefix ? `[${prefix} REQ]` : '';
  const respTag = prefix ? `[${prefix} RESP]` : '';

  return {
    async onRequest({request}) {
      const logger = getLogger();
      const url = request.url;

      logger.debug({method: request.method, url}, `${reqTag} ${request.method} ${url}`);

      (request as Request & {_startTime?: number})._startTime = Date.now();
      if (!logDetails) return request;

      // Read body from the request (already serialized by openapi-fetch).
      // Skip binary/multipart payloads: reading them would buffer the entire
      // (potentially large) body into memory on every request, and the raw
      // bytes should never be logged. maskBodyKeys only covers JSON keys, so a
      // multipart bundle upload would otherwise leak its archive at trace level.
      let body: unknown;
      if (request.body) {
        const contentType = request.headers.get('content-type') ?? '';
        if (contentType.startsWith('multipart/') || contentType.startsWith('application/octet-stream')) {
          body = `[${contentType} body omitted]`;
        } else {
          const clonedRequest = request.clone();
          const text = await clonedRequest.text();
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
        }
      }

      // Mask sensitive/large body keys before logging
      const maskedBody = maskBody(body, maskBodyKeys);
      logger.trace(
        {method: request.method, url, headers: headersToObject(request.headers), body: maskedBody},
        `${reqTag} ${request.method} ${url} body`,
      );

      return request;
    },

    async onResponse({request, response}) {
      const logger = getLogger();
      const startTime = (request as Request & {_startTime?: number})._startTime ?? Date.now();
      const duration = Date.now() - startTime;
      const url = request.url;

      logger.debug(
        {
          method: request.method,
          url,
          status: response.status,
          duration,
          ...(response.headers.has('sfdc_correlation_id')
            ? {correlationId: response.headers.get('sfdc_correlation_id')}
            : {}),
        },
        `${respTag} ${request.method} ${url} ${response.status} ${duration}ms`,
      );

      if (!logDetails) return response;

      const clonedResponse = response.clone();
      let responseBody: unknown;
      // Read as text first, then try to parse as JSON.
      // This avoids a bug where json() consumes the body stream even when parsing fails,
      // making subsequent text() calls fail with "Body has already been read".
      const text = await clonedResponse.text();
      try {
        responseBody = JSON.parse(text);
      } catch {
        responseBody = text;
      }

      // Mask sensitive/large body keys before logging
      const maskedResponseBody = maskBody(responseBody, maskBodyKeys);
      logger.trace(
        {method: request.method, url, headers: headersToObject(response.headers), body: maskedResponseBody},
        `${respTag} ${request.method} ${url} body`,
      );

      return response;
    },
  };
}

/**
 * Creates middleware that adds extra query parameters and/or body fields to requests.
 *
 * This is useful for internal/power-user scenarios where you need to pass
 * parameters that aren't in the typed OpenAPI schema.
 *
 * @param config - Configuration with extra query and/or body params
 * @returns Middleware that adds extra params to requests
 *
 * @example
 * ```typescript
 * const client = createOdsClient(config, auth);
 * client.use(createExtraParamsMiddleware({
 *   query: { debug: 'true', internal_flag: '1' },
 *   body: { _internal: { trace: true } }
 * }));
 * ```
 */
/**
 * Safety middleware using SafetyGuard.
 */
import type {SafetyGuard} from '../safety/safety-guard.js';
import type {SafetyOperation} from '../safety/types.js';
import type {ConfirmHandler} from '../safety/with-confirmation.js';
import {extractJobIdFromPath} from '../safety/safety-guard.js';
import {SafetyBlockedError} from '../safety/safety-middleware.js';

/**
 * Options for {@link createSafetyMiddleware}.
 */
export interface SafetyMiddlewareOptions {
  /**
   * Asks the user to approve a request that needs confirmation. When it returns
   * true the request is sent; when it returns false the request fails with
   * {@link SafetyBlockedError}. Without a handler, the request fails with
   * {@link SafetyConfirmationRequired}.
   */
  confirm?: ConfirmHandler;
}

/**
 * Creates safety middleware that evaluates HTTP requests against a SafetyGuard.
 *
 * This middleware intercepts HTTP requests BEFORE they are sent. It evaluates
 * each request against the guard's rules and level, throwing:
 * - {@link SafetyBlockedError} for blocked operations
 * - {@link SafetyConfirmationRequired} for operations needing confirmation
 *
 * Pass `options.confirm` to ask the user inline instead of throwing
 * {@link SafetyConfirmationRequired}, or wrap SDK calls with
 * {@link withSafetyConfirmation}. Otherwise, both error types propagate as errors.
 *
 * @param guard - The SafetyGuard instance
 * @param context - Operation identity for `operationId` / `api` rules, when the caller knows it
 * @param options - Inline confirmation handler
 * @returns Middleware that evaluates operations against safety rules
 *
 * @example
 * ```typescript
 * const guard = new SafetyGuard({ level: 'NO_DELETE' });
 * const client = createOdsClient(config, auth);
 * client.use(createSafetyMiddleware(guard));
 * ```
 */
export function createSafetyMiddleware(
  guard: SafetyGuard,
  context?: Pick<SafetyOperation, 'api' | 'operationId'>,
  options: SafetyMiddlewareOptions = {},
): Middleware {
  return {
    async onRequest({request}) {
      const path = new URL(request.url, 'http://dummy').pathname;
      const operation: SafetyOperation = {
        type: 'http',
        method: request.method,
        url: request.url,
        path,
        jobId: extractJobIdFromPath(path),
        ...context,
      };
      if (!options.confirm) {
        guard.assert(operation);
        return request;
      }
      const evaluation = guard.evaluate(operation);
      if (evaluation.action === 'block') {
        throw new SafetyBlockedError(evaluation.reason, request.method, request.url, guard.levelFor(evaluation));
      }
      if (evaluation.action === 'confirm' && !(await options.confirm(evaluation))) {
        throw new SafetyBlockedError(
          `Operation cancelled: ${evaluation.reason}`,
          request.method,
          request.url,
          guard.levelFor(evaluation),
        );
      }
      return request;
    },
  };
}

/**
 * Configuration for User-Agent middleware.
 */
export interface UserAgentConfig {
  /**
   * The User-Agent string to set on requests.
   */
  userAgent: string;
}

/**
 * Creates middleware that sets the User-Agent header on requests.
 *
 * Sets both the standard `User-Agent` header and a custom `sfdc_user_agent` header
 * with the same value.
 *
 * @param config - Configuration with the User-Agent string
 * @returns Middleware that sets the User-Agent headers
 *
 * @example
 * ```typescript
 * const client = createOcapiClient(config, auth);
 * client.use(createUserAgentMiddleware({ userAgent: 'b2c-cli/0.1.0' }));
 * ```
 */
export function createUserAgentMiddleware(config: UserAgentConfig): Middleware {
  return {
    async onRequest({request}) {
      request.headers.set('User-Agent', config.userAgent);
      request.headers.set('sfdc_user_agent', config.userAgent);
      return request;
    },
  };
}

export function createExtraParamsMiddleware(config: ExtraParamsConfig): Middleware {
  const logger = getLogger();

  return {
    async onRequest({request}) {
      let modifiedRequest = request;

      // HTTP methods that don't allow a request body
      const methodsWithoutBody = ['GET', 'HEAD'];
      const canHaveBody = !methodsWithoutBody.includes(modifiedRequest.method.toUpperCase());

      // Add extra headers first (before other modifications)
      if (config.headers && Object.keys(config.headers).length > 0) {
        const newHeaders = new Headers(modifiedRequest.headers);
        for (const [key, value] of Object.entries(config.headers)) {
          newHeaders.set(key, value);
        }
        logger.trace({extraHeaders: config.headers}, '[ExtraParams] Adding extra headers to request');
        modifiedRequest = new Request(modifiedRequest, {headers: newHeaders});
      }

      // Add extra query parameters
      if (config.query && Object.keys(config.query).length > 0) {
        const url = new URL(modifiedRequest.url);
        for (const [key, value] of Object.entries(config.query)) {
          if (value !== undefined) {
            url.searchParams.set(key, String(value));
          }
        }
        logger.trace(
          {extraQuery: config.query, originalUrl: modifiedRequest.url, newUrl: url.toString()},
          '[ExtraParams] Adding extra query params to URL',
        );
        // Preserve redirect mode and other fetch options when replacing the URL.
        modifiedRequest = new Request(url, modifiedRequest);
      }

      // Merge extra body fields for JSON requests
      if (config.body && Object.keys(config.body).length > 0) {
        const contentType = modifiedRequest.headers.get('content-type');
        if (contentType?.includes('application/json') && modifiedRequest.body) {
          const clonedRequest = modifiedRequest.clone();
          const originalBody = await clonedRequest.text();
          try {
            const parsedBody = JSON.parse(originalBody) as Record<string, unknown>;
            const mergedBody = {...parsedBody, ...config.body};
            logger.trace(
              {originalBody: parsedBody, extraBody: config.body, mergedBody},
              '[ExtraParams] Merging extra body fields into request',
            );
            modifiedRequest = new Request(modifiedRequest, {
              body: JSON.stringify(mergedBody),
            });
          } catch {
            logger.warn('[ExtraParams] Could not parse request body as JSON, skipping body merge');
          }
        } else if (!modifiedRequest.body && canHaveBody) {
          // No existing body, create one with extra fields (only for methods that allow a body)
          logger.trace({body: config.body}, '[ExtraParams] Creating new body with extra fields');
          const headers = new Headers(modifiedRequest.headers);
          headers.set('content-type', 'application/json');
          modifiedRequest = new Request(modifiedRequest, {
            headers,
            body: JSON.stringify(config.body),
          });
        }
      }

      return modifiedRequest;
    },
  };
}
