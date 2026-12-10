/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Reads the search lines of the instance's internal server log.
 *
 * The platform writes `Logs/internal/server-*.log` when debug logging is on. Per search request
 * it records the engine that served it (SEMANTIC is Agentic Commerce Search, LEXICAL is native
 * search), each request to the ACS search service (Cimulate) with its payload, the hits and facet
 * IDs it returned, how long it took, and slow calls or errors. These functions keep only those
 * lines; the raw log is never written.
 *
 * @module operations/search/storefront-log
 */
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {HTTPError} from '../../errors/http-error.js';
import type {WebDavClient} from '../../clients/webdav.js';
import type {LogsApiEntry} from '../../clients/logs.js';
import {logEntryKey} from '../logs/api/adapter.js';
import {LogsApiRequestError} from '../logs/api/errors.js';
import {searchLogEntriesRange, type LogsApiContext, type LogsApiQuery} from '../logs/api/search.js';

/** The log folder, relative to `Logs/`. */
const LOG_DIR = 'internal/';

/** Default most bytes read per file: 2048 MB. */
export const DEFAULT_SEARCH_LOG_MAX_MB = 2048;

/** Default most seconds a read takes: 600. */
export const DEFAULT_SEARCH_LOG_MAX_SECONDS = 600;

/** Default time without data before a part request is aborted: 60 seconds. */
export const DEFAULT_SEARCH_LOG_IDLE_MS = 60_000;

/** Bytes per range request. */
const PART = 4 * 2 ** 20;

/** Range requests in flight per file. */
const PARALLEL = 8;

/** One `internal/server-*.log` file. */
export interface ServerLogFile {
  /** Path relative to `Logs/`, for example `internal/server-blade1-20260101.log`. */
  name: string;
  /** Size in bytes. */
  size: number;
  /** Last modified, as WebDAV reports it. */
  lastModified?: string;
}

/**
 * The size of each server log file at one moment, taken before (or right after) the searches. A
 * mark for the Logs API alone has the time only: without `files`, the log cannot be read over
 * WebDAV from it.
 */
export interface ServerLogMark {
  markedAt: string;
  server: string;
  files?: ServerLogFile[];
}

/** One request to the ACS search service. */
export interface SearchLogCall {
  time: string;
  /** The request payload, without session_data. */
  payload?: Record<string, unknown>;
  totalHits?: number;
  ms?: number;
  facetFields?: string[];
  productIds?: string[];
  facetIds?: string[];
  slow?: boolean;
  errors?: string[];
  warnings?: string[];
}

/** One search request: a storefront controller or a Shopper Search API productSearch. */
export interface SearchLogSearch {
  time: string;
  source: 'api' | 'storefront';
  /** The controller (Search-Show, Search-UpdateGrid, ...) or productSearch. */
  pipeline: string;
  /** Counts the requests in the log; searches with the same number belong to one request. */
  request: number;
  query: string;
  category?: string;
  /** The effective search mode, for example SEMANTIC or LEXICAL. */
  mode: string;
  calls: SearchLogCall[];
  endpoint?: string;
  total?: number;
  inPage?: number;
  warnings?: string[];
}

/** A log line outside a search, such as a circuit breaker state change. */
export interface SearchLogEvent {
  time: string;
  kind: 'circuit-breaker';
  message: string;
}

/** What was read from one file. */
export interface SearchLogFileRead {
  name: string;
  /** The byte the read started at. */
  from?: number;
  /** Bytes written since the mark. */
  size?: number;
  /** Bytes read. */
  bytes?: number;
  /** Only the first `maxBytes` were read. */
  capped?: boolean;
  /** Parts that failed 3 times and were skipped. */
  skippedParts?: number;
  skippedBytes?: number;
  partError?: string;
  /** Why the read of the file stopped early. */
  error?: string;
  /** Log entries read (Logs API). */
  entries?: number;
}

/** The search lines of a log, in the `search-log` layout. */
export interface SearchLog {
  schemaVersion: 1;
  kind: 'search-log';
  window: {from?: string; to?: string};
  searches: SearchLogSearch[];
  events: SearchLogEvent[];
  source: {
    server?: string;
    markedAt?: string;
    until?: string;
    readAt?: string;
    seconds?: number;
    files: SearchLogFileRead[];
  };
}

/** The outcome of {@link readSearchLogSinceMark}: the log, and where the read stopped. */
export interface SearchLogReadResult extends SearchLog {
  nextMark: ServerLogMark;
}

/** Options for {@link readSearchLogSinceMark}. */
export interface ReadSearchLogOptions {
  /** Most bytes read per file (default {@link DEFAULT_SEARCH_LOG_MAX_MB} MB). */
  maxBytes?: number;
  /** Most seconds the read takes; what was read is kept (default {@link DEFAULT_SEARCH_LOG_MAX_SECONDS}). */
  maxSeconds?: number;
  /** A mark taken right after the searches: the read stops there instead of at the size now. */
  until?: ServerLogMark;
  /** Aborts a part request after this long without data (default {@link DEFAULT_SEARCH_LOG_IDLE_MS}). */
  idleMs?: number;
  /** Replaces the wait between retries (tests). */
  sleep?: (ms: number) => Promise<void>;
}

const logPath = (name: string): string => `Logs/${name.split('/').map(encodeURIComponent).join('/')}`;

/**
 * Lists the `internal/server-*.log` files with their sizes.
 *
 * @param webdav - WebDAV client of the instance
 * @returns The server log files
 * @throws Error with a login or access message on HTTP 401 or 403
 */
