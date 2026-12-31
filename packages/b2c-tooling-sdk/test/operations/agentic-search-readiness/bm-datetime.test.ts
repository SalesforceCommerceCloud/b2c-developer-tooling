/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  MAX_CIVIL_MICROS,
  UNSUPPORTED_DATE_RANGE,
  addDays,
  civilMicros,
  compareInstants,
  instantFromDate,
  isoInstant,
  parseDateTime,
} from '../../../src/operations/agentic-search-readiness/bm-datetime.js';

/** Microseconds from 0001-01-01T00:00:00 to 1970-01-01T00:00:00. */
const EPOCH_OFFSET = 62_135_596_800_000_000n;

/** The microsecond count for "YYYY-MM-DDThh:mm:ss.uuuuuuZ", computed by Date so that it is independent of the code under test. */
function utcMicros(text: string): bigint {
  const match = text.match(/^(\d+)-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/)!;
  const [year, month, day, hour, minute, second, micro] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return BigInt(date.getTime()) * 1000n + BigInt(micro) + EPOCH_OFFSET;
}

type Expected = 'aware' | 'empty' | 'malformed' | 'naive' | 'unsupported';

// Each row is the input, the outcome and the UTC instant (an offset-less input is read as if it were UTC), taken
// from the Python parse_datetime on Python 3.14.
const CASES: Array<[unknown, Expected, string]> = [
  ['', 'empty', ''],
  [null, 'empty', ''],
  [5, 'malformed', ''],
  ['2026-01-01T00:00:00Z', 'aware', '2026-01-01T00:00:00.000000Z'],
  ['2026-01-01T00:00:00', 'naive', '2026-01-01T00:00:00.000000Z'],
  ['2026-01-01T00:00:00+02:00', 'aware', '2025-12-31T22:00:00.000000Z'],
  ['2026-01-01T00:00:00-05:30', 'aware', '2026-01-01T05:30:00.000000Z'],
  ['  2026-01-01T00:00:00Z  ', 'aware', '2026-01-01T00:00:00.000000Z'],
  ['2026-01-01T00:00:00.5Z', 'aware', '2026-01-01T00:00:00.500000Z'],
  ['2026-01-01T00:00:00.123456Z', 'aware', '2026-01-01T00:00:00.123456Z'],
  ['2026-01-01T00:00:00.1234567Z', 'unsupported', ''],
  ['2026-01-01T00:00:00.12345678Z', 'unsupported', ''],
  ['2026-01-01T24:00:00Z', 'aware', '2026-01-02T00:00:00.000000Z'],
  ['2026-01-01T24:00:00.000Z', 'aware', '2026-01-02T00:00:00.000000Z'],
  ['2026-01-01T24:00:01Z', 'malformed', ''],
  ['2026-01-01T24:01:00Z', 'malformed', ''],
  ['2026-01-01T24:00:00.1Z', 'malformed', ''],
  ['2026-12-31T24:00:00Z', 'aware', '2027-01-01T00:00:00.000000Z'],
  ['9999-12-31T24:00:00Z', 'malformed', ''],
  ['9999-12-31T23:59:59.999999Z', 'aware', '9999-12-31T23:59:59.999999Z'],
  ['2026-01-01T24:00:00+05:00', 'aware', '2026-01-01T19:00:00.000000Z'],
  ['2026-02-29T00:00:00Z', 'malformed', ''],
  ['2028-02-29T00:00:00Z', 'aware', '2028-02-29T00:00:00.000000Z'],
  ['2026-13-01T00:00:00Z', 'malformed', ''],
  ['2026-00-10T00:00:00Z', 'malformed', ''],
  ['2026-01-32T00:00:00Z', 'malformed', ''],
  ['2026-01-01T25:00:00Z', 'malformed', ''],
  ['2026-01-01T23:60:00Z', 'malformed', ''],
  ['2026-01-01T23:59:60Z', 'malformed', ''],
  ['2026-01-01T00:00:00+14:00', 'aware', '2025-12-31T10:00:00.000000Z'],
  ['2026-01-01T00:00:00+14:01', 'malformed', ''],
  ['2026-01-01T00:00:00+15:00', 'malformed', ''],
  ['2026-01-01T00:00:00+23:59', 'malformed', ''],
  ['2026-01-01T00:00:00+24:00', 'malformed', ''],
  ['2026-01-01T00:00:00+02:60', 'malformed', ''],
  ['2026-01-01T00:00:00-14:00', 'aware', '2026-01-01T14:00:00.000000Z'],
  ['0000-01-01T00:00:00Z', 'unsupported', ''],
  ['0001-01-01T00:00:00Z', 'aware', '0001-01-01T00:00:00.000000Z'],
  ['-0001-01-01T00:00:00Z', 'unsupported', ''],
  ['10000-01-01T00:00:00Z', 'unsupported', ''],
  ['00012026-01-01T00:00:00Z', 'unsupported', ''],
  ['002026-01-01T00:00:00Z', 'malformed', ''],
  ['12345-01-01T00:00:00Z', 'unsupported', ''],
  ['2026-01-01', 'malformed', ''],
  ['2026-01-01 00:00:00', 'malformed', ''],
  ['2026-01-01T00:00Z', 'malformed', ''],
  ['2026-01-01T00:00:00z', 'malformed', ''],
  ['2026-1-1T00:00:00Z', 'malformed', ''],
  ['2026-01-01T00:00:00+0200', 'malformed', ''],
  ['2026-01-01T00:00:00.Z', 'malformed', ''],
  ['garbage', 'malformed', ''],
  ['2026-01-01T00:00:00Zjunk', 'malformed', ''],
  ['2026-01-01T00:00:00Z\n', 'aware', '2026-01-01T00:00:00.000000Z'],
  ['٢٠٢٦-01-01T00:00:00Z', 'malformed', ''],
  ['2026-01-01T00:00:00,5Z', 'malformed', ''],
  ['0001-01-01T00:00:00+01:00', 'aware', '0000-12-31T23:00:00.000000Z'],
  ['9999-12-31T23:59:59-01:00', 'aware', '10000-01-01T00:59:59.000000Z'],
  ['9999-12-31T23:59:59+01:00', 'aware', '9999-12-31T22:59:59.000000Z'],
  ['0001-01-01T00:00:00-01:00', 'aware', '0001-01-01T01:00:00.000000Z'],
  ['9999-12-31T24:00:00-01:00', 'malformed', ''],
];

