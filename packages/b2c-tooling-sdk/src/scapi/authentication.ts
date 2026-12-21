/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {ScapiUserAuthUnsupportedError} from '../clients/scapi-backend-utils.js';
import {resolveScapiReference, SCAPI_METHODS, type ApiDocument, type ScapiSchemaDocument} from './catalog.js';

/** SLAS aggregate scope; tokens carry it verbatim, so it only satisfies operations that list it. */
const SHOPPER_STANDARD_SCOPE = 'sfcc.shopper-standard';

export type ScapiAuthType = 'admin' | 'shopper' | 'unknown';
export interface ScapiAuthInfo {
  types: ScapiAuthType[];
  schemes: string[];
  executable: boolean;
  /** Why code mode cannot run the operation despite supported auth, e.g. a file upload or download. */
  unsupported?: string;
}

export function isScapiTextMediaType(mediaType: string): boolean {
  const type = mediaType.split(';')[0].trim().toLowerCase();
  return type.startsWith('text/') || type === 'application/json' || type.endsWith('+json');
}

/** Shared discovery/execution limit: code mode transports JSON requests and text responses. */
export function unsupportedScapiTransfer(document: ScapiSchemaDocument, operation: ApiDocument): string | undefined {
  const body = operation.requestBody && resolveScapiReference(operation.requestBody, document.schema);
  if (body?.required && !body.content?.['application/json']) {
    const types = Object.keys(body.content ?? {});
    const kind = types.some((type) => /multipart|octet-stream/i.test(type)) ? 'File upload' : 'Non-JSON body';
    return `${kind}: requires a ${types.join(' or ') || 'non-JSON'} request body; code mode sends JSON only.`;
  }
  const mediaTypes = Object.entries<ApiDocument>(operation.responses ?? {})
    .filter(([status]) => /^2(?:\d\d|XX)$/i.test(status))
    .flatMap(([, response]) => Object.keys(resolveScapiReference(response, document.schema).content ?? {}));
  if (mediaTypes.length && !mediaTypes.some(isScapiTextMediaType))
    return `File download: returns ${[...new Set(mediaTypes)].join(' or ')}; code mode reads JSON and text only.`;
}

export type ScapiRequestAuth = {type: 'admin' | 'shopper'; scopes: string[]};

/**
 * Choose the executor's authentication from the operation's declared security,
 * in declaration order: Account Manager (AmOAuth2) or a guest shopper token.
 * Undefined when no declared requirement is supported.
 */
export function selectScapiAuth(document: ScapiSchemaDocument, operation: ApiDocument): ScapiRequestAuth | undefined {
  // SLAS itself exchanges credentials and tokens; auth.slas() exports shopper tokens instead.
  if (['shopper/auth/v1', 'shopper/auth-admin/v1'].includes(document.entry.id)) return undefined;
  const security: ApiDocument[] = operation.security ?? document.schema.security ?? [];
  for (const requirement of security) {
    const [scheme, ...rest] = Object.keys(requirement);
    if (rest.length || !Array.isArray(requirement[scheme])) continue;
    if (scheme === 'AmOAuth2') return {type: 'admin', scopes: requirement[scheme]};
    if (scheme === 'ShopperToken' || scheme === 'ShopperClientContextToken')
      return {type: 'shopper', scopes: requirement[scheme]};
  }
}

/** Identify supported authentication per operation, including mixed Admin/Shopper contracts. */
export function getScapiAuthInfo(document: ScapiSchemaDocument, operation: ApiDocument): ScapiAuthInfo {
  const security: ApiDocument[] = operation.security ?? document.schema.security ?? [];
  const schemes = [...new Set(security.flatMap((requirement) => Object.keys(requirement)))];
  const types = new Set<ScapiAuthType>();
  for (const scheme of schemes) {
    if (scheme === 'AmOAuth2' || (scheme === 'BearerToken' && document.entry.id === 'shopper/auth-admin/v1'))
      types.add('admin');
    else if (/^(Shopper|RegisteredShopper)/.test(scheme)) types.add('shopper');
    else types.add('unknown');
  }
  // OAuth endpoints can declare credentials in grant parameters instead of security schemes.
  if (!types.size) types.add(document.entry.id === 'shopper/auth/v1' ? 'shopper' : 'unknown');
  const unsupported = unsupportedScapiTransfer(document, operation);
  return {
    types: [...types].sort(),
    schemes,
    executable: Boolean(selectScapiAuth(document, operation)) && !unsupported,
    ...(unsupported ? {unsupported} : {}),
  };
}

