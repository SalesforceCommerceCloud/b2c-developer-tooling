/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {createHash} from 'node:crypto';
import {toOrganizationId} from '../../../clients/custom-apis.js';
import {createLogsClient} from '../../../clients/logs.js';
import type {
  LogsApiEntry,
  LogsApiEntryResult,
  LogsApiSearchRequest,
  LogsApiSeverity,
  LogsApiTypedFilter,
  LogsClient,
} from '../../../clients/logs.js';
import type {B2CInstance} from '../../../instance/index.js';
import {getLogger} from '../../../logging/logger.js';
import {parseRelativeTime, parseSinceTime} from '../filter.js';
import {AccountManagerTokenError} from '../../../auth/errors.js';
import {LogsApiRequestError, toLogsApiError} from './errors.js';

/** How far back the Logs API retains entries. */
export const LOGS_API_RETENTION_MS = 15 * 24 * 60 * 60 * 1000;
/** Maximum width of a single Logs API search window. */
export const LOGS_API_MAX_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Maximum page size. */
export const LOGS_API_MAX_LIMIT = 500;
/** Maximum `offset + limit` within one search window. */
export const LOGS_API_MAX_RESULT_WINDOW = 10_000;
/** Range searched when no start is given. */
export const LOGS_API_DEFAULT_WINDOW_MS = 60 * 60 * 1000;
/** Margin kept inside the retention floor so edge requests survive clock skew. */
export const LOGS_API_RETENTION_SAFETY_MARGIN_MS = 5 * 60 * 1000;

const SEVERITIES: readonly LogsApiSeverity[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
const MAX_RATE_LIMIT_RETRIES = 3;

/**
 * A Logs API client bound to an organization.
 */
export interface LogsApiContext {
  client: LogsClient;
  /** Tenant ID, with or without the `f_ecom_` prefix. */
  tenantId: string;
  /** Short code, used in error hints. */
  shortCode?: string;
}

/**
 * Creates a {@link LogsApiContext} from an instance, or returns `undefined`
 * when the instance has no short code, tenant ID, or API client credentials.
 */
export function createLogsApiContext(instance: B2CInstance): LogsApiContext | undefined {
  const config = instance.scapiClientConfig;
  if (!config) return undefined;
  return {
    client: createLogsClient({shortCode: config.shortCode, tenantId: config.tenantId}, config.auth),
    tenantId: config.tenantId,
    shortCode: config.shortCode,
  };
}

/**
 * The query part of a search, without the time window.
 */
export interface LogsApiQuery {
  /** Free-text keywords matched against message and stack trace (AND across words). */
  keywords?: string;
  /** Severities to include (case-insensitive: `ERROR` and `error` both work). */
  severity?: string[];
  /** Entries must match every key (OR within a key). */
  filter?: LogsApiTypedFilter;
  /** Entries matching any value of any key are excluded. */
  notFilter?: LogsApiTypedFilter;
  /** Advanced query in the LogCenter query language subset. */
  advanced?: string;
}

/** Normalizes severities to the lowercase API values, rejecting unknown ones. */
export function normalizeSeverities(values: string[] | undefined): LogsApiSeverity[] | undefined {
  if (!values || values.length === 0) return undefined;
  const result = new Set<LogsApiSeverity>();
  for (const value of values) {
    const lower = value.trim().toLowerCase();
    const severity = (lower === 'warning' ? 'warn' : lower) as LogsApiSeverity;
    if (!SEVERITIES.includes(severity)) {
      throw new TypeError(`Unknown severity "${value}". Use one of: ${SEVERITIES.join(', ')}.`);
    }
    result.add(severity);
  }
  return [...result];
}

function compactFilter(filter: LogsApiTypedFilter | undefined): LogsApiTypedFilter | undefined {
  if (!filter) return undefined;
  const result: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(filter) as Array<[string, string[] | undefined]>) {
    const cleaned = values?.map((value) => value.trim()).filter(Boolean);
    if (!cleaned?.length) continue;
    result[key] = key === 'severity' ? normalizeSeverities(cleaned)! : cleaned;
  }
  return Object.keys(result).length > 0 ? (result as LogsApiTypedFilter) : undefined;
}

