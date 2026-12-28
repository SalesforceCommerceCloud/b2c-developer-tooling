/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import type {AuthStrategy} from '../../../src/auth/types.js';
import {AccountManagerTokenError} from '../../../src/auth/errors.js';
import {createMetricsClient, type MetricsDataResponse} from '../../../src/clients/metrics.js';
import {
  getMetricsRange,
  getOverallMetrics,
  mergeMetricsResponses,
  MetricsRequestError,
  METRICS_DEFAULT_WINDOW_MS,
} from '../../../src/operations/metrics/index.js';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';

const SHORT_CODE = 'kv7kzm78';
const TENANT_ID = 'zzxy_prd';
const ORG_ID = 'f_ecom_zzxy_prd';
const BASE_URL = `https://${SHORT_CODE}.api.commercecloud.salesforce.com/observability/metrics/v1`;
const DAY = METRICS_DEFAULT_WINDOW_MS;

/** A response with one point at each `from` and `to` (epoch seconds, as sent on the wire). */
function pointsAt(from: number, to: number, seriesId = 'zzxy_prd.Product-Show'): MetricsDataResponse {
  return {
    data: [
      {
        metricId: 'totalCalls',
        title: 'Total Calls',
        description: 'Calls',
        unit: 'count',
        dataSeries: [
          {
            id: seriesId,
            name: seriesId,
            data: [
              {timestamp: from, value: from},
              {timestamp: to, value: to},
            ],
          },
        ],
      },
    ],
  };
}

