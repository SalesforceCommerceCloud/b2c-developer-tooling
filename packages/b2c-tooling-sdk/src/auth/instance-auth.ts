/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Which credentials and stored sessions an instance configuration can use,
 * for display in `setup inspect`, `auth status`, and MCP tool results.
 *
 * Mirrors the resolution order of {@link B2CInstance}: WebDAV prefers Basic
 * auth, then the API client, then (where the caller allows it) a browser
 * login with the built-in public client. OCAPI uses the API client; SCAPI
 * Admin APIs additionally need a stateless flow (client credentials or JWT)
 * until they accept browser logins.
 *
 * Stored sessions are keyed by Account Manager client ID, not by instance, so
 * a session listed here may also serve other instances. Session matching is
 * internal to this module so that it can account for tenant-scoped tokens
 * later without changing the output.
 *
 * @module auth/instance-auth
 */
import type {AuthMethod} from './types.js';
import {DEFAULT_ACCOUNT_MANAGER_HOST, getDefaultPublicClientId} from '../defaults.js';
import {decodeJwtTokenInfo} from './jwt-utils.js';
import {authSessionMatchesHost, listAuthSessions, type AuthSession, type AuthSessionFlow} from './session-store.js';

/** How a request is authenticated. `user` is an Account Manager browser login. */
export type InstanceAuthMethod = 'basic' | 'client-credentials' | 'jwt' | 'none' | 'user';

/** A stored session that the instance configuration can use. */
export interface InstanceAuthSession {
  clientId: string;
  /** Whether this is the toolkit's built-in public client. */
  builtInClient: boolean;
  flow: AuthSessionFlow;
  /** Account Manager user (JWT `sub`), when recorded. */
  user?: string;
  /** Access-token expiry (ISO timestamp), when it can be read. */
  accessTokenExpiresAt?: string;
  /** Whether the access token is still valid. */
  accessTokenValid: boolean;
  /** Whether an expired access token is renewed silently (PKCE refresh token). */
  canRefresh: boolean;
  lastUsedAt?: string;
  /** Scopes recorded with the access token. */
  scopes?: string[];
  /** Request types the session serves with this configuration. */
  usedFor: InstanceAuthTarget[];
}

/** Request types that authenticate separately. */
export type InstanceAuthTarget = 'ocapi' | 'scapi' | 'webdav';

/** How one kind of request authenticates. */
export interface InstanceAuthPath {
  method: InstanceAuthMethod;
  /** Client ID for OAuth methods. */
  clientId?: string;
  /** Whether `clientId` is the toolkit's built-in public client. */
  builtInClient?: boolean;
}

/** Which credentials and sessions an instance configuration can use. */
export interface InstanceAuthSummary {
  /** OCAPI Data API requests. */
  ocapi: InstanceAuthPath;
  /** SCAPI Admin API requests. */
  scapi: InstanceAuthPath;
  /** WebDAV requests (code upload, logs, files). */
  webdav: InstanceAuthPath;
  /** Stored sessions the paths above can use. */
  sessions: InstanceAuthSession[];
}

/** Configuration fields that decide authentication. */
export interface InstanceAuthConfig {
  accountManagerHost?: string;
  authMethods?: AuthMethod[];
  clientId?: string;
  clientSecret?: string;
  /** Use the built-in client for browser sign-in (dw.json `default-client`). */
  defaultClient?: boolean;
  jwtCertPath?: string;
  jwtKeyPath?: string;
  password?: string;
  shortCode?: string;
  tenantId?: string;
  username?: string;
}

export interface DescribeInstanceAuthOptions {
  /**
   * Whether WebDAV may fall back to a browser login with the built-in public
   * client (CLI WebDAV and code commands, the MCP server, VS Code code sync).
   */
  defaultWebDavClient?: boolean;
  /** Stored sessions to consider; defaults to the active session store. */
  sessions?: AuthSession[];
  /**
   * Whether API requests without a configured client ID reuse the only stored
   * session (the CLI does; the MCP server and VS Code don't).
   */
  reuseUnconfiguredSession?: boolean;
}