/** LCQL field names the Logs API accepts, in the case it requires. */
export const LCQL_FIELDS = [
  'text',
  'stackTrace',
  'stackTraceUUID',
  'category',
  'thread',
  'activityID',
  'requestID',
  'sessionID',
  'externalID',
] as const;

const LCQL_FIELD_BY_LOWER = new Map(LCQL_FIELDS.map((field) => [field.toLowerCase(), field]));

/** Index just past the closing `delimiter`, honoring backslash escapes; the end when unterminated. */
function skipDelimited(query: string, start: number, delimiter: string): number {
  for (let i = start + 1; i < query.length; i++) {
    if (query[i] === '\\') i++;
    else if (query[i] === delimiter) return i + 1;
  }
  return query.length;
}

const LOWERCASE_OPERATORS = new Set(['and', 'not', 'or']);

/**
 * Rewrites an LCQL query into a form the Logs API accepts:
 *
 * - field names in the case the API requires (`requestid:` becomes `requestID:`)
 * - lowercase `and`, `or`, and `not`, which the API rejects, escaped so they
 *   are searched as words (`not found`); operators must be uppercase
 *
 * Tokens are read the way the API reads them: quoted phrases, regular
 * expressions, and escaped characters are left alone. Unknown fields are kept
 * as written so the API reports them.
 */
export function normalizeAdvancedQuery(query: string): string {
  let result = '';
  let i = 0;
  while (i < query.length) {
    const ch = query[i];
    if (ch === '\\') {
      result += query.slice(i, i + 2);
      i += 2;
    } else if (ch === '"' || ch === '/') {
      const end = skipDelimited(query, i, ch);
      result += query.slice(i, end);
      i = end;
    } else if (/\p{L}/u.test(ch)) {
      let end = i + 1;
      while (end < query.length && /[\p{L}\p{N}_]/u.test(query[end])) end++;
      const word = query.slice(i, end);
      if (query[end] === ':') {
        result += LCQL_FIELD_BY_LOWER.get(word.toLowerCase()) ?? word;
      } else if (LOWERCASE_OPERATORS.has(word)) {
        // The API rejects these; operators are uppercase, so search them as words.
        result += `\\${word}`;
      } else {
        result += word;
      }
      i = end;
    } else {
      result += ch;
      i++;
    }
  }
  return result;
}

/** Builds the search request body for one window. */
export function buildSearchRequest(query: LogsApiQuery, fromMs: number, toMs: number): LogsApiSearchRequest {
  const body: LogsApiSearchRequest = {from: Math.floor(fromMs / 1000), to: Math.floor(toMs / 1000)};
  const keywords = query.keywords?.trim();
  if (keywords) body.keywords = keywords;
  const severity = normalizeSeverities(query.severity);
  if (severity) body.severity = severity;
  const filter = compactFilter(query.filter);
  if (filter) body.filter = filter;
  const notFilter = compactFilter(query.notFilter);
  if (notFilter) body.notFilter = notFilter;
  const advanced = query.advanced?.trim();
  if (advanced) body.advanced = normalizeAdvancedQuery(advanced);
  return body;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

/** Milliseconds to wait after a 429, from `Retry-After` (seconds or HTTP date), or exponential backoff. */
export function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  return Math.min(30_000, 1000 * 2 ** attempt);
}

/**
 * Runs a request, reporting a token request Account Manager refused for its scopes as a 403: until
 * the instance and API client support the Logs API, Account Manager rejects `sfcc.logs` before any
 * request is made, and callers fall back to log files on {@link LogsApiRequestError.isUnavailable}.
 */
async function callWithToken<R>(call: () => Promise<R>): Promise<R> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AccountManagerTokenError && error.oauthError === 'invalid_scope') {
      throw new LogsApiRequestError(`Logs API unavailable: ${error.message}`, {status: 403, cause: error});
    }
    throw error;
  }
}

