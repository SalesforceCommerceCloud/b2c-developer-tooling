/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import {createLogsClient, WebDavClient, type LogsApiEntry} from '@salesforce/b2c-tooling-sdk/clients';
import type {LogsApiContext} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {
  captureArgsFromSearchLogPayload,
  markSearchLog,
  pickSearchLogQueries,
  readSearchLog,
  readSearchLogFromLogsApi,
  createSearchLogParser,
  listServerLogs,
  markServerLogs,
  parseSearchLogFiles,
  readSearchLogSinceMark,
  searchLogAttributeId,
  searchLogAvailability,
  searchLogPayloadDiff,
  summarizeSearchLog,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';

const HOST = 'test.demandware.net';
const BASE = `https://${HOST}/on/demandware.servlet/webdav/Sites`;

const LOGS_BASE =
  'https://kv7kzm78.api.commercecloud.salesforce.com/observability/logs/v1/organizations/f_ecom_zzxy_prd/application';

const SF = 'PipelineCallServlet|101|Sites-RefArch-Site|Search-Show|PipelineCall|sess1';
const GRID = 'PipelineCallServlet|101|Sites-RefArch-Site|Search-UpdateGrid|PipelineCall|sess1';
const API = 'ShopAPIServlet|202|Sites-RefArch-Site|/search/shopper-search/v1/product-search|GET|x|req1';

const line = (sec: number, level: string, thread: string, logger: string, msg: string) =>
  `[2026-01-01 10:00:${String(sec).padStart(2, '0')}.000 GMT] ${level} ${thread} ${logger} [] ${msg}`;

/** A server log with a storefront search served by ACS, a native API search, and noise. */
const LOG = [
  line(0, 'INFO', 'main', 'com.x.Other', 'unrelated line'),
  line(1, 'DEBUG', SF, 'com.x.ControllerMgrImpl', 'Executing controller: Search-Show'),
  line(1, 'DEBUG', SF, 'com.x.Search', 'Searching in category: root'),
  line(1, 'DEBUG', SF, 'com.x.Search', '[api|default|Red  Dress] using effective search mode: SEMANTIC'),
  line(1, 'DEBUG', SF, 'com.x.CimulateAuth', '[api|default|red dress] Cimulate product search request: payload={}'),
  line(
    1,
    'DEBUG',
    SF,
    'com.x.Cimulate',
    '[api|default|red dress] Cimulate product search request: payload={"page_size":24,"session_data":{"id":"c1"},"facet_filters":{"available_only":["true"],"brand":["Acme"]}}',
  ),
  line(1, 'DEBUG', SF, 'com.x.Cimulate', 'Cimulate product search: endpoint=https://search.cimulate.ai/v1, x'),
  line(
    3,
    'DEBUG',
    SF,
    'com.x.Cimulate',
    'Cimulate product search response: totalHits=12 payload={"facets":[{"field":"brand"},{"field":"color"}]}',
  ),
  line(3, 'DEBUG', SF, 'com.x.Cimulate', 'Cimulate product search response product IDs: [p1, p2]'),
  line(3, 'DEBUG', SF, 'com.x.Cimulate', 'Cimulate product search response facet IDs: [brand]'),
  line(3, 'DEBUG', SF, 'com.x.Search', 'Search returned 12 total hits, 2 hits'),
  line(3, 'WARN', SF, 'com.x.Search', 'search slow, token=abc123 kept out'),
  line(3, 'DEBUG', SF, 'com.x.Search', '[api|default|red dress|content] using effective search mode: LEXICAL'),
  line(4, 'DEBUG', GRID, 'com.x.ControllerMgrImpl', 'Executing controller: Search-UpdateGrid'),
  line(4, 'DEBUG', GRID, 'com.x.Search', '[api|default|red dress] using effective search mode: SEMANTIC'),
  line(5, 'DEBUG', API, 'com.x.Search', '[api|default|red dress] using effective search mode: LEXICAL'),
  line(5, 'DEBUG', API, 'com.x.Search', 'Search returned 30 total hits, 24 hits'),
  line(6, 'INFO', 'pool-1', 'io.CircuitBreakerStateMachine', "CircuitBreaker 'cimulate' changed state to OPEN"),
].join('\n');

describe('operations/search/storefront-log', () => {
  describe('createSearchLogParser', () => {
    it('keeps the searches, the ACS calls and the events, without session data and secrets', () => {
      const parser = createSearchLogParser();
      for (const l of LOG.split('\n')) parser.line(l);
      const log = parser.result();
      expect(log).to.include({schemaVersion: 1, kind: 'search-log'});
      expect(log.window).to.deep.equal({from: '2026-01-01T10:00:01.000Z', to: '2026-01-01T10:00:06.000Z'});
      expect(log.searches.map((s) => [s.source, s.pipeline, s.request, s.mode])).to.deep.equal([
        ['storefront', 'Search-Show', 2, 'SEMANTIC'],
        ['storefront', 'Search-UpdateGrid', 4, 'SEMANTIC'],
        ['api', 'productSearch', 5, 'LEXICAL'],
      ]);
      const [show] = log.searches;
      expect(show).to.deep.include({
        query: 'Red  Dress',
        category: 'root',
        endpoint: 'search.cimulate.ai',
        total: 12,
        inPage: 2,
      });
      expect(show.calls).to.deep.equal([
        {
          time: '2026-01-01T10:00:01.000Z',
          payload: {page_size: 24, facet_filters: {available_only: ['true'], brand: ['Acme']}},
          totalHits: 12,
          ms: 2000,
          facetFields: ['brand', 'color'],
          productIds: ['p1', 'p2'],
          facetIds: ['brand'],
          warnings: ['WARN: search slow, token=… kept out'],
        },
      ]);
      expect(log.events).to.deep.equal([
        {
          time: '2026-01-01T10:00:06.000Z',
          kind: 'circuit-breaker',
          message: "CircuitBreaker 'cimulate' changed state to OPEN",
        },
      ]);
    });
  });

  it('summarizes a query on the storefront and through the API', () => {
    const parser = createSearchLogParser();
    for (const l of LOG.split('\n')) parser.line(l);
    const log = parser.result();
    const storefront = summarizeSearchLog(log, ' red dress ');
    expect(storefront).to.deep.include({
      searches: 2,
      pipelines: ['Search-Show', 'Search-UpdateGrid'],
      modes: {SEMANTIC: 2},
      engine: 'acs',
      category: 'root',
      total: 12,
      calls: 1,
      answered: 1,
      unanswered: 0,
      maxMs: 2000,
      avgMs: 2000,
      semanticWithoutCall: 1,
    });
    expect(storefront?.product?.productIds).to.deep.equal(['p1', 'p2']);
    expect(summarizeSearchLog(log, 'red dress', 'api')).to.deep.include({engine: 'native', total: 30, calls: 0});
    expect(summarizeSearchLog(log, 'jam')).to.equal(undefined);
  });

  describe('capture options from an ACS payload', () => {
    it('maps attributes to Shopper Search API IDs', () => {
      expect(searchLogAttributeId('category_id')).to.equal('cgid');
      expect(searchLogAttributeId('brand')).to.equal('brand');
      expect(searchLogAttributeId('color_displayvalue')).to.equal('c_color');
      expect(searchLogAttributeId('size', ['size'])).to.equal('size');
    });

    it('reads the availability rule', () => {
      expect(searchLogAvailability({facet_filters: {available_only: 'true'}})).to.deep.equal({
        orderableOnly: true,
        field: 'available_only',
      });
      expect(
        searchLogAvailability({facet_filters: {available_excluding_searchable_if_unavailable: [true]}}),
      ).to.deep.equal({orderableOnly: false, field: 'available_excluding_searchable_if_unavailable'});
      expect(searchLogAvailability(undefined)).to.deep.equal({orderableOnly: false, field: undefined});
    });

    it('builds the capture arguments and notes', () => {
      const result = captureArgsFromSearchLogPayload({
        page_size: 24,
        sorting_options: ['price-asc'],
        currency: 'USD',
        locale: 'en_US',
        facet_filters: {
          available_only: ['true'],
          available_excluding_searchable_if_unavailable: ['true'],
          color: ['Red', 'Blue'],
        },
        range_filters: [
          {field: 'price', gte: 10, lte: 50},
          {name: 'rating', min: 4},
        ],
        exclude_facet_filters: {brand: ['x']},
        pricebooks: ['usd-list'],
      });
      expect(result.args).to.deep.equal([
        '--limit',
        '24',
        '--sort',
        'price-asc',
        '--currency',
        'USD',
        '--locale',
        'en_US',
        '--refine',
        'orderable_only=true',
        '--refine',
        'c_color=Red|Blue',
        '--refine',
        'price=(10..50)',
      ]);
      expect(result.notes).to.deep.equal([
        'range filter on rating has no Shopper Search API equivalent',
        'exclusion filters have no Shopper Search API equivalent',
        'price books usd-list come from the site',
      ]);
    });

    it('lists the fields two payloads differ on', () => {
      expect(
        searchLogPayloadDiff(
          {page_size: 24, facet_filters: {color: ['a', 'b']}, session_data: {x: 1}},
          {page_size: 12, facet_filters: {color: ['b', 'a']}, query: 'x'},
        ),
      ).to.deep.equal(['page_size', 'query']);
    });
  });

  describe('pickSearchLogQueries', () => {
    const queries = ['blue shirt', 'shirt', 'gift for a runner', 'jacket', 'shrit', 'xzqk', 'boots', 'red dress'];

    it('picks one search per role after the sort searches', () => {
      const list = ['dress', 'dres', 'long red dress', 'sneakers', 'qqqq', 'black boots', 'jacket'];
      expect(
        pickSearchLogQueries(list, {
          sortQueries: ['long red dress', 'black boots'],
          last: [{query: 'jacket', error: 'x'}],
        }),
      ).to.deep.equal([
        {query: 'long red dress', why: 'sort search'},
        {query: 'black boots', why: 'sort search'},
        {query: 'dress', why: 'product type'},
        {query: 'dres', why: 'misspelling'},
        {query: 'qqqq', why: 'nonsense control'},
        {query: 'jacket', why: 'failed last run'},
      ]);
    });

    it('leaves out redirected searches and adds one that failed in the last run', () => {
      const picks = pickSearchLogQueries(queries, {
        last: [
          {query: 'shirt', redirected: '/c/shirts'},
          {query: 'boots', status: 0},
        ],
      });
      expect(picks.map((p) => [p.query, p.why])).to.deep.equal([
        ['gift for a runner', 'descriptive'],
        ['jacket', 'product type'],
        ['xzqk', 'nonsense control'],
        ['boots', 'failed last run'],
      ]);
    });

    it('takes given searches in list order, or all of them', () => {
      expect(pickSearchLogQueries(queries, {given: ['JACKET', 'shirt']})).to.deep.equal([
        {query: 'shirt', why: 'given'},
        {query: 'jacket', why: 'given'},
      ]);
      expect(() => pickSearchLogQueries(queries, {given: ['socks']})).to.throw('not in the query list: socks');
      expect(pickSearchLogQueries(queries, {all: true})).to.have.length(queries.length);
      expect(pickSearchLogQueries(['xzqk shrit'], {})).to.deep.equal([{query: 'xzqk shrit', why: 'first'}]);
    });
  });

  it('parses log files on disk', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-search-log-'));
    try {
      const file = path.join(dir, 'server-blade1-20260101.log');
      fs.writeFileSync(file, `${LOG}\n`);
      const log = await parseSearchLogFiles([file]);
      expect(log.searches).to.have.length(3);
      expect(log.source).to.deep.equal({files: [{name: 'server-blade1-20260101.log'}]});
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  describe('over WebDAV', () => {
    const server = setupServer();
    let webdav: WebDavClient;
    let files: Record<string, string>;
    let ranges: string[];
    let fail: (name: string) => number | undefined;

    before(() => server.listen({onUnhandledRequest: 'error'}));
    after(() => server.close());
    afterEach(() => server.resetHandlers());

    beforeEach(() => {
      webdav = new WebDavClient(HOST, new MockAuthStrategy());
      ranges = [];
      fail = () => undefined;
      files = {};
      server.use(
        http.all(`${BASE}/Logs/internal/*`, ({request}) => {
          const url = new URL(request.url);
          const name = decodeURIComponent(url.pathname.split('/').pop()!);
          if (request.method === 'PROPFIND') {
            const entries = [
              '<D:response><D:href>/on/demandware.servlet/webdav/Sites/Logs/internal/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>',
              ...Object.entries({...files, 'ccp-blade1.log': 'x'}).map(
                ([n, content]) =>
                  `<D:response><D:href>/on/demandware.servlet/webdav/Sites/Logs/internal/${n}</D:href><D:propstat><D:prop><D:displayname>${n}</D:displayname><D:resourcetype/><D:getcontentlength>${Buffer.byteLength(content)}</D:getcontentlength><D:getlastmodified>Thu, 01 Jan 2026 10:00:00 GMT</D:getlastmodified></D:prop></D:propstat></D:response>`,
              ),
            ];
            return new HttpResponse(
              `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${entries.join('')}</D:multistatus>`,
              {
                status: 207,
                headers: {'Content-Type': 'application/xml'},
              },
            );
          }
          const status = fail(name);
          if (status) return new HttpResponse(null, {status});
          const range = request.headers.get('Range')!;
          ranges.push(`${name} ${range}`);
          const [, a, b] = range.match(/bytes=(\d+)-(\d+)/)!;
          const body = Buffer.from(files[name]).subarray(Number(a), Number(b) + 1);
          return new HttpResponse(body, {status: 206});
        }),
      );
    });

    it('marks the server log files', async () => {
      files = {'server-blade1-20260101.log': 'abc'};
      const mark = await markServerLogs(webdav, HOST);
      expect(mark.server).to.equal(HOST);
      expect(mark.files).to.deep.equal([
        {name: 'internal/server-blade1-20260101.log', size: 3, lastModified: 'Thu, 01 Jan 2026 10:00:00 GMT'},
      ]);
    });

    it('reports a refused login or a missing permission', async () => {
      for (const [status, message] of [
        [401, 'WebDAV login failed (HTTP 401)'],
        [403, 'WebDAV access denied (HTTP 403)'],
        [500, 'Listing the logs failed: HTTP 500'],
      ] as const) {
        server.use(http.all(`${BASE}/Logs/internal/*`, () => new HttpResponse(null, {status})));
        try {
          await listServerLogs(webdav);
          expect.fail('expected an error');
        } catch (error) {
          expect((error as Error).message).to.include(message);
        }
      }
    });

    it('reads from the mark, skipping the partial first line, and whole files that are new or rotated', async () => {
      const old = 'x'.repeat(10);
      files = {
        'server-blade1-20260101.log': `${old}partial line\n${LOG}\n`,
        'server-blade2-20260101.log': `${LOG}\n`,
        'server-blade3-20260101.log': 'short\n',
      };
      const mark = {
        markedAt: '2026-01-01T09:59:00.000Z',
        server: HOST,
        files: [
          {name: 'internal/server-blade1-20260101.log', size: 15},
          {name: 'internal/server-blade3-20260101.log', size: 1000},
        ],
      };
      const result = await readSearchLogSinceMark(webdav, mark, HOST);
      expect(result.searches).to.have.length(6);
      expect(ranges.map((r) => r.split(' ')[0])).to.have.members([
        'server-blade1-20260101.log',
        'server-blade2-20260101.log',
        'server-blade3-20260101.log',
      ]);
      const [one, two, three] = result.source.files;
      expect(one).to.include({name: 'internal/server-blade1-20260101.log', from: 15});
      expect(one.bytes).to.equal(Buffer.byteLength(files['server-blade1-20260101.log']) - 15);
      expect(two).to.include({from: 0});
      expect(three).to.include({from: 0, size: 6});
      expect(result.source).to.include({server: HOST, markedAt: '2026-01-01T09:59:00.000Z'});
      expect(result.nextMark.files.map((f) => f.size)).to.deep.equal(
        Object.values(files).map((c) => Buffer.byteLength(c)),
      );
    });

    it('stops at the until mark and skips files that did not grow', async () => {
      files = {'server-blade1-20260101.log': `${LOG}\n${LOG}\n`};
      const size = Buffer.byteLength(`${LOG}\n`);
      const name = 'internal/server-blade1-20260101.log';
      const result = await readSearchLogSinceMark(webdav, {files: []}, HOST, {
        until: {markedAt: '2026-01-01T10:01:00.000Z', server: HOST, files: [{name, size}]},
      });
      expect(result.searches).to.have.length(3);
      expect(result.source.until).to.equal('2026-01-01T10:01:00.000Z');
      const none = await readSearchLogSinceMark(webdav, {files: [{name, size: 2 * size}]}, HOST);
      expect(none.source.files).to.deep.equal([]);
    });

    it('caps a file at maxBytes', async () => {
      files = {'server-blade1-20260101.log': `${LOG}\n`};
      const result = await readSearchLogSinceMark(webdav, undefined, HOST, {maxBytes: 100});
      expect(result.source.files[0]).to.include({capped: true});
      expect(ranges).to.deep.equal(['server-blade1-20260101.log bytes=0-99']);
    });

    it('skips a part that fails 3 times, and stops a file on a refused read or an ignored range', async () => {
      files = {
        'server-blade1-20260101.log': `${LOG}\n`,
        'server-blade2-20260101.log': `${LOG}\n`,
        'server-blade3-20260101.log': `${LOG}\n`,
      };
      fail = (name) => ({'server-blade1-20260101.log': 503, 'server-blade2-20260101.log': 403})[name];
      const waits: number[] = [];
      server.use(
        http.all(`${BASE}/Logs/internal/server-blade3-20260101.log`, ({request}) =>
          request.method === 'GET' ? new HttpResponse('all of it', {status: 200}) : undefined,
        ),
      );
      const result = await readSearchLogSinceMark(webdav, undefined, HOST, {
        sleep: async (ms) => {
          waits.push(ms);
        },
      });
      expect(waits).to.deep.equal([1000, 2000]);
      const [one, two, three] = result.source.files;
      expect(one).to.include({skippedParts: 1, skippedBytes: Buffer.byteLength(LOG) + 1, partError: 'HTTP 503'});
      expect(one).not.to.have.property('error');
      expect(two.error).to.equal(
        'Reading internal/server-blade2-20260101.log: HTTP 403 (check the WebDAV login and its Logs access)',
      );
      expect(three.error).to.equal(
        'Reading internal/server-blade3-20260101.log: the server ignored the byte range (HTTP 200)',
      );
      expect(result.searches).to.deep.equal([]);
    });

    it('stops the read after maxSeconds', async () => {
      files = {'server-blade1-20260101.log': `${LOG}\n`, 'server-blade2-20260101.log': `${LOG}\n`};
      const result = await readSearchLogSinceMark(webdav, undefined, HOST, {maxSeconds: -1});
      expect(result.source.files).to.have.length(1);
      expect(result.source.files[0].error).to.equal('stopped after -1 s (--max-seconds); the rest was not read');
    });

    describe('through the Logs API, or the debug log over WebDAV', () => {
      const FROM = '2026-01-01T10:00:00.000Z';
      const UNTIL = {markedAt: '2026-01-01T10:01:00.000Z', server: HOST};
      let logsApi: LogsApiContext;
      let bodies: Array<Record<string, unknown>>;
      let apiStatus: number | undefined;
      let apiEntries: LogsApiEntry[];

      /** The fixture lines as Logs API entries, newest first like the API. */
      const toEntries = (text: string): LogsApiEntry[] =>
        text
          .split('\n')
          .map((l, i) => {
            const [, time, level, thread, category, message] = l.match(/^\[(.+) GMT\] (\w+) (\S+) (\S+) \[\] (.*)$/)!;
            return {
              logEntryId: `e${i}`,
              timestamp: Date.parse(`${time.replace(' ', 'T')}Z`),
              severity: level.toLowerCase(),
              category,
              thread,
              message,
            } as LogsApiEntry;
          })
          .reverse();

      beforeEach(() => {
        logsApi = {
          client: createLogsClient({shortCode: 'kv7kzm78', tenantId: 'zzxy_prd'}, new MockAuthStrategy()),
          tenantId: 'zzxy_prd',
          shortCode: 'kv7kzm78',
        };
        bodies = [];
        apiStatus = undefined;
        apiEntries = toEntries(LOG);
        server.use(
          http.post(`${LOGS_BASE}/log-entries/search`, async ({request}) => {
            if (apiStatus) return HttpResponse.json({title: 'Forbidden'}, {status: apiStatus});
            const body = (await request.json()) as {advanced?: string; severity?: string[]};
            bodies.push(body);
            const phrases = [...(body.advanced ?? '').matchAll(/text:(?:"([^"]+)"|(\S+))/g)].map((m) => m[1] ?? m[2]);
            const data = apiEntries.filter((e) =>
              body.severity ? body.severity.includes(e.severity) : phrases.some((p) => e.message?.includes(p)),
            );
            return HttpResponse.json({data, limit: 500, offset: 0, total: data.length});
          }),
        );
      });

      it('reads the search lines between the marks, after the entries settle', async () => {
        const waits: number[] = [];
        const result = await readSearchLogFromLogsApi(logsApi, {markedAt: FROM}, HOST, {
          until: UNTIL,
          sleep: async (ms) => {
            waits.push(ms);
          },
        });
        expect(waits).to.deep.equal([]);
        expect(bodies.map((b) => [b.from, b.to])).to.deep.equal([
          [Date.parse(FROM) / 1000, Date.parse(UNTIL.markedAt) / 1000],
          [Date.parse(FROM) / 1000, Date.parse(UNTIL.markedAt) / 1000],
        ]);
        expect(bodies[0].advanced).to.include('text:"Cimulate product search"');
        expect(bodies[1].severity).to.deep.equal(['warn', 'error', 'fatal']);
        expect(result.searches.map((s) => [s.source, s.pipeline, s.mode])).to.deep.equal([
          ['storefront', 'Search-Show', 'SEMANTIC'],
          ['storefront', 'Search-UpdateGrid', 'SEMANTIC'],
          ['api', 'productSearch', 'LEXICAL'],
        ]);
        expect(result.searches[0].calls[0]).to.include({totalHits: 12, ms: 2000});
        expect(result.searches[0].calls[0].warnings).to.deep.equal(['WARN: search slow, token=… kept out']);
        expect(result.events).to.have.length(1);
        expect(result.source.files).to.deep.equal([{name: 'Logs API', entries: 17}]);

        const now = new Date().toISOString();
        await readSearchLogFromLogsApi(logsApi, {markedAt: FROM}, HOST, {
          until: {markedAt: now, server: HOST},
          sleep: async (ms) => {
            waits.push(ms);
          },
        });
        expect(waits).to.have.length(1);
        expect(waits[0]).to.be.within(29_000, 30_000);
      });

      it('marks for the Logs API with the file sizes, so the read can fall back', async () => {
        files = {'server-blade1-20260101.log': 'abc'};
        const auto = await markSearchLog({server: HOST, webdav, logsApi}, 'auto');
        expect(auto).to.deep.include({via: 'api'});
        expect(auto.mark.files).to.have.length(1);
        const api = await markSearchLog({server: HOST, webdav, logsApi}, 'api');
        expect(api.mark).not.to.have.property('files');
        const none = await markSearchLog({server: HOST, webdav}, 'auto');
        expect(none.via).to.equal('webdav');
        await markSearchLog({server: HOST, webdav}, 'api').then(
          () => expect.fail('expected an error'),
          (error: Error) => expect(error.message).to.include('The Logs API needs'),
        );
        server.use(http.all(`${BASE}/Logs/internal/*`, () => new HttpResponse(null, {status: 403})));
        const denied = await markSearchLog({server: HOST, webdav, logsApi}, 'auto');
        expect(denied.warning).to.include('cannot fall back to WebDAV');
      });

      it('uses the Logs API with auto, and falls back to WebDAV without it, when it is refused or finds nothing', async () => {
        files = {'server-blade1-20260101.log': `${LOG}\n`};
        const mark = {markedAt: FROM, server: HOST, files: []};
        const opts = {until: UNTIL};

        const api = await readSearchLog({server: HOST, webdav, logsApi}, mark, 'auto', opts);
        expect(api).to.deep.include({via: 'api'});
        expect(api).not.to.have.property('fallback');
        expect(ranges).to.deep.equal([]);

        const noClient = await readSearchLog({server: HOST, webdav}, mark, 'auto', opts);
        expect(noClient).to.deep.include({via: 'webdav'});
        expect(noClient.fallback).to.include('The Logs API needs');
        expect(noClient.searches).to.have.length(3);

        apiEntries = [];
        const empty = await readSearchLog({server: HOST, webdav, logsApi}, mark, 'auto', opts);
        expect(empty).to.deep.include({via: 'webdav', fallback: 'The Logs API returned no search lines.'});

        apiStatus = 403;
        const refused = await readSearchLog({server: HOST, webdav, logsApi}, mark, 'auto', opts);
        expect(refused.via).to.equal('webdav');
        expect(refused.fallback).to.match(/^The Logs API is not available/);
        await readSearchLog({server: HOST, webdav, logsApi}, mark, 'api', opts).then(
          () => expect.fail('expected an error'),
          (error: Error) => expect(error.name).to.equal('LogsApiRequestError'),
        );
        await readSearchLog({server: HOST, webdav, logsApi}, {markedAt: FROM, server: HOST}, 'auto', opts).then(
          () => expect.fail('expected an error'),
          (error: Error) => expect(error.message).to.include('The mark has no log file sizes'),
        );
      });
    });
  });
});
