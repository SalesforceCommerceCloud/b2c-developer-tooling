/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Offline URL splitting with the scheme, network location and host rules of the
 * reference checker, so that image paths are judged the same way.
 *
 * Unlike `new URL`, this never normalizes or rejects a value that merely looks
 * unusual; it only throws for the malformed bracketed hosts and network
 * locations that the reference parser rejects.
 *
 * @internal
 */

export interface SplitUrl {
  scheme: string;
  netloc: string;
  path: string;
  query: string;
  fragment: string;
  /** The host in the network location, lower-cased apart from an IPv6 zone, or null when there is none. */
  hostname: null | string;
}

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/;
const HEX_DIGITS = /^[0-9a-fA-F]*$/;

function isAscii(value: string): boolean {
  return /^[\x00-\x7f]*$/.test(value);
}

/** An IPv4 address as written in dotted decimal, without leading zeros. */
function isIPv4(value: string): boolean {
  const octets = value.split('.');
  return (
    octets.length === 4 &&
    octets.every(
      (octet) => /^[0-9]{1,3}$/.test(octet) && !(octet.length > 1 && octet.startsWith('0')) && Number(octet) <= 255,
    )
  );
}

/** An IPv6 address, optionally with a zone ID. */
function isIPv6(value: string): boolean {
  if (value.includes('/')) return false;
  const [address, separator, scope] = partition(value, '%');
  if (separator && (!scope || scope.includes('%'))) return false;
  if (!address) return false;
  const parts = address.split(':');
  if (parts.length < 3) return false;
  if (parts.at(-1)!.includes('.')) {
    const tail = parts.pop()!;
    if (!isIPv4(tail)) return false;
    parts.push('0', '0');
  }
  if (parts.length > 9) return false;
  let skipIndex = -1;
  for (let i = 1; i < parts.length - 1; i++) {
    if (!parts[i]) {
      if (skipIndex >= 0) return false;
      skipIndex = i;
    }
  }
  let hi: number;
  let lo: number;
  if (skipIndex >= 0) {
    hi = skipIndex;
    lo = parts.length - skipIndex - 1;
    if (!parts[0]) {
      hi--;
      if (hi) return false;
    }
    if (!parts.at(-1)) {
      lo--;
      if (lo) return false;
    }
    if (8 - (hi + lo) < 1) return false;
  } else {
    if (parts.length !== 8 || !parts[0] || !parts.at(-1)) return false;
    hi = parts.length;
    lo = 0;
  }
  const hextets = [...parts.slice(0, hi), ...(lo > 0 ? parts.slice(-lo) : [])];
  return hextets.every((hextet) => hextet.length > 0 && hextet.length <= 4 && HEX_DIGITS.test(hextet));
}

function partition(value: string, separator: string): [string, string, string] {
  const index = value.indexOf(separator);
  return index < 0 ? [value, '', ''] : [value.slice(0, index), separator, value.slice(index + separator.length)];
}

function checkBracketedHost(hostname: string): void {
  if (hostname.startsWith('v')) {
    if (!/^v[a-fA-F0-9]+\.[^\n]+$/.test(hostname)) throw new Error('IPvFuture address is invalid');
  } else if (!isIPv6(hostname)) {
    throw new Error('Invalid bracketed host');
  }
}

function checkBracketedNetloc(netloc: string): void {
  const hostAndPort = netloc.slice(netloc.lastIndexOf('@') + 1);
  const [before, hasOpen, bracketed] = partition(hostAndPort, '[');
  let hostname: string;
  if (hasOpen) {
    if (before) throw new Error('Invalid IPv6 URL');
    const [name, , port] = partition(bracketed, ']');
    if (port && !port.startsWith(':')) throw new Error('Invalid IPv6 URL');
    hostname = name;
  } else {
    hostname = partition(hostAndPort, ':')[0];
  }
  checkBracketedHost(hostname);
}

/** Rejects a network location that changes meaning under compatibility normalization. */
function checkNetloc(netloc: string): void {
  if (!netloc || isAscii(netloc)) return;
  const stripped = netloc.replaceAll('@', '').replaceAll(':', '').replaceAll('#', '').replaceAll('?', '');
  const normalized = stripped.normalize('NFKC');
  if (stripped === normalized) return;
  if ([...'/?#@:'].some((c) => normalized.includes(c))) {
    throw new Error(`netloc '${netloc}' contains invalid characters under NFKC normalization`);
  }
}

function hostnameOf(netloc: string): null | string {
  const hostInfo = netloc.slice(netloc.lastIndexOf('@') + 1);
  const [, hasOpen, bracketed] = partition(hostInfo, '[');
  const hostname = hasOpen ? partition(bracketed, ']')[0] : partition(hostInfo, ':')[0];
  if (!hostname) return null;
  // A scoped IPv6 address keeps the case of its zone ID.
  const [address, percent, zone] = partition(hostname, '%');
  return address.toLowerCase() + percent + zone;
}

/** Splits a URL into its parts. Throws when a bracketed host or network location is malformed. */
export function urlSplit(input: string): SplitUrl {
  // Only leading control characters and spaces are removed; tabs and line breaks are removed everywhere.
  let url = input.replace(/^[\x00-\x1f ]+/, '').replaceAll(/[\t\r\n]/g, '');
  let scheme = '';
  let netloc = '';
  let query = '';
  let fragment = '';
  const colon = url.indexOf(':');
  if (colon > 0 && /^[A-Za-z]/.test(url) && SCHEME_CHARS.test(url.slice(0, colon))) {
    scheme = url.slice(0, colon).toLowerCase();
    url = url.slice(colon + 1);
  }
  if (url.startsWith('//')) {
    let end = url.length;
    for (const delimiter of '/?#') {
      const index = url.indexOf(delimiter, 2);
      if (index >= 0) end = Math.min(end, index);
    }
    netloc = url.slice(2, end);
    url = url.slice(end);
    if ((netloc.includes('[') && !netloc.includes(']')) || (netloc.includes(']') && !netloc.includes('['))) {
      throw new Error('Invalid IPv6 URL');
    }
    if (netloc.includes('[') && netloc.includes(']')) checkBracketedNetloc(netloc);
  }
  if (url.includes('#')) [url, , fragment] = partition(url, '#');
  if (url.includes('?')) [url, , query] = partition(url, '?');
  checkNetloc(netloc);
  return {scheme, netloc, path: url, query, fragment, hostname: hostnameOf(netloc)};
}
