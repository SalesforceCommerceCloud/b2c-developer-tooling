#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Reads the search lines of the instance's internal server log (internal/server-*.log), which
// the platform writes when debug logging is on: per search request, the engine that served it
// (SEMANTIC is Agentic Commerce Search, LEXICAL is native search), each request to the ACS
// search service (Cimulate) with its payload, the hits and facet IDs it returned, how long it
// took, and slow calls or errors. It keeps only those lines; the raw log is never written.
//
//   node search-log.mjs mark --server <host> --output log-mark.json
//       Records the size of each internal/server log file now, before the searches.
//   node search-log.mjs read --server <host> --mark log-mark.json [--until end-mark.json] --output search-log.json
//       Streams what was written to those files since the mark (HTTP Range over WebDAV), up to the
//       --until mark (a mark taken right after the searches) or else the size now, and keeps the
//       search lines. --next-mark records where it stopped, for a later read.
//   node search-log.mjs parse --file server.log [--file ...] --output search-log.json
//       The same for log files already on disk.
//
// WebDAV login: SFCC_USERNAME (Business Manager user) and SFCC_PASSWORD (its WebDAV access key),
// from the environment only. Payloads are kept without session_data; customer IDs are dropped.

import {createReadStream, readFileSync, writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';

const LOG_DIR = 'internal/';
const webdavUrl = (host, path) =>
  `${process.env.SEARCH_LOG_BASE_URL ?? `https://${host}`}/on/demandware.servlet/webdav/Sites/Logs/${path.split('/').map(encodeURIComponent).join('/')}`;
const authHeader = () => {
  const {SFCC_USERNAME: u, SFCC_PASSWORD: p} = process.env;
  if (!u || !p) throw new Error('Set SFCC_USERNAME and SFCC_PASSWORD (the WebDAV access key) to read the logs.');
  return `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
};

// The internal/server-*.log files with their sizes, from a WebDAV listing.
export async function listServerLogs(host) {
  const res = await fetch(webdavUrl(host, LOG_DIR), {
    method: 'PROPFIND',
    headers: {Authorization: authHeader(), Depth: '1', 'Content-Type': 'text/xml'},
    body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><getcontentlength/><getlastmodified/></prop></propfind>',
  });
  if (res.status === 401) throw new Error('WebDAV login failed (HTTP 401): check the username and access key.');
  if (res.status === 403)
    throw new Error('WebDAV access denied (HTTP 403): the user needs read access to Logs (WebDAV Client Permissions).');
  if (!res.ok) throw new Error(`Listing the logs failed: HTTP ${res.status}`);
  const xml = await res.text();
  const files = [];
  for (const block of xml.split(/<(?:\w+:)?response[\s>]/i).slice(1)) {
    const href = decodeURIComponent(block.match(/<(?:\w+:)?href>([^<]+)</i)?.[1] ?? '');
    const name = href.split('/').pop();
    if (!/^server-.*\.log$/.test(name)) continue;
    files.push({
      name: `${LOG_DIR}${name}`,
      size: Number(block.match(/<(?:\w+:)?getcontentlength>(\d+)</i)?.[1] ?? 0),
      lastModified: block.match(/<(?:\w+:)?getlastmodified>([^<]+)</i)?.[1],
    });
  }
  return files;
}

export async function mark(host) {
  return {markedAt: new Date().toISOString(), server: host, files: await listServerLogs(host)};
}

// Streams the bytes written since the mark: from the marked size for files that were there, the
// whole file for new ones (a new day or app server), up to each file's size now, so a log that
// keeps growing (debug logging still on) is not followed. Each range is fetched in parts, several
// at a time, and parsed in order. Stops reading a file after maxBytes, and the whole read after
// maxSeconds (what was read is kept). Small parts finish on a slow WebDAV connection, a part that
// keeps failing is skipped (its lines are missing) rather than ending the read.
const PART = 4 * 2 ** 20;
const PARALLEL = 8;
const IDLE_MS = Number(process.env.SEARCH_LOG_IDLE_MS) || 60_000;
export async function readSinceMark(host, markData, {maxBytes = 2 ** 31, maxSeconds = 600, until} = {}) {
  const started = Date.now();
  const deadline = started + maxSeconds * 1000;
  const now = until?.files ?? (await listServerLogs(host));
  const before = new Map((markData?.files ?? []).map((f) => [f.name, f.size]));
  const parser = createParser();
  const read = [];
  for (const f of now) {
    const from = before.has(f.name) ? before.get(f.name) : 0;
    // A file that was there before and is now smaller was rotated; read it whole.
    const start = f.size < (before.get(f.name) ?? 0) ? 0 : from;
    if (f.size <= start) continue;
    const end = Math.min(f.size, start + maxBytes); // exclusive
    // A broken connection keeps what was read so far instead of failing the whole read.
    const counter = {bytes: 0};
    const stats = {skipped: 0, skippedBytes: 0, lastError: undefined, timedOut: false};
    let error;
    try {
      await feed(Readable.from(ranges(host, f.name, start, end, {deadline, stats})), parser, {
        skipFirst: start > 0,
        counter,
      });
    } catch (e) {
      error = e.message;
    }
    if (stats.timedOut) error = `stopped after ${maxSeconds} s (--max-seconds); ${error ?? 'the rest was not read'}`;
    read.push({
      name: f.name,
      from: start,
      size: f.size - start,
      bytes: counter.bytes,
      ...(f.size - start > maxBytes && !error && !stats.timedOut && {capped: true}),
      ...(stats.skipped && {skippedParts: stats.skipped, skippedBytes: stats.skippedBytes, partError: stats.lastError}),
      ...(error && {error}),
    });
    if (stats.timedOut) break;
  }
  return {
    ...parser.result(),
    source: {
      server: host,
      markedAt: markData?.markedAt,
      until: until?.markedAt,
      readAt: new Date().toISOString(),
      seconds: Math.round((Date.now() - started) / 1000),
      files: read,
    },
    nextMark: {markedAt: new Date().toISOString(), server: host, files: now},
  };
}

// The bytes start..end-1 of a log file, as buffers in order, PARALLEL parts in flight. A request
// is aborted when no data arrives for IDLE_MS (a stalled connection), not after a fixed time, so a
// slow but moving download finishes. A part that fails 3 times is skipped (counted in stats).
async function* ranges(host, name, start, end, {deadline = Infinity, stats = {}} = {}) {
  const fetchPart = async (a, b) => {
    const ctl = new AbortController();
    let timer;
    const idle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(new Error(`no data for ${IDLE_MS / 1000} s`)), IDLE_MS);
    };
    idle();
    try {
      const r = await fetch(webdavUrl(host, name), {
        headers: {Authorization: authHeader(), Range: `bytes=${a}-${b - 1}`},
        signal: ctl.signal,
      });
      if (r.status !== 206) return {status: r.status, ok: r.ok};
      const chunks = [];
      for await (const c of r.body) {
        idle();
        chunks.push(Buffer.from(c));
      }
      return {status: 206, buf: Buffer.concat(chunks)};
    } catch (e) {
      return {status: 0, error: ctl.signal.reason ?? e};
    } finally {
      clearTimeout(timer);
    }
  };
  const get = async (a, b) => {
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
        stats.skipped = (stats.skipped ?? 0) + 1;
        stats.skippedBytes = (stats.skippedBytes ?? 0) + (b - a);
        stats.lastError = `HTTP ${res.status || res.error?.message}`;
        return Buffer.from('\n'); // keeps the lines on both sides of the gap apart
      }
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  };
  const queue = [];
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
  while (queue.length) {
    const buf = await queue.shift();
    if (buf === undefined) break; // past the deadline
    fill();
    yield buf;
  }
}

export async function parseFiles(paths) {
  const parser = createParser();
  for (const p of paths) await feed(createReadStream(p), parser, {});
  return {...parser.result(), source: {files: paths.map((p) => ({name: p.split('/').pop()}))}};
}

async function feed(stream, parser, {skipFirst = false, maxBytes = Infinity, counter = {bytes: 0}} = {}) {
  let first = skipFirst;
  const rl = createInterface({input: stream, crlfDelay: Infinity});
  for await (const line of rl) {
    const bytes = (counter.bytes += Buffer.byteLength(line) + 1);
    if (first) {
      first = false;
      if (!line.startsWith('[')) continue;
    }
    parser.line(line);
    if (bytes > maxBytes) {
      stream.destroy();
      break;
    }
  }
  return counter.bytes;
}

// --- Parsing -------------------------------------------------------------------------------------

const LINE = /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+) GMT\] (\w+) (\S+) (\S+) \[[^\]]*\]\s+(.*)$/;
const TAG = /^\[(?:api|untagged)\|[^|\]]*\|([^\]]*)\]\s*(.*)$/;
const toIso = (t) => `${t.replace(' ', 'T')}Z`;
const MAIN = new Set(['Search-Show', 'Search-UpdateGrid', 'Search-ShowAjax']);

// Who sent a log line: a storefront controller (PipelineCallServlet|id|site|Pipeline|...) or a
// Shopper Search API request (ShopAPIServlet|id|site|/path|method|...|requestId).
function threadOf(t) {
  const p = t.split('|');
  if (p[0] === 'PipelineCallServlet' && p[3]?.startsWith('Search-'))
    return {source: 'storefront', pipeline: p[3], key: p.slice(0, 4).join('|') + '|' + (p[5] ?? '')};
  if (p[0] === 'ShopAPIServlet' && p[3]?.includes('/product-search'))
    return {source: 'api', pipeline: 'productSearch', key: t};
  return undefined;
}

const jsonAfter = (msg, marker) => {
  const i = msg.indexOf(marker);
  if (i < 0) return undefined;
  try {
    return JSON.parse(msg.slice(i + marker.length));
  } catch {
    return undefined;
  }
};
const listAfter = (msg, marker) =>
  msg
    .slice(msg.indexOf(marker) + marker.length)
    .replace(/^\s*\[|\]\s*$/g, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const clean = (s) =>
  String(s)
    .replace(/(token|authorization|bearer|secret|password)\S*/gi, '$1=…')
    .slice(0, 300);

export function createParser() {
  const searches = [];
  const events = [];
  const threads = new Map(); // key -> {request, search, pendingCategory}
  let requests = 0;
  let first;
  let last;
  const stateOf = (th, time) => {
    let s = threads.get(th.key);
    if (!s) {
      s = {request: ++requests, start: time};
      threads.set(th.key, s);
    }
    return s;
  };
  return {
    line(line) {
      if (line.charCodeAt(0) !== 91) return; // '['
      const quick =
        line.includes('|Search-') || line.includes('/product-search') || line.includes('CircuitBreakerStateMachine');
      if (!quick) return;
      const m = LINE.exec(line);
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
      const st = stateOf(th, time);
      // A new storefront request on the same thread and session starts with its controller.
      if (logger.endsWith('ControllerMgrImpl') && msg.startsWith('Executing controller:')) {
        st.request = ++requests;
        st.search = undefined;
        return;
      }
      if (logger.includes('CimulateAuth') || logger.includes('XSearchEncoder')) return;
      const tagged = TAG.exec(msg);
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
        const resp = jsonAfter(text, 'payload=');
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
        (call ?? s).warnings ??= [];
        (call ?? s).warnings.push(`${level}: ${clean(text)}`);
      }
    },
    result() {
      return {schemaVersion: 1, kind: 'search-log', window: {from: first, to: last}, searches, events};
    },
  };
}

// --- Per query -----------------------------------------------------------------------------------

const norm = (q) =>
  String(q ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

// What the log says about one query: the engine of each storefront search, the requests to ACS,
// and the main product call (the first ACS call of the first results-page search).
export function summarize(log, query, source = 'storefront') {
  const all = (log?.searches ?? []).filter((s) => s.source === source && norm(s.query) === norm(query));
  if (!all.length) return undefined;
  const main = all.filter((s) => source === 'api' || MAIN.has(s.pipeline));
  const modes = {};
  for (const s of main) modes[s.mode] = (modes[s.mode] ?? 0) + 1;
  const calls = all.flatMap((s) => s.calls.map((c) => ({...c, pipeline: s.pipeline})));
  const answered = calls.filter((c) => Number.isFinite(c.totalHits));
  const ms = answered.map((c) => c.ms).filter(Number.isFinite);
  const firstMain = main.find((s) => s.calls.length) ?? main[0];
  const product = firstMain?.calls[0];
  const kinds = Object.keys(modes);
  return {
    query,
    searches: all.length,
    pipelines: [...new Set(all.map((s) => s.pipeline))],
    modes,
    engine: !kinds.length ? 'none' : kinds.length > 1 ? 'mixed' : kinds[0] === 'SEMANTIC' ? 'acs' : 'native',
    ...(firstMain?.category && {category: firstMain.category}),
    total: firstMain?.total,
    endpoint: all.find((s) => s.endpoint)?.endpoint,
    calls: calls.length,
    answered: answered.length,
    unanswered: calls.length - answered.length,
    slow: calls.filter((c) => c.slow).length,
    errors: [...new Set(calls.flatMap((c) => c.errors ?? []))],
    warnings: [...new Set([...all.flatMap((s) => s.warnings ?? []), ...calls.flatMap((c) => c.warnings ?? [])])],
    ...(ms.length && {maxMs: Math.max(...ms), avgMs: Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)}),
    semanticWithoutCall: main.filter((s) => s.mode === 'SEMANTIC' && !s.calls.length).length,
    ...(product && {product}),
  };
}

// --- The storefront's ACS payload as b2c search capture options ----------------------------------

// Shopper Search API attribute IDs: system attributes as they are, custom ones with c_. The
// attribute IDs the API captures in the folder returned settle which is which.
const SYSTEM = new Set(['brand', 'manufacturerName', 'manufacturerSKU', 'name', 'UPC', 'EAN', 'ID', 'unit']);
const AUTO = new Set(['available_excluding_searchable_if_unavailable']); // the API adds it itself

// A storefront or ACS attribute name as the Shopper Search API attribute ID.
export function apiAttrId(field, knownIds = []) {
  const known = new Set(knownIds);
  const a = String(field).replace(/_displayvalue$/, '');
  if (a === 'category_id' || a === 'cgid') return 'cgid';
  if (known.has(`c_${a}`)) return `c_${a}`;
  if (known.has(a) || SYSTEM.has(a)) return a;
  return `c_${a}`;
}

// The availability rule of an ACS request: available_only asks for orderable products only (the
// API's orderable_only=true); available_excluding_searchable_if_unavailable keeps unavailable
// products marked searchable if unavailable, which the API does itself without orderable_only.
export function availabilityOf(payload) {
  const ff = payload?.facet_filters ?? {};
  const on = (k) =>
    []
      .concat(ff[k] ?? [])
      .map(String)
      .includes('true');
  if (on('available_only')) return {orderableOnly: true, field: 'available_only'};
  if (on('available_excluding_searchable_if_unavailable'))
    return {orderableOnly: false, field: 'available_excluding_searchable_if_unavailable'};
  return {orderableOnly: false, field: undefined};
}

export function captureArgsFromPayload(payload, knownIds = []) {
  const idOf = (field) => apiAttrId(field, knownIds);
  const args = [];
  const notes = [];
  if (payload.page_size) args.push('--limit', String(payload.page_size));
  if (payload.sorting_options?.[0]) args.push('--sort', payload.sorting_options[0]);
  if (payload.currency) args.push('--currency', payload.currency);
  if (payload.locale) args.push('--locale', payload.locale);
  for (const [field, values] of Object.entries(payload.facet_filters ?? {})) {
    if (AUTO.has(field)) continue;
    if (field === 'available_only') {
      if ([].concat(values).map(String).includes('true')) args.push('--refine', 'orderable_only=true');
      continue;
    }
    args.push('--refine', `${idOf(field)}=${[].concat(values).join('|')}`);
  }
  for (const r of payload.range_filters ?? []) {
    const field = r.field ?? r.name;
    if (field === 'price') args.push('--refine', `price=(${r.min ?? r.gte ?? ''}..${r.max ?? r.lte ?? ''})`);
    else notes.push(`range filter on ${field} has no Shopper Search API equivalent`);
  }
  if (Object.keys(payload.exclude_facet_filters ?? {}).length)
    notes.push('exclusion filters have no Shopper Search API equivalent');
  if (payload.pricebooks?.length) notes.push(`price books ${payload.pricebooks.join(', ')} come from the site`);
  return {args, notes};
}

// The fields two ACS payloads differ on, without session data.
export function payloadDiff(a, b) {
  const flat = (o, p = '', out = {}) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (k === 'session_data') continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${p}${k}.`, out);
      else out[`${p}${k}`] = JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
    }
    return out;
  };
  const fa = flat(a);
  const fb = flat(b);
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]).sort();
}