export async function listServerLogs(webdav: WebDavClient): Promise<ServerLogFile[]> {
  let entries;
  try {
    entries = await webdav.propfind(logPath(LOG_DIR), '1');
  } catch (error) {
    if (!(error instanceof HTTPError)) throw error;
    const {status} = error.response;
    if (status === 401) throw new Error('WebDAV login failed (HTTP 401): check the username and access key.');
    if (status === 403)
      throw new Error(
        'WebDAV access denied (HTTP 403): the user needs read access to Logs (WebDAV Client Permissions).',
      );
    throw new Error(`Listing the logs failed: HTTP ${status}`);
  }
  const files: ServerLogFile[] = [];
  for (const entry of entries) {
    const name = decodeURIComponent(entry.href).split('/').pop() ?? '';
    if (!/^server-.*\.log$/.test(name)) continue;
    files.push({
      name: `${LOG_DIR}${name}`,
      size: entry.contentLength ?? 0,
      lastModified: entry.lastModified?.toUTCString(),
    });
  }
  return files;
}

/**
 * Records the size of each server log file now, before the searches.
 *
 * @param webdav - WebDAV client of the instance
 * @param server - Instance host, kept in the mark
 * @returns The mark
 */
export async function markServerLogs(webdav: WebDavClient, server: string): Promise<ServerLogMark> {
  return {markedAt: new Date().toISOString(), server, files: await listServerLogs(webdav)};
}

interface RangeStats {
  skipped: number;
  skippedBytes: number;
  lastError?: string;
  timedOut: boolean;
}

/**
 * The bytes start..end-1 of a log file, as buffers in order, {@link PARALLEL} parts in flight. A
 * request is aborted when no data arrives for `idleMs` (a stalled connection), not after a fixed
 * time, so a slow but moving download finishes. A part that fails 3 times is skipped.
 */
async function* ranges(
  webdav: WebDavClient,
  name: string,
  start: number,
  end: number,
  {
    deadline,
    stats,
    idleMs,
    sleep,
  }: {deadline: number; idleMs: number; sleep: (ms: number) => Promise<void>; stats: RangeStats},
): AsyncGenerator<Buffer> {
  const fetchPart = async (
    a: number,
    b: number,
  ): Promise<{buf?: Buffer; error?: unknown; ok?: boolean; status: number}> => {
    const ctl = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const idle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(new Error(`no data for ${idleMs / 1000} s`)), idleMs);
    };
    idle();
    try {
      const r = await webdav.request(logPath(name), {
        headers: {'Accept-Encoding': 'identity', Range: `bytes=${a}-${b - 1}`},
        signal: ctl.signal,
      });
      if (r.status !== 206) return {status: r.status, ok: r.ok};
      const chunks: Buffer[] = [];
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        idle();
        chunks.push(Buffer.from(c));
      }
      return {status: 206, buf: Buffer.concat(chunks)};
    } catch (error) {
      return {status: 0, error: ctl.signal.reason ?? error};
    } finally {
      clearTimeout(timer);
    }
  };
  const get = async (a: number, b: number): Promise<Buffer | undefined> => {
    for (let attempt = 1; ; attempt++) {
      if (Date.now() > deadline) {
        stats.timedOut = true;
        return undefined;
      }
      const res = await fetchPart(a, b);
      if (res.status === 206) return res.buf;
      if (res.ok) throw new Error(`Reading ${name}: the server ignored the byte range (HTTP ${res.status})`);
      if (res.status === 401 || res.status === 403)
        throw new Error(`Reading ${name}: HTTP ${res.status} (check the WebDAV login and its Logs access)`);
      if (attempt >= 3) {
        stats.skipped += 1;
        stats.skippedBytes += b - a;
        stats.lastError = `HTTP ${res.status || (res.error as Error | undefined)?.message}`;
        return Buffer.from('\n'); // keeps the lines on both sides of the gap apart
      }
      await sleep(1000 * attempt);
    }
  };
  const queue: Array<Promise<Buffer | undefined>> = [];
  let next = start;
  const fill = () => {
    while (queue.length < PARALLEL && next < end && !stats.timedOut) {
      const a = next;
      const b = Math.min(end, a + PART);
      next = b;
      const p = get(a, b);
      p.catch(() => {}); // awaited below, in order
      queue.push(p);
    }
  };
  fill();
  while (queue.length > 0) {
    const buf = await queue.shift();
    if (buf === undefined) break; // past the deadline
    fill();
    yield buf;
  }
}

/** Feeds the lines of a stream to the parser; skips a first partial line; counts the bytes. */
async function feed(
  stream: Readable,
  parser: SearchLogParser,
  {skipFirst = false, counter = {bytes: 0}}: {counter?: {bytes: number}; skipFirst?: boolean} = {},
): Promise<number> {
  let first = skipFirst;
  const rl = createInterface({input: stream, crlfDelay: Infinity});
  for await (const line of rl) {
    counter.bytes += Buffer.byteLength(line) + 1;
    if (first) {
      first = false;
      if (!line.startsWith('[')) continue;
    }
    parser.line(line);
  }
  return counter.bytes;
}

/**
 * Reads what was written to the server log files since the mark and keeps the search lines.
 *
 * Each file is read from its marked size, a new file (a new day or app server) from the start,
 * and a file that is now smaller than marked (rotated) whole, up to its size in `until` or now, so
 * a log that keeps growing is not followed. Each range is fetched over WebDAV in 4 MB parts, 8 at
 * a time, and parsed in order. A part that fails 3 times is skipped (its lines are missing) rather
 * than ending the read. A file stops after `maxBytes`, the whole read after `maxSeconds`; what was
 * read is kept.
 *
 * @param webdav - WebDAV client of the instance
 * @param mark - The mark taken before the searches
 * @param server - Instance host, kept in the result
 * @param options - Limits and the end mark
 * @returns The search log, with the mark where the read stopped
 */
