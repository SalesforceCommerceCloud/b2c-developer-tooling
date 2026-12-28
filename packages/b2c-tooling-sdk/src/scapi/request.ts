/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {createQuerySerializer} from 'openapi-fetch';
import type {HttpMethod} from 'openapi-typescript-helpers';
import type {AuthStrategy} from '../auth/types.js';
import {buildTenantScope, toOrganizationId} from '../clients/custom-apis.js';
import {withScopes} from '../clients/scapi-backend-utils.js';
import {createHttpClient, getApiFetch} from '../clients/http-transport.js';
import {createAuthMiddleware, createSafetyMiddleware} from '../clients/middleware.js';
import {globalMiddlewareRegistry, type MiddlewareRegistry} from '../clients/middleware-registry.js';
import {SafetyGuard, extractJobIdFromPath, type SafetyConfig} from '../safety/index.js';
import {getLogger} from '../logging/logger.js';
import {findScapiOperation, resolveScapiReference, type ApiDocument, type ScapiSchemaDocument} from './catalog.js';
import {toScapiCodeError} from './errors.js';
import {createLiveScapiDocument} from './live.js';
import {isFullScapiExpand} from './schema-source.js';
import type {ScapiShopperAuth} from './shopper.js';
import {
  scapiAuthError,
  scapiAuthResponse,
  shopperTokenLacksScopes,
  scapiShopperAuthError,
  selectScapiAuth,
  shopperTokenScopes,
  unsupportedScapiAuth,
  unsupportedScapiTransfer,
  isScapiTextMediaType,
} from './authentication.js';
import {getScapiOrigin, isValidShortCode} from '../clients/scapi-origin.js';

/** Exact, resolved request awaiting approval. Credentials are never included. */
export interface ScapiConfirmation {
  /** Schema operation ID, e.g. `updateProduct`. */
  operationId: string;
  method: string;
  /** Full request URL without the query string. */
  url: string;
  query: Record<string, unknown>;
  body?: unknown;
  /** Why safety asked for confirmation. */
  reason: string;
  /** API ID, `<family>/<name>/<version>`, e.g. `product/products/v1`. */
  api: string;
  /** API family, e.g. `product`. */
  apiFamily: string;
  /** Schema path template including the API prefix, e.g. `/product/products/v1/organizations/{organizationId}/products/{id}`. */
  pathTemplate: string;
  /** Values of the template's path parameters, decoded. */
  pathParams: Record<string, string>;
  /** Zero-based position of this request among the requests made with this helper. */
  requestIndex: number;
  /**
   * The program's own number for the call (see `ScapiCall.id`), when the helper is called from
   * `runScapiCode`. Stable across replays of the same program, so hosts can key approvals by it.
   */
  callId?: number;
}

/** What `runScapiCode` passes along with each request; see `ScapiCall`. */
export interface ScapiRequestContext {
  id?: number;
}

export interface ScapiRequestOptions {
  shortCode: string;
  tenantId: string;
  siteId?: string;
  /** Account Manager auth for operations declaring AmOAuth2. */
  auth: AuthStrategy | (() => AuthStrategy);
  /** Guest shopper auth for operations declaring ShopperToken. Omit to reject Shopper operations. */
  shopperAuth?: ScapiShopperAuth;
  safety: SafetyConfig;
  documents: ScapiSchemaDocument[];
  middlewareRegistry?: MiddlewareRegistry;
  /** Resolve only after user approval; reject on decline/cancellation. Omit to block confirmations. */
  confirm?: (request: ScapiConfirmation, signal: AbortSignal) => Promise<void>;
  /** Called immediately before network dispatch, for tracking potentially applied writes. */
  onDispatch?: (call?: ScapiRequestContext) => void;
  /** Called with each contract fetched from the Schemas API; `full` reports tenant custom properties and operation prose (expand=all). */
  onSchema?: (document: ScapiSchemaDocument, full: boolean) => void;
}