async function withRateLimitRetry<T>(
  ctx: LogsApiContext,
  signal: AbortSignal | undefined,
  call: () => Promise<{data?: T; error?: unknown; response: Response}>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const {data, error, response} = await callWithToken(call);
    if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      const delay = retryDelayMs(response, attempt);
      getLogger().debug({delay, attempt}, `Logs API rate limited; retrying in ${delay}ms`);
      await sleep(delay, signal);
      continue;
    }
    if (error !== undefined || !data) throw toLogsApiError(error, response, ctx.shortCode);
    return data;
  }
}

/**
 * Options for one search page.
 */
export interface SearchLogEntriesOptions {
  /** Window start (Date or epoch ms). The window must be at most 24 hours. */
  from: Date | number;
  /** Window end (Date or epoch ms). */
  to: Date | number;
  /** Page offset. Default 0. */
  offset?: number;
  /** Page size, 1–500. Default 100. */
  limit?: number;
  signal?: AbortSignal;
}

const toMs = (value: Date | number) => (value instanceof Date ? value.getTime() : value);

/**
 * Searches one page of log entries. Results are newest first. Retries 429
 * responses, honoring `Retry-After`.
 *
 * @throws LogsApiRequestError on API errors
 */
export async function searchLogEntries(
  ctx: LogsApiContext,
  query: LogsApiQuery,
  options: SearchLogEntriesOptions,
): Promise<LogsApiEntryResult> {
  const body = buildSearchRequest(query, toMs(options.from), toMs(options.to));
  return withRateLimitRetry(ctx, options.signal, () =>
    ctx.client.POST('/organizations/{organizationId}/{category}/log-entries/search', {
      params: {
        path: {organizationId: toOrganizationId(ctx.tenantId), category: 'application'},
        query: {offset: options.offset, limit: options.limit},
      },
      body,
      signal: options.signal,
    }),
  );
}

/**
 * Gets one log entry by the `logEntryId` from an earlier response.
 *
 * @throws LogsApiRequestError (status 404, type `log-entry-not-found`) when the
 *   reference is unknown or expired
 */
export async function getLogEntry(
  ctx: LogsApiContext,
  logEntryId: string,
  options: {signal?: AbortSignal} = {},
): Promise<LogsApiEntry> {
  return withRateLimitRetry(ctx, options.signal, () =>
    ctx.client.GET('/organizations/{organizationId}/{category}/log-entries/{logEntryId}', {
      params: {path: {organizationId: toOrganizationId(ctx.tenantId), category: 'application', logEntryId}},
      signal: options.signal,
    }),
  );
}

/**
 * Gets one page of the entries correlated with a stack trace UUID.
 */
export async function getStackTraceLogEntries(
  ctx: LogsApiContext,
  stackTraceId: string,
  options: SearchLogEntriesOptions,
): Promise<LogsApiEntryResult> {
  return withRateLimitRetry(ctx, options.signal, () =>
    ctx.client.GET('/organizations/{organizationId}/{category}/stack-traces/{stackTraceId}/log-entries', {
      params: {
        path: {organizationId: toOrganizationId(ctx.tenantId), category: 'application', stackTraceId},
        query: {
          from: Math.floor(toMs(options.from) / 1000),
          to: Math.floor(toMs(options.to) / 1000),
          offset: options.offset,
          limit: options.limit,
        },
      },
      signal: options.signal,
    }),
  );
}

/**
 * Raw time inputs from a CLI flag or tool argument.
 */
export interface LogsWindowInput {
  /** Start: Date, epoch ms, relative (`2h` = 2 hours ago), or ISO 8601. */
  from?: Date | number | string;
  /** End: Date, epoch ms, relative, or ISO 8601. Default: now. */
  to?: Date | number | string;
  /** Duration (`30m`, `2d`) or milliseconds; with one bound derives the other, alone means "the last {window}". */
  window?: number | string;
}

/**
 * A resolved time range. It may be wider than 24 hours; range operations
 * split it into 24-hour windows.
 */
export interface ResolvedLogsWindow {
  from: Date;
  to: Date;
  /** `from` was moved forward to stay inside the 15-day retention. */
  clampedFrom: boolean;
  /** No bound was given, so the default lookback was used. */
  defaulted: boolean;
}

function parseBound(value: Date | number | string, now: Date): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  return parseSinceTime(value, now);
}