function allows(methods: AuthMethod[] | undefined, method: AuthMethod): boolean {
  return !methods || methods.includes(method);
}

/** API methods tried when `authMethods` isn't set, in the commands' default order. */
const DEFAULT_API_METHODS: AuthMethod[] = ['client-credentials', 'jwt', 'user'];

/**
 * The API methods `default-client` leaves to the configured client: client
 * credentials and JWT, in `authMethods` order. Browser sign-in goes through the
 * built-in client, which OCAPI and SCAPI don't accept yet; when SCAPI Admin APIs
 * accept it, `default-client` should route SCAPI there too.
 */
export function defaultClientApiMethods(authMethods: AuthMethod[] | undefined): AuthMethod[] {
  return (authMethods ?? DEFAULT_API_METHODS).filter((m) => m === 'client-credentials' || m === 'jwt');
}

/** The first method in `order` that the configured client can use. */
function firstConfiguredMethod(config: InstanceAuthConfig, order: AuthMethod[]): InstanceAuthPath {
  for (const method of order) {
    if (method === 'client-credentials' && config.clientSecret) {
      return {method: 'client-credentials', clientId: config.clientId};
    }
    if (method === 'jwt' && config.jwtCertPath && config.jwtKeyPath) return {method: 'jwt', clientId: config.clientId};
    if (method === 'user') return {method: 'user', clientId: config.clientId};
  }
  return {method: 'none'};
}

function summarizeSession(session: AuthSession, builtInClientId: string): Omit<InstanceAuthSession, 'usedFor'> {
  let accessTokenExpiresAt = session.expiresAt ?? undefined;
  let accessTokenValid = false;
  try {
    const {expires} = decodeJwtTokenInfo(session.accessToken);
    if (expires.getTime() > 0) {
      accessTokenExpiresAt = expires.toISOString();
      accessTokenValid = expires.getTime() > Date.now();
    }
  } catch {
    // Not a JWT; fall back to the recorded expiry.
    if (accessTokenExpiresAt) accessTokenValid = Date.parse(accessTokenExpiresAt) > Date.now();
  }
  return {
    clientId: session.clientId,
    builtInClient: session.clientId === builtInClientId,
    flow: session.flow,
    user: session.sub ?? undefined,
    accessTokenExpiresAt,
    accessTokenValid,
    canRefresh: session.flow === 'pkce' && Boolean(session.refreshToken),
    lastUsedAt: session.lastUsedAt ?? undefined,
    scopes: session.scopes,
  };
}

/**
 * Describes how an instance configuration authenticates WebDAV and API
 * requests, and which stored sessions those can use.
 */