/** Build one execution's SCAPI request helper. Auth, policy, and responses stay in the host. */
export function createScapiRequest(
  options: ScapiRequestOptions,
): (input: unknown, signal: AbortSignal, call?: ScapiRequestContext) => Promise<unknown> {
  if (!isValidShortCode(options.shortCode)) throw new Error('Invalid SCAPI shortCode.');
  // Required by the type; checked here too so untyped callers fail at setup, not on their first request.
  if (!options.safety || typeof options.safety !== 'object')
    throw new Error("createScapiRequest requires a safety config; pass {level: 'NONE'} to allow every operation.");
  const origin = getScapiOrigin(options.shortCode);
  const organizationId = toOrganizationId(options.tenantId);
  const documents = [...options.documents];
  let totalBytes = 0;
  let requestCount = 0;
  const request = async (input: unknown, signal: AbortSignal, call?: ScapiRequestContext): Promise<unknown> => {
    const requestIndex = requestCount++;
    signal.throwIfAborted();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Request must be an object.');
    // Detach the request from caller mutations while a confirmation is outstanding.
    const args = structuredClone(input) as Record<string, unknown>;
    if (Object.keys(args).some((key) => !['method', 'path', 'query', 'body'].includes(key)))
      throw new Error('Request accepts method, path, query, body only.');
    const method = typeof args.method === 'string' ? args.method.toUpperCase() : '';
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method))
      throw new Error('Unsupported SCAPI method.');
    if (
      typeof args.path !== 'string' ||
      !args.path.startsWith('/') ||
      args.path.startsWith('//') ||
      /[?#\\]/.test(args.path)
    )
      throw new Error('Use a SCAPI path, without origin, query, or fragment.');
    const path = args.path.replaceAll('{organizationId}', encodeURIComponent(organizationId));
    const decoded = decodeURIComponent(path);
    if (decoded.includes('\\') || decoded.split('/').some((part) => part === '.' || part === '..') || /[{}]/.test(path))
      throw new Error('Invalid SCAPI path; substitute path parameters.');
    if (path.startsWith('/custom/')) {
      const [, , apiName, apiVersion] = path.split('/');
      const id = `custom/${apiName}/${apiVersion}`;
      if (!documents.some((document) => document.entry.id === id))
        throw new Error(
          `SCAPI_CUSTOM_SCHEMA_REQUIRED: Search it with scapi_search schemas:"live", or fetch ` +
            `/dx/scapi-schemas/v1/organizations/{organizationId}/schemas/${id} with scapi.request in this execution, ` +
            'before calling its endpoints. Inspect the contract and declared authentication.',
        );
    }
    const matched = findScapiOperation(documents, method, path);
    if (matched.parameters.organizationId && matched.parameters.organizationId !== organizationId)
      throw new Error('SCAPI target differs from resolved organizationId.');
    const {schema} = matched.document;
    const {operation} = matched;
    const selected = selectScapiAuth(matched.document, operation);
    if (!selected) throw unsupportedScapiAuth(matched.document, operation);
    const shopper = selected.type === 'shopper';
    if (shopper && !options.shopperAuth)
      throw new Error(
        `SCAPI_SHOPPER_AUTH_UNAVAILABLE: ${operation.operationId} (${matched.document.entry.id}) is a Shopper API and this host provides Admin authentication only.`,
      );
    const transferLimit = unsupportedScapiTransfer(matched.document, operation);
    if (transferLimit)
      throw new Error(
        `SCAPI_TRANSFER_UNSUPPORTED: ${operation.operationId}. ${transferLimit} No request sent. Run the JSON steps (submit, status, delete) here; transfer the file with an external HTTP client, using a token from b2c auth token${[...selected.scopes, buildTenantScope(options.tenantId)].map((scope) => ` --auth-scope ${scope}`).join('')} if needed.`,
      );
    const query = args.query === undefined ? {} : args.query;
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('query must be an object.');
    const queryValues = {...query} as Record<string, unknown>;
    const parameters = [...(matched.pathItem.parameters ?? []), ...(operation.parameters ?? [])].map((param) =>
      resolveScapiReference(param, schema),
    );
    for (const parameter of parameters) {
      if (parameter.in === 'query' && parameter.name === 'siteId' && queryValues.siteId === undefined && options.siteId)
        queryValues.siteId = options.siteId;
      const value =
        parameter.in === 'path'
          ? matched.parameters[parameter.name]
          : parameter.in === 'query'
            ? queryValues[parameter.name]
            : undefined;
      if (parameter.required && value === undefined)
        throw new Error(
          `SCAPI_ARGUMENT_INVALID: ${operation.operationId} requires ${parameter.in} ${parameter.name}.` +
            (parameter.name === 'siteId'
              ? ' Set query.siteId or configure siteId for the selected project.'
              : ' Inspect the operation parameters with scapi_search.'),
        );
    }
    const body = operation.requestBody ? resolveScapiReference(operation.requestBody, schema) : undefined;
    if (body?.required && args.body === undefined) throw new Error('SCAPI_ARGUMENT_INVALID: request body is required.');
    if (args.body !== undefined) {
      if (!body?.content?.['application/json']) throw new Error('This operation does not accept a JSON body.');
      if (Buffer.byteLength(JSON.stringify(args.body)) > 1_048_576) throw new Error('SCAPI_REQUEST_TOO_LARGE');
    }
    const {scopes} = selected;
    // SCAPI standard contracts list ro/rw domain alternatives together; reuse SDK scope negotiation.
    const alternatives = !shopper && scopes.length === 2 && scopes.some((scope) => scopes.includes(`${scope}.rw`));
    const candidates = alternatives
      ? [...scopes].sort((a, b) => Number(a.endsWith('.rw')) - Number(b.endsWith('.rw'))).map((scope) => [scope])
      : [scopes];
    // A shopper token is issued for one site (SLAS channel).
    const shopperSiteId = typeof queryValues.siteId === 'string' ? queryValues.siteId : options.siteId;
    if (shopper && !shopperSiteId)
      throw new Error(
        `SCAPI_ARGUMENT_INVALID: ${operation.operationId} is a Shopper API; set query.siteId or configure siteId for the selected project.`,
      );
    const authContext: Parameters<typeof scapiAuthError>[1] = {
      operationId: operation.operationId,
      api: matched.document.entry.id,
      candidates,
      tenantScope: buildTenantScope(options.tenantId),
      ...(shopper ? {shopper: {siteId: shopperSiteId!}} : {}),
    };
    const querySerializer = (values: Record<string, unknown>) =>
      Object.entries(values)
        .map(([name, value]) => {
          const parameter = parameters.find((item) => item.in === 'query' && item.name === name);
          return createQuerySerializer({
            array: {style: parameter?.style ?? 'form', explode: parameter?.explode ?? true},
            object: {style: parameter?.style ?? 'form', explode: parameter?.explode ?? true},
            allowReserved: parameter?.allowReserved,
          })({[name]: value});
        })
        .filter(Boolean)
        .join('&');
    // Use per-execution policy instead of the CLI's startup-bound safety provider.
    const url = origin + path;
    const pathname = new URL(url).pathname;
    // Each request owns its guard: an approval must not exempt concurrent requests.
    const guard = new SafetyGuard(options.safety);
    const safetyOperation = {
      type: 'http' as const,
      method,
      url,
      path: pathname,
      jobId: extractJobIdFromPath(pathname),
      operationId: operation.operationId as string | undefined,
      api: matched.document.entry.id,
    };
    const evaluation = guard.evaluate(safetyOperation);
    let approved = false;
    if (evaluation.action === 'confirm' && options.confirm) {
      await options.confirm(
        structuredClone({
          operationId: operation.operationId,
          method,
          url,
          query: queryValues,
          body: args.body,
          reason: evaluation.reason,
          api: matched.document.entry.id,
          apiFamily: matched.document.entry.apiFamily,
          pathTemplate: matched.template,
          pathParams: {...matched.parameters},
          requestIndex,
          ...(call?.id === undefined ? {} : {callId: call.id}),
        }),
        signal,
      );
      signal.throwIfAborted();
      guard.temporarilyAllow(safetyOperation);
      approved = true;
    }
    guard.assert(safetyOperation);
    const queryString = querySerializer(queryValues);
    const approvedUrl = new URL(url + (queryString ? `?${queryString}` : '')).href;
    const approvedBody = args.body === undefined ? '' : JSON.stringify(args.body);
    const checkApprovedRequest = async (request: Request) => {
      if (
        approved &&
        (request.method !== method || request.url !== approvedUrl || (await request.clone().text()) !== approvedBody)
      )
        throw new Error('SCAPI_APPROVAL_MISMATCH: request changed after approval; no request sent.');
    };
    const adminAuth = (): AuthStrategy => {
      let baseAuth: AuthStrategy;
      try {
        baseAuth = withScopes(typeof options.auth === 'function' ? options.auth() : options.auth, [
          authContext.tenantScope,
        ]);
      } catch (error) {
        throw scapiAuthError(error, authContext);
      }
      return {
        fetch: baseAuth.fetch.bind(baseAuth),
        selfSignedApi: baseAuth.selfSignedApi,
        getAuthorizationHeader: async () => {
          try {
            if (baseAuth.getAccessTokenForCascade)
              return `Bearer ${await baseAuth.getAccessTokenForCascade(candidates)}`;
            const scoped = withScopes(baseAuth, scopes);
            if (!scoped.getAuthorizationHeader)
              throw new Error(
                'SCAPI_ADMIN_AUTH_UNSUPPORTED: The configured auth strategy cannot provide an authorization header. Use Account Manager OAuth credentials or a supported JWT strategy.',
              );
            return await scoped.getAuthorizationHeader();
          } catch (error) {
            throw scapiAuthError(error, authContext);
          }
        },
      };
    };
    let shopperToken: string | undefined;
    const auth: AuthStrategy = shopper
      ? {
          fetch: (url, init) => getApiFetch(options.shopperAuth)(url, init as RequestInit),
          selfSignedApi: options.shopperAuth!.selfSignedApi,
          getAuthorizationHeader: async () => {
            try {
              const token = await options.shopperAuth!.getAccessToken(shopperSiteId!, signal);
              shopperToken = token;
              authContext.shopper!.tokenScopes = shopperTokenScopes(token);
              return `Bearer ${token}`;
            } catch (error) {
              signal.throwIfAborted();
              throw scapiShopperAuthError(error, authContext);
            }
          },
        }
      : adminAuth();
    const apiFetch = getApiFetch(auth);
    const client = createHttpClient<ApiDocument>(
      {
        baseUrl: origin,
        headers: {Accept: 'application/json, text/*'},
        fetch: async (request: Request) => {
          signal.throwIfAborted();
          await checkApprovedRequest(request);
          signal.throwIfAborted();
          options.onDispatch?.(call);
          const response = await apiFetch(request, {signal, redirect: 'error'});
          const mediaType = response.headers.get('content-type');
          if (response.ok && mediaType && !isScapiTextMediaType(mediaType)) {
            void response.body?.cancel().catch(() => {});
            throw new Error(
              `SCAPI_TRANSFER_UNSUPPORTED: ${operation.operationId} returned ${mediaType.split(';')[0].trim()}, not JSON or text. Use an external HTTP client for file content; check any write before retrying.`,
            );
          }
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          const reader = response.body?.getReader();
          try {
            while (reader) {
              const chunk = await reader.read();
              if (chunk.done) break;
              bytes += chunk.value.length;
              totalBytes += chunk.value.length;
              if (bytes > 1_048_576 || totalBytes > 5_242_880)
                throw new Error('SCAPI_RESPONSE_TOO_LARGE: request a smaller page.');
              chunks.push(chunk.value);
            }
          } finally {
            // A tee'd response can wait for another consumer; cleanup must not delay a limit error.
            void reader?.cancel().catch(() => {});
          }
          getLogger().debug({method, path: matched.template, status: response.status, bytes}, 'SCAPI code request');
          return new Response(chunks.length ? Buffer.concat(chunks) : null, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        },
      },
      auth,
      {operation: 'SCAPI request'},
    );
    for (const middleware of (options.middlewareRegistry ?? globalMiddlewareRegistry).getMiddleware('scapi', {
      exclude: ['cli-safety-guard'],
    }))
      client.use(middleware);
    client.use(
      {
        onRequest: async ({request}) => {
          await checkApprovedRequest(request);
        },
      },
      createSafetyMiddleware(guard, {operationId: safetyOperation.operationId, api: safetyOperation.api}),
      createAuthMiddleware(auth),
    );
    const result = await client.request(method as HttpMethod, path, {
      params: {query: queryValues},
      querySerializer,
      body: args.body,
      signal,
      redirect: 'error',
      parseAs: 'text',
    });
    const text = result.data ?? result.error;
    let data: unknown = text ?? null;
    if (typeof text === 'string' && text) {
      try {
        data = JSON.parse(text);
      } catch {
        /* Keep non-JSON responses as text. */
      }
    }
    const diagnostic = scapiAuthResponse(result.response.status, authContext);
    // A token missing the operation's scopes keeps failing; a new one reflects scopes granted since.
    if (
      shopper &&
      (result.response.status === 401 || (result.response.status === 403 && shopperTokenLacksScopes(authContext)))
    )
      options.shopperAuth?.invalidate(shopperSiteId!, shopperToken);
    // Authenticated live schema responses extend this execution's catalog, replacing bundled contracts.
    if (
      result.response.ok &&
      method === 'GET' &&
      matched.document.entry.id === 'dx/scapi-schemas/v1' &&
      matched.parameters.apiFamily &&
      matched.parameters.apiName &&
      matched.parameters.apiVersion
    ) {
      const {apiFamily, apiName, apiVersion} = matched.parameters;
      let document: ScapiSchemaDocument | undefined;
      try {
        document = createLiveScapiDocument({apiFamily, apiName, apiVersion}, data);
      } catch (error) {
        // Custom endpoints are unreachable without their contract; standard reads remain plain data.
        if (apiFamily === 'custom') throw error;
      }
      if (document) {
        const previous = documents.findIndex((item) => item.entry.id === document.entry.id);
        if (previous < 0) documents.push(document);
        // Developer-supplied local contracts take precedence over the tenant's.
        else if (documents[previous].entry.origin !== 'local') documents[previous] = document;
        options.onSchema?.(document, isFullScapiExpand(String(queryValues.expand ?? '')));
      }
    }
    return {status: result.response.status, ok: result.response.ok, data, ...(diagnostic ? {diagnostic} : {})};
  };
  return async (input, signal, call) => {
    try {
      return await request(input, signal, call);
    } catch (error) {
      throw toScapiCodeError(error);
    }
  };
}