function parseDuration(value: number | string): number {
  if (typeof value === 'number') return value;
  const ms = parseRelativeTime(value);
  if (ms === null) throw new TypeError(`Invalid window "${value}". Use a duration like "30m", "1h", or "2d".`);
  return ms;
}

/**
 * Resolves `from`/`to`/`window` into a time range, clamping `from` to the
 * retention floor.
 *
 * - nothing: the last `defaultWindowMs` (default 1 hour)
 * - `from` only: `from` until now
 * - `to` only: `defaultWindowMs` before `to`
 * - `window` with zero or one bound: derives the missing bound
 *
 * @throws TypeError for unparseable inputs
 * @throws RangeError when all three are given or `from` is after `to`
 */
export function resolveLogsWindow(
  input: LogsWindowInput = {},
  options: {defaultWindowMs?: number; now?: Date} = {},
): ResolvedLogsWindow {
  const now = options.now ?? new Date();
  const defaultWindowMs = options.defaultWindowMs ?? LOGS_API_DEFAULT_WINDOW_MS;
  const has = (value: unknown) => value !== undefined && value !== '';
  if (has(input.from) && has(input.to) && has(input.window)) {
    throw new RangeError('Specify at most two of from, to, and window.');
  }

  let from = has(input.from) ? parseBound(input.from!, now) : undefined;
  let to = has(input.to) ? parseBound(input.to!, now) : undefined;
  let defaulted = false;

  if (has(input.window)) {
    const windowMs = parseDuration(input.window!);
    if (from && !to) to = new Date(from.getTime() + windowMs);
    else if (to && !from) from = new Date(to.getTime() - windowMs);
    else if (!from && !to) {
      to = now;
      from = new Date(now.getTime() - windowMs);
    }
  }
  if (!to) to = now;
  if (to.getTime() > now.getTime()) to = now;
  if (!from) {
    defaulted = !has(input.window);
    from = new Date(to.getTime() - defaultWindowMs);
  }

  const floor = now.getTime() - LOGS_API_RETENTION_MS + LOGS_API_RETENTION_SAFETY_MARGIN_MS;
  let clampedFrom = false;
  if (from.getTime() < floor) {
    from = new Date(floor);
    clampedFrom = true;
  }
  if (from.getTime() > to.getTime()) {
    throw new RangeError(`Invalid time range: from (${from.toISOString()}) is after to (${to.toISOString()}).`);
  }
  return {from, to, clampedFrom, defaulted};
}

/**
 * Options for {@link searchLogEntriesRange}.
 */
export interface SearchLogEntriesRangeOptions {
  /** Range start (any width; split into 24-hour windows). Not needed with `cursor`. */
  from?: Date | number;
  /** Range end. Not needed with `cursor`. */
  to?: Date | number;
  /**
   * `nextCursor` from a previous result: continue where it stopped, with the
   * same range. Pass the same query; a different one is rejected.
   */
  cursor?: string;
  /** Stop after this many entries. Default 100. */
  maxEntries?: number;
  /** Page size. Default: min(maxEntries, 500). */
  pageSize?: number;
  signal?: AbortSignal;
  /** Called after each page. */
  onPage?: (info: {entries: number; window: {from: Date; to: Date}; windowTotal: number}) => void;
}

/**
 * Result of {@link searchLogEntriesRange}.
 */
export interface SearchLogEntriesRangeResult {
  /** Entries, newest first. */
  entries: LogsApiEntry[];
  /** The range searched (from the cursor when one was passed). */
  from: Date;
  to: Date;
  /**
   * Sum of the per-window totals the API reported for the windows this call
   * started. Windows a cursor resumes are not counted again, so the totals of
   * successive pages add up.
   */
  total: number;
  /** A window total was approximate or capped, so `total` is a lower bound. */
  totalIsApproximate: boolean;
  /** Stopped at `maxEntries` or the per-window result cap before reading everything. */
  truncated: boolean;
  /**
   * Windows that could not be read past the 10,000-entry cap (more than 10,000
   * matches in one second). Rare; narrow the query to see them.
   */
  cappedWindows: Array<{from: Date; to: Date}>;
  /** Pass as `cursor` to get the next, older page. Absent when the range is exhausted. */
  nextCursor?: string;
}