export async function readSearchLogSinceMark(
  webdav: WebDavClient,
  mark: Partial<ServerLogMark> | undefined,
  server: string,
  options: ReadSearchLogOptions = {},
): Promise<SearchLogReadResult> {
  const {
    maxBytes = DEFAULT_SEARCH_LOG_MAX_MB * 2 ** 20,
    maxSeconds = DEFAULT_SEARCH_LOG_MAX_SECONDS,
    until,
    idleMs = DEFAULT_SEARCH_LOG_IDLE_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options;
  const started = Date.now();
  const deadline = started + maxSeconds * 1000;
  const now = until?.files ?? (await listServerLogs(webdav));
  const before = new Map((mark?.files ?? []).map((f) => [f.name, f.size]));
  const parser = createSearchLogParser();
  const read: SearchLogFileRead[] = [];
  for (const f of now) {
    const from = before.get(f.name) ?? 0;
    // A file that was there before and is now smaller was rotated; read it whole.
    const start = f.size < from ? 0 : from;
    if (f.size <= start) continue;
    const end = Math.min(f.size, start + maxBytes); // exclusive
    // A broken connection keeps what was read so far instead of failing the whole read.
    const counter = {bytes: 0};
    const stats: RangeStats = {skipped: 0, skippedBytes: 0, timedOut: false};
    let error: string | undefined;
    try {
      await feed(Readable.from(ranges(webdav, f.name, start, end, {deadline, stats, idleMs, sleep})), parser, {
        skipFirst: start > 0,
        counter,
      });
    } catch (error_) {
      error = (error_ as Error).message;
    }
    if (stats.timedOut) error = `stopped after ${maxSeconds} s (--max-seconds); ${error ?? 'the rest was not read'}`;
    read.push({
      name: f.name,
      from: start,
      size: f.size - start,
      bytes: counter.bytes,
      ...(f.size - start > maxBytes && !error && !stats.timedOut && {capped: true}),
      ...(stats.skipped > 0 && {
        skippedParts: stats.skipped,
        skippedBytes: stats.skippedBytes,
        partError: stats.lastError,
      }),
      ...(error && {error}),
    });
    if (stats.timedOut) break;
  }
  return {
    ...parser.result(),
    source: {
      server,
      markedAt: mark?.markedAt,
      until: until?.markedAt,
      readAt: new Date().toISOString(),
      seconds: Math.round((Date.now() - started) / 1000),
      files: read,
    },
    nextMark: {markedAt: new Date().toISOString(), server, files: now},
  };
}

/**
 * Keeps the search lines of server log files already on disk.
 *
 * @param paths - Log files
 * @returns The search log
 */
export async function parseSearchLogFiles(paths: string[]): Promise<SearchLog> {
  const parser = createSearchLogParser();
  for (const p of paths) await feed(createReadStream(p), parser);
  return {...parser.result(), source: {files: paths.map((p) => ({name: p.split('/').pop()!}))}};
}

// --- Parsing -------------------------------------------------------------------------------------

const LINE = /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+) GMT\] (\w+) (\S+) (\S+) \[[^\]]*\]\s+(.*)$/;
const TAG = /^\[(?:api|untagged)\|[^|\]]*\|([^\]]*)\]\s*(.*)$/;
const toIso = (t: string): string => `${t.replace(' ', 'T')}Z`;
const MAIN = new Set(['Search-Show', 'Search-UpdateGrid', 'Search-ShowAjax']);

/**
 * Who sent a log line: a storefront controller (PipelineCallServlet|id|site|Pipeline|...) or a
 * Shopper Search API request (ShopAPIServlet|id|site|/path|method|...|requestId).
 */
function threadOf(t: string): undefined | {key: string; pipeline: string; source: 'api' | 'storefront'} {
  const p = t.split('|');
  if (p[0] === 'PipelineCallServlet' && p[3]?.startsWith('Search-'))
    return {source: 'storefront', pipeline: p[3], key: p.slice(0, 4).join('|') + '|' + (p[5] ?? '')};
  if (p[0] === 'ShopAPIServlet' && p[3]?.includes('/product-search'))
    return {source: 'api', pipeline: 'productSearch', key: t};
  return undefined;
}

