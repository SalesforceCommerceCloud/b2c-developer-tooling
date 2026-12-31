/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  casefold,
  compare,
  compareStrings,
  displayValue,
  repr,
  roundHalfEven,
  rsplit,
  sorted,
  stableStringify,
  unique,
} from '../../../src/operations/agentic-search-readiness/compat.js';
import {contentHasValue, descriptionContent} from '../../../src/operations/agentic-search-readiness/content-text.js';

// Custom compatibility helper expectations follow the equivalent Python 3.14 expressions.
describe('operations/agentic-search-readiness/compat', () => {
  describe('casefold', () => {
    it('matches str.casefold for the common expansions', () => {
      const cases: Array<[string, string]> = [
        ['ß', 'ss'],
        ['STRASSE', 'strasse'],
        ['\u0130', 'i\u0307'],
        ['\u01c5', '\u01c6'],
        ['\ufb01', 'fi'],
        ['\u1f88', '\u1f00\u03b9'],
        ['Ω', 'ω'],
        ['\u0149', '\u02bcn'],
        ['\u1e9e', 'ss'],
        ['\u0131', '\u0131'],
        ['Hello World', 'hello world'],
        ['', ''],
      ];
      for (const [value, expected] of cases) expect(casefold(value), value).to.equal(expected);
    });

    it('folds every sigma form to the same letter, wherever it stands', () => {
      // Lower-casing alone gives the final sigma at the end of a word.
      expect(casefold('Σς')).to.equal('σσ');
      expect(casefold('ΑΣ')).to.equal('ασ');
      expect(casefold('ας')).to.equal('ασ');
      expect(casefold('ΟΔΥΣΣΕΥΣ')).to.equal(casefold('οδυσσευς'));
      expect(casefold('ΑΣ Β')).to.equal('ασ β');
    });
  });

  describe('rsplit', () => {
    it('splits from the right, keeping the rest together', () => {
      expect(rsplit('a.b.c.d', '.', 1)).to.deep.equal(['a.b.c', 'd']);
      expect(rsplit('a.b.c.d', '.', 2)).to.deep.equal(['a.b', 'c', 'd']);
      expect(rsplit('abc', '.', 1)).to.deep.equal(['abc']);
      expect(rsplit('a..b', '.', 1)).to.deep.equal(['a.', 'b']);
      expect(rsplit('.a', '.', 5)).to.deep.equal(['', 'a']);
      expect(rsplit('a--b--c', '--', 1)).to.deep.equal(['a--b', 'c']);
      expect(rsplit('a.b', '.', 0)).to.deep.equal(['a.b']);
    });
  });

  describe('sorting', () => {
    it('sorted preserves nullish ties and passes undefined values through the comparator', () => {
      const values = [2, undefined, 1, null];
      expect(sorted(values)).to.deep.equal([undefined, null, 1, 2]);
      expect(sorted(values, undefined, true)).to.deep.equal([2, 1, undefined, null]);
    });

    it('compareStrings orders by code point, not by UTF-16 code unit or locale', () => {
      const values = ['b', 'a', 'B', '\u00e9', 'z', '\u{1f600}', '\uffff', 'A', '10', '9', ''];
      expect([...values].sort(compareStrings)).to.deep.equal([
        '',
        '10',
        '9',
        'A',
        'B',
        'a',
        'b',
        'z',
        '\u00e9',
        '\uffff',
        '\u{1f600}',
      ]);
      // The surrogate pair of an astral character sorts below U+FFFF as UTF-16, but above it as code points.
      const astralValues = ['\uffff', '\u{10000}', '\ud7ff'];
      expect([...astralValues].sort(compareStrings)).to.deep.equal(['\ud7ff', '\uffff', '\u{10000}']);
    });

    it('sorted orders tuples element by element and shorter prefixes first', () => {
      const tuples: Array<Array<number | string>> = [['b', 1], ['a', 2], ['a', 1], ['a'], ['b', 0], []];
      expect(sorted(tuples)).to.deep.equal([[], ['a'], ['a', 1], ['a', 2], ['b', 0], ['b', 1]]);
    });

    it('sorted uses a key function, reverse and a stable order for ties', () => {
      const rows = [
        {id: 'x', rank: 2},
        {id: 'y', rank: 1},
        {id: 'z', rank: 2},
        {id: 'w', rank: 1},
      ];
      expect(sorted(rows, (row) => row.rank).map((row) => row.id)).to.deep.equal(['y', 'w', 'x', 'z']);
      // Python's reverse=True keeps equal items in their original order.
      expect(sorted(rows, (row) => row.rank, true).map((row) => row.id)).to.deep.equal(['x', 'z', 'y', 'w']);
      expect(sorted(rows, (row) => [row.rank, row.id]).map((row) => row.id)).to.deep.equal(['w', 'y', 'x', 'z']);
    });

    it('sorted does not change its input and accepts any iterable', () => {
      const input = ['b', 'a'];
      expect(sorted(input)).to.deep.equal(['a', 'b']);
      expect(input).to.deep.equal(['b', 'a']);
      expect(sorted(new Set([3, 1, 2]))).to.deep.equal([1, 2, 3]);
      expect(
        sorted(
          new Map([
            ['b', 1],
            ['a', 2],
          ]).keys(),
        ),
      ).to.deep.equal(['a', 'b']);
    });

    it('sorted evaluates the key function once per item, including ties and reverse order', () => {
      const rows = [
        {id: 'x', rank: 2},
        {id: 'y', rank: 1},
        {id: 'z', rank: 2},
        {id: 'w', rank: 1},
      ];
      for (const reverse of [false, true]) {
        const calls: string[] = [];
        const result = sorted(
          rows,
          (row) => {
            calls.push(row.id);
            return row.rank;
          },
          reverse,
        );
        expect(result.map((row) => row.id)).to.deep.equal(reverse ? ['x', 'z', 'y', 'w'] : ['y', 'w', 'x', 'z']);
        expect(calls).to.deep.equal(['x', 'y', 'z', 'w']);
      }
    });

    it('compare orders numbers, booleans and null', () => {
      expect(compare(1, 2)).to.equal(-1);
      expect(compare(2, 1)).to.equal(1);
      expect(compare(2, 2)).to.equal(0);
      expect(compare(false, true)).to.equal(-1);
      expect(compare(true, 1)).to.equal(0);
      expect(compare(null, 'a')).to.equal(-1);
      expect(compare('a', null)).to.equal(1);
      expect(compare(null, undefined)).to.equal(0);
      expect(compare([1, 'a'], [1, 'b'])).to.equal(-1);
      expect(compare(['a'], ['a', 1])).to.equal(-1);
      expect(compare([], [])).to.equal(0);
    });

    it('compare refuses to order a string against a number', () => {
      // Python raises TypeError for "a" < 1.
      expect(() => compare('a', 1)).to.throw(TypeError);
    });
  });

  describe('roundHalfEven', () => {
    it('matches round() at each number of digits', () => {
      // [value, round(value, 0), round(value, 1), round(value, 2), round(value, 3)]
      const cases: Array<[number, number, number, number, number]> = [
        [0.5, 0, 0.5, 0.5, 0.5],
        [1.5, 2, 1.5, 1.5, 1.5],
        [2.5, 2, 2.5, 2.5, 2.5],
        [-1.5, -2, -1.5, -1.5, -1.5],
        [0.125, 0, 0.1, 0.12, 0.125],
        [0.375, 0, 0.4, 0.38, 0.375],
        [2.675, 3, 2.7, 2.67, 2.675],
        [1.005, 1, 1, 1, 1.005],
        [0.285, 0, 0.3, 0.28, 0.285],
        [1e-7, 0, 0, 0, 0],
        [12.345, 12, 12.3, 12.35, 12.345],
        [100, 100, 100, 100, 100],
        [0.045, 0, 0, 0.04, 0.045],
        [5.5, 6, 5.5, 5.5, 5.5],
        [33.333_333, 33, 33.3, 33.33, 33.333],
        [66.666_666_6, 67, 66.7, 66.67, 66.667],
        [99.995, 100, 100, 100, 99.995],
        [0, 0, 0, 0, 0],
        [1_234_567.891, 1_234_568, 1_234_567.9, 1_234_567.89, 1_234_567.891],
      ];
      for (const [value, ...expected] of cases) {
        expect(
          [0, 1, 2, 3].map((digits) => roundHalfEven(value, digits)),
          String(value),
        ).to.deep.equal(expected);
      }
    });

    it('rounds half to even where the binary value is exactly halfway', () => {
      expect(roundHalfEven(0.5, 0)).to.equal(0);
      expect(roundHalfEven(1.5, 0)).to.equal(2);
      expect(roundHalfEven(2.5, 0)).to.equal(2);
      expect(roundHalfEven(-2.5, 0)).to.equal(-2);
      expect(roundHalfEven(0.125, 2)).to.equal(0.12);
      expect(roundHalfEven(0.375, 2)).to.equal(0.38);
    });

    it('keeps the sign of a value that rounds to zero', () => {
      // Python: round(-0.4) is the integer 0, but round(-0.4, 0) and round(-0.5, 0) are -0.0.
      expect(Object.is(roundHalfEven(-0.4, 0), -0)).to.equal(true);
      expect(Object.is(roundHalfEven(-0.5, 0), -0)).to.equal(true);
      expect(Object.is(roundHalfEven(0, 2), 0)).to.equal(true);
    });

    it('leaves infinities and NaN alone', () => {
      expect(roundHalfEven(Number.POSITIVE_INFINITY, 1)).to.equal(Number.POSITIVE_INFINITY);
      expect(roundHalfEven(Number.NaN, 1)).to.be.NaN;
    });
  });

  describe('repr', () => {
    it('quotes strings like Python', () => {
      expect(repr('a')).to.equal("'a'");
      expect(repr("it's")).to.equal('"it\'s"');
      expect(repr('say "hi"')).to.equal('\'say "hi"\'');
      expect(repr('both \' and "')).to.equal("'both \\' and \"'");
      expect(repr('')).to.equal("''");
    });

    it('escapes control characters, backslashes and non-printable characters', () => {
      expect(repr('a\tb\nc\r\\')).to.equal("'a\\tb\\nc\\r\\\\'");
      expect(repr('\u0000\u001f\u007f\u0080\u00a0\u00ad')).to.equal("'\\x00\\x1f\\x7f\\x80\\xa0\\xad'");
      expect(repr('\u200b\u2028\ufeff')).to.equal("'\\u200b\\u2028\\ufeff'");
      expect(repr('\u3000')).to.equal("'\\u3000'");
      expect(repr('\u0378')).to.equal("'\\u0378'");
      expect(repr('\u{e0001}')).to.equal("'\\U000e0001'");
      expect(repr('\u{10ffff}')).to.equal("'\\U0010ffff'");
      expect(repr('\ud800')).to.equal("'\\ud800'");
    });

    it('keeps printable non-ASCII characters', () => {
      expect(repr('\u00e9')).to.equal("'\u00e9'");
      expect(repr('\u00ff\u0100')).to.equal("'\u00ff\u0100'");
      expect(repr('\u{1f600}')).to.equal("'\u{1f600}'");
      expect(repr(' ')).to.equal("' '");
    });

    it('prints tuples, None and booleans', () => {
      expect(repr(['a', 'b'])).to.equal("('a', 'b')");
      expect(repr(['a'])).to.equal("('a',)");
      expect(repr([])).to.equal('()');
      expect(repr([1, 'x'])).to.equal("(1, 'x')");
      expect(repr(null)).to.equal('None');
      expect(repr(true)).to.equal('True');
      expect(repr(false)).to.equal('False');
      expect(repr(5)).to.equal('5');
    });

    it('displayValue keeps strings and prints everything else with repr', () => {
      expect(displayValue('a b')).to.equal('a b');
      expect(displayValue(['a', 'b'])).to.equal("('a', 'b')");
      expect(displayValue(3)).to.equal('3');
    });
  });

  describe('collections', () => {
    it('unique keeps the first occurrence of each key in place', () => {
      expect(
        unique(
          [
            {k: 1, v: 'first'},
            {k: 2, v: 'x'},
            {k: 1, v: 'second'},
          ],
          (item) => item.k,
        ).map((i) => i.v),
      ).to.deep.equal(['first', 'x']);
    });

    it('stableStringify sorts keys at every level and reads Maps and Sets', () => {
      expect(stableStringify({b: 1, a: {d: 1, c: [2, {z: 1, y: 2}]}})).to.equal(
        '{"a":{"c":[2,{"y":2,"z":1}],"d":1},"b":1}',
      );
      expect(
        stableStringify(
          new Map([
            ['b', 1],
            ['a', 2],
          ]),
        ),
      ).to.equal('{"a":2,"b":1}');
      expect(stableStringify(new Set(['b', 'a']))).to.equal('["b","a"]');
      expect(stableStringify({a: undefined, b: 1})).to.equal('{"b":1}');
    });
  });
});

describe('operations/agentic-search-readiness native whitespace integration', () => {
  it('descriptionContent preserves U+0085 and U+001C around visible text but removes FEFF', () => {
    for (const char of ['\u0085', '\u001c']) {
      expect(descriptionContent(`<p>${char}text${char}</p>`)).to.deep.equal({
        text: `${char}text${char}`,
        hasMedia: false,
      });
    }
    expect(descriptionContent('<p>\ufefftext\ufeff</p>')).to.deep.equal({text: 'text', hasMedia: false});
  });

  it('contentHasValue keeps U+0085 and U+001C literal outside descriptions but trims FEFF', () => {
    for (const char of ['\u0085', '\u001c']) {
      expect(contentHasValue('display-name', ` ${char} `)).to.equal(true);
      expect(contentHasValue('long-description', `<p>${char}</p>`)).to.equal(false);
    }
    for (const field of ['display-name', 'long-description', 'short-description']) {
      expect(contentHasValue(field, ' \ufeff ')).to.equal(false);
    }
  });
});
