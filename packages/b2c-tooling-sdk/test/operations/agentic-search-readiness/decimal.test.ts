/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {parseDecimal} from '../../../src/operations/agentic-search-readiness/decimal.js';

describe('operations/agentic-search-readiness/decimal', () => {
  it('parses plain ASCII decimals as JavaScript numbers', () => {
    const cases: Array<[string, number]> = [
      ['0', 0],
      ['-0', -0],
      ['+0', 0],
      ['0.00', 0],
      ['01', 1],
      ['1.0', 1],
      ['+1.50', 1.5],
      ['.5', 0.5],
      ['5.', 5],
      ['-.5', -0.5],
      [' 12.50\t', 12.5],
    ];
    for (const [text, expected] of cases) {
      expect(Object.is(parseDecimal(text), expected), JSON.stringify(text)).to.equal(true);
    }
  });

  it('rejects exponent notation and non-decimal input', () => {
    for (const text of [
      '',
      ' ',
      '1e3',
      '1E0',
      '1e-3',
      '1e',
      '--1',
      '1.2.3',
      '0x10',
      '12oops',
      'Infinity',
      '-Infinity',
      'NaN',
      '1,5',
      '1 0',
      '1_0',
      '1.5_5',
      '\u0661\u0662',
      '\uff11\uff12',
      '1\u200b',
    ]) {
      expect(parseDecimal(text), JSON.stringify(text)).to.equal(null);
    }
  });

  it('rejects overflow and uses normal JavaScript precision', () => {
    expect(parseDecimal('9'.repeat(400))).to.equal(null);
    expect(parseDecimal('9007199254740993')).to.equal(9007199254740992);
    expect(parseDecimal('1.0000000000000001')).to.equal(1);
  });
});