function jsonAfter(msg: string, marker: string): Record<string, unknown> | undefined {
  const i = msg.indexOf(marker);
  if (i < 0) return undefined;
  try {
    return JSON.parse(msg.slice(i + marker.length)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

const listAfter = (msg: string, marker: string): string[] =>
  msg
    .slice(msg.indexOf(marker) + marker.length)
    .replaceAll(/^\s*\[|\]\s*$/g, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const clean = (s: unknown): string =>
  String(s)
    .replaceAll(/(token|authorization|bearer|secret|password)\S*/gi, '$1=…')
    .slice(0, 300);

/** Reads log lines one at a time; {@link SearchLogParser.result} returns what was kept. */
export interface SearchLogParser {
  line(line: string): void;
  result(): Omit<SearchLog, 'source'>;
}

interface ThreadState {
  request: number;
  start: string;
  category?: string;
  search?: SearchLogSearch;
}

/**
 * Creates the parser of the search lines.
 *
 * It keeps, per search request, the effective search mode, the category, the ACS requests with
 * their payload (without session_data), totals, product and facet IDs and timings, the total the
 * search returned, slow calls and errors, and search warnings. Content searches are left out.
 * Tokens, passwords and secrets are redacted from kept messages.
 *
 * @returns A parser
 */
export function createSearchLogParser(): SearchLogParser {
  const searches: SearchLogSearch[] = [];
  const events: SearchLogEvent[] = [];
  const threads = new Map<string, ThreadState>();
  let requests = 0;
  let first: string | undefined;
  let last: string | undefined;
  const stateOf = (key: string, time: string): ThreadState => {
    let s = threads.get(key);
    if (!s) {
      s = {request: ++requests, start: time};
      threads.set(key, s);
    }
    return s;
  };
  return {
    line(line: string): void {
      if (line.charCodeAt(0) !== 91) return; // '['
      const quick =
        line.includes('|Search-') || line.includes('/product-search') || line.includes('CircuitBreakerStateMachine');
      if (!quick) return;
      const m = line.match(LINE);
      if (!m) return;
      const [, t, level, thread, logger, msg] = m;
      const time = toIso(t);
      first ??= time;
      last = time;
      const th = threadOf(thread);
      if (!th) {
        if (/changed state|State transition/i.test(msg))
          events.push({time, kind: 'circuit-breaker', message: clean(msg)});
        return;
      }
      const st = stateOf(th.key, time);
      // A new storefront request on the same thread and session starts with its controller.
      if (logger.endsWith('ControllerMgrImpl') && msg.startsWith('Executing controller:')) {
        st.request = ++requests;
        st.search = undefined;
        return;
      }
      if (logger.includes('CimulateAuth') || logger.includes('XSearchEncoder')) return;
      const tagged = msg.match(TAG);
      const text = tagged ? tagged[2] : msg;
      if (tagged && tagged[1].includes('|')) return; // content search: [api|default|q|content]
      if (text.startsWith('Searching in category:')) {
        st.category = text.slice(22).trim();
        if (st.category === 'null') st.category = undefined;
        return;
      }
      if (text.startsWith('using effective search mode:')) {
        st.search = {
          time,
          source: th.source,
          pipeline: th.pipeline,
          request: st.request,
          query: tagged?.[1] ?? '',
          ...(st.category && {category: st.category}),
          mode: text.split(':')[1].trim(),
          calls: [],
        };
        st.category = undefined;
        searches.push(st.search);
        return;
      }
      const s = st.search;
      if (!s) return;
      const call = s.calls.at(-1);
      if (text.startsWith('Cimulate product search request:')) {
        const payload = jsonAfter(text, 'payload=');
        if (payload) delete payload.session_data;
        s.calls.push({time, ...(payload && {payload})});
      } else if (text.startsWith('Cimulate product search:') && text.includes('endpoint=')) {
        s.endpoint = text.match(/endpoint=https?:\/\/([^/\s,]+)/)?.[1];
      } else if (text.startsWith('Cimulate product search response:') && call) {
        call.totalHits = Number(text.match(/totalHits=(\d+)/)?.[1]);
        call.ms = Date.parse(time) - Date.parse(call.time);
        const resp = jsonAfter(text, 'payload=') as undefined | {facets?: Array<{field: string}>};
        if (resp?.facets) call.facetFields = resp.facets.map((f) => f.field);
      } else if (text.startsWith('Cimulate product search response product IDs:') && call) {
        call.productIds = listAfter(text, 'product IDs:');
      } else if (text.startsWith('Cimulate product search response facet IDs:') && call) {
        call.facetIds = listAfter(text, 'facet IDs:');
      } else if (/^Search returned \d+ total hits/.test(text)) {
        const [, total, inPage] = text.match(/(\d+) total hits, (\d+) hits/) ?? [];
        s.total = Number(total);
        s.inPage = Number(inPage);
      } else if (logger.includes('CircuitBreaker') && /recorded an exception/.test(text)) {
        const slow = /SlowCall/.test(text);
        if (/cimulate/i.test(text) && call) {
          if (slow) call.slow = true;
          else (call.errors ??= []).push(clean(text));
        }
      } else if ((level === 'WARN' || level === 'ERROR') && /cimulate|search/i.test(logger + text)) {
        const target = call ?? s;
        target.warnings ??= [];
        target.warnings.push(`${level}: ${clean(text)}`);
      }
    },
    result() {
      return {schemaVersion: 1, kind: 'search-log', window: {from: first, to: last}, searches, events};
    },
  };
}

// --- Per query -----------------------------------------------------------------------------------

const norm = (q: unknown): string =>
  String(q ?? '')
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, ' ');

/** What the log says about one query; see {@link summarizeSearchLog}. */
export interface SearchLogQuerySummary {
  query: string;
  searches: number;
  pipelines: string[];
  /** Results-page searches per effective search mode. */
  modes: Record<string, number>;
  /** The engine of the results-page searches: acs (SEMANTIC), native, mixed, or none. */
  engine: 'acs' | 'mixed' | 'native' | 'none';
  category?: string;
  total?: number;
  endpoint?: string;
  calls: number;
  answered: number;
  unanswered: number;
  slow: number;
  errors: string[];
  warnings: string[];
  maxMs?: number;
  avgMs?: number;
  /** SEMANTIC results-page searches without an ACS request. */
  semanticWithoutCall: number;
  /** The main product call: the first ACS call of the first results-page search. */
  product?: SearchLogCall;
}

/**
 * Summarizes the searches of one query: the engine of each results-page search, the requests to
 * ACS, and the main product call.
 *
 * @param log - The search log
 * @param query - The query (compared without case and extra spaces)
 * @param source - storefront (default) or api
 * @returns The summary, or undefined when the log has no search for the query
 */
export function summarizeSearchLog(
  log: Pick<SearchLog, 'searches'> | undefined,
  query: string,
  source: 'api' | 'storefront' = 'storefront',
): SearchLogQuerySummary | undefined {
  const all = (log?.searches ?? []).filter((s) => s.source === source && norm(s.query) === norm(query));
  if (all.length === 0) return undefined;
  const main = all.filter((s) => source === 'api' || MAIN.has(s.pipeline));
  const modes: Record<string, number> = {};
  for (const s of main) modes[s.mode] = (modes[s.mode] ?? 0) + 1;
  const calls = all.flatMap((s) => s.calls.map((c) => ({...c, pipeline: s.pipeline})));
  const answered = calls.filter((c) => Number.isFinite(c.totalHits));
  const ms = answered.map((c) => c.ms).filter((n): n is number => Number.isFinite(n));
  const firstMain = main.find((s) => s.calls.length > 0) ?? main[0];
  const product = firstMain?.calls[0];
  const kinds = Object.keys(modes);
  return {
    query,
    searches: all.length,
    pipelines: [...new Set(all.map((s) => s.pipeline))],
    modes,
    engine: kinds.length === 0 ? 'none' : kinds.length > 1 ? 'mixed' : kinds[0] === 'SEMANTIC' ? 'acs' : 'native',
    ...(firstMain?.category && {category: firstMain.category}),
    total: firstMain?.total,
    endpoint: all.find((s) => s.endpoint)?.endpoint,
    calls: calls.length,
    answered: answered.length,
    unanswered: calls.length - answered.length,
    slow: calls.filter((c) => c.slow).length,
    errors: [...new Set(calls.flatMap((c) => c.errors ?? []))],
    warnings: [...new Set([...all.flatMap((s) => s.warnings ?? []), ...calls.flatMap((c) => c.warnings ?? [])])],
    ...(ms.length > 0 && {maxMs: Math.max(...ms), avgMs: Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)}),
    semanticWithoutCall: main.filter((s) => s.mode === 'SEMANTIC' && s.calls.length === 0).length,
    ...(product && {product}),
  };
}

// --- The storefront's ACS payload as b2c search capture options ----------------------------------

/** Shopper Search API system attributes; other attributes are custom (c_). */
const SYSTEM = new Set(['brand', 'manufacturerName', 'manufacturerSKU', 'name', 'UPC', 'EAN', 'ID', 'unit']);
/** Facet filters the API adds itself. */
const AUTO = new Set(['available_excluding_searchable_if_unavailable']);

/** An ACS request payload, as far as the capture options use it. */
export interface SearchLogPayload {
  page_size?: number;
  sorting_options?: string[];
  currency?: string;
  locale?: string;
  facet_filters?: Record<string, unknown>;
  range_filters?: Array<{field?: string; gte?: number; lte?: number; max?: number; min?: number; name?: string}>;
  exclude_facet_filters?: Record<string, unknown>;
  pricebooks?: string[];
  [key: string]: unknown;
}

/**
 * A storefront or ACS attribute name as the Shopper Search API attribute ID: system attributes
 * as they are, custom ones with c_. The attribute IDs the API returned settle which is which.
 *
 * @param field - Attribute name, with or without `_displayvalue`
 * @param knownIds - Attribute IDs the Shopper Search API returned
 * @returns The attribute ID
 */
export function searchLogAttributeId(field: string, knownIds: string[] = []): string {
  const known = new Set(knownIds);
  const a = String(field).replace(/_displayvalue$/, '');
  if (a === 'category_id' || a === 'cgid') return 'cgid';
  if (known.has(`c_${a}`)) return `c_${a}`;
  if (known.has(a) || SYSTEM.has(a)) return a;
  return `c_${a}`;
}

/**
 * The availability rule of an ACS request: available_only asks for orderable products only (the
 * API's orderable_only=true); available_excluding_searchable_if_unavailable keeps unavailable
 * products marked searchable if unavailable, which the API does itself without orderable_only.
 *
 * @param payload - ACS request payload
 * @returns Whether only orderable products were asked for, and the field that said so
 */
export function searchLogAvailability(payload: SearchLogPayload | undefined): {
  field?: string;
  orderableOnly: boolean;
} {
  const ff = payload?.facet_filters ?? {};
  const on = (k: string) =>
    ([] as unknown[])
      .concat(ff[k] ?? [])
      .map(String)
      .includes('true');
  if (on('available_only')) return {orderableOnly: true, field: 'available_only'};
  if (on('available_excluding_searchable_if_unavailable'))
    return {orderableOnly: false, field: 'available_excluding_searchable_if_unavailable'};
  return {orderableOnly: false, field: undefined};
}

/**
 * The `b2c search capture` options that ask the Shopper Search API what the storefront asked ACS:
 * page size, sort, currency, locale, facet filters and the price range. Notes list what has no
 * Shopper Search API equivalent.
 *
 * @param payload - ACS request payload
 * @param knownIds - Attribute IDs the Shopper Search API returned
 * @returns The command line arguments and notes
 */
export function captureArgsFromSearchLogPayload(
  payload: SearchLogPayload,
  knownIds: string[] = [],
): {args: string[]; notes: string[]} {
  const idOf = (field: string) => searchLogAttributeId(field, knownIds);
  const args: string[] = [];
  const notes: string[] = [];
  if (payload.page_size) args.push('--limit', String(payload.page_size));
  if (payload.sorting_options?.[0]) args.push('--sort', payload.sorting_options[0]);
  if (payload.currency) args.push('--currency', payload.currency);
  if (payload.locale) args.push('--locale', payload.locale);
  for (const [field, values] of Object.entries(payload.facet_filters ?? {})) {
    if (AUTO.has(field)) continue;
    if (field === 'available_only') {
      if (([] as unknown[]).concat(values).map(String).includes('true')) args.push('--refine', 'orderable_only=true');
      continue;
    }
    args.push('--refine', `${idOf(field)}=${([] as unknown[]).concat(values).join('|')}`);
  }
  for (const r of payload.range_filters ?? []) {
    const field = r.field ?? r.name;
    if (field === 'price') args.push('--refine', `price=(${r.min ?? r.gte ?? ''}..${r.max ?? r.lte ?? ''})`);
    else notes.push(`range filter on ${field} has no Shopper Search API equivalent`);
  }
  if (Object.keys(payload.exclude_facet_filters ?? {}).length > 0)
    notes.push('exclusion filters have no Shopper Search API equivalent');
  if (payload.pricebooks?.length) notes.push(`price books ${payload.pricebooks.join(', ')} come from the site`);
  return {args, notes};
}

/**
 * The fields two ACS payloads differ on, without session data. Arrays compare without order.
 *
 * @param a - A payload
 * @param b - Another payload
 * @returns The dotted field paths that differ, sorted
 */
export function searchLogPayloadDiff(a: object | undefined, b: object | undefined): string[] {
  const flat = (o: object | undefined, p = '', out: Record<string, string> = {}) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (k === 'session_data') continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(v as object, `${p}${k}.`, out);
      else out[`${p}${k}`] = JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
    }
    return out;
  };
  const fa = flat(a);
  const fb = flat(b);
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]).sort();
}

