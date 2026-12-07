/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import {createLogsClient, type LogsApiEntry, type LogsApiSearchRequest} from '../../../src/clients/logs.js';
import {
  apiEntryToLogEntry,
  buildSearchRequest,
  getLogEntry,
  getRecentApiLogs,
  getStackTraceLogEntriesRange,
  isLogsApiEnabled,
  logEntryKey,
  LogsApiRequestError,
  mergeQueries,
  normalizeAdvancedQuery,
  prefixesToQueries,
  resolveLogsWindow,
  retryDelayMs,
  searchLogEntries,
  searchLogEntriesRange,
  tailLogEntries,
  watchLogs,
  type LogsApiContext,
  type LogsApiQuery,
} from '../../../src/operations/logs/index.js';
import {AccountManagerTokenError, type AuthStrategy} from '../../../src/auth/index.js';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';

const SHORT_CODE = 'kv7kzm78';
const TENANT_ID = 'zzxy_prd';
const BASE = `https://${SHORT_CODE}.api.commercecloud.salesforce.com/observability/logs/v1/organizations/f_ecom_zzxy_prd/application`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function entry(overrides: Partial<LogsApiEntry> = {}): LogsApiEntry {
  return {
    logEntryId: `log_${Math.random().toString(36).slice(2)}`,
    timestamp: 1_796_308_072_386,
    severity: 'error',
    category: 'custom.payments',
    thread: 'ShopAPIServlet|1|Site|/orders|POST|main|abc',
    message: 'Order 1 payment failed',
    activityId: '2398237842534760448',
    requestId: 'req-1',
    sessionId: 'sess-1',
    externalId: 'abc',
    instanceId: TENANT_ID,
    ...overrides,
  } as LogsApiEntry;
}

function page(data: LogsApiEntry[], total = data.length, extra: Record<string, unknown> = {}) {
  return {data, limit: 100, offset: 0, total, totalIsApproximate: false, totalIsCapped: false, ...extra};
}

