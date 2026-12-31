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
 * string ordering, rounding and quoting that the checks rely on.
 *
 * @internal
 */

/** Comparable values: strings, numbers, booleans, null, and arrays of those (compared element by element). */
export type Comparable = boolean | Comparable[] | null | number | readonly Comparable[] | string | undefined;

/** Compares strings lexicographically by Unicode code point. */
export function compareStrings(a: string, b: string): number {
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
  const sign = reverse ? -1 : 1;
  // Wrapping keeps native sort from moving undefined items past the comparator.
  const keyed = [...items].map((item) => ({item, key: key ? key(item) : (item as Comparable)}));
  keyed.sort((x, y) => sign * compare(x.key, y.key));
  return keyed.map((entry) => entry.item);
}

/** Removes duplicates, keeping the first occurrence's position. */
export function unique<T>(items: Iterable<T>, key: (item: T) => unknown): T[] {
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

const NON_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/gu;

function reprString(value: string): string {
  // JSON already escapes control characters; expose remaining invisible characters too.
  return value.replace(NON_PRINTABLE, (ch) =>
    ch === ' '
      ? ch
      : ch
          .split('')
          .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
          .join(''),
  );
}

/**
 * Formats a value as JSON for a message, with invisible characters escaped.
 * Values without a JSON representation fall back to their string form.
 */
export function repr(value: unknown): string {
  return reprString(JSON.stringify(value) ?? String(value));
}

/** Text for a value that a check flags: strings as they are, other values as `repr`. */
export function displayValue(value: unknown): string {
  return typeof value === 'string' ? value : repr(value);
}