describe('Metrics range and errors', () => {
  const server = setupServer();
  let client: ReturnType<typeof createMetricsClient>;

  before(() => server.listen({onUnhandledRequest: 'error'}));
  afterEach(() => server.resetHandlers());
  after(() => server.close());
  beforeEach(() => {
    client = createMetricsClient({shortCode: SHORT_CODE, tenantId: TENANT_ID}, new MockAuthStrategy());
  });

  describe('getMetricsRange', () => {
    it('sends a range up to 24 hours as one request', async () => {
      const requests: string[] = [];
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/controller`, ({request}) => {
          const url = new URL(request.url);
          requests.push(`${url.searchParams.get('from')}-${url.searchParams.get('to')}`);
          return HttpResponse.json(pointsAt(Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))));
        }),
      );
      const result = await getMetricsRange(client, TENANT_ID, 'controller', {from: 0, to: DAY});
      expect(requests).to.deep.equal([`0-${DAY / 1000}`]);
      expect(result.data?.[0].dataSeries[0].data.map((p) => p.timestamp)).to.deep.equal([0, DAY]);
    });

    it('splits a longer range into equal requests and merges the series', async () => {
      const requests: Array<[number, number]> = [];
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/controller`, ({request}) => {
          const url = new URL(request.url);
          const from = Number(url.searchParams.get('from'));
          const to = Number(url.searchParams.get('to'));
          requests.push([from, to]);
          return HttpResponse.json(pointsAt(from, to));
        }),
      );
      const result = await getMetricsRange(client, TENANT_ID, 'controller', {from: 0, to: 2.4 * DAY});
      // 2.4 days is three requests of 19.2 hours.
      requests.sort((a, b) => a[0] - b[0]);
      expect(requests).to.have.length(3);
      for (const [from, to] of requests) expect(to - from).to.be.within(19.19 * 3600, 19.21 * 3600);
      expect(requests[0][0]).to.equal(0);
      expect(requests[2][1]).to.equal((2.4 * DAY) / 1000);
      expect(result.data).to.have.length(1);
      expect(result.data?.[0].dataSeries).to.have.length(1);
      const times = result.data?.[0].dataSeries[0].data.map((p) => p.timestamp) ?? [];
      expect(times).to.deep.equal([...times].sort((a, b) => a - b));
      expect(new Set(times).size).to.equal(times.length);
    });

    it('never sends a window under a minute for a range just over 24 hours', async () => {
      const widths: number[] = [];
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/controller`, ({request}) => {
          const url = new URL(request.url);
          widths.push(Number(url.searchParams.get('to')) - Number(url.searchParams.get('from')));
          return HttpResponse.json({data: []});
        }),
      );
      await getMetricsRange(client, TENANT_ID, 'controller', {from: 0, to: DAY + 2000});
      expect(widths).to.have.length(2);
      for (const width of widths) expect(width).to.be.at.least(60);
    });

    it('reads back a minute for a shorter range', async () => {
      let width = 0;
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/controller`, ({request}) => {
          const url = new URL(request.url);
          width = Number(url.searchParams.get('to')) - Number(url.searchParams.get('from'));
          return HttpResponse.json({data: []});
        }),
      );
      await getMetricsRange(client, TENANT_ID, 'controller', {from: 100_000, to: 102_000});
      expect(width).to.equal(60);
    });

    it('passes category filters to every request', async () => {
      const families: Array<null | string> = [];
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/scapi`, ({request}) => {
          families.push(new URL(request.url).searchParams.get('apiFamily'));
          return HttpResponse.json({data: []});
        }),
      );
      await getMetricsRange(client, TENANT_ID, 'scapi', {from: 0, to: 2 * DAY, apiFamily: 'checkout'});
      expect(families).to.deep.equal(['checkout', 'checkout']);
    });

    it('fails when any request fails', async () => {
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/overall`, ({request}) => {
          const from = Number(new URL(request.url).searchParams.get('from'));
          if (from > 0) return HttpResponse.json({title: 'Bad Request', detail: 'too old'}, {status: 400});
          return HttpResponse.json({data: []});
        }),
      );
      try {
        await getMetricsRange(client, TENANT_ID, 'overall', {from: 0, to: 2 * DAY});
        expect.fail('expected getMetricsRange to throw');
      } catch (error) {
        expect(error).to.be.instanceOf(MetricsRequestError);
        expect((error as MetricsRequestError).status).to.equal(400);
      }
    });
  });

  describe('mergeMetricsResponses', () => {
    it('keeps series that appear in only some responses', () => {
      const merged = mergeMetricsResponses([pointsAt(1, 2, 'a'), pointsAt(3, 4, 'b')]);
      expect(merged.data?.[0].dataSeries.map((s) => s.id)).to.deep.equal(['a', 'b']);
    });
  });

  describe('MetricsRequestError', () => {
    async function errorFor(status: number, detail: string): Promise<MetricsRequestError> {
      server.use(
        http.get(`${BASE_URL}/organizations/${ORG_ID}/metrics/overall`, () =>
          HttpResponse.json({title: 'Error', type: 'about:blank', detail}, {status}),
        ),
      );
      try {
        await getOverallMetrics(client, TENANT_ID);
      } catch (error) {
        expect(error).to.be.instanceOf(MetricsRequestError);
        return error as MetricsRequestError;
      }
      throw new Error('expected getOverallMetrics to throw');
    }

    it('keeps the status and message', async () => {
      const error = await errorFor(400, 'from must be before to');
      expect(error.status).to.equal(400);
      expect(error.message).to.equal('Failed to get overall metrics: from must be before to');
      expect(error.unavailableReason).to.equal(undefined);
    });

    it('reports an organization that is not enrolled', async () => {
      const error = await errorFor(403, "Organization 'f_ecom_zzxy_prd' is not enrolled in the program.");
      expect(error.unavailableReason).to.equal('organization');
    });

    it('reports a client without access as a scope problem', async () => {
      expect((await errorFor(403, 'Forbidden')).unavailableReason).to.equal('scope');
      expect((await errorFor(401, 'Unauthorized')).unavailableReason).to.equal('scope');
    });

    it('reports a category that is not enabled', async () => {
      expect((await errorFor(404, 'Not Found')).unavailableReason).to.equal('category');
    });

    it('does not treat a server error as unavailable', async () => {
      expect((await errorFor(503, 'Metrics temporarily unavailable')).unavailableReason).to.equal(undefined);
    });

    it('reports a token request refused for its scopes as a 403', async () => {
      const refusing: AuthStrategy = {
        async fetch() {
          throw new AccountManagerTokenError(
            'Token request failed: invalid_scope',
            400,
            JSON.stringify({error: 'invalid_scope'}),
          );
        },
        async getAuthorizationHeader() {
          throw new AccountManagerTokenError(
            'Token request failed: invalid_scope',
            400,
            JSON.stringify({error: 'invalid_scope'}),
          );
        },
      };
      const refused = createMetricsClient({shortCode: SHORT_CODE, tenantId: TENANT_ID}, refusing);
      try {
        await getOverallMetrics(refused, TENANT_ID);
        expect.fail('expected getOverallMetrics to throw');
      } catch (error) {
        expect(error).to.be.instanceOf(MetricsRequestError);
        expect((error as MetricsRequestError).status).to.equal(403);
        expect((error as MetricsRequestError).unavailableReason).to.equal('scope');
      }
    });
  });
});