describe('operations/logs Logs API', () => {
  const server = setupServer();
  let ctx: LogsApiContext;

  before(() => server.listen({onUnhandledRequest: 'error'}));
  afterEach(() => server.resetHandlers());
  after(() => server.close());

  beforeEach(() => {
    ctx = {
      client: createLogsClient({shortCode: SHORT_CODE, tenantId: TENANT_ID}, new MockAuthStrategy()),
      tenantId: TENANT_ID,
      shortCode: SHORT_CODE,
    };
  });

  describe('isLogsApiEnabled', () => {
    it('reads SFCC_LOGS_API', () => {
      expect(isLogsApiEnabled({})).to.equal(false);
      expect(isLogsApiEnabled({SFCC_LOGS_API: '1'})).to.equal(true);
      expect(isLogsApiEnabled({SFCC_LOGS_API: 'TRUE'})).to.equal(true);
      expect(isLogsApiEnabled({SFCC_LOGS_API: '0'})).to.equal(false);
    });
  });

  describe('normalizeAdvancedQuery', () => {
    it('rewrites field names to the case the API requires', () => {
      expect(normalizeAdvancedQuery('requestid:abc AND StackTrace:NPE OR TEXT:(x)')).to.equal(
        'requestID:abc AND stackTrace:NPE OR text:(x)',
      );
    });

    it('leaves phrases, regexes, escapes, values, and unknown fields alone', () => {
      const query = 'text:"category:x" AND thread:/a:b/ AND text:a\\:b AND foo:bar AND category:Custom*';
      expect(normalizeAdvancedQuery(query)).to.equal(query);
    });

    it('searches lowercase and, or, and not as words', () => {
      expect(normalizeAdvancedQuery('not found or (a and b) NOT c')).to.equal('\\not found \\or (a \\and b) NOT c');
      expect(normalizeAdvancedQuery('text:not-found OR text:not')).to.equal('text:\\not-found OR text:\\not');
      expect(normalizeAdvancedQuery('text:"not and" android notify')).to.equal('text:"not and" android notify');
    });

    it('is applied by buildSearchRequest', () => {
      expect(buildSearchRequest({advanced: 'sessionid:s1'}, 0, 1000).advanced).to.equal('sessionID:s1');
    });
  });

  describe('buildSearchRequest', () => {
    it('converts to epoch seconds without widening the window', () => {
      const body = buildSearchRequest({}, 1_000_999, 1_000_999 + DAY);
      expect(body.to - body.from).to.equal(DAY / 1000);
    });

    it('normalizes severities and drops empty filters', () => {
      const body = buildSearchRequest(
        {severity: ['ERROR', 'warning'], filter: {category: ['  '], requestId: ['r1']}, keywords: ' '},
        0,
        HOUR,
      );
      expect(body.severity).to.deep.equal(['error', 'warn']);
      expect(body.filter).to.deep.equal({requestId: ['r1']});
      expect(body).not.to.have.property('keywords');
    });

    it('rejects unknown severities', () => {
      expect(() => buildSearchRequest({severity: ['loud']}, 0, HOUR)).to.throw(TypeError, /Unknown severity/);
    });
  });

  describe('resolveLogsWindow', () => {
    const now = new Date('2026-12-03T12:00:00Z');

    it('defaults to the last hour', () => {
      const w = resolveLogsWindow({}, {now});
      expect(w.to.getTime()).to.equal(now.getTime());
      expect(now.getTime() - w.from.getTime()).to.equal(60 * 60 * 1000);
      expect(w.defaulted).to.equal(true);
    });

    it('reads from until now', () => {
      const w = resolveLogsWindow({from: '3d'}, {now});
      expect(now.getTime() - w.from.getTime()).to.equal(3 * DAY);
      expect(w.to.getTime()).to.equal(now.getTime());
    });

    it('derives a bound from window', () => {
      const w = resolveLogsWindow({from: '2026-12-01T00:00:00Z', window: '1h'}, {now});
      expect(w.to.toISOString()).to.equal('2026-12-01T01:00:00.000Z');
    });

    it('clamps from to the retention floor', () => {
      const w = resolveLogsWindow({from: '30d'}, {now});
      expect(w.clampedFrom).to.equal(true);
      expect(now.getTime() - w.from.getTime()).to.be.lessThan(15 * DAY);
    });

    it('rejects all three bounds', () => {
      expect(() => resolveLogsWindow({from: '1h', to: '0m', window: '1h'}, {now})).to.throw(RangeError);
    });
  });

  describe('apiEntryToLogEntry', () => {
    it('maps to a LogEntry with structured fields', () => {
      const result = apiEntryToLogEntry(entry({stackTrace: 'java.lang.Error\n\tat x', stackTraceId: 'st1'}));
      expect(result.level).to.equal('ERROR');
      expect(result.timestamp).to.equal('2026-12-03 14:27:52.386 GMT');
      expect(result.file).to.equal('custom.payments');
      expect(result.message).to.equal('Order 1 payment failed\njava.lang.Error\n\tat x');
      expect(result.source).to.equal('api');
      expect(result.stackTraceId).to.equal('st1');
      expect(result.raw).to.match(/^\[2026-12-03 14:27:52\.386 GMT\] ERROR ShopAPIServlet/);
    });

    it('falls back to the first stack trace line without a message', () => {
      const result = apiEntryToLogEntry(entry({message: undefined, stackTrace: 'java.lang.Error\n\tat x'}));
      expect(result.message).to.equal('java.lang.Error\n\tat x');
    });

    it('applies the path normalizer', () => {
      const result = apiEntryToLogEntry(entry(), (m) => m.toUpperCase());
      expect(result.message).to.equal('ORDER 1 PAYMENT FAILED');
    });
  });

  describe('logEntryKey', () => {
    it('ignores logEntryId', () => {
      expect(logEntryKey(entry({logEntryId: 'log_a'}))).to.equal(logEntryKey(entry({logEntryId: 'log_b'})));
    });
  });

  describe('prefixesToQueries', () => {
    it('maps severity, custom, and category prefixes', () => {
      const {queries, unmapped} = prefixesToQueries(['error', 'customerror', 'custom-', 'jobs', 'custom-halyard']);
      expect(queries).to.deep.equal([
        {severity: ['error'], notFilter: {category: ['custom']}},
        {severity: ['error'], filter: {category: ['custom']}},
        {filter: {category: ['custom']}},
        {filter: {category: ['job']}},
      ]);
      expect(unmapped).to.deep.equal(['custom-halyard']);
    });
  });

  describe('mergeQueries', () => {
    it('narrows severities and skips disjoint ones', () => {
      expect(mergeQueries({severity: ['error']}, {severity: ['ERROR', 'warn']})?.severity).to.deep.equal(['error']);
      expect(mergeQueries({severity: ['error']}, {severity: ['warn']})).to.equal(undefined);
    });

    it('merges filters', () => {
      const merged = mergeQueries({filter: {category: ['custom']}}, {filter: {requestId: ['r']}, keywords: 'x'});
      expect(merged).to.deep.equal({filter: {category: ['custom'], requestId: ['r']}, keywords: 'x'});
    });
  });

  describe('searchLogEntries', () => {
    it('sends the query and returns the page', async () => {
      let body: LogsApiSearchRequest | undefined;
      let url: URL | undefined;
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          body = (await request.json()) as LogsApiSearchRequest;
          url = new URL(request.url);
          return HttpResponse.json(page([entry()]));
        }),
      );
      const result = await searchLogEntries(
        ctx,
        {keywords: 'timeout', severity: ['ERROR']},
        {from: 0, to: HOUR, limit: 5},
      );
      expect(result.data).to.have.length(1);
      expect(body).to.deep.equal({from: 0, to: 3600, keywords: 'timeout', severity: ['error']});
      expect(url?.searchParams.get('limit')).to.equal('5');
    });

    it('throws a typed error with the problem fields', async () => {
      server.use(
        http.post(`${BASE}/log-entries/search`, () =>
          HttpResponse.json(
            {
              type: 'https://api.commercecloud.salesforce.com/documentation/error/v1/errors/invalid-advanced-query',
              title: 'Bad Request',
              detail: 'Invalid advanced query: unknown-field.',
              reason: 'unknown-field',
              token: 'foo',
            },
            {status: 400},
          ),
        ),
      );
      try {
        await searchLogEntries(ctx, {advanced: 'foo:bar'}, {from: 0, to: HOUR});
        expect.fail('should throw');
      } catch (error) {
        expect(error).to.be.instanceOf(LogsApiRequestError);
        const err = error as LogsApiRequestError;
        expect(err.type).to.equal('invalid-advanced-query');
        expect(err.reason).to.equal('unknown-field');
        expect(err.token).to.equal('foo');
        expect(err.isUnavailable).to.equal(false);
        expect(err.message).to.contain('token: foo');
      }
    });

    it('retries 429 responses', async () => {
      let calls = 0;
      server.use(
        http.post(`${BASE}/log-entries/search`, () => {
          calls++;
          if (calls === 1) return new HttpResponse(null, {status: 429, headers: {'Retry-After': '0'}});
          return HttpResponse.json(page([]));
        }),
      );
      await searchLogEntries(ctx, {}, {from: 0, to: HOUR});
      expect(calls).to.equal(2);
    });

    it('marks 403 as unavailable', async () => {
      server.use(
        http.post(`${BASE}/log-entries/search`, () =>
          HttpResponse.json({title: 'Forbidden', detail: 'Missing scope'}, {status: 403}),
        ),
      );
      const err = (await searchLogEntries(ctx, {}, {from: 0, to: HOUR}).catch((error) => error)) as LogsApiRequestError;
      expect(err.isUnavailable).to.equal(true);
      expect(err.message).to.contain('sfcc.logs');
    });

    it('reports a token request refused for its scopes as unavailable', async () => {
      const refuse = async (): Promise<never> => {
        throw new AccountManagerTokenError(
          'Failed to get access token: 400 Bad Request',
          400,
          JSON.stringify({error: 'invalid_scope', error_description: 'Invalid scopes: sfcc.logs'}),
        );
      };
      const auth = {fetch: refuse, getAuthorizationHeader: refuse} as unknown as AuthStrategy;
      const refused = {...ctx, client: createLogsClient({shortCode: SHORT_CODE, tenantId: TENANT_ID}, auth)};
      const err = (await searchLogEntries(refused, {}, {from: 0, to: HOUR}).catch((error) => error)) as Error;
      expect(err).to.be.instanceOf(LogsApiRequestError);
      expect((err as LogsApiRequestError).isUnavailable).to.equal(true);
      expect(err.message).to.contain('Logs API unavailable');
    });
  });

  describe('retryDelayMs', () => {
    it('uses Retry-After seconds, then exponential backoff', () => {
      expect(retryDelayMs(new Response(null, {headers: {'Retry-After': '2'}}), 0)).to.equal(2000);
      expect(retryDelayMs(new Response(null), 2)).to.equal(4000);
    });
  });

  describe('searchLogEntriesRange', () => {
    it('splits wide ranges into 24-hour windows, newest first', async () => {
      const windows: Array<[number, number]> = [];
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          const body = (await request.json()) as LogsApiSearchRequest;
          windows.push([body.from, body.to]);
          return HttpResponse.json(page([entry({timestamp: body.to * 1000 - 1})]));
        }),
      );
      const to = 10 * DAY;
      const result = await searchLogEntriesRange(ctx, {}, {from: to - 2.5 * DAY, to, maxEntries: 10});
      expect(windows).to.deep.equal([
        [(to - DAY) / 1000, to / 1000],
        [(to - 2 * DAY) / 1000, (to - DAY) / 1000],
        [(to - 2.5 * DAY) / 1000, (to - 2 * DAY) / 1000],
      ]);
      expect(result.entries).to.have.length(3);
      expect(result.total).to.equal(3);
      expect(result.truncated).to.equal(false);
    });

    it('pages within a window and stops at maxEntries', async () => {
      const offsets: string[] = [];
      server.use(
        http.post(`${BASE}/log-entries/search`, ({request}) => {
          const url = new URL(request.url);
          offsets.push(url.searchParams.get('offset')!);
          const limit = Number(url.searchParams.get('limit'));
          return HttpResponse.json(
            page(
              Array.from({length: limit}, () => entry()),
              1000,
            ),
          );
        }),
      );
      const result = await searchLogEntriesRange(ctx, {}, {from: 0, to: HOUR, maxEntries: 7, pageSize: 3});
      expect(offsets).to.deep.equal(['0', '3', '6']);
      expect(result.entries).to.have.length(7);
      expect(result.truncated).to.equal(true);
    });
  });

  describe('searchLogEntriesRange cursor', () => {
    // A fake API over a fixed set of entries: newest first, second-granular
    // bounds (to inclusive), and the 10,000 offset + limit cap.
    function fakeApi(all: LogsApiEntry[]) {
      const sorted = [...all].sort((a, b) => b.timestamp - a.timestamp);
      const requests: Array<{from: number; limit: number; offset: number; to: number}> = [];
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          const url = new URL(request.url);
          const body = (await request.json()) as LogsApiSearchRequest;
          const offset = Number(url.searchParams.get('offset'));
          const limit = Number(url.searchParams.get('limit'));
          requests.push({from: body.from, to: body.to, offset, limit});
          if (offset + limit > 10_000 || body.to - body.from > 86_400) {
            return HttpResponse.json({title: 'Bad Request'}, {status: 400});
          }
          const matches = sorted.filter((e) => e.timestamp >= body.from * 1000 && e.timestamp < (body.to + 1) * 1000);
          return HttpResponse.json(
            page(matches.slice(offset, offset + limit), Math.min(matches.length, 10_000), {
              totalIsCapped: matches.length > 10_000,
            }),
          );
        }),
      );
      return requests;
    }

    function entriesAt(count: number, startMs: number, stepMs: number): LogsApiEntry[] {
      return Array.from({length: count}, (_, i) => entry({timestamp: startMs + i * stepMs, message: `m${i}`}));
    }

    async function readAll(query: LogsApiQuery, options: {from: number; maxEntries: number; to: number}) {
      const pages = [];
      let result = await searchLogEntriesRange(ctx, query, options);
      pages.push(result);
      while (result.nextCursor) {
        result = await searchLogEntriesRange(ctx, query, {cursor: result.nextCursor, maxEntries: options.maxEntries});
        pages.push(result);
        if (pages.length > 200) throw new Error('runaway paging');
      }
      return pages;
    }

    it('pages through a range exactly once, newest first', async () => {
      const to = 10 * DAY;
      fakeApi(entriesAt(250, to - 2 * DAY + 500, 690_001));
      const pages = await readAll({}, {from: to - 2 * DAY, to, maxEntries: 40});
      const messages = pages.flatMap((p) => p.entries.map((e) => e.message));
      expect(messages).to.have.length(250);
      expect(new Set(messages).size).to.equal(250);
      const times = pages.flatMap((p) => p.entries.map((e) => e.timestamp));
      expect(times).to.deep.equal([...times].sort((a, b) => b - a));
      expect(pages.reduce((sum, p) => sum + p.total, 0)).to.equal(250);
      expect(pages.at(-1)!.truncated).to.equal(false);
      expect(pages[0].truncated).to.equal(true);
    });

    it('reads past the 10,000-entry cap of a window', async () => {
      // 12,000 entries in one hour, several per second.
      const to = 10 * DAY;
      const requests = fakeApi(entriesAt(12_000, to - HOUR, 300));
      const pages = await readAll({}, {from: to - HOUR, to, maxEntries: 5000});
      const messages = pages.flatMap((p) => p.entries.map((e) => e.message));
      expect(messages).to.have.length(12_000);
      expect(new Set(messages).size).to.equal(12_000);
      expect(pages.every((p) => p.cappedWindows.length === 0)).to.equal(true);
      expect(requests.every((r) => r.offset + r.limit <= 10_000)).to.equal(true);
    });

    it('rejects a cursor for another query', async () => {
      const to = 10 * DAY;
      fakeApi(entriesAt(20, to - HOUR, 1000));
      const first = await searchLogEntriesRange(ctx, {keywords: 'a'}, {from: to - HOUR, to, maxEntries: 5});
      expect(first.nextCursor).to.be.a('string');
      const error = await searchLogEntriesRange(ctx, {keywords: 'b'}, {cursor: first.nextCursor, maxEntries: 5}).catch(
        (error_: unknown) => error_,
      );
      expect(error).to.be.instanceOf(TypeError);
      const bad = await searchLogEntriesRange(ctx, {}, {cursor: 'nope', maxEntries: 5}).catch(
        (error_: unknown) => error_,
      );
      expect((bad as Error).message).to.contain('Invalid cursor');
    });

    it('pages stack trace entries with a cursor', async () => {
      const to = 10 * DAY;
      server.use(
        http.get(`${BASE}/stack-traces/st1/log-entries`, ({request}) => {
          const url = new URL(request.url);
          const offset = Number(url.searchParams.get('offset'));
          const limit = Number(url.searchParams.get('limit'));
          const all = entriesAt(30, to - HOUR, 1000).reverse();
          return HttpResponse.json(page(all.slice(offset, offset + limit), 30));
        }),
      );
      const first = await getStackTraceLogEntriesRange(ctx, 'st1', {from: to - HOUR, to, maxEntries: 20});
      const second = await getStackTraceLogEntriesRange(ctx, 'st1', {cursor: first.nextCursor, maxEntries: 20});
      expect(first.entries).to.have.length(20);
      expect(second.entries).to.have.length(10);
      expect(second.nextCursor).to.equal(undefined);
    });
  });

  describe('getLogEntry and stack traces', () => {
    it('gets one entry', async () => {
      server.use(http.get(`${BASE}/log-entries/log_abc`, () => HttpResponse.json(entry({message: 'one'}))));
      const result = await getLogEntry(ctx, 'log_abc');
      expect(result.message).to.equal('one');
    });

    it('reports an unknown reference as not unavailable', async () => {
      server.use(
        http.get(`${BASE}/log-entries/log_x`, () =>
          HttpResponse.json({type: 'https://x/errors/log-entry-not-found', title: 'Not Found'}, {status: 404}),
        ),
      );
      const err = (await getLogEntry(ctx, 'log_x').catch((error) => error)) as LogsApiRequestError;
      expect(err.status).to.equal(404);
      expect(err.isUnavailable).to.equal(false);
    });

    it('gets stack trace entries across windows', async () => {
      let calls = 0;
      server.use(
        http.get(`${BASE}/stack-traces/st1/log-entries`, ({request}) => {
          calls++;
          const url = new URL(request.url);
          expect(Number(url.searchParams.get('to')) - Number(url.searchParams.get('from'))).to.be.at.most(86_400);
          const timestamp = Number(url.searchParams.get('to')) * 1000 - 1;
          return HttpResponse.json(page([entry({stackTraceId: 'st1', timestamp})]));
        }),
      );
      const result = await getStackTraceLogEntriesRange(ctx, 'st1', {from: 0, to: 2 * DAY});
      expect(calls).to.equal(2);
      expect(result.entries).to.have.length(2);
    });
  });

  describe('getRecentApiLogs', () => {
    it('merges prefix queries newest first and reports unmapped prefixes', async () => {
      const bodies: LogsApiSearchRequest[] = [];
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          const body = (await request.json()) as LogsApiSearchRequest;
          bodies.push(body);
          const isCustom = Boolean(body.filter?.category);
          return HttpResponse.json(
            page([entry({timestamp: isCustom ? 2000 : 1000, category: isCustom ? 'custom.x' : 'internal'})]),
          );
        }),
      );
      const result = await getRecentApiLogs(ctx, {
        prefixes: ['error', 'customerror', 'custom-foo'],
        query: {keywords: 'boom'},
        maxEntries: 10,
      });
      expect(bodies).to.have.length(2);
      expect(bodies.every((b) => b.keywords === 'boom')).to.equal(true);
      expect(result.entries.map((e) => e.category)).to.deep.equal(['custom.x', 'internal']);
      expect(result.unmappedPrefixes).to.deep.equal(['custom-foo']);
    });

    it('uses the query alone without prefixes', async () => {
      let body: LogsApiSearchRequest | undefined;
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          body = (await request.json()) as LogsApiSearchRequest;
          return HttpResponse.json(page([]));
        }),
      );
      await getRecentApiLogs(ctx, {query: {filter: {requestId: ['r1']}}});
      expect(body?.filter).to.deep.equal({requestId: ['r1']});
      expect(body).not.to.have.property('severity');
    });
  });

  describe('tailLogEntries', () => {
    it('delivers initial entries oldest first and dedupes repeats across polls', async () => {
      const now = Date.now();
      const older = entry({timestamp: now - 2000, message: 'older'});
      const newer = entry({timestamp: now - 1000, message: 'newer'});
      const live = entry({timestamp: now + 10, message: 'live'});
      let calls = 0;
      server.use(
        http.post(`${BASE}/log-entries/search`, () => {
          calls++;
          // First call: initial entries. Later calls: the overlap re-reads the same entries.
          const data = calls === 1 ? [newer, older] : [{...live, logEntryId: `log_${calls}`}, newer, older];
          return HttpResponse.json(page(data));
        }),
      );
      const messages: string[] = [];
      const tail = await tailLogEntries(
        ctx,
        {severity: ['error']},
        {
          lastEntries: 2,
          pollInterval: 1,
          onEntry: (e) => messages.push(e.message),
        },
      );
      // MIN poll interval is 2s; stop once two polls have run.
      await new Promise((resolve) => setTimeout(resolve, 4500));
      await tail.stop();
      expect(messages).to.deep.equal(['older', 'newer', 'live']);
      expect(calls).to.be.at.least(3);
    }).timeout(10_000);

    it('stops on permission errors', async () => {
      server.use(http.post(`${BASE}/log-entries/search`, () => HttpResponse.json({title: 'Forbidden'}, {status: 403})));
      const errors: Error[] = [];
      const tail = await tailLogEntries(ctx, {}, {lastEntries: 1, onError: (e) => errors.push(e)});
      await tail.done;
      expect(errors).to.have.length(1);
      expect((errors[0] as LogsApiRequestError).status).to.equal(403);
    });
  });

  describe('watchLogs with the Logs API', () => {
    it('buffers API entries and reports unmapped prefixes', async () => {
      const bodies: LogsApiSearchRequest[] = [];
      server.use(
        http.post(`${BASE}/log-entries/search`, async ({request}) => {
          bodies.push((await request.json()) as LogsApiSearchRequest);
          return HttpResponse.json(page([entry({timestamp: Date.now() - 1000, message: 'recent'})]));
        }),
      );
      const watch = await watchLogs({} as never, {
        prefixes: ['customerror', 'custom-foo'],
        lastEntries: 1,
        api: {context: ctx, query: {filter: {requestId: ['r1']}}},
      });
      try {
        expect(watch.source).to.equal('api');
        expect(watch.unmappedPrefixes).to.deep.equal(['custom-foo']);
        const batch = await watch.poll();
        expect(batch.entries.map((e) => e.message)).to.deep.equal(['recent']);
        expect(bodies[0].filter).to.deep.equal({category: ['custom'], requestId: ['r1']});
        expect(bodies[0].severity).to.deep.equal(['error']);
      } finally {
        await watch.stop();
      }
    });
  });
});
