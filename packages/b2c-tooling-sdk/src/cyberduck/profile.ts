/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {WEBDAV_ROOTS, type WebDavRootKey} from '../clients/webdav-paths.js';
import {DEFAULT_ACCOUNT_MANAGER_HOST, getAccountManagerHostInfo} from '../defaults.js';

/** Base path of the instance's WebDAV roots. The base itself can't be listed. */
const WEBDAV_BASE_PATH = '/on/demandware.servlet/webdav/Sites';

/** WebDAV root the bookmark starts in when none is given. */
export const CYBERDUCK_DEFAULT_ROOT: WebDavRootKey = 'IMPEX';

/** Redirect URI registered for the built-in public clients. */
export const CYBERDUCK_DEFAULT_REDIRECT_URI = 'http://localhost:8080';

/** Scopes requested when signing in with a client that has no host-specific defaults. */
const FALLBACK_SCOPES = ['mail', 'roles', 'tenantFilter', 'externalId', 'openid'];

/** Options for {@link buildCyberduckProfile}. */
export interface CyberduckProfileOptions {
  /** WebDAV hostname of the instance, e.g. `my-sandbox.dx.commercecloud.salesforce.com`. */
  hostname: string;
  /** Bookmark name and profile label (default: the first label of the hostname). */
  name?: string;
  /** Account Manager host (default: `account.demandware.com`). */
  accountManagerHost?: string;
  /**
   * Public Account Manager client that signs in with Authorization Code + PKCE.
   * Defaults to the built-in client for the Account Manager host. The client must
   * allow `redirectUri` and must not require a secret.
   */
  clientId?: string;
  /** Redirect URI registered for the client (default: `http://localhost:8080`). */
  redirectUri?: string;
  /** Scopes to request (default: the built-in client's scopes). */
  scopes?: string[];
  /**
   * WebDAV root the bookmark starts in, as a {@link WEBDAV_ROOTS} key or folder name,
   * case-insensitive (default: {@link CYBERDUCK_DEFAULT_ROOT}). Users can change the
   * path of each bookmark in Cyberduck.
   */
  root?: string;
}

/** A generated Cyberduck connection profile. */
export interface CyberduckProfile {
  /** Profile XML (`.cyberduckprofile`, an Apple property list). */
  content: string;
  /** Suggested file name, e.g. `B2C Commerce (my-sandbox).cyberduckprofile`. */
  fileName: string;
  /** Unique profile ID; Cyberduck replaces an installed profile with the same vendor. */
  vendor: string;
  /** Profile description shown in Cyberduck's connection type list. */
  description: string;
  name: string;
  hostname: string;
  /** WebDAV root folder, e.g. `Impex`. */
  root: string;
  /** Bookmark path, e.g. `/on/demandware.servlet/webdav/Sites/Impex`. */
  path: string;
  accountManagerHost: string;
  clientId: string;
  /** Whether `clientId` is the built-in client. */
  builtInClient: boolean;
  redirectUri: string;
  scopes: string[];
}

/**
 * Error thrown when no client can be chosen for the Account Manager host.
 */
export class CyberduckProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CyberduckProfileError';
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

