/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Small text, ordering and number helpers shared by the readiness checks.
 *
 * Reports must be deterministic: the same exports always give the same
 * examples, counts and ordering. These helpers pin down the exact rules for
 * whitespace, string ordering, rounding and quoting that the checks rely on.
 *
 * @internal
 */

/** Whitespace characters, as a regular expression character class body. */
export const WS_CLASS =
  '\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';

const LEADING_WS = new RegExp(`^[${WS_CLASS}]+`, 'u');
const TRAILING_WS = new RegExp(`[${WS_CLASS}]+$`, 'u');
const WS_RUN = new RegExp(`[${WS_CLASS}]+`, 'u');
const ONLY_WS = new RegExp(`^[${WS_CLASS}]+$`, 'u');

/** Removes leading and trailing whitespace. */
export function strip(value: string): string {
  return value.replace(LEADING_WS, '').replace(TRAILING_WS, '');
}

/** Removes leading whitespace. */
export function lstrip(value: string): string {
  return value.replace(LEADING_WS, '');
}

/** Removes trailing whitespace. */
export function rstrip(value: string): string {
  return value.replace(TRAILING_WS, '');
}

/** True when the string is nonempty and every character is whitespace. */
export function isSpace(value: string): boolean {
  return ONLY_WS.test(value);
}

/** Splits on runs of whitespace, ignoring leading and trailing whitespace. */
export function splitWhitespace(value: string): string[] {
  const trimmed = strip(value);
  return trimmed ? trimmed.split(WS_RUN) : [];
}

/** Splits on the last `count` occurrences of `separator`, keeping the rest together. */
export function rsplit(value: string, separator: string, count: number): string[] {
  const parts: string[] = [];
  let rest = value;
  while (parts.length < count) {
    const index = rest.lastIndexOf(separator);
    if (index < 0) break;
    parts.unshift(rest.slice(index + separator.length));
    rest = rest.slice(0, index);
  }
  parts.unshift(rest);
  return parts;
}

/** Number of Unicode code points (not UTF-16 code units). */
export function codePointLength(value: string): number {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

/**
 * Lower-cases with full case folding for the common expansions (for example, "ß" to "ss").
 *
 * Upper-casing then lower-casing differs from folding in three places that are fixed here: lower-casing picks the
 * final sigma "ς" at the end of a word (folding always gives "σ"), "ẞ" lower-cases to "ß" (folding gives "ss"), and
 * the dotless "ı" upper-cases to "I" (folding keeps it). Unicode data differences for Cherokee and a few recent
 * scripts remain.
 */
export function casefold(value: string): string {
  return value
    .split('ı')
    .map((part) => part.toUpperCase().toLowerCase().replaceAll('ς', 'σ').replaceAll('ß', 'ss'))
    .join('ı');
}

/** Comparable values: strings, numbers, booleans, null, and arrays of those (compared element by element). */
export type Comparable = boolean | Comparable[] | null | number | readonly Comparable[] | string | undefined;

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  const left = a[Symbol.iterator]();
  const right = b[Symbol.iterator]();
  for (;;) {
    const x = left.next();
    const y = right.next();
    if (x.done) return y.done ? 0 : -1;
    if (y.done) return 1;
    const cx = x.value.codePointAt(0)!;
    const cy = y.value.codePointAt(0)!;
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
}

/**
 * Total order used for every sort: strings by code point, numbers numerically,
 * arrays element by element and then by length. `null` and `undefined` sort first.
 */
export function compare(a: Comparable, b: Comparable): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i++) {
      const result = compare(a[i], b[i]);
      if (result !== 0) return result;
    }
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'string') return compareStrings(a, b);
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return compare(typeof a === 'boolean' ? Number(a) : a, typeof b === 'boolean' ? Number(b) : b);
  }
  throw new TypeError(`Cannot compare ${typeof a} with ${typeof b}`);
}

/** Returns a new, stably sorted array. */
export function sorted<T>(items: Iterable<T>, key?: (item: T) => Comparable, reverse = false): T[] {
  const list = [...items];
  const sign = reverse ? -1 : 1;
  if (key) {
    const keyed = list.map((item, index) => ({index, item, key: key(item)}));
    keyed.sort((x, y) => sign * compare(x.key, y.key) || x.index - y.index);
    return keyed.map((entry) => entry.item);
  }
  return list
    .map((item, index) => ({index, item}))
    .sort((x, y) => sign * compare(x.item as Comparable, y.item as Comparable) || x.index - y.index)
    .map((entry) => entry.item);
}

/** Sorted string values. */
export function sortedStrings(items: Iterable<string>): string[] {
  return sorted(items);
}

