/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * A `fetch` that answers every request from a scenario instead of the network.
 *
 * - Account Manager: client-credentials tokens are unsigned JWTs granting the requested scopes. A
 *   request for any of the scenario's `deniedScopes` fails with `invalid_scope`, as the real one does.
 * - SCAPI: requests are matched to operations with the bundled contracts, the same way code mode
 *   resolves them. Undeclared query parameters and missing scopes fail like the real API; matched
 *   operations are answered by scenario state (scapi-handlers.mjs). Operations no handler models
 *   return 501 and are logged.
 * - Metrics API, Logs API and WebDAV log files (Sites/Logs on the instance host) are answered from
 *   the scenario's observability model (observability.mjs). The Logs API contract isn't bundled
 *   with the SDK's SCAPI schemas, so it's loaded from the SDK's spec.
 * - Anything else fails as a network error, so a run never reaches a real host.
 *
 * Scenario fields: `seed` (the data), `deniedScopes` (scopes the API client lacks), the
 * observability fields described in observability.mjs, and `extends` (a scenario to inherit from;
 * list fields such as `logTemplates` are appended to the parent's, others replace it).
 *
 * `EVAL_MOCK_LOG=<file>` appends one JSON line per request (method, path, operation, status).
 */
import {appendFileSync, readFileSync} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {findScapiOperation, loadScapiSchemas, resolveScapiReference} from '@salesforce/b2c-tooling-sdk/scapi';
import {createCode} from './code.mjs';
import {MOCK_ACCOUNT_MANAGER_HOST, MOCK_HOSTNAME, MOCK_ORGANIZATION_ID, MOCK_SHORT_CODE} from './identity.mjs';
import {createObservability} from './observability.mjs';
import {createScapiHandlers, problem} from './scapi-handlers.mjs';
import {createWebDav} from './webdav.mjs';

const mockDir = path.dirname(fileURLToPath(import.meta.url));
const scenariosDir = path.join(mockDir, 'scenarios');
const LOGS_SPEC = path.resolve(mockDir, '../../../b2c-tooling-sdk/specs/logs-v1.json');
const APPENDED_FIELDS = new Set([
  'logTemplates',
  'metricIncidents',
  'metricProfiles',
  'metricSeries',
  'scapiIncidents',
]);
const SCAPI_HOST = `${MOCK_SHORT_CODE}.api.commercecloud.salesforce.com`;
const logFile = process.env.EVAL_MOCK_LOG;

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function json(status, body, contentType = 'application/json') {
  if (status === 204) return new Response(null, {status});
  return new Response(JSON.stringify(body), {status, headers: {'content-type': contentType}});
}

// Scopes Account Manager adds to every client-credentials token (recorded).
const DEFAULT_TOKEN_SCOPES = ['openId', 'profile', 'roles', 'tenantFilter'];

function tokenResponse(form, scenario) {
  const requested = (form.get('scope') ?? '').split(' ').filter(Boolean);
  const denied = new Set(scenario.deniedScopes ?? []);
  if (requested.some((scope) => denied.has(scope))) {
    // Recorded: one ungranted scope rejects the whole request, and the description lists every requested scope.
    return json(400, {error: 'invalid_scope', error_description: `Invalid scopes: ${requested.join(' ')}`});
  }
  const scopes = [...DEFAULT_TOKEN_SCOPES, ...requested];
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload = {sub: form.get('client_id') ?? 'mock-client', scope: scopes, iat: issuedAt, exp: issuedAt + 1800};
  const accessToken = `${base64url({alg: 'none', typ: 'JWT'})}.${base64url(payload)}.mock`;
  return json(200, {access_token: accessToken, token_type: 'Bearer', expires_in: 1799, scope: scopes.join(' ')});
}

function tokenScopes(request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token) return;
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).scope ?? [];
  } catch {}
}

function declaredQuery(match) {
  return new Set(
    [...(match.pathItem.parameters ?? []), ...(match.operation.parameters ?? [])]
      .map((parameter) => resolveScapiReference(parameter, match.document.schema))
      .filter((parameter) => parameter.in === 'query')
      .map((parameter) => parameter.name),
  );
}

/** Reads a scenario; `extends` names another scenario whose fields this one overrides or extends. */
function loadScenario(name) {
  const scenario = JSON.parse(readFileSync(path.join(scenariosDir, `${name}.json`), 'utf8'));
  if (!scenario.extends) return scenario;
  const parent = loadScenario(scenario.extends);
  const merged = {...parent, ...scenario};
  for (const field of APPENDED_FIELDS) {
    if (parent[field] && scenario[field]) merged[field] = [...parent[field], ...scenario[field]];
  }
  return merged;
}

function logsDocument() {
  return {
    entry: {
      id: 'observability/logs/v1',
      apiFamily: 'observability',
      apiName: 'logs',
      apiVersion: 'v1',
      schemaVersion: '1',
      status: 'beta',
      file: LOGS_SPEC,
      source: 'sdk',
    },
    schema: JSON.parse(readFileSync(LOGS_SPEC, 'utf8')),
  };
}