// --- CLI -----------------------------------------------------------------------------------------

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {values: o, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      server: {type: 'string'},
      mark: {type: 'string'},
      'next-mark': {type: 'string'},
      until: {type: 'string'},
      file: {type: 'string', multiple: true},
      output: {type: 'string'},
      'max-mb': {type: 'string'},
      'max-seconds': {type: 'string'},
      help: {type: 'boolean', short: 'h'},
    },
  });
  const cmd = positionals[0];
  const usage =
    'Usage: search-log.mjs mark --server <host> --output <mark.json>\n' +
    '       search-log.mjs read --server <host> --mark <mark.json> [--until <end-mark.json>] --output <log.json>\n' +
    '                           [--next-mark <f>] [--max-mb <n>] [--max-seconds <n>]\n' +
    '       search-log.mjs parse --file <server.log> [--file ...] --output <log.json>';
  if (o.help || !cmd) {
    console.log(usage);
    process.exit(o.help ? 0 : 2);
  }
  try {
    if (cmd === 'mark') {
      if (!o.server || !o.output) throw new Error(usage);
      const m = await mark(o.server);
      writeFileSync(o.output, JSON.stringify(m, null, 2));
      console.log(`Marked ${m.files.length} server log files.`);
    } else if (cmd === 'read' || cmd === 'parse') {
      if (!o.output || (cmd === 'read' && (!o.server || !o.mark)) || (cmd === 'parse' && !o.file?.length))
        throw new Error(usage);
      const r =
        cmd === 'read'
          ? await readSinceMark(o.server, JSON.parse(readFileSync(o.mark, 'utf8')), {
              maxBytes: (Number(o['max-mb']) || 2048) * 2 ** 20,
              maxSeconds: Number(o['max-seconds']) || 600,
              until: o.until ? JSON.parse(readFileSync(o.until, 'utf8')) : undefined,
            })
          : await parseFiles(o.file);
      const {nextMark, ...out} = r;
      writeFileSync(o.output, JSON.stringify(out, null, 2));
      if (o['next-mark'] && nextMark) writeFileSync(o['next-mark'], JSON.stringify(nextMark, null, 2));
      const mb = (out.source.files ?? []).reduce((a, f) => a + (f.bytes ?? 0), 0) / 2 ** 20;
      console.log(
        `Read ${cmd === 'read' ? `${mb.toFixed(0)} MB from ${out.source.files.length} files in ${out.source.seconds} s` : `${o.file.length} files`}: ` +
          `${out.searches.length} searches (${out.searches.filter((s) => s.source === 'storefront').length} storefront, ` +
          `${out.searches.filter((s) => s.source === 'api').length} API).`,
      );
      for (const f of out.source.files ?? []) {
        const of = f.size ? ` of ${(f.size / 2 ** 20).toFixed(0)} MB` : '';
        if (f.error) console.log(`WARN: ${f.name}: read ${(f.bytes / 2 ** 20).toFixed(0)} MB${of}, then ${f.error}`);
        if (f.skippedParts)
          console.log(
            `WARN: ${f.name}: ${f.skippedParts} parts (${(f.skippedBytes / 2 ** 20).toFixed(0)} MB) failed 3 times and were skipped (${f.partError}); searches in them are missing.`,
          );
        if (f.capped)
          console.log(
            `WARN: ${f.name}: read the first ${o['max-mb'] || 2048} MB${of} (--max-mb); later searches are missing.`,
          );
      }
      const big = (out.source.files ?? []).reduce((a, f) => a + (f.size ?? 0), 0) / 2 ** 20;
      if (big > 500)
        console.log(
          `NOTE: ${big.toFixed(0)} MB were written to the server log during the searches. Debug logging in Business Manager\n` +
            '  covers every system logger, not only search, so log fewer searches (--log-query) for a faster read.',
        );
      const failed = (out.source.files ?? []).some((f) => f.error || f.skippedParts);
      if (!out.searches.length)
        console.log(
          failed
            ? 'WARN: no search lines found in the part that was read; the read did not finish (see above).'
            : 'WARN: no search lines found. Debug logging must be on for the server log while the searches run.',
        );
    } else throw new Error(usage);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}