interface RangeCursor {
  /** Range start and end, ms. */
  f: number;
  t: number;
  /** End of the 24-hour window being read, ms (for totals). */
  w: number;
  /** End of the request window, ms: `w`, or earlier after the 10,000-entry cap. */
  e: number;
  /** Offset within the request window. */
  o: number;
  /** Query fingerprint. */
  q: string;
  /** Oldest second read before this request window, and entries of it still to skip. */
  bs?: number;
  bk?: number;
  /** Oldest second read so far, and entries of it read. */
  rs?: number;
  rc?: number;
}

/** Short fingerprint of a query, so a cursor is not reused with another one. */
function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 10);
}

function encodeCursor(cursor: RangeCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string, query: string): RangeCursor {
  let cursor: RangeCursor | undefined;
  try {
    cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as RangeCursor;
  } catch {
    cursor = undefined;
  }
  const isCount = (n: unknown) => n === undefined || (Number.isSafeInteger(n) && (n as number) >= 0);
  const valid =
    cursor !== null &&
    typeof cursor === 'object' &&
    [cursor.f, cursor.t, cursor.w, cursor.e, cursor.o].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    [cursor.bs, cursor.bk, cursor.rs, cursor.rc].every(isCount) &&
    cursor.f < cursor.e &&
    cursor.e <= cursor.w &&
    cursor.w <= cursor.t;
  if (!valid) throw new TypeError('Invalid cursor. Use the nextCursor value from the previous result.');
  if (cursor!.q !== query) {
    throw new TypeError(
      'This cursor belongs to a different query. Repeat the same query with the cursor, or start over without it.',
    );
  }
  return cursor!;
}

type PageFetcher = (window: {from: number; offset: number; limit: number; to: number}) => Promise<LogsApiEntryResult>;

/** A second and a count of entries in it. */
interface SecondCount {
  count: number;
  second: number;
}

/**
 * Reads a range newest first: 24-hour windows from the end backwards, offset
 * paging inside each.
 *
 * Request bounds are whole seconds, so a request can return entries of a
 * second already read. Each request window therefore drops entries newer than
 * the oldest second read before it, and skips as many entries of that second
 * as were already read. That also lets a window that reaches the API's
 * 10,000-entry cap continue: the request window is narrowed to end after the
 * oldest second read, and paging restarts there.
 */