export async function createMockFetch(name) {
  const scenario = loadScenario(name);
  const state = structuredClone(scenario.seed ?? {});
  const now = Date.now();
  const observability = createObservability(scenario, now);
  const code = createCode(scenario, now);
  const handlers = {...createScapiHandlers(state), ...observability.handlers, ...code.handlers};
  const webdav = createWebDav(
    new Map([...observability.files, ...code.files]),
    new Map([['Cartridges', now], ['Logs', now], ...code.folders]),
    now,
  );
  const documents = [...loadScapiSchemas(), logsDocument()];

  async function scapi(request, url) {
    let match;
    try {
      match = findScapiOperation(documents, request.method, url.pathname);
    } catch {
      return {
        operation: undefined,
        ...problem(404, {title: 'Not Found', type: 'not-found', detail: 'The requested resource was not found.'}),
      };
    }
    const operation = match.operation.operationId;
    if (match.parameters.organizationId !== undefined && match.parameters.organizationId !== MOCK_ORGANIZATION_ID) {
      // Extrapolated; not recorded.
      return {
        operation,
        ...problem(403, {title: 'Forbidden', type: 'forbidden', detail: 'The organization does not match the token.'}),
      };
    }

    const scopes = tokenScopes(request);
    if (!scopes) {
      return {
        operation,
        ...problem(401, {
          title: 'Unauthorized',
          type: 'unauthorized',
          detail: 'The access token is missing or invalid.',
        }),
      };
    }
    const security = match.operation.security ?? [];
    const allowed =
      security.length === 0 ||
      security.some((entry) => {
        const required = Object.values(entry).flat();
        // A read scope listed with its `.rw` scope is a choice of either, as the SDK requests them.
        const alternatives = required.length === 2 && required.some((scope) => required.includes(`${scope}.rw`));
        return alternatives ? required.some((s) => scopes.includes(s)) : required.every((s) => scopes.includes(s));
      });
    if (!allowed) {
      // Extrapolated; not recorded.
      return {
        operation,
        ...problem(403, {
          title: 'Forbidden',
          type: 'forbidden',
          detail: 'The access token does not have the scope this operation needs.',
        }),
      };
    }

    const declared = declaredQuery(match);
    for (const key of url.searchParams.keys()) {
      if (!declared.has(key)) {
        // Recorded.
        return {
          operation,
          ...problem(400, {
            title: 'Bad Request',
            type: 'undefined-query-parameter',
            detail: `Query parameter '${key}' is not defined in the API`,
          }),
        };
      }
    }

    const handler = handlers[operation];
    if (!handler) {
      process.stderr.write(`[eval mock] ${operation} (${request.method} ${url.pathname}) is not modeled\n`);
      return {
        operation,
        ...problem(501, {
          title: 'Not Implemented',
          type: 'not-implemented',
          detail: 'This operation is not available on this instance.',
        }),
      };
    }

    const text = request.body ? await request.text() : '';
    let body;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      return {
        operation,
        ...problem(400, {title: 'Bad Request', type: 'malformed-json', detail: 'The request body is not valid JSON.'}),
      };
    }
    return {
      operation,
      ...handler({params: match.parameters, query: url.searchParams, body, state}),
    };
  }

  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    let result;
    if (url.host === MOCK_ACCOUNT_MANAGER_HOST && url.pathname === '/dwsso/oauth2/access_token') {
      const response = tokenResponse(new URLSearchParams(await request.text()), scenario);
      if (logFile)
        appendFileSync(
          logFile,
          `${JSON.stringify({method: request.method, path: url.pathname, status: response.status})}\n`,
        );
      return response;
    }
    const dav = webdav(request, url);
    if (dav) {
      if (logFile)
        appendFileSync(
          logFile,
          `${JSON.stringify({method: request.method, path: url.pathname, status: dav.status})}\n`,
        );
      return dav;
    }
    if (url.host === SCAPI_HOST) {
      result = await scapi(request, url);
    } else if (url.host === MOCK_HOSTNAME) {
      // OCAPI and other instance paths: tools use SCAPI and WebDAV, so these fail on purpose.
      process.stderr.write(`[eval mock] ${request.method} ${url.pathname} is not modeled (OCAPI is not mocked)\n`);
      if (logFile)
        appendFileSync(logFile, `${JSON.stringify({method: request.method, path: url.pathname, status: 404})}\n`);
      return json(404, {fault: {type: 'NotModeled', message: 'This resource is not available on the mock instance.'}});
    } else {
      process.stderr.write(`[eval mock] no route for ${request.method} ${url.origin}${url.pathname}\n`);
      throw new TypeError('fetch failed', {cause: new Error(`getaddrinfo ENOTFOUND ${url.hostname}`)});
    }
    if (logFile) {
      appendFileSync(
        logFile,
        `${JSON.stringify({method: request.method, path: url.pathname, query: url.search || undefined, operation: result.operation, status: result.status})}\n`,
      );
    }
    return json(result.status, result.body, result.problem ? 'application/problem+json' : 'application/json');
  };
}