/** Removes duplicates, keeping the first occurrence's position. */
export function unique<T>(items: Iterable<T>, key: (item: T) => unknown = (item) => item): T[] {
  const seen = new Set<unknown>();
  const result: T[] = [];
  for (const item of items) {
    const identity = key(item);
    if (!seen.has(identity)) {
      seen.add(identity);
      result.push(item);
    }
  }
  return result;
}

/** A stable string identity for a tuple of strings and numbers, for use as a Map or Set key. */
export function tupleKey(values: readonly unknown[]): string {
  return JSON.stringify(values);
}

/** JSON with object keys sorted at every level; used to compare structured values. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForJson(value));
}

function normalizeForJson(value: unknown): unknown {
  if (value instanceof Map) {
    return normalizeForJson(Object.fromEntries(value));
  }
  if (value instanceof Set) {
    return [...value].map((item) => normalizeForJson(item));
  }
  if (Array.isArray(value)) return value.map((item) => normalizeForJson(item));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => compareStrings(a, b));
    const result: Record<string, unknown> = {};
    for (const [key, item] of entries) result[key] = normalizeForJson(item);
    return result;
  }
  return value;
}

/**
 * Structural equality: arrays by order, objects and Maps by keys regardless of
 * order, Sets by membership.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
    const keys = new Set([...b].map((item) => stableStringify(item)));
    return [...a].every((item) => keys.has(stableStringify(item)));
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    for (const [key, item] of a) {
      if (!b.has(key) || !deepEqual(item, b.get(key))) return false;
    }
    return true;
  }
  const left = Object.entries(a as Record<string, unknown>).filter(([, item]) => item !== undefined);
  const right = b as Record<string, unknown>;
  if (left.length !== Object.values(right).filter((item) => item !== undefined).length) return false;
  return left.every(([key, item]) => key in right && deepEqual(item, right[key]));
}

/** True when two string collections hold the same distinct values. */
export function sameMembers(a: Iterable<string>, b: Iterable<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const item of left) if (!right.has(item)) return false;
  return true;
}

/**
 * Rounds half to even at `digits` decimal places, using the exact binary value
 * of `value` (so 0.125 rounds to 0.12 and 0.375 to 0.38).
 */
export function roundHalfEven(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value;
  const negative = value < 0;
  const exact = Math.abs(value).toFixed(100);
  const point = exact.indexOf('.');
  const whole = exact.slice(0, point);
  const fraction = exact.slice(point + 1);
  const kept = whole + fraction.slice(0, digits);
  const next = fraction.slice(digits);
  let increment = false;
  if (next[0] > '5') increment = true;
  else if (next[0] === '5') {
    increment = /[1-9]/.test(next.slice(1)) || Number(kept.at(-1) ?? '0') % 2 === 1;
  }
  let scaled = BigInt(kept);
  if (increment) scaled += 1n;
  const text = scaled.toString().padStart(digits + 1, '0');
  const result = Number(digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);
  return negative ? -result : result;
}

const REPR_ESCAPES: Record<string, string> = {'\t': '\\t', '\n': '\\n', '\r': '\\r', '\\': '\\\\'};
const NON_PRINTABLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;

function reprString(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let result = quote;
  for (const ch of value) {
    if (ch === quote) result += `\\${ch}`;
    else if (REPR_ESCAPES[ch]) result += REPR_ESCAPES[ch];
    else if (ch !== ' ' && NON_PRINTABLE.test(ch)) {
      const code = ch.codePointAt(0)!;
      if (code < 0x100) result += `\\x${code.toString(16).padStart(2, '0')}`;
      else if (code < 0x10000) result += `\\u${code.toString(16).padStart(4, '0')}`;
      else result += `\\U${code.toString(16).padStart(8, '0')}`;
    } else result += ch;
  }
  return result + quote;
}

/**
 * Quotes a value for a message, the same way every check quotes IDs: strings in
 * single quotes (double quotes when the value contains only single quotes),
 * with control characters escaped. Arrays print as parenthesized tuples.
 */
export function repr(value: unknown): string {
  if (typeof value === 'string') return reprString(value);
  if (Array.isArray(value)) {
    const items = value.map((item) => repr(item));
    return `(${items.join(', ')}${items.length === 1 ? ',' : ''})`;
  }
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

/** Text for a value that a check flags: strings as they are, tuples as `repr`. */
export function displayValue(value: unknown): string {
  return typeof value === 'string' ? value : repr(value);
}

/** Returns the Map value for `key`, creating it with `create` when absent. */
export function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}
