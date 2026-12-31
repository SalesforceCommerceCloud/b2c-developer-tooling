/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  WORKER_SOURCE,
  validatePattern,
  validatePatterns,
  type BatchRunner,
} from '../../../src/operations/agentic-search-readiness/bm-regex.js';

const matchedOf = async (pairs: Array<[string, string]>): Promise<Array<boolean | null>> =>
  (await validatePatterns(pairs)).map((answer) => answer.matched);

describe('operations/agentic-search-readiness/bm-regex', () => {
  describe('PortableRegexTest', () => {
    it('runs common patterns and matches the whole value', async () => {
      const results = await matchedOf([
        [String.raw`[A-Z]{2}-[0-9]{3}`, 'AB-012'],
        [String.raw`[A-Z]{2}-[0-9]{3}`, 'prefixAB-012'],
        [String.raw`^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$`, 'a@example.com'],
        [String.raw`(?:red|blue)-\d+`, 'red-1'],
        ['(a|b)+?', 'aba'],
      ]);
      expect(results).to.deep.equal([true, false, true, true, true]);
    });

    it('uses ASCII semantics for predefined classes', async () => {
      const results = await matchedOf([
        [String.raw`\d+\s\w+`, '123 abc'],
        [String.raw`\S+`, 'abc def'],
        [String.raw`\D+`, 'abc'],
      ]);
      expect(results).to.deep.equal([true, false, true]);
    });

    it('accepts the empty string for a non-boundary escape', async () => {
      const results = await validatePatterns([
        [String.raw`\B`, ''],
        [String.raw`a\Bb`, 'ab'],
        [String.raw`\B!`, '!'],
      ]);
      expect(results).to.deep.equal([
        {matched: true, reason: ''},
        {matched: true, reason: ''},
        {matched: true, reason: ''},
      ]);
    });

    it('excludes line terminators from the dot', async () => {
      const results = await matchedOf([
        ['a.b', 'a\rb'],
        ['a.b', 'a\nb'],
        ['(?s)a.b', 'a\rb'],
      ]);
      expect(results).to.deep.equal([false, false, true]);
    });

    it('supports quotes, escapes and case flags', async () => {
      const results = await matchedOf([
        [String.raw`\Q(a).[x]+\E`, '(a).[x]+'],
        [String.raw`\Qopen.end`, 'open.end'],
        ['(?i)[a-z]+', 'ABC'],
        [String.raw`\x41B\e`, 'AB\x1b'],
        [String.raw`a\z`, 'a'],
      ]);
      expect(results.every((result) => result === true)).to.equal(true);
    });

    it('keeps quoted punctuation literal inside and outside character classes', async () => {
      expect(
        await matchedOf([
          [String.raw`[\Qa-z\E]+`, 'a-z'],
          [String.raw`[\Qa-z\E]+`, 'm'],
          [String.raw`\Qab\E+`, 'abbb'],
          [String.raw`\Qab\E+`, 'abab'],
          [String.raw`\Q()[]{}?*+-|^$\.&~# \E`, '()[]{}?*+-|^$\\.&~# '],
        ]),
      ).to.deep.equal([true, false, true, false, true]);
    });

    it('supports Java quantified assertions and consecutive counted quantifiers', async () => {
      expect(
        await matchedOf([
          ['^*a', 'a'],
          [String.raw`\b+a`, 'a'],
          ['a{2}{3}', 'aa'],
          ['a{2}{3}', 'aaaaaa'],
          ['a{1}{0}', 'a'],
          ['a*{2}', 'aaa'],
          ['a{1}{3,2}', 'a'],
          ['a**', 'a'],
        ]),
      ).to.deep.equal([true, true, true, false, true, true, null, null]);
    });

    it('evaluates deeply nested groups within the input budget', async () => {
      const pattern = '('.repeat(600) + 'a' + ')'.repeat(600);
      expect(await matchedOf([[pattern, 'a']])).to.deep.equal([true]);
    });

    it('requires the whole value including its final line terminator to match', async () => {
      expect(
        await matchedOf([
          ['a', 'a\n'],
          [String.raw`a\z`, 'a\n'],
          ['a$', 'a\n'],
          ['(?s).*', 'a\n'],
          [String.raw`\Aa\z`, 'a'],
        ]),
      ).to.deep.equal([false, false, false, true, true]);
    });

    it('treats a literal closing bracket and dot inside a class as characters', async () => {
      expect(
        await matchedOf([
          [String.raw`[]a.]+`, '].a'],
          [String.raw`[^]a.]+`, 'xyz'],
        ]),
      ).to.deep.equal([true, true]);
    });

    it('leaves Java-specific or Unicode syntax to the native engine', async () => {
      const cases: Array<[string, string]> = [
        [String.raw`\p{L}+`, 'é'],
        ['[a-z&&[^aeiou]]+', 'bc'],
        [String.raw`(?<letters>[a-z]+)\k<letters>`, 'abcabc'],
        ['a++', 'a'],
        ['(?m)^a$', 'a'],
        [String.raw`\w+`, 'é'],
      ];
      for (const [pattern, value] of cases) {
        const answer = await validatePattern(pattern, value);
        expect(answer.matched, pattern).to.equal(null);
        expect(answer.reason, pattern).to.include('pattern syntax this review supports');
      }
    });

    it('does not guess at unsupported syntax', async () => {
      const answer = await validatePattern('(?P<name>a)', 'a');
      expect(answer.matched).to.equal(null);
      expect(answer.reason).to.include('pattern syntax this review supports');
    });

    it('does not treat an invalid pattern as a data mismatch', async () => {
      expect((await validatePattern('[', 'a')).matched).to.equal(null);
    });

    it('shares one evaluation between duplicate pairs', async () => {
      let calls = 0;
      const runBatch: BatchRunner = async (jobs) => {
        calls++;
        return {statuses: new Map(jobs.map((job) => [job.slot, 'MATCH' as const])), reason: ''};
      };
      const pairs: Array<[string, string]> = Array.from({length: 100}, () => [String.raw`\d+`, '123']);
      const results = await validatePatterns(pairs, {runBatch});
      expect(calls).to.equal(1);
      expect(results).to.deep.equal(Array.from({length: 100}, () => ({matched: true, reason: ''})));
    });

    it('does not turn input size and encoding limits into failures', async () => {
      const results = await validatePatterns([
        ['a'.repeat(8193), 'x'],
        ['a', 'x'.repeat(131_073)],
        ['a', '\ud800'],
      ]);
      expect(results.every((result) => result.matched === null)).to.equal(true);
      expect(results.every((result) => result.reason)).to.equal(true);
    });

    it('applies the pair and byte budgets', async () => {
      const results = await validatePatterns(
        [
          ['a', 'a'],
          ['bb', 'bb'],
          ['c', 'c'],
        ],
        {limits: {maxPairs: 2, maxInputBytes: 4}},
      );
      expect(results[0].matched).to.equal(true);
      expect(results[1].matched).to.equal(null);
      expect(results[2].matched).to.equal(null);
    });

    it('makes the overall time budget explicit', async () => {
      const answer = await validatePattern('a', 'a', {limits: {totalTimeoutMs: 0}});
      expect(answer.matched).to.equal(null);
      expect(answer.reason).to.include('time limit');
    });

    it('preserves completed results when a batch times out', async function () {
      this.timeout(10_000);
      const started = performance.now();
      const results = await validatePatterns(
        [
          ['a', 'a'],
          [String.raw`(a+)+$`, 'a'.repeat(4000) + '!'],
        ],
        {limits: {batchTimeoutMs: 200}},
      );
      expect(results[0]).to.deep.equal({matched: true, reason: ''});
      expect(results[1].matched).to.equal(null);
      expect(results[1].reason).to.include('time limit');
      expect(performance.now() - started).to.be.lessThan(2000);
    });

    it('redacts evaluator errors', async () => {
      const runBatch: BatchRunner = async () => {
        throw new Error('secret data');
      };
      const answer = await validatePattern('secret-pattern', 'secret-value', {runBatch});
      expect(answer.matched).to.equal(null);
      expect(answer.reason).to.not.include('secret');
    });

    it('passes pattern values as data and never embeds them in the worker source', async () => {
      const payload = '$(touch /tmp/should-not-exist); `id`';
      const seen: string[] = [];
      const runBatch: BatchRunner = async (jobs) => {
        seen.push(...jobs.map((job) => job.value));
        return {statuses: new Map(jobs.map((job) => [job.slot, 'MATCH' as const])), reason: ''};
      };
      const answer = await validatePattern(String.raw`\Q` + payload + String.raw`\E`, payload, {runBatch});
      expect(answer.matched).to.equal(true);
      expect(WORKER_SOURCE).to.not.include(payload);
      expect(seen).to.deep.equal([payload]);
    });

    it('never starts a runtime for an unsupported pattern', async () => {
      let calls = 0;
      const runBatch: BatchRunner = async () => {
        calls++;
        return {statuses: new Map(), reason: ''};
      };
      const answer = await validatePattern(String.raw`\p{L}+`, 'été', {runBatch});
      expect(calls).to.equal(0);
      expect(answer.matched).to.equal(null);
      expect(answer.reason).to.include('Business Manager');
      expect(answer.reason).to.not.include('Install');
      expect(answer.reason).to.not.include('--java');
    });
  });
});