/** Add discovery metadata and filter operations without modifying the bundled source documents. */
export function describeScapiSchemas(
  documents: ScapiSchemaDocument[],
  authType?: ScapiAuthType,
): ScapiSchemaDocument[] {
  return documents.flatMap((document) => {
    const paths: ApiDocument = {};
    const authTypes = new Set<ScapiAuthType>();
    for (const [path, item] of Object.entries(document.schema.paths) as [string, ApiDocument][]) {
      const selected: ApiDocument = {...item};
      let count = 0;
      for (const method of SCAPI_METHODS) {
        if (!item[method]) continue;
        const auth = getScapiAuthInfo(document, item[method]);
        if (authType && !auth.types.includes(authType)) {
          delete selected[method];
          continue;
        }
        selected[method] = {...item[method], auth};
        for (const type of auth.types) authTypes.add(type);
        count++;
      }
      if (count) paths[path] = selected;
    }
    return Object.keys(paths).length
      ? [
          {
            ...document,
            entry: {...document.entry, authTypes: [...authTypes].sort()},
            schema: {...document.schema, paths},
          },
        ]
      : [];
  });
}

export interface ScapiAuthDiagnostic {
  code: string;
  message: string;
}

interface AuthContext {
  operationId: string;
  api: string;
  tenantScope: string;
  candidates: string[][];
  /** Set for guest Shopper requests. */
  shopper?: {siteId: string; tokenScopes?: string[]};
}

/** Scopes granted to a SLAS access token (JWT `scp` claim), when readable. */
export function shopperTokenScopes(token: string): string[] | undefined {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof claims?.scp === 'string' ? claims.scp.split(/\s+/).filter(Boolean) : undefined;
  } catch {
    return undefined;
  }
}

/** Explain SLAS token failures; token requests carry no per-call scopes. */
export function scapiShopperAuthError(error: unknown, context: AuthContext): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/^SCAPI_/.test(message)) return error as Error;
  return new Error(
    `SCAPI_SHOPPER_AUTH_FAILED: SLAS guest login failed for ${context.operationId} (${context.api}), site ${context.shopper?.siteId}: ${message}. ` +
      "Check slasClientId, slasClientSecret (private clients), the client's allowed channels, and, for public clients, that its redirect URIs allow http://localhost:3000/callback. Inspect configuration with config_inspect.",
    {cause: error},
  );
}

/** True when a guest token holds none of the operation's accepted scopes; only a new token can pick up client changes. */
export function shopperTokenLacksScopes(context: AuthContext): boolean {
  const granted = context.shopper?.tokenScopes;
  const accepted = context.candidates[0] ?? [];
  return Boolean(granted && accepted.length > 0 && !granted.some((scope) => accepted.includes(scope)));
}

function scopeAdvice(context: AuthContext): string {
  if (context.shopper) {
    const accepted = context.candidates[0] ?? [];
    const granted = context.shopper.tokenScopes;
    const channel = `Check that site ${context.shopper.siteId} is an allowed channel for the client.`;
    const advice = `SLAS scopes are configured on the client (slasClientId), not requested per call; the operation accepts any of: ${accepted.join(', ')}.`;
    if (!granted) return `${advice} ${channel}`;
    const matched = granted.filter((scope) => accepted.includes(scope));
    if (matched.length)
      return `${advice} The shopper token grants ${matched.join(', ')}, so scopes are likely not the cause. ${channel}`;
    // The gateway matches the token's scopes literally; the standard scope covers only operations that accept it.
    const standard = granted.includes(SHOPPER_STANDARD_SCOPE)
      ? `${SHOPPER_STANDARD_SCOPE} does not cover this operation; add one of the accepted scopes to the client alongside it.`
      : `The shopper token grants: ${granted.join(' ')}; add one of the accepted scopes to the client.`;
    const renewal =
      'This guest session is discarded, so the next request uses a new token (and a new basket) with the client scopes then in effect.';
    return `${advice} ${standard} ${channel} ${renewal}`;
  }
  const choices = context.candidates.map((candidate) => candidate.join(' + ')).join(' OR ');
  return (
    `The Account Manager API client needs: ${choices}; tenant scope: ${context.tenantScope}. ` +
    'Operation scopes are requested automatically; also check any extra configured scopes and instance access.'
  );
}

