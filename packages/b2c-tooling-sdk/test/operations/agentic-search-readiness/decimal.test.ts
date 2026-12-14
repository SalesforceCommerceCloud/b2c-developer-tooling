/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  compareDecimal,
  decimalKey,
  isNegative,
  isZero,
  parseDecimal,
  type Decimal,
} from '../../../src/operations/agentic-search-readiness/decimal.js';

function dec(text: string): Decimal {
  const value = parseDecimal(text);
  if (!value) throw new Error(`Not a decimal: ${text}`);
  return value;
}

describe('operations/agentic-search-readiness/decimal', () => {
  describe('parseDecimal', () => {
    // Expected coefficient and exponent are Python's Decimal(text).as_tuple() (sign applied to the digits).
    it('keeps the digits and scale of the text', () => {
      const cases: Array<[string, bigint, number]> = [
        ['0', 0n, 0],
        ['-0', 0n, 0],
        ['+0', 0n, 0],
        ['0.00', 0n, -2],
        ['1', 1n, 0],
        ['1.0', 10n, -1],
        ['1e0', 1n, 0],
        ['+1E0', 1n, 0],
        ['1.50', 150n, -2],
        ['15e-1', 15n, -1],
        ['.5', 5n, -1],
        ['5.', 5n, 0],
        ['-.5', -5n, -1],
        ['1e5', 1n, 5],
        ['1E+5', 1n, 5],
        ['100000', 100_000n, 0],
        ['12.50', 1250n, -2],
        ['1e-3', 1n, -3],
        ['123456789012345678901234567890.123456789', 123_456_789_012_345_678_901_234_567_890_123_456_789n, -9],
        ['1e999999', 1n, 999_999],
        ['1e-999999', 1n, -999_999],
        ['-9', -9n, 0],
      ];
      for (const [text, coefficient, exponent] of cases) {
        expect(parseDecimal(text), text).to.deep.equal({coefficient, exponent});
      }
    });

    it('rejects text that is not a finite decimal literal', () => {
      for (const text of [
        '',
        ' ',
        '1e',
        'e1',
        '--1',
        '+-1',
        '1.2.3',
        '0x10',
        'abc',
        'Infinity',
        '-inf',
        'NaN',
        'sNaN',
        '1,5',
        '1e1.5',
        '1 0',
        '+ 1',
        '1E 5',
        '1\u200b',
        '\uff0b1',
        '1\uff0e5',
        '1\uff455',
        '1\u00b2',
      ]) {
        expect(parseDecimal(text), JSON.stringify(text)).to.equal(null);
      }
    });

    // Python's Decimal ignores surrounding whitespace and underscores and reads digits of any script.
    it('accepts the extras Python Decimal accepts', () => {
      const cases: Array<[string, bigint, number]> = [
        [' 1', 1n, 0],
        ['1 ', 1n, 0],
        ['\t1\n', 1n, 0],
        ['\u00a01', 1n, 0],
        ['\u30001', 1n, 0],
        ['\u20071', 1n, 0],
        ['\u00851', 1n, 0],
        ['\u001c1', 1n, 0],
        ['1_0', 10n, 0],
        ['1__0', 10n, 0],
        ['1.5_5', 155n, -2],
        ['1e1_0', 1n, 10],
        ['\u0661\u0662\u0663', 123n, 0],
        ['\u0663.\u0665', 35n, -1],
        ['\u0663e\u0662', 3n, 2],
        ['\uff11\uff12', 12n, 0],
        ['1e5 ', 1n, 5],
      ];
      for (const [text, coefficient, exponent] of cases) {
        expect(parseDecimal(text), JSON.stringify(text)).to.deep.equal({coefficient, exponent});
      }
    });
  });

  describe('compareDecimal', () => {
    // Expected signs are Python's (a > b) - (a < b) for Decimal values.
    it('compares by value rather than by spelling', () => {
      const cases: Array<[string, string, number]> = [
        ['1', '1.0', 0],
        ['1', '2', -1],
        ['2', '1', 1],
        ['-1', '1', -1],
        ['1', '-1', 1],
        ['0', '-0', 0],
        ['0.00', '0', 0],
        ['-0.5', '-0.50', 0],
        ['1e3', '1000', 0],
        ['1e3', '999.9', 1],
        ['999.99', '1e3', -1],
        ['0.001', '0.0011', -1],
        ['-2', '-10', 1],
        ['-10', '-2', -1],
        ['123456789012345678901234567890.1', '123456789012345678901234567890.10', 0],
        ['1e-30', '0', 1],
        ['-1e-30', '0', -1],
        ['100', '1e2', 0],
        ['9.99', '10', -1],
      ];
      for (const [a, b, expected] of cases) {
        expect(compareDecimal(dec(a), dec(b)), `${a} vs ${b}`).to.equal(expected);
        expect(compareDecimal(dec(b), dec(a)), `${b} vs ${a}`).to.equal(-expected || 0);
      }
    });

    it('compares values with huge exponents without expanding them', () => {
      expect(compareDecimal(dec('1e999999'), dec('9e999998'))).to.equal(1);
      expect(compareDecimal(dec('1e999999'), dec('1e-999999'))).to.equal(1);
      expect(compareDecimal(dec('-1e999999'), dec('-1e-999999'))).to.equal(-1);
      expect(compareDecimal(dec('1e999999'), dec('10e999998'))).to.equal(0);
    });
  });

  describe('decimalKey', () => {
    it('is equal for numerically equal decimals', () => {
      for (const group of [
        ['1', '1.0', '+1e0', '1.000', '10e-1'],
        ['0', '-0', '0.00', '0e5'],
        ['100', '1e2', '1.0e2', '100.00'],
        ['-0.5', '-0.50', '-5e-1'],
      ]) {
        expect(new Set(group.map((text) => decimalKey(dec(text)))).size, group.join(' ')).to.equal(1);
      }
    });

    it('differs for different values', () => {
      expect(decimalKey(dec('1'))).to.not.equal(decimalKey(dec('10')));
      expect(decimalKey(dec('1'))).to.not.equal(decimalKey(dec('-1')));
      expect(decimalKey(dec('0.1'))).to.not.equal(decimalKey(dec('0.01')));
    });
  });

  describe('sign tests', () => {
    it('isZero is true for every spelling of zero', () => {
      for (const text of ['0', '-0', '+0', '0.00', '0e10', '0e-10']) expect(isZero(dec(text)), text).to.equal(true);
      for (const text of ['1', '-1', '0.001', '1e-30']) expect(isZero(dec(text)), text).to.equal(false);
    });

    it('isNegative is false for negative zero', () => {
      for (const text of ['-1', '-0.5', '-1e-30']) expect(isNegative(dec(text)), text).to.equal(true);
      for (const text of ['0', '-0', '-0.00', '1', '0.5']) expect(isNegative(dec(text)), text).to.equal(false);
    });
  });
});