describe('operations/agentic-search-readiness/bm-datetime', () => {
  describe('parseDateTime', () => {
    it('matches the Python results for every sample input', () => {
      for (const [input, expected, utc] of CASES) {
        const result = parseDateTime(input);
        const label = JSON.stringify(input);
        if (expected === 'aware' || expected === 'naive') {
          expect(result.malformed, label).to.equal(false);
          expect(result.unsupported, label).to.equal('');
          expect(result.value, label).to.deep.equal({aware: expected === 'aware', micros: utcMicros(utc)});
        } else {
          expect(result.value, label).to.equal(null);
          expect(result.malformed, label).to.equal(expected === 'malformed');
          expect(result.unsupported, label).to.equal(expected === 'unsupported' ? UNSUPPORTED_DATE_RANGE : '');
        }
      }
    });

    it('treats empty input as neither a value nor malformed', () => {
      for (const input of ['', null, undefined]) {
        expect(parseDateTime(input)).to.deep.equal({value: null, malformed: false, unsupported: ''});
      }
    });

    it('treats a non-string value as malformed', () => {
      for (const input of [5, true, ['2026-01-01T00:00:00Z']]) {
        expect(parseDateTime(input)).to.deep.equal({value: null, malformed: true, unsupported: ''});
      }
    });

    it('treats a whitespace-only string as malformed', () => {
      expect(parseDateTime('   ').malformed).to.equal(true);
    });

    it('reads hour 24 as midnight at the end of the day, in the stated offset', () => {
      const plain = parseDateTime('2026-01-01T24:00:00Z').value!;
      expect(plain.micros).to.equal(utcMicros('2026-01-02T00:00:00.000000Z'));
      const offset = parseDateTime('2026-01-01T24:00:00+05:00').value!;
      expect(offset.micros).to.equal(utcMicros('2026-01-01T19:00:00.000000Z'));
    });

    it('rejects hour 24 with any later time part and at the last supported day', () => {
      for (const text of [
        '2026-01-01T24:00:01Z',
        '2026-01-01T24:01:00Z',
        '2026-01-01T24:00:00.1Z',
        '9999-12-31T24:00:00Z',
      ]) {
        expect(parseDateTime(text).malformed, text).to.equal(true);
      }
    });

    it('accepts offsets up to +14:00 and rejects larger ones', () => {
      expect(parseDateTime('2026-01-01T00:00:00+14:00').malformed).to.equal(false);
      expect(parseDateTime('2026-01-01T00:00:00-14:00').malformed).to.equal(false);
      for (const zone of ['+14:01', '+15:00', '+23:59', '+24:00', '+02:60']) {
        expect(parseDateTime(`2026-01-01T00:00:00${zone}`).malformed, zone).to.equal(true);
      }
    });

    it('reports years outside 1 to 9999 and fractions beyond microseconds as unsupported', () => {
      for (const text of [
        '0000-01-01T00:00:00Z',
        '-0001-01-01T00:00:00Z',
        '10000-01-01T00:00:00Z',
        '2026-01-01T00:00:00.1234567Z',
      ]) {
        const result = parseDateTime(text);
        expect(result.unsupported, text).to.equal(UNSUPPORTED_DATE_RANGE);
        expect(result.malformed, text).to.equal(false);
        expect(result.value, text).to.equal(null);
      }
    });

    it('rejects a zero-padded year that is not four digits', () => {
      expect(parseDateTime('002026-01-01T00:00:00Z')).to.deep.equal({value: null, malformed: true, unsupported: ''});
    });

    it('accepts a leap day only in a leap year', () => {
      expect(parseDateTime('2028-02-29T00:00:00Z').malformed).to.equal(false);
      expect(parseDateTime('2026-02-29T00:00:00Z').malformed).to.equal(true);
      expect(parseDateTime('2100-02-29T00:00:00Z').malformed).to.equal(true);
      expect(parseDateTime('2000-02-29T00:00:00Z').malformed).to.equal(false);
    });

    it('pads fractions to microseconds', () => {
      const half = parseDateTime('2026-01-01T00:00:00.5Z').value!;
      const whole = parseDateTime('2026-01-01T00:00:00Z').value!;
      expect(half.micros - whole.micros).to.equal(500_000n);
      const micro = parseDateTime('2026-01-01T00:00:00.000001Z').value!;
      expect(micro.micros - whole.micros).to.equal(1n);
    });
  });

  describe('comparison', () => {
    it('orders aware instants by their UTC time', () => {
      const earlier = parseDateTime('2026-01-01T00:00:00+02:00').value!;
      const later = parseDateTime('2026-01-01T00:00:00Z').value!;
      expect(compareInstants(earlier, later)).to.equal(-1);
      expect(compareInstants(later, earlier)).to.equal(1);
      expect(compareInstants(later, parseDateTime('2026-01-01T02:00:00+02:00').value!)).to.equal(0);
      expect(compareInstants(later, parseDateTime('2026-01-01T01:00:00+01:00').value!)).to.equal(0);
    });

    it('orders naive instants by wall-clock time', () => {
      const a = parseDateTime('2026-01-01T00:00:00').value!;
      const b = parseDateTime('2026-01-01T00:00:01').value!;
      expect(compareInstants(a, b)).to.equal(-1);
      expect(compareInstants(a, a)).to.equal(0);
    });

    it('refuses to compare an offset-aware and an offset-naive instant', () => {
      const aware = parseDateTime('2026-01-01T00:00:00Z').value!;
      const naive = parseDateTime('2026-01-01T00:00:00').value!;
      expect(() => compareInstants(aware, naive)).to.throw(
        TypeError,
        "can't compare offset-naive and offset-aware datetimes",
      );
      expect(() => compareInstants(naive, aware)).to.throw(TypeError);
    });
  });

  describe('helpers', () => {
    it('instantFromDate gives an aware instant in UTC with millisecond precision', () => {
      const instant = instantFromDate(new Date(Date.UTC(2026, 10, 17, 1, 2, 3, 456)));
      expect(instant).to.deep.equal({aware: true, micros: utcMicros('2026-11-17T01:02:03.456000Z')});
      expect(instantFromDate(new Date('2026-11-17T00:00:00Z'))).to.deep.equal(
        parseDateTime('2026-11-17T00:00:00Z').value,
      );
    });

    it('instantFromDate rejects a date outside years 1 to 9999', () => {
      const early = new Date(0);
      early.setUTCFullYear(0);
      expect(() => instantFromDate(early)).to.throw(RangeError);
    });

    it('civilMicros validates calendar fields', () => {
      expect(civilMicros(1, 1, 1, 0, 0, 0, 0)).to.equal(0n);
      expect(civilMicros(1970, 1, 1, 0, 0, 0, 0)).to.equal(EPOCH_OFFSET);
      expect(civilMicros(2026, 2, 29, 0, 0, 0, 0)).to.equal(null);
      expect(civilMicros(2026, 13, 1, 0, 0, 0, 0)).to.equal(null);
      expect(civilMicros(2026, 1, 1, 24, 0, 0, 0)).to.equal(null);
      expect(civilMicros(2026, 1, 1, 0, 60, 0, 0)).to.equal(null);
      expect(civilMicros(2026, 1, 1, 0, 0, 60, 0)).to.equal(null);
      expect(civilMicros(0, 1, 1, 0, 0, 0, 0)).to.equal(null);
      expect(civilMicros(10_000, 1, 1, 0, 0, 0, 0)).to.equal(null);
      expect(civilMicros(9999, 12, 31, 23, 59, 59, 999_999)).to.equal(MAX_CIVIL_MICROS);
    });

    it('isoInstant parses only complete timestamps', () => {
      expect(isoInstant('2026-01-01T00:00:00Z')).to.deep.equal({
        aware: true,
        micros: utcMicros('2026-01-01T00:00:00.000000Z'),
      });
      expect(isoInstant('2026-01-01T00:00:00')).to.deep.equal({
        aware: false,
        micros: utcMicros('2026-01-01T00:00:00.000000Z'),
      });
      expect(isoInstant('2026-01-01')).to.equal(null);
      expect(isoInstant('2026-02-30T00:00:00Z')).to.equal(null);
      expect(isoInstant('2026-01-01T00:00:00.1234567Z')).to.equal(null);
      expect(isoInstant('2026-01-01T00:00:00+24:00')).to.equal(null);
    });

    it('addDays adds whole days and stops at the last supported day', () => {
      const start = parseDateTime('2026-01-31T12:00:00Z').value!;
      expect(addDays(start, 1)).to.deep.equal({aware: true, micros: utcMicros('2026-02-01T12:00:00.000000Z')});
      expect(addDays(start, -31)).to.deep.equal({aware: true, micros: utcMicros('2025-12-31T12:00:00.000000Z')});
      const last = parseDateTime('9999-12-31T00:00:00Z').value!;
      expect(addDays(last, 0)).to.deep.equal(last);
      expect(addDays(last, 1)).to.equal(null);
    });
  });
});
