/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {parseQuestionnaire} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {readChoice, worst, YES_NO, type OptionDef, type Segment} from '../../src/agentic-search-questionnaire/rules.js';
import {parseCount, segmentCell, stripTemplateText} from '../../src/agentic-search-questionnaire/text.js';
import {markdownForm} from './helpers.js';

const SEARCH: OptionDef[] = [
  {value: 'native', match: /^\s*native sf ecom search(\s*\(lexical\))?/i},
  {value: 'third-party', match: /^\s*third-party/i},
];

/** A segment from a Markdown answer cell, keeping its formatting. */
async function segment(answer: string, anchored = true, shared = false): Promise<Segment> {
  const doc = await parseQuestionnaire(Buffer.from(markdownForm([['0.2', answer]])), 'form.md');
  return {anchored, shared, lines: doc.sections[0].rows[0].answer};
}

describe('agentic-search-questionnaire rules', () => {
  describe('readChoice', () => {
    const cases: Array<{answer: string; name: string; selected: string[]; unclear?: boolean}> = [
      {
        name: 'a ticked box',
        answer: '[ ] Native SF ECOM Search (lexical)<br>[x] Third-party',
        selected: ['third-party'],
      },
      {name: 'a capital X', answer: '[X] Native SF ECOM Search (lexical)<br>[ ] Third-party', selected: ['native']},
      {
        name: 'a Word checkbox symbol',
        answer: '☐ Native SF ECOM Search (lexical)<br>☒ Third-party',
        selected: ['third-party'],
      },
      {
        name: 'a bold option',
        answer: '[ ] Native SF ECOM Search (lexical)<br>[ ] **Third-party**',
        selected: ['third-party'],
      },
      {
        name: 'a highlighted option',
        answer: '[ ] ==Native SF ECOM Search (lexical)==<br>[ ] Third-party',
        selected: ['native'],
      },
      {
        name: 'the other options struck through',
        answer: '[ ] ~~Native SF ECOM Search (lexical)~~<br>[ ] Third-party',
        selected: ['third-party'],
      },
      {
        name: 'a typed answer',
        answer: '[ ] Native SF ECOM Search (lexical)<br>[ ] Third-party<br>Third-party',
        selected: ['third-party'],
      },
      {name: 'nothing selected', answer: '[ ] Native SF ECOM Search (lexical)<br>[ ] Third-party', selected: []},
      {
        name: 'an ambiguous marker',
        answer: '[-] Native SF ECOM Search (lexical)<br>[ ] Third-party',
        selected: [],
        unclear: true,
      },
      {
        name: "a ticked option that isn't a choice",
        answer: '[x] Something else<br>[ ] Third-party',
        selected: [],
        unclear: true,
      },
    ];
    for (const c of cases) {
      it(`reads ${c.name}`, async () => {
        const read = readChoice(await segment(c.answer), SEARCH);
        expect(read.selected).to.deep.equal(c.selected);
        expect(Boolean(read.unclear)).to.equal(Boolean(c.unclear));
      });
    }

    it('treats a single option left after the others were deleted as a deletion, not a tick', async () => {
      const read = readChoice(await segment('[ ] Third-party'), SEARCH);
      expect(read.selected).to.deep.equal(['third-party']);
      expect(read.basis).to.equal('deletion');
    });

    it("ignores another question's ticked options in a shared segment", async () => {
      const read = readChoice(await segment('[x] Something else<br>[ ] Yes [ ] No', false, true), YES_NO);
      expect(read.unclear).to.equal(undefined);
      expect(read.extra).to.equal('');
    });

    it('reads Yes typed after an unticked Yes / No', async () => {
      const read = readChoice(await segment('[ ] Yes or [ ] No<br>Yes, see below'), YES_NO);
      expect(read.selected).to.deep.equal(['yes']);
    });
  });

  describe('text helpers', () => {
    it('removes template prompt lines but keeps answers that mention them', () => {
      expect(stripTemplateText('Month, year').trim()).to.equal('');
      expect(stripTemplateText('Provide details.').trim()).to.equal('');
      expect(stripTemplateText('Provide details of the rules below').trim()).to.equal(
        'Provide details of the rules below',
      );
    });

    it('starts a segment at an "If yes," lead-in', () => {
      const lines = [
        {text: 'Are you planning on doing an A/B Test?', spans: []},
        {text: '[ ] Yes or [ ] No', spans: []},
        {text: 'If yes, what 3rd part testing tool will you be using?', spans: []},
        {text: 'Example Tool', spans: []},
      ];
      const parts = segmentCell(lines, [
        {id: 'planned', patterns: [/are you planning on doing an a\/b test\s*\??/i]},
        {id: 'tool', patterns: [/what 3rd part(y)? testing tool[^?\n]*\??/i]},
      ]);
      expect(
        parts
          .get('planned')
          ?.lines.map((l) => l.text.trim())
          .filter(Boolean),
      ).to.deep.equal(['[ ] Yes or [ ] No']);
      expect(
        parts
          .get('tool')
          ?.lines.map((l) => l.text.trim())
          .filter(Boolean),
      ).to.deep.equal(['Example Tool']);
    });

    for (const [text, count] of [
      ['9,800', 9800],
      ['about 12k products', 12_000],
      ['1.2 million', 1_200_000],
      ['9.800', 9800],
    ] as const) {
      it(`parses the count "${text}"`, () => expect(parseCount(text)).to.equal(count));
    }

    it('combines statuses with the worst winning', () => {
      expect(worst(['complete', 'unsure'])).to.equal('unsure');
      expect(worst(['complete', 'missing'])).to.equal('incomplete');
      expect(worst(['missing', 'missing'])).to.equal('missing');
      expect(worst(['invalid', 'missing'])).to.equal('invalid');
    });
  });
});