async function walkRange(
  options: SearchLogEntriesRangeOptions,
  queryKey: string,
  fetchPage: PageFetcher,
): Promise<SearchLogEntriesRangeResult> {
  const maxEntries = Math.max(1, options.maxEntries ?? 100);
  const pageSize = Math.min(LOGS_API_MAX_LIMIT, options.pageSize ?? maxEntries);
  let startMs: number;
  let endMs: number;
  let pos: {end: number; offset: number; window: number};
  /** Oldest second read before the current request window, and how many of its entries are left to skip. */
  let boundary: SecondCount | undefined;
  /** Oldest second read so far, and how many of its entries were read. */
  let oldest: SecondCount | undefined;
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor, queryKey);
    startMs = cursor.f;
    endMs = cursor.t;
    pos = {window: cursor.w, end: cursor.e, offset: cursor.o};
    if (cursor.bs !== undefined) boundary = {second: cursor.bs, count: cursor.bk ?? 0};
    if (cursor.rs !== undefined) oldest = {second: cursor.rs, count: cursor.rc ?? 0};
  } else {
    if (options.from === undefined || options.to === undefined) {
      throw new TypeError('Pass from and to, or a cursor.');
    }
    startMs = toMs(options.from);
    endMs = toMs(options.to);
    pos = {window: endMs, end: endMs, offset: 0};
  }

  const entries: LogsApiEntry[] = [];
  const cappedWindows: Array<{from: Date; to: Date}> = [];
  let total = 0;
  let approximate = false;
  /** Starts a new request window ending at `end`, after what has been read. */
  const restart = (window: number, end: number) => {
    pos = {window, end, offset: 0};
    boundary = oldest ? {...oldest} : undefined;
  };

  while (pos.end > startMs && entries.length < maxEntries) {
    const windowStart = Math.max(startMs, pos.window - LOGS_API_MAX_WINDOW_MS);
    const limit = Math.min(pageSize, maxEntries - entries.length, LOGS_API_MAX_RESULT_WINDOW - pos.offset);
    const page = await fetchPage({from: windowStart, to: pos.end, offset: pos.offset, limit});
    // Count each 24-hour window once, on its first request.
    if (pos.offset === 0 && pos.end === pos.window) {
      total += page.total;
      approximate ||= page.totalIsApproximate || page.totalIsCapped;
    }
    for (const entry of page.data) {
      const second = Math.floor(entry.timestamp / 1000) * 1000;
      if (boundary && second > boundary.second) continue;
      if (boundary && second === boundary.second && boundary.count > 0) {
        boundary.count--;
        continue;
      }
      entries.push(entry);
      oldest = oldest?.second === second ? {second, count: oldest.count + 1} : {second, count: 1};
    }
    options.onPage?.({
      entries: entries.length,
      window: {from: new Date(windowStart), to: new Date(pos.end)},
      windowTotal: page.total,
    });

    const offset = pos.offset + page.data.length;
    const exhausted =
      page.data.length < limit || (offset >= page.total && !page.totalIsCapped && !page.totalIsApproximate);
    if (exhausted) {
      restart(windowStart, windowStart);
    } else if (offset < LOGS_API_MAX_RESULT_WINDOW) {
      pos = {...pos, offset};
    } else if (oldest && oldest.second + 1000 < pos.end && oldest.second >= windowStart) {
      // The 10,000-entry cap: continue from the oldest second read.
      restart(pos.window, oldest.second + 1000);
    } else {
      // More than 10,000 entries in one second cannot be read: skip the rest of this window.
      cappedWindows.push({from: new Date(windowStart), to: new Date(pos.end)});
      restart(windowStart, windowStart);
    }
  }

  const more = pos.end > startMs;
  const cursor: RangeCursor = {f: startMs, t: endMs, w: pos.window, e: pos.end, o: pos.offset, q: queryKey};
  if (boundary) Object.assign(cursor, {bs: boundary.second, bk: boundary.count});
  if (oldest) Object.assign(cursor, {rs: oldest.second, rc: oldest.count});
  return {
    entries,
    from: new Date(startMs),
    to: new Date(endMs),
    total,
    totalIsApproximate: approximate,
    truncated: more || cappedWindows.length > 0,
    cappedWindows,
    nextCursor: more ? encodeCursor(cursor) : undefined,
  };
}

/**
 * Searches a time range of any width, newest first. The range is split into
 * 24-hour windows read from the most recent backwards, paging within each
 * window until `maxEntries` or the API's 10,000-entry window cap.
 *
 * When more entries match, the result has a `nextCursor`. Pass it back as
 * `cursor`, with the same query, to read the next older page; the range and
 * position come from the cursor.
 *
 * @example
 * ```typescript
 * let page = await searchLogEntriesRange(ctx, {severity: ['error']}, {from, to, maxEntries: 200});
 * while (page.nextCursor) {
 *   page = await searchLogEntriesRange(ctx, {severity: ['error']}, {cursor: page.nextCursor, maxEntries: 200});
 * }
 * ```
 */
export async function searchLogEntriesRange(
  ctx: LogsApiContext,
  query: LogsApiQuery,
  options: SearchLogEntriesRangeOptions,
): Promise<SearchLogEntriesRangeResult> {
  const queryKey = fingerprint(buildSearchRequest(query, 0, 0));
  return walkRange(options, queryKey, (page) => searchLogEntries(ctx, query, {...page, signal: options.signal}));
}

/**
 * Gets entries correlated with a stack trace across a time range of any
 * width, newest first.
 */
export async function getStackTraceLogEntriesRange(
  ctx: LogsApiContext,
  stackTraceId: string,
  options: SearchLogEntriesRangeOptions,
): Promise<SearchLogEntriesRangeResult> {
  return walkRange(options, fingerprint(stackTraceId), (page) =>
    getStackTraceLogEntries(ctx, stackTraceId, {...page, signal: options.signal}),
  );
}
