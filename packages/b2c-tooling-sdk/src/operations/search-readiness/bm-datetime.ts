/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Bounded native XML date/time parsing without a Commerce Cloud runtime.
 *
 * @internal
 */
import {strip} from './compat.js';

/**
 * A point in time with microsecond precision. `aware` values carry a UTC
 * offset (`micros` is then UTC); other values are local wall-clock times,
 * which cannot be ordered against aware values.
 */
export interface BmInstant {
  aware: boolean;
  micros: bigint;
}

export interface ParsedDateTime {
  value: BmInstant | null;
  malformed: boolean;
  unsupported: string;
}

const DATE_TIME =
  /^(?<year>-?\d{4,})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?<fraction>\.\d+)?(?<zone>Z|[+-]\d{2}:\d{2})?$/;

export const UNSUPPORTED_DATE_RANGE = 'Dates outside the supported year or microsecond range need review.';

const MICROS_PER_DAY = 86_400_000_000n;

function isLeap(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/** Days from 0001-01-01 to the given proleptic Gregorian date. */
function ordinalDays(year: number, month: number, day: number): number {
  const y = year - 1;
  let days = y * 365 + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400);
  for (let m = 1; m < month; m++) days += daysInMonth(year, m);
  return days + day - 1;
}

/**
 * Validates calendar fields and returns microseconds since 0001-01-01T00:00,
 * or null when a field is out of range.
 */
export function civilMicros(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  micro: number,
): bigint | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return (
    BigInt(ordinalDays(year, month, day)) * MICROS_PER_DAY +
    BigInt(((hour * 60 + minute) * 60 + second) * 1_000_000 + micro)
  );
}

/** The last representable wall-clock time (9999-12-31T23:59:59.999999), in the same units. */
export const MAX_CIVIL_MICROS = civilMicros(9999, 12, 31, 23, 59, 59, 999_999)!;

/** An aware instant for a JavaScript Date. */
export function instantFromDate(date: Date): BmInstant {
  const micros = civilMicros(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds() * 1000,
  );
  if (micros === null) throw new RangeError('Date is outside the supported range');
  return {aware: true, micros};
}

/**
 * Parses an ISO date/time after the range checks: an optional 1–6 digit
 * fraction and an optional Z or ±hh:mm offset. Out-of-range calendar fields
 * are malformed (null).
 */
export function isoInstant(text: string): BmInstant | null {
  const match = text.match(DATE_TIME);
  if (!match?.groups) return null;
  const g = match.groups;
  // A year padded with zeros ("002026") passes the range checks but is not a valid ISO year.
  if (g.year.length !== 4) return null;
  const fraction = g.fraction ? g.fraction.slice(1) : '';
  if (fraction.length > 6) return null;
  const micro = fraction ? Number(fraction.padEnd(6, '0')) : 0;
  const local = civilMicros(
    Number(g.year),
    Number(g.month),
    Number(g.day),
    Number(g.hour),
    Number(g.minute),
    Number(g.second),
    micro,
  );
  if (local === null) return null;
  if (!g.zone) return {aware: false, micros: local};
  if (g.zone === 'Z') return {aware: true, micros: local};
  const sign = g.zone[0] === '-' ? -1n : 1n;
  const hours = Number(g.zone.slice(1, 3));
  const minutes = Number(g.zone.slice(4, 6));
  if (hours > 23 || minutes > 59) return null;
  const offset = BigInt((hours * 60 + minutes) * 60) * 1_000_000n * sign;
  return {aware: true, micros: local - offset};
}

/** Adds whole days; returns null when the wall-clock date would pass 9999-12-31. */
export function addDays(instant: BmInstant, days: number, offsetMicros = 0n): BmInstant | null {
  const micros = instant.micros + BigInt(days) * MICROS_PER_DAY;
  return micros + offsetMicros > MAX_CIVIL_MICROS ? null : {aware: instant.aware, micros};
}

function zoneOffsetMicros(zone: string): bigint {
  if (!zone || zone === 'Z') return 0n;
  const sign = zone[0] === '-' ? -1n : 1n;
  return BigInt((Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6))) * 60) * 1_000_000n * sign;
}

/**
 * Parses a native date/time. Empty input is neither malformed nor a value.
 * Years before 1 or after 9999, and fractions finer than microseconds, are
 * unsupported rather than malformed. Hour 24 is midnight at the end of the day.
 */
export function parseDateTime(value: unknown): ParsedDateTime {
  if (!value) return {value: null, malformed: false, unsupported: ''};
  if (typeof value !== 'string') return {value: null, malformed: true, unsupported: ''};
  let text = strip(value);
  const match = text.match(DATE_TIME);
  if (!match?.groups) return {value: null, malformed: true, unsupported: ''};
  const g = match.groups;
  const rawYear = g.year;
  const yearDigits = rawYear.replace(/^-+/, '').replace(/^0+/, '') || '0';
  const fraction = g.fraction ?? '';
  if (rawYear.startsWith('-') || yearDigits.length > 4 || yearDigits === '0' || fraction.length > 7) {
    return {value: null, malformed: false, unsupported: UNSUPPORTED_DATE_RANGE};
  }
  const zone = g.zone ?? '';
  if (zone && zone !== 'Z') {
    const compact = zone.slice(1).replace(':', '');
    const hours = Number(compact.slice(0, 2));
    const minutes = Number(compact.slice(2));
    if (hours > 14 || minutes > 59 || (hours === 14 && minutes)) {
      return {value: null, malformed: true, unsupported: ''};
    }
  }
  const midnight = Number(g.hour) === 24;
  if (midnight) {
    if (Number(g.minute) || Number(g.second) || (fraction && Number(fraction.slice(1)))) {
      return {value: null, malformed: true, unsupported: ''};
    }
    text = text.replace('T24:', 'T00:');
  }
  let parsed = isoInstant(text);
  if (parsed && midnight) parsed = addDays(parsed, 1, zoneOffsetMicros(zone));
  return parsed ? {value: parsed, malformed: false, unsupported: ''} : {value: null, malformed: true, unsupported: ''};
}

/** Orders two instants; throws when one carries an offset and the other does not. */
export function compareInstants(a: BmInstant, b: BmInstant): number {
  if (a.aware !== b.aware) throw new TypeError("can't compare offset-naive and offset-aware datetimes");
  return a.micros === b.micros ? 0 : a.micros < b.micros ? -1 : 1;
}
