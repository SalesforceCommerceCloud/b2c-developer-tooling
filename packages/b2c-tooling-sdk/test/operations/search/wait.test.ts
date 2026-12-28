/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import {
  waitForSearchMode,
  type AgenticCommerceSearchState,
  type SearchModeStatus,
  type WaitForSearchModePoll,
} from '@salesforce/b2c-tooling-sdk/operations/search';
import {SEARCH_CAPTURE_SCHEMA_VERSION} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';

function status(state: AgenticCommerceSearchState, failed = false): SearchModeStatus {
  return {
    schemaVersion: SEARCH_CAPTURE_SCHEMA_VERSION,
    siteId: 'RefArch',
    organizationId: 'f_ecom_abcd_123',
    checkedAt: new Date().toISOString(),
    agenticCommerceSearch: state,
    siteDefault: failed ? 'failed' : 'semantic',
    semanticRequests: failed ? 'failed' : 'served',
    probes: [
      {
        query: 'red dress',
        requested: 'semantic',
        status: failed ? 0 : 200,
        latencyMs: 5,
        ...(failed ? {error: 'fetch failed'} : {effectiveSearchMode: 'semantic'}),
      },
    ],
    warnings: [],
  } as SearchModeStatus;
}

describe('operations/search/wait', () => {
  let clock: sinon.SinonFakeTimers;
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    clock.tick(ms);
  };

  beforeEach(() => {
    clock = sinon.useFakeTimers({now: 0, toFake: ['Date']});
    sleeps.length = 0;
  });

  afterEach(() => clock.restore());

  /** A check that answers with the given replies in order, then repeats the last one. */
  function replies(...answers: Array<Error | SearchModeStatus>) {
    let call = 0;
    return async () => {
      const answer = answers[Math.min(call++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer;
    };
  }

  it('returns at once when the first check reports the state', async () => {
    const result = await waitForSearchMode(replies(status('serving')), 'serving', {sleep});

    expect(result.reached).to.equal(true);
    expect(result.status?.agenticCommerceSearch).to.equal('serving');
    expect(sleeps).to.deep.equal([]);
  });

  it('checks every 30 seconds by default until the state is reached', async () => {
    const polls: WaitForSearchModePoll[] = [];
    const check = replies(status('serving'), status('serving'), status('not-serving'));

    const result = await waitForSearchMode(check, 'not-serving', {sleep, onPoll: (poll) => polls.push(poll)});

    expect(result).to.include({reached: true, elapsedSeconds: 60});
    expect(sleeps).to.deep.equal([30_000, 30_000]);
    expect(polls.map((poll) => [poll.elapsedSeconds, poll.state])).to.deep.equal([
      [0, 'serving'],
      [30, 'serving'],
      [60, 'not-serving'],
    ]);
  });

  it('reports a failed check and goes on waiting', async () => {
    const polls: WaitForSearchModePoll[] = [];
    const check = replies(new Error('getaddrinfo ENOTFOUND'), status('unknown', true), status('not-serving'));

    const result = await waitForSearchMode(check, 'not-serving', {sleep, onPoll: (poll) => polls.push(poll)});

    expect(result.reached).to.equal(true);
    expect(polls[0]).to.deep.equal({elapsedSeconds: 0, error: 'getaddrinfo ENOTFOUND'});
    expect(polls[1].error).to.equal('all 1 search request(s) failed: fetch failed');
    expect(polls[1].state).to.equal(undefined);
  });

  it('stops without the state when the next check would start after the timeout', async () => {
    const result = await waitForSearchMode(replies(status('serving')), 'not-serving', {
      sleep,
      timeoutSeconds: 100,
      pollIntervalSeconds: 30,
    });

    expect(result).to.include({reached: false, elapsedSeconds: 90});
    expect(result.status?.agenticCommerceSearch).to.equal('serving');
    expect(sleeps).to.have.length(3);
  });

  it('ends early when the signal aborts', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));

    try {
      await waitForSearchMode(replies(status('serving')), 'not-serving', {sleep, signal: controller.signal});
      expect.fail('expected the wait to stop');
    } catch (error) {
      expect((error as Error).message).to.equal('stopped');
    }
  });
});