export function describeInstanceAuth(
  config: InstanceAuthConfig,
  options: DescribeInstanceAuthOptions = {},
): InstanceAuthSummary {
  const accountManagerHost = config.accountManagerHost ?? DEFAULT_ACCOUNT_MANAGER_HOST;
  // Commands never reuse a session issued by another Account Manager host.
  const sessions = (options.sessions ?? listAuthSessions()).filter((session) =>
    authSessionMatchesHost(session, accountManagerHost),
  );
  const builtInClientId = getDefaultPublicClientId(accountManagerHost);
  const builtInSignIn: InstanceAuthPath = {method: 'user', clientId: builtInClientId, builtInClient: true};
  // With `default-client`, the configured client only serves client credentials and JWT.
  const methods = config.defaultClient ? defaultClientApiMethods(config.authMethods) : config.authMethods;

  // API client: configured credentials in `authMethods` order (the order the
  // commands use), else (CLI) the only stored session that isn't the built-in client's.
  let api: InstanceAuthPath = {method: 'none'};
  let scapi: InstanceAuthPath = {method: 'none'};
  if (config.clientId) {
    api = firstConfiguredMethod(config, methods ?? DEFAULT_API_METHODS);
    // SCAPI Admin APIs don't accept browser-login tokens yet, so they skip `user`
    // and take the first client-credentials or JWT method in the same order.
    if (config.shortCode && config.tenantId) {
      scapi = firstConfiguredMethod(
        config,
        (methods ?? DEFAULT_API_METHODS).filter((m) => m !== 'user'),
      );
    }
  } else if (
    !config.defaultClient &&
    options.reuseUnconfiguredSession &&
    sessions.length === 1 &&
    sessions[0].clientId !== builtInClientId
  ) {
    const [only] = sessions;
    api = {method: only.flow === 'client-credentials' ? 'client-credentials' : 'user', clientId: only.clientId};
    if (config.shortCode && config.tenantId && api.method === 'client-credentials') scapi = {...api};
  }
  for (const path of [api, scapi]) {
    if (path.clientId) path.builtInClient = path.clientId === builtInClientId;
  }

  let webdav: InstanceAuthPath = {method: 'none'};
  if (config.defaultClient) {
    webdav = {...builtInSignIn};
  } else if (config.username && config.password && allows(methods, 'basic')) {
    webdav = {method: 'basic'};
  } else if (api.method !== 'none') {
    webdav = {...api};
  } else if (options.defaultWebDavClient && allows(methods, 'user')) {
    webdav = {...builtInSignIn};
  }

  const used: InstanceAuthSession[] = [];
  for (const [kind, path] of [
    ['ocapi', api],
    ['scapi', scapi],
    ['webdav', webdav],
  ] as const) {
    const session = path.clientId ? sessions.find((s) => s.clientId === path.clientId) : undefined;
    if (!session) continue;
    const existing = used.find((s) => s.clientId === session.clientId);
    if (existing) existing.usedFor.push(kind);
    else used.push({...summarizeSession(session, builtInClientId), usedFor: [kind]});
  }

  return {ocapi: api, scapi, webdav, sessions: used};
}

/** Summarizes a stored session for listings that aren't tied to an instance (`auth status`). */
export function describeAuthSession(
  session: AuthSession,
  accountManagerHost: string = DEFAULT_ACCOUNT_MANAGER_HOST,
): Omit<InstanceAuthSession, 'usedFor'> {
  return summarizeSession(session, getDefaultPublicClientId(accountManagerHost));
}

/** What a sign-in message describes. */
export interface SignInMessageOptions {
  clientId: string;
  accountManagerHost?: string;
  /** Account Manager user (JWT `sub`), when known. */
  user?: string | null;
  /** When the access token expires. */
  expiresAt: Date;
  /** Refresh token, when the sign-in renews; its expiry is when the user has to sign in again. */
  refreshToken?: string | null;
  /** What happened: a new sign-in (default), a silent renewal, or an existing sign-in still in use. */
  action?: 'renewed' | 'reused' | 'signed-in';
}

/** When a sign-in stops working: the refresh token's expiry when it has one, else the access token's. */
function signInExpiry(accessExpiresAt: Date, refreshToken?: string | null): Date {
  if (!refreshToken) return accessExpiresAt;
  try {
    const {expires} = decodeJwtTokenInfo(refreshToken);
    return expires.getTime() > accessExpiresAt.getTime() ? expires : accessExpiresAt;
  } catch {
    // Opaque refresh token; its expiry is unknown.
    return accessExpiresAt;
  }
}

/** Short summary of a sign-in, e.g. "Signed in to Account Manager as dev@example.com, expires 3:45 PM." */
export function describeSignIn(options: SignInMessageOptions): string {
  const builtIn =
    options.clientId === getDefaultPublicClientId(options.accountManagerHost ?? DEFAULT_ACCOUNT_MANAGER_HOST);
  const who = [options.user, builtIn ? undefined : `client ${options.clientId}`].filter(Boolean).join(', ');
  const until = signInExpiry(options.expiresAt, options.refreshToken);
  const expires = until.toLocaleString(undefined, {
    ...(until.toDateString() === new Date().toDateString() ? {} : {dateStyle: 'medium'}),
    timeStyle: 'short',
  });
  const lead =
    options.action === 'renewed'
      ? 'Renewed Account Manager sign-in'
      : options.action === 'reused'
        ? 'Already signed in to Account Manager'
        : 'Signed in to Account Manager';
  return `${lead}${who ? ` ${options.action === 'renewed' ? 'for' : 'as'} ${who}` : ''}, expires ${expires}.`;
}