// --- The searches to log -------------------------------------------------------------------------

/** One search picked to load while debug logging is on, and why. */
export interface SearchLogQueryPick {
  query: string;
  /** `sort search`, `descriptive`, `product type`, `misspelling`, `nonsense control`, `failed last run`, `given`, `all`, or `first`. */
  why: string;
}

/** What a search returned in an earlier storefront capture, as {@link pickSearchLogQueries} reads it. */
export interface SearchLogLastResult {
  query?: string;
  status?: number;
  error?: string;
  redirected?: unknown;
}

/** Options for {@link pickSearchLogQueries}. */
export interface PickSearchLogQueriesOptions {
  /** The sort searches of the phase; they are always logged. */
  sortQueries?: string[];
  /** Log these searches instead of picking (each must be in the query list). */
  given?: string[];
  /** Log every search. */
  all?: boolean;
  /** The results of the same phase in the last run. */
  last?: SearchLogLastResult[];
}

const words = (q: string): number => q.trim().split(/\s+/).length;

function editDistance(a: string, b: string): number {
  const d = Array.from({length: a.length + 1}, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/**
 * Picks the few searches to load while debug logging is on. A full debug log grows by gigabytes in
 * minutes and WebDAV reads it at about 1 MB/s, so only a few searches are logged, one per role:
 *
 * - the sort searches: the API sorts are sent with their logged parameters;
 * - a descriptive search (3+ words, or "for", "gift", "something"): ACS is expected to answer it,
 *   so a native answer here is a fallback;
 * - a single-word product type: shows whether the storefront sends it as a category search;
 * - a misspelling (one edit away from a word of another query): typo handling;
 * - a nonsense control (no vowel, or a letter three times in a row): whether ACS answers it;
 * - one search whose page failed or timed out in the last run: whether ACS timed out or did not answer.
 *
 * Searches the storefront redirected in the last run are left out: a redirect has no search. The
 * storefront sends the same parameters for every search, so these are enough to learn them.
 *
 * @param queries - The query list
 * @param options - The sort searches, given searches, and the last run
 * @returns The picks, in order
 * @throws Error when a given search is not in the query list
 */
export function pickSearchLogQueries(
  queries: string[],
  options: PickSearchLogQueriesOptions = {},
): SearchLogQueryPick[] {
  const picks: SearchLogQueryPick[] = [];
  const add = (q: string | undefined, why: string) => {
    if (q && !picks.some((p) => p.query === q)) picks.push({query: q, why});
  };
  if (options.all) {
    for (const q of queries) add(q, 'all');
    return picks;
  }
  if (options.given) {
    const list = options.given.map((q) => q.trim()).filter(Boolean);
    const unknown = list.filter((q) => !queries.some((x) => x.toLowerCase() === q.toLowerCase()));
    if (unknown.length > 0) throw new Error(`--log-query queries not in the query list: ${unknown.join(', ')}`);
    for (const q of queries) if (list.some((x) => x.toLowerCase() === q.toLowerCase())) add(q, 'given');
    return picks;
  }
  const last = options.last ?? [];
  const lastOf = (q: string) => last.find((r) => r.query?.toLowerCase() === q.toLowerCase());
  const pool = queries.filter((q) => !lastOf(q)?.redirected);
  const wordsOf = (q: string) => q.toLowerCase().split(/\s+/);
  const nonsense = (q: string) => wordsOf(q).every((w) => !/[aeiouy]/.test(w) || /(.)\1\1/.test(w));
  // A misspelling: a word one edit away (two for long words) from a word of another query that
  // other queries use as often or more; on a tie, the later query (lists put typos after).
  const uses = (w: string) => pool.filter((x) => wordsOf(x).includes(w)).length;
  const near = (w: string, v: string) => v !== w && v.length > 3 && editDistance(w, v) <= (w.length >= 7 ? 2 : 1);
  const typo = (q: string) =>
    !nonsense(q) &&
    wordsOf(q).some(
      (w) =>
        w.length > 3 &&
        pool.some(
          (x) =>
            x !== q &&
            wordsOf(x).some(
              (v) => near(w, v) && (uses(v) > uses(w) || (uses(v) === uses(w) && pool.indexOf(x) < pool.indexOf(q))),
            ),
        ),
    );
  const intent = (q: string) => words(q) >= 3 || /\b(for|gift|something|ideas?)\b/i.test(q);
  const next = (test: (q: string) => boolean) => pool.find((q) => test(q) && !picks.some((p) => p.query === q));
  const failed = (q: string) => {
    const r = lastOf(q);
    return Boolean(r && (r.status === 0 || r.error));
  };
  for (const q of options.sortQueries ?? []) add(q, 'sort search');
  if (!picks.some((p) => intent(p.query))) add(next(intent), 'descriptive');
  add(
    next((q) => words(q) === 1 && !nonsense(q) && !typo(q) && !failed(q)),
    'product type',
  );
  add(next(typo), 'misspelling');
  add(next(nonsense), 'nonsense control');
  add(next(failed), 'failed last run');
  if (picks.length === 0) for (const q of queries.slice(0, 4)) add(q, 'first');
  return picks;
}

// --- Logs API, or the debug log over WebDAV ------------------------------------------------------

/** Where the search lines are read from: see {@link readSearchLog}. */
export type SearchLogSource = 'api' | 'auto' | 'webdav';

/**
 * The caveat of reading the debug log over WebDAV, shown whenever a read takes that path (chosen,
 * or as the fallback when the Logs API cannot be used).
 */
export const SEARCH_LOG_WEBDAV_CAVEAT =
  'The search lines are read from the debug log over WebDAV. Debug logging in Business Manager writes every system logger\n' +
  '  to the server log, often gigabytes in minutes, and WebDAV reads it at about 1 MB/s, so a read of many searches is slow\n' +
  '  and can time out. Load only a few searches while debug logging is on ("b2c search storefront log pick"), turn it off\n' +
  '  right after them, and keep --max-mb and --max-seconds as limits. An API client with the sfcc.logs scope and\n' +
  '  SFCC_LOGS_API=1 read the same lines through the Logs API (closed beta) instead, without the download.';

/** Why the Logs API cannot be used without an API client. */
export const SEARCH_LOG_NO_LOGS_API =
  'The Logs API needs a short code, tenant ID, and API client credentials (client credentials or JWT) with the sfcc.logs scope.';

/** The clients a mark or a read can use. */
export interface SearchLogClients {
  /** Instance host, kept in the mark and the log. */
  server: string;
  webdav: WebDavClient;
  /** The Logs API, when the instance has an API client, a short code, and a tenant ID. */
  logsApi?: LogsApiContext;
}

/** The outcome of {@link markSearchLog}. */
export interface SearchLogMarkResult {
  mark: ServerLogMark;
  /** Where the read is expected to go: `api` when the Logs API is used, else `webdav`. */
  via: 'api' | 'webdav';
  /** The log file sizes could not be read, so the read cannot fall back to WebDAV. */
  warning?: string;
}

/**
 * Takes the mark before the searches. With the Logs API only the time counts, but with `auto` the
 * log file sizes are recorded too, so the read can fall back to the debug log over WebDAV.
 *
 * @param clients - The WebDAV client, and the Logs API when available
 * @param source - `webdav`, `api`, or `auto` (the Logs API when available)
 * @returns The mark and where the read is expected to go
 */
export async function markSearchLog(
  clients: SearchLogClients,
  source: SearchLogSource = 'webdav',
): Promise<SearchLogMarkResult> {
  if (source === 'api' && !clients.logsApi) throw new Error(SEARCH_LOG_NO_LOGS_API);
  if (source === 'webdav' || !clients.logsApi)
    return {mark: await markServerLogs(clients.webdav, clients.server), via: 'webdav'};
  const mark: ServerLogMark = {markedAt: new Date().toISOString(), server: clients.server};
  if (source === 'api') return {mark, via: 'api'};
  try {
    mark.files = await listServerLogs(clients.webdav);
  } catch (error) {
    return {
      mark,
      via: 'api',
      warning: `The log file sizes could not be read (${(error as Error).message}), so the read cannot fall back to WebDAV.`,
    };
  }
  return {mark, via: 'api'};
}

/** Options for {@link readSearchLogFromLogsApi} and {@link readSearchLog}. */
export interface ReadSearchLogFromLogsApiOptions extends ReadSearchLogOptions {
  /** Most entries read from the Logs API per query (default 20,000). */
  maxEntries?: number;
  /**
   * Wait until this long after the end of the window before reading, so the entries reach the
   * Logs API (default 30,000 ms).
   */
  settleMs?: number;
}

/** The outcome of {@link readSearchLog}: the log, where it was read from, and why it fell back. */
export interface SearchLogSourceReadResult extends SearchLogReadResult {
  via: 'api' | 'webdav';
  /** Why the Logs API was not used, when `auto` fell back to WebDAV. */
  fallback?: string;
}

/**
 * The lines the search-log parser keeps, as Logs API queries: the search messages and circuit
 * breaker lines at any level, and every warning or error (the parser keeps those of a search).
 */
const LOGS_API_SEARCH_QUERIES: LogsApiQuery[] = [
  {
    advanced: [
      '"Executing controller"',
      '"Searching in category"',
      '"effective search mode"',
      '"Cimulate product search"',
      '"Search returned"',
      'CircuitBreaker',
    ]
      .map((t) => `text:${t}`)
      .join(' OR '),
  },
  {severity: ['warn', 'error', 'fatal']},
];

/** A Logs API entry as a server log line, the layout the parser reads. */
function apiEntryLine(e: LogsApiEntry): string {
  const time = new Date(e.timestamp).toISOString().replace('T', ' ').replace('Z', ' GMT');
  return `[${time}] ${e.severity.toUpperCase()} ${e.thread || '-'} ${e.category || '-'} [] ${e.message ?? ''}`;
}

/**
 * Reads the search lines written between the mark and the `until` mark (or now) through the Logs
 * API: the server filters the entries, so nothing large is downloaded. Debug logging must still be
 * on while the searches run.
 *
 * @param logsApi - The Logs API of the instance
 * @param mark - The mark taken before the searches
 * @param server - Instance host, kept in the result
 * @param options - The end mark and the entry limit
 * @returns The search log, with the mark where the read stopped
 * @throws LogsApiRequestError when the API rejects a request
 */
export async function readSearchLogFromLogsApi(
  logsApi: LogsApiContext,
  mark: Pick<ServerLogMark, 'markedAt'>,
  server: string,
  options: ReadSearchLogFromLogsApiOptions = {},
): Promise<SearchLogReadResult> {
  const {
    until,
    maxEntries = 20_000,
    settleMs = 30_000,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options;
  const from = Date.parse(mark.markedAt);
  if (Number.isNaN(from)) throw new Error('The mark has no valid markedAt time.');
  const to = until ? Date.parse(until.markedAt) : Date.now();
  const wait = to + settleMs - Date.now();
  if (wait > 0) await sleep(wait);
  const started = Date.now();
  const seen = new Set<string>();
  const entries: LogsApiEntry[] = [];
  let capped = false;
  for (const query of LOGS_API_SEARCH_QUERIES) {
    const result = await searchLogEntriesRange(logsApi, query, {from, to, maxEntries});
    capped ||= result.truncated;
    // Newest first; reversed, entries of the same millisecond keep the order they were written in.
    for (const e of [...result.entries].reverse()) {
      const key = logEntryKey(e);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(e);
    }
  }
  entries.sort((a, b) => a.timestamp - b.timestamp);
  const parser = createSearchLogParser();
  for (const e of entries) parser.line(apiEntryLine(e));
  return {
    ...parser.result(),
    source: {
      server,
      markedAt: mark.markedAt,
      until: until?.markedAt,
      readAt: new Date().toISOString(),
      seconds: Math.round((Date.now() - started) / 1000),
      files: [{name: 'Logs API', entries: entries.length, ...(capped && {capped: true})}],
    },
    nextMark: {markedAt: new Date().toISOString(), server, ...(until?.files && {files: until.files})},
  };
}

/**
 * Reads the search lines since the mark from the chosen source:
 *
 * - `webdav`: the debug log over WebDAV ({@link readSearchLogSinceMark}); see {@link SEARCH_LOG_WEBDAV_CAVEAT}.
 * - `api`: the Logs API ({@link readSearchLogFromLogsApi}).
 * - `auto`: the Logs API when the instance has an API client; else, or when the API is not
 *   available or finds no search line, the debug log over WebDAV, with the reason in `fallback`.
 *
 * @param clients - The WebDAV client, and the Logs API when available
 * @param mark - The mark taken before the searches
 * @param source - Where to read
 * @param options - Limits and the end mark
 * @returns The search log, where it was read from, and the mark where the read stopped
 */
export async function readSearchLog(
  clients: SearchLogClients,
  mark: ServerLogMark,
  source: SearchLogSource = 'webdav',
  options: ReadSearchLogFromLogsApiOptions = {},
): Promise<SearchLogSourceReadResult> {
  const webdav = async (fallback?: string): Promise<SearchLogSourceReadResult> => {
    if (!mark.files)
      throw new Error(
        `${fallback ? `${fallback} ` : ''}The mark has no log file sizes (it was taken for the Logs API), so the log cannot be read over WebDAV from it. Take a new mark with --source webdav or auto and run the searches again.`,
      );
    const result = await readSearchLogSinceMark(clients.webdav, mark, clients.server, options);
    return {...result, via: 'webdav', ...(fallback && {fallback})};
  };
  if (source === 'webdav') return webdav();
  if (!clients.logsApi) {
    if (source === 'api') throw new Error(SEARCH_LOG_NO_LOGS_API);
    return webdav(SEARCH_LOG_NO_LOGS_API);
  }
  let result: SearchLogReadResult;
  try {
    result = await readSearchLogFromLogsApi(clients.logsApi, mark, clients.server, options);
  } catch (error) {
    if (source === 'api' || !(error instanceof LogsApiRequestError) || !error.isUnavailable) throw error;
    return webdav(`The Logs API is not available (${error.message}).`);
  }
  if (source === 'auto' && result.searches.length === 0 && mark.files)
    return webdav('The Logs API returned no search lines.');
  if (source === 'auto' && !result.nextMark.files) {
    try {
      result.nextMark.files = await listServerLogs(clients.webdav);
    } catch {
      // The next read can still use the Logs API.
    }
  }
  return {...result, via: 'api'};
}