function fileSafe(value: string): string {
  // Keep names readable in Finder; drop characters that are invalid in file names on any platform.
  return value.replaceAll(/[\\/:*?"<>|]/g, '-').trim();
}

/**
 * Build a Cyberduck (and Mountain Duck) connection profile for B2C Commerce
 * WebDAV that signs in through Account Manager in the browser.
 *
 * Cyberduck runs the Authorization Code + PKCE flow itself: it listens on the
 * loopback redirect URI, exchanges the code, sends the access token as a Bearer
 * token on WebDAV requests, refreshes it, and keeps tokens in the system keychain.
 * The profile contains no secrets.
 *
 * Cyberduck does not support the client credentials grant, so API clients with
 * a secret cannot be used.
 *
 * @example
 * ```typescript
 * import {buildCyberduckProfile} from '@salesforce/b2c-tooling-sdk/cyberduck';
 *
 * const profile = buildCyberduckProfile({hostname: 'my-sandbox.dx.commercecloud.salesforce.com'});
 * await fs.writeFile(profile.fileName, profile.content);
 * ```
 *
 * @throws CyberduckProfileError when the Account Manager host has no built-in client and no `clientId` is given
 */
export function buildCyberduckProfile(options: CyberduckProfileOptions): CyberduckProfile {
  const hostname = options.hostname.trim();
  if (!hostname) throw new CyberduckProfileError('A WebDAV hostname is required.');

  const accountManagerHost = options.accountManagerHost || DEFAULT_ACCOUNT_MANAGER_HOST;
  const hostInfo = getAccountManagerHostInfo(accountManagerHost);
  const clientId = options.clientId || hostInfo?.publicClientId;
  if (!clientId) {
    throw new CyberduckProfileError(
      `No built-in client is registered on ${accountManagerHost}. Provide the ID of a public client that allows Authorization Code + PKCE.`,
    );
  }
  const builtInClient = !options.clientId || options.clientId === hostInfo?.publicClientId;
  const redirectUri = options.redirectUri || hostInfo?.redirectUris[0] || CYBERDUCK_DEFAULT_REDIRECT_URI;
  const scopes =
    options.scopes && options.scopes.length > 0 ? options.scopes : [...(hostInfo?.defaultScopes ?? FALLBACK_SCOPES)];
  const name = options.name || hostname.split('.')[0];
  const rootKey = options.root?.trim() || CYBERDUCK_DEFAULT_ROOT;
  const root = Object.entries(WEBDAV_ROOTS).find(
    ([key, folder]) => key === rootKey.toUpperCase() || folder.toLowerCase() === rootKey.toLowerCase(),
  )?.[1];
  if (!root) {
    throw new CyberduckProfileError(
      `Invalid WebDAV root: ${rootKey}. Valid roots: ${Object.keys(WEBDAV_ROOTS)
        .map((key) => key.toLowerCase())
        .join(', ')}`,
    );
  }
  const path = `${WEBDAV_BASE_PATH}/${root}`;
  const vendor = `b2c-commerce-${slug(hostname)}`;
  const description = `B2C Commerce WebDAV (${name}, Account Manager)`;

  const string = (key: string, value: string) =>
    `        <key>${escapeXml(key)}</key>\n        <string>${escapeXml(value)}</string>`;
  const bool = (key: string, value: boolean) => `        <key>${escapeXml(key)}</key>\n        <${value}/>`;

  const content = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '    <dict>',
    string('Protocol', 'davs'),
    string('Vendor', vendor),
    string('Description', description),
    string('Default Nickname', name),
    string('Default Hostname', hostname),
    bool('Hostname Configurable', true),
    string('Default Port', '443'),
    bool('Port Configurable', false),
    string('Default Path', path),
    bool('Path Configurable', true),
    // Signing in through Account Manager replaces the username and access key.
    bool('Username Configurable', false),
    bool('Password Configurable', false),
    bool('Anonymous Configurable', false),
    string('OAuth Authorization Url', `https://${accountManagerHost}/dwsso/oauth2/authorize`),
    string('OAuth Token Url', `https://${accountManagerHost}/dwsso/oauth2/access_token`),
    string('OAuth Client ID', clientId),
    // An empty secret means a public client; leaving the key out makes Cyberduck ask for one.
    string('OAuth Client Secret', ''),
    string('OAuth Redirect Url', redirectUri),
    bool('OAuth PKCE', true),
    '        <key>Scopes</key>',
    '        <array>',
    ...scopes.map((scope) => `            <string>${escapeXml(scope)}</string>`),
    '        </array>',
    '    </dict>',
    '</plist>',
    '',
  ].join('\n');

  return {
    content,
    fileName: `${fileSafe(`B2C Commerce (${name})`)}.cyberduckprofile`,
    vendor,
    description,
    name,
    hostname,
    root,
    path,
    accountManagerHost,
    clientId,
    builtInClient,
    redirectUri,
    scopes,
  };
}