/** Enrich known OAuth failures; leave network and unrelated errors intact. */
export function scapiAuthError(error: unknown, context: AuthContext): unknown {
  const message = error instanceof Error ? error.message : String(error);
  const target = `${context.operationId} (${context.api})`;
  let diagnostic: ScapiAuthDiagnostic | undefined;
  if (/\binvalid_scope\b|\binsufficient_scope\b/i.test(message))
    diagnostic = {
      code: 'SCAPI_SCOPE_MISSING',
      message: `Admin authentication rejected scopes for ${target}. ${scopeAdvice(context)}`,
    };
  else if (/OAuth requires clientId/.test(message))
    diagnostic = {
      code: 'SCAPI_ADMIN_CONFIG_MISSING',
      message: `${target} requires an Account Manager clientId and Admin credentials (clientSecret or configured JWT strategy). Inspect resolved configuration with secrets masked; slasClientId is for Shopper authentication.`,
    };
  else if (error instanceof ScapiUserAuthUnsupportedError)
    diagnostic = {
      code: 'SCAPI_ADMIN_AUTH_UNSUPPORTED',
      message: `${target} cannot use browser user authentication. Configure Account Manager client credentials or a supported JWT strategy. Inspect resolved configuration with secrets masked.`,
    };
  else if (
    /\binvalid_client\b|\bunauthorized_client\b|(?:authentication failed|Failed to get access token).*401/i.test(
      message,
    )
  )
    diagnostic = {
      code: 'SCAPI_ADMIN_CREDENTIALS_REJECTED',
      message: `Account Manager rejected credentials for ${target}. Check clientId, clientSecret or JWT setup, client enablement, and Account Manager host. Use Admin credentials, not a SLAS Shopper client.`,
    };
  return diagnostic ? new Error(`${diagnostic.code}: ${diagnostic.message}`, {cause: error}) : error;
}

/** HTTP status alone cannot prove that a grant is missing. Keep the original status and body. */
export function scapiAuthResponse(status: number, context: AuthContext): ScapiAuthDiagnostic | undefined {
  if (status === 401)
    return {
      code: 'SCAPI_UNAUTHORIZED',
      message: `${context.operationId}: API rejected the ${context.shopper ? 'Shopper' : 'Admin'} token. Check token validity and the resolved tenant. ${scopeAdvice(context)}`,
    };
  if (status === 403)
    return {
      code: 'SCAPI_FORBIDDEN',
      message: `${context.operationId}: access denied; a 403 alone does not identify the missing permission. ${scopeAdvice(context)}`,
    };
}

export function unsupportedScapiAuth(document: ScapiSchemaDocument, operation: ApiDocument): Error {
  const auth = getScapiAuthInfo(document, operation);
  const target = `${operation.operationId} (${document.entry.id})`;
  const schemes = auth.schemes.join(' OR ') || 'OAuth grant parameters';
  if (document.entry.id === 'shopper/auth-admin/v1')
    return new Error(
      `SCAPI_AUTH_UNSUPPORTED: ${target} requires SLAS administration authentication and its declared admin roles. Use the SLAS administration CLI/SDK. A SLAS Shopper client is not an admin credential.`,
    );
  if (document.entry.id === 'shopper/auth/v1')
    return new Error(
      `SCAPI_AUTH_UNSUPPORTED: ${target} is a SLAS login/token endpoint. Shopper APIs authenticate automatically as a guest; use auth.slas() to export a shopper token for an external client.`,
    );
  if (auth.schemes.includes('RegisteredShopperToken'))
    return new Error(
      `SCAPI_REGISTERED_SHOPPER_UNSUPPORTED: ${target} requires a registered shopper (${schemes}). This executor authenticates Shopper APIs as a guest only; use auth.slas({flow: 'registered', ...}) with an external client.`,
    );
  if (auth.types.includes('shopper'))
    return new Error(
      `SCAPI_SHOPPER_AUTH_UNSUPPORTED: ${target} requires ${schemes}. Trusted-system and trusted-agent on-behalf tokens are not supported by this executor; use a Shopper client/SDK with that flow.`,
    );
  return new Error(
    `SCAPI_AUTH_UNSUPPORTED: ${target} declares ${schemes}; this executor supports AmOAuth2 and guest Shopper tokens. Inspect the operation's security requirements before choosing a client.`,
  );
}
