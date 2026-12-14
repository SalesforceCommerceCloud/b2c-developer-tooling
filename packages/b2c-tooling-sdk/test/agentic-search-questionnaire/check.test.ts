/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import path from 'node:path';
import {
  checkQuestionnaire,
  parseChatAnswers,
  readQuestionnaire,
} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
import {check, field, FIXTURES, TODAY} from './helpers.js';

const realm = (value: string) =>
  `Production Realm Details:<br>Realm ID: ${value}<br>Site ID: garden_us<br>Storefront URL: https://www.example.com`;

describe('agentic-search-questionnaire check', () => {
  describe('eval fixtures', () => {
    it('passes the complete form, with only the blank redirects answer left to fill', async () => {
      const result = checkQuestionnaire(await readQuestionnaire(path.join(FIXTURES, 'questionnaire-complete.md')), {
        today: TODAY,
      });
      expect(result.status).to.equal('complete');
      expect(result.counts.unsure).to.equal(0);
      const open = result.fields.filter((f) => f.status !== 'complete' && f.status !== 'not-applicable');
      expect(open.map((f) => f.id)).to.deep.equal(['redirects']);
      expect(result.missingRefs).to.deep.equal([]);
    });

    it('finds the gaps and reviews in the form with gaps, keeping the storefront password', async () => {
      const result = checkQuestionnaire(await readQuestionnaire(path.join(FIXTURES, 'questionnaire-with-gaps.md')), {
        today: TODAY,
      });
      expect(result.status).to.equal('incomplete');
      expect(field(result, 'sort.options').status).to.equal('invalid');
      expect(result.secretRefs).to.deep.equal([]);
      expect(field(result, 'env.dev').formSays).to.contain('Password: Winter-Demo-2026');
      expect(result.reviews.filter((r) => /password/i.test(r.action))).to.have.length(0);
    });

    it('reports the mostly blank form as incomplete without false matches', async () => {
      const result = checkQuestionnaire(await readQuestionnaire(path.join(FIXTURES, 'questionnaire-mostly-blank.md')), {
        today: TODAY,
      });
      expect(result.status).to.equal('incomplete');
      expect(field(result, 'realm.prod').status).to.equal('invalid');
      expect(field(result, 'scope.interfaces').status).to.equal('missing');
      expect(field(result, 'catalog.cleanup').status).to.equal('missing');
      expect(result.missingRefs).to.include('5.10');
      expect(result.reviews.some((r) => r.ref === '3.1' && /90 days/.test(r.action))).to.equal(true);
    });
  });

  describe('realm and site IDs', () => {
    const cases: Array<[string, string]> = [
      ['abcd', 'complete'],
      ['ABCD', 'complete'],
      ['f_ecom_abcd_prd', 'invalid'],
      ['abcd-001.dx.commercecloud.salesforce.com', 'invalid'],
      ['ab12', 'unsure'],
      ['abcde', 'invalid'],
      ['', 'missing'],
    ];
    for (const [value, status] of cases) {
      it(`marks realm ID "${value}" as ${status}`, async () => {
        const result = await check([['2.1', realm(value)]]);
        const f = field(result, 'realm.prod');
        expect(f.status).to.equal(value === '' ? 'incomplete' : status);
      });
    }

    it('explains an organization ID with the realm ID inside it', async () => {
      const f = field(await check([['2.1', realm('f_ecom_abcd_prd')]]), 'realm.prod');
      expect(f.reason).to.contain('"abcd"');
    });

    for (const [site, status] of [
      ['garden_us', 'complete'],
      ['Sites-garden_us-Site', 'invalid'],
      ['Garden US', 'invalid'],
    ]) {
      it(`marks site ID "${site}" as ${status}`, async () => {
        const answer = `Production Realm Details:<br>Realm ID: abcd<br>Site ID: ${site}<br>Storefront URL: https://www.example.com`;
        expect(field(await check([['2.1', answer]]), 'realm.prod').status).to.equal(status);
      });
    }

    it('flags a test realm with the production realm ID', async () => {
      const answer = `${realm('abcd')}<br>If there is a test only realm,<br>Test Realm Details:<br>Realm ID: abcd<br>Site ID: garden_test<br>Storefront URL: https://test.example.com`;
      const result = await check([['2.1', answer]]);
      expect(field(result, 'realm.test').status).to.equal('invalid');
    });
  });

  describe('which questions apply', () => {
    it('asks for the vendor only when the search is third-party', async () => {
      const native = await check([
        [
          '0.2',
          "What is the customer's existing search solution?<br>[x] Native SF ECOM Search (lexical)<br>[ ] Third-party",
        ],
      ]);
      expect(field(native, 'search.vendor').status).to.equal('not-applicable');
      const third = await check([
        [
          '0.2',
          "What is the customer's existing search solution?<br>[ ] Native SF ECOM Search (lexical)<br>[x] Third-party",
        ],
      ]);
      expect(field(third, 'search.vendor').status).to.equal('missing');
    });

    it('marks Shopper Agent capabilities invalid when the adoption is on-site search only', async () => {
      const result = await check([
        ['2.3', 'What is the desired adoption pattern?<br>[x] On-Site Search Only<br>[ ] Shopper Agent'],
        ['2.4', 'What capabilities are in scope?<br>[x] On-Site Search<br>Shopper Agent:<br>[x] Product Expert'],
      ]);
      expect(field(result, 'scope.agent').status).to.equal('invalid');
      expect(field(result, 'licenses.agent').status).to.equal('not-applicable');
    });
  });

  describe('chat answers and decisions', () => {
    const answers = (formSaid: string, answer: string) =>
      parseChatAnswers(
        `| Date | Ref | Field | Question | Form said | Answer | Given by |\n| --- | --- | --- | --- | --- | --- | --- |\n| 2026-12-13 | 1.2 | timeline.golive | Go-live | ${formSaid} | ${answer} | PM |`,
      );
    const rows: Array<[string, string]> = [['1.2', 'What is the desired go live date?<br>Month, year']];

    it('uses a chat answer while the form still says what it said', async () => {
      const f = field(await check(rows, {answers: answers('(blank)', 'Added: May 2027')}), 'timeline.golive');
      expect(f.status).to.equal('complete');
      expect(f.source).to.equal('chat');
    });

    it('ignores a chat answer when the form changed since', async () => {
      const f = field(await check(rows, {answers: answers('June 2027', 'Corrected: May 2027')}), 'timeline.golive');
      expect(f.source).to.equal('form');
      expect(f.chatAnswerIgnored).to.be.a('string');
    });

    it('keeps an open chat answer incomplete', async () => {
      const f = field(await check(rows, {answers: answers('', 'Open: the PM is checking')}), 'timeline.golive');
      expect(f.status).to.equal('incomplete');
    });

    it('applies a decision for an unsure field', async () => {
      const result = await check([
        ['5.8', 'In addition to the out-of-the-box sorting options, are there more?<br>Newest first, by date'],
      ]);
      expect(field(result, 'sort.options').status).to.equal('unsure');
      const decided = await check(
        [['5.8', 'In addition to the out-of-the-box sorting options, are there more?<br>Newest first, by date']],
        {
          decisions: {fields: {'sort.options': {status: 'incomplete', toFill: 'Add the direction.'}}},
        },
      );
      expect(field(decided, 'sort.options').status).to.equal('incomplete');
      expect(field(decided, 'sort.options').source).to.equal('decision');
    });

    it('keeps a storefront password from a chat answer and masks an API key', () => {
      const [a] = parseChatAnswers(
        '| Date | Ref | Field | Question | Form said | Answer | Given by |\n| --- | --- | --- | --- | --- | --- | --- |\n| 2026-12-13 | 6.1 | env.dev | Dev | | Added: Storefront Password: hunter2. API key: abc123xyz | dev |',
      );
      expect(a.answer).to.contain('Storefront Password: hunter2');
      expect(a.answer).not.to.contain('abc123xyz');
    });
  });

  describe('who implements', () => {
    const owners = (salesforce: string, partner: string) =>
      `[${salesforce}] Salesforce (eng, proserv)<br>[ ] Customer<br>[${partner}] Partner<br>Partner name: Example Digital`;

    it('accepts one owner', async () => {
      expect(field(await check([['0.4', owners(' ', 'x')]]), 'impl.owner').status).to.equal('complete');
    });

    it('marks more than one owner invalid, even with a note', async () => {
      const f = field(
        await check([['0.4', `${owners('x', 'x')}<br>Salesforce leads search; the partner makes storefront changes.`]]),
        'impl.owner',
      );
      expect(f.status).to.equal('invalid');
      expect(f.reason).to.contain('Only one can implement');
      expect(f.toFill).to.equal('Tick one: Salesforce, the customer, or a partner.');
    });
  });

  it('marks a past go-live date invalid', async () => {
    const f = field(await check([['1.2', 'What is the desired go live date?<br>March 2025']]), 'timeline.golive');
    expect(f.status).to.equal('invalid');
  });
});
