/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Time-based observability data: Metrics API series, Logs API entries and the WebDAV log files
 * they come from, all generated from one scenario model so every tool sees the same story.
 *
 * Shapes, field names, file names, line formats, steps and the 1-day window limit are copied from
 * recordings of a real tenant. Values come from profiles: daily per-hour profiles built from those
 * recordings (build-observability.mjs), or hand-written ones where the recorded tenant had no
 * traffic (SCAPI). Incidents layer a change over a profile from an offset relative to "now".
 *
 * Generation is deterministic (hashed from series and timestamp), and "now" is frozen when the
 * mock starts, so repeated calls in one run agree and log files don't grow between a listing and a
 * read.
 *
 * Scenario fields:
 * - `metrics`: the recorded catalog, `{category: [{metricId, title, description, unit, series: [...]}]}`.
 *   A series is `{id, name, tags, aggregation?, step, profile?}`; no profile means the API returns
 *   it with `data: []`, as it does for categories without traffic.
 * - `metricSeries`: `[{category, metricId, series}]` series to add (e.g. a third-party host).
 * - `metricProfiles`: `[{category, metricId, tags?, profile}]` profiles for matching series.
 * - `metricIncidents`: `[{category, metricId, tags?, start, end?, ramp?, set | factor | add, coverage?}]`.
 * - `scapiTraffic`: the headless traffic model for the `scapi` category (see scapi-metrics.mjs).
 * - `logServers`: app server names used in log file names.
 * - `logTemplates`: `[{id, file, severity, category, thread, message, perHour, start?, end?, stackTrace?, request?}]`.
 *   Text may use `{session}`, `{request}`, `{nN}` (N digits), `{hexN}`, `{org}` and `{ms}`; each entry
 *   fills them from its own seed.
 *
 * A profile is `{step, coverage?, noise?, integer?, base | hourly[24]}`. Offsets such as `start`
 * are durations before now (`"5h"`, `"90m"`).
 */
import {MOCK_ORGANIZATION_ID, MOCK_TENANT_ID} from './identity.mjs';
import {createScapiMetrics} from './scapi-metrics.mjs';

const DAY = 86_400;

/** Deterministic hash of the parts to [0, 1): FNV-1a with a murmur3 finalizer to mix the bits. */
/* eslint-disable no-bitwise -- hashing is defined in bit operations. */
function hash(...parts) {
  let h = 0x81_1c_9d_c5;
  for (const char of parts.join('|')) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 0x01_00_01_93);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85_eb_ca_6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2_b2_ae_35);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}
/* eslint-enable no-bitwise */

function hex(seed, length) {
  let out = '';
  for (let i = 0; out.length < length; i++)
    out += Math.floor(hash(seed, i) * 16 ** 8)
      .toString(16)
      .padStart(8, '0');
  return out.slice(0, length);
}

function token(seed, length) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  return Array.from({length}, (_, i) => alphabet[Math.floor(hash(seed, 'c', i) * alphabet.length)]).join('');
}

/** `"5h"`, `"90m"`, `"2d"` as seconds. */
function duration(value) {
  const match = /^(\d+(?:\.\d+)?)([smhd])$/.exec(String(value));
  if (!match) throw new Error(`eval mock: bad duration "${value}"`);
  return Number(match[1]) * {s: 1, m: 60, h: 3600, d: DAY}[match[2]];
}

const matchesTags = (series, tags = {}) => Object.entries(tags).every(([key, value]) => series.tags?.[key] === value);

function round(value, integer) {
  if (integer) return Math.round(value);
  return Number(value.toPrecision(4));
}

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function gmt(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)} GMT`;
}

const ymd = (ms) => gmt(ms).slice(0, 10).replaceAll('-', '');

function problem(status, type, title, detail, extra = {}) {
  return {
    status,
    problem: true,
    body: {
      type: `https://api.commercecloud.salesforce.com/documentation/error/v1/errors/${type}`,
      title,
      detail,
      ...extra,
    },
  };
}

/** The entry as the Logs API returns it, without the mock's file routing fields. */
function publicEntry(entry) {
  const {server: _server, file: _file, ...rest} = entry;
  return rest;
}

function categoryMatches(category, filters) {
  return filters.some((filter) => category === filter || category.startsWith(`${filter}.`));
}

function line(e) {
  const level = e.severity.toUpperCase();
  const at = `[${gmt(e.timestamp)}] ${level} ${e.thread}`;
  // Recorded formats: custom logs carry `[]` after the category; system logs carry the site,
  // session type, session, request and activity IDs before the message.
  const head = e.category.startsWith('custom')
    ? `${at} ${e.category} []  ${e.message}`
    : `${at} ${e.category} ${e.requestId ? `Sites-MarketStreet-Site STOREFRONT ${e.sessionId} ${e.requestId} ${e.activityId}` : '- - - - -'} - ${e.message}`;
  return e.stackTrace ? `${head}\n${e.stackTrace}\n` : `${head}\n`;
}

export function createObservability(scenario, now = Date.now()) {
  const nowSec = Math.floor(now / 1000);
  const catalog = structuredClone(scenario.metrics ?? {});
  for (const {category, metricId, series} of scenario.metricSeries ?? []) {
    catalog[category]?.find((metric) => metric.metricId === metricId)?.series.push(structuredClone(series));
  }
  for (const {category, metricId, tags, profile} of scenario.metricProfiles ?? []) {
    for (const series of catalog[category]?.find((metric) => metric.metricId === metricId)?.series ?? []) {
      if (matchesTags(series, tags)) series.profile = profile;
    }
  }
  const incidents = (scenario.metricIncidents ?? []).map((incident) => ({
    ...incident,
    startSec: nowSec - duration(incident.start),
    endSec: incident.end ? nowSec - duration(incident.end) : Infinity,
    rampSec: incident.ramp ? duration(incident.ramp) : 0,
  }));

  function seriesData(category, metricId, series, from, to) {
    const own = incidents.filter(
      (incident) =>
        incident.category === category && incident.metricId === metricId && matchesTags(series, incident.tags),
    );
    const profile = series.profile;
    if (!profile && own.length === 0) return [];
    const step = profile?.step ?? series.step ?? 60;
    const key = `${category}/${metricId}/${series.id}/${JSON.stringify(series.tags)}`;
    const data = [];
    for (let t = Math.ceil(from / step) * step; t <= Math.min(to, nowSec); t += step) {
      const active = own.filter((incident) => t >= incident.startSec && t < incident.endSec);
      const coverage = active.find((incident) => incident.coverage !== undefined)?.coverage ?? profile?.coverage ?? 1;
      if (!profile && active.length === 0) continue;
      if (hash(key, t, 'c') >= coverage) continue;
      const noise = profile?.noise ?? 0.1;
      const jitter = 1 + noise * (2 * hash(key, t, 'v') - 1);
      const hourly = profile?.hourly?.[new Date(t * 1000).getUTCHours()];
      let value = profile ? (hourly ?? profile.base ?? 0) * jitter : 0;
      for (const incident of active) {
        const weight = incident.rampSec ? Math.min(1, (t - incident.startSec) / incident.rampSec) : 1;
        // Incident values vary less than the baseline, so a timeout plateau stays near the timeout.
        const incidentJitter = 1 + Math.min(noise, 0.1) * (2 * hash(key, t, 'v') - 1);
        if (incident.set !== undefined) value += (incident.set * incidentJitter - value) * weight;
        else if (incident.factor !== undefined) value *= 1 + (incident.factor - 1) * weight;
        else if (incident.add !== undefined) value += incident.add * incidentJitter * weight;
      }
      data.push({timestamp: t, value: round(Math.max(0, value), profile?.integer ?? false)});
    }
    return data;
  }

  const [realmName, environmentName] = MOCK_TENANT_ID.split('_');
  const scapiMetrics =
    scenario.scapiTraffic &&
    createScapiMetrics({
      traffic: scenario.scapiTraffic,
      extraIncidents: scenario.scapiIncidents,
      definitions: catalog.scapi ?? [],
      instance: MOCK_TENANT_ID,
      realm: realmName,
      environment: environmentName,
      nowSec,
      hash,
      duration,
    });

  function metrics(category) {
    return ({query}) => {
      const from = Number(query.get('from') ?? nowSec - DAY);
      const to = Number(query.get('to') ?? nowSec);
      if (to - from > DAY) {
        // Recorded.
        return problem(
          400,
          'bad-request',
          'Bad Request',
          `Invalid time range: 'from' (${from}) and 'to' (${to}) — 'to' minus 'from' exceeds the 1-day maximum window`,
          {fromValue: from, toValue: to},
        );
      }
      if (category === 'scapi' && scapiMetrics) return {status: 200, body: {data: scapiMetrics(query, from, to)}};
      return {
        status: 200,
        body: {
          data: (catalog[category] ?? []).map(({series, ...metric}) => ({
            ...metric,
            dataSeries: series.map(({profile: _profile, step: _step, ...rest}, index) => ({
              ...rest,
              data: seriesData(category, metric.metricId, series[index], from, to),
            })),
          })),
        },
      };
    };
  }

  // --- Logs -------------------------------------------------------------------------------------

  const instanceId = MOCK_TENANT_ID;
  const servers = scenario.logServers ?? ['blade1-2-0-appserver'];
  const templates = scenario.logTemplates ?? [];
  const stackTraceIds = new Map(templates.filter((t) => t.stackTrace).map((t) => [t.id, hex(`stack/${t.id}`, 32)]));

  function fill(text, seed) {
    return text
      .replaceAll('{session}', token(`${seed}/session`, 10))
      .replaceAll('{request}', `${token(`${seed}/request`, 14)}-0-00`)
      .replaceAll(/\{n(\d+)\}/g, (_, digits) =>
        String(Math.floor(hash(seed, 'n', digits) * 10 ** Number(digits))).padStart(Number(digits), '1'),
      )
      .replaceAll(/\{hex(\d+)\}/g, (_, digits, offset) => hex(`${seed}/hex/${offset}`, Number(digits)))
      .replaceAll('{org}', MOCK_ORGANIZATION_ID)
      .replaceAll('{ms}', () => String(Math.floor(500 + hash(seed, 'ms') * 4500)));
  }

  function entry(templateIndex, ms) {
    const template = templates[templateIndex];
    const seed = `${template.id}/${ms}`;
    const result = {
      timestamp: ms,
      severity: template.severity,
      category: template.category,
      thread: fill(template.thread, seed),
      message: fill(template.message, seed),
    };
    if (template.stackTrace) {
      result.stackTrace = fill(template.stackTrace, seed);
      result.stackTraceId = stackTraceIds.get(template.id);
    }
    result.activityId = String(Math.floor(hash(seed, 'activity') * 9e18));
    if (template.request !== false) {
      result.requestId = `${token(`${seed}/request`, 14)}-0-00`;
      result.sessionId = token(`${seed}/session`, 10);
    }
    result.externalId = hex(`${seed}/external`, 16);
    result.instanceId = instanceId;
    result.logEntryId = `log_${Buffer.from(`${templateIndex}.${ms}`).toString('base64url')}`;
    // Internal: which file the entry is written to. Stripped from API responses.
    result.server = servers[Math.floor(hash(seed, 'server') * servers.length)];
    result.file = template.file;
    return result;
  }

  /** Entries in [from, to] seconds, oldest first. */
  function entriesBetween(from, to) {
    const out = [];
    const end = Math.min(to, nowSec);
    for (const [index, template] of templates.entries()) {
      const start = Math.max(from, template.start ? nowSec - duration(template.start) : -Infinity);
      const stop = Math.min(end, template.end ? nowSec - duration(template.end) : Infinity);
      if (template.perHour <= 0 || start > stop) continue;
      const firstHour = Math.floor(start / 3600);
      for (let hour = firstHour; hour * 3600 <= stop; hour++) {
        const count = Math.round(template.perHour * (0.6 + 0.8 * hash(template.id, hour)));
        for (let k = 0; k < count; k++) {
          const ms = Math.floor((hour * 3600 + hash(template.id, hour, k) * 3600) * 1000);
          if (ms >= start * 1000 && ms <= stop * 1000) out.push(entry(index, ms));
        }
      }
    }
    return out.sort((a, b) => a.timestamp - b.timestamp);
  }

  function searchLogEntries({query, body = {}}) {
    const offset = Number(query.get('offset') ?? 0);
    const limit = Number(query.get('limit') ?? 25);
    const severities = body.severity?.map((s) => s.toLowerCase());
    const words = String(body.keywords ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const hits = entriesBetween(Number(body.from ?? nowSec - DAY), Number(body.to ?? nowSec))
      .filter((e) => !severities || severities.includes(e.severity))
      .filter((e) => words.every((word) => `${e.message} ${e.category}`.toLowerCase().includes(word)))
      .filter((e) => !body.filter?.category || categoryMatches(e.category, body.filter.category))
      .filter((e) => !body.notFilter?.category || !categoryMatches(e.category, body.notFilter.category))
      .reverse();
    return {
      status: 200,
      body: {data: hits.slice(offset, offset + limit).map((e) => publicEntry(e)), offset, limit, total: hits.length},
    };
  }

  function getLogEntry({params}) {
    const decoded = /^log_([\w-]+)$/.exec(params.logEntryId);
    const [index, ms] = decoded ? Buffer.from(decoded[1], 'base64url').toString().split('.').map(Number) : [];
    if (!templates[index] || !Number.isFinite(ms) || ms > now) {
      // Recorded.
      return problem(404, 'log-entry-not-found', 'Not Found', `Log entry '${params.logEntryId}' not found.`, {
        logEntryId: params.logEntryId,
      });
    }
    return {status: 200, body: publicEntry(entry(index, ms))};
  }

  function getStackTraceLogEntries({params, query}) {
    const offset = Number(query.get('offset') ?? 0);
    const limit = Number(query.get('limit') ?? 25);
    const hits = entriesBetween(Number(query.get('from') ?? nowSec - DAY), Number(query.get('to') ?? nowSec))
      .filter((e) => e.stackTraceId === params.stackTraceId)
      .reverse();
    return {
      status: 200,
      body: {data: hits.slice(offset, offset + limit).map((e) => publicEntry(e)), offset, limit, total: hits.length},
    };
  }

  // --- WebDAV log files ---------------------------------------------------------------------------

  const files = new Map();
  for (let day = 2; day >= 0; day--) {
    const dayStart = (Math.floor(nowSec / DAY) - day) * DAY;
    const entries = entriesBetween(dayStart, dayStart + DAY - 1);
    for (const server of servers) {
      for (const prefix of new Set(templates.map((t) => t.file))) {
        const own = entries.filter((e) => e.server === server && e.file === prefix);
        // The server creates a day's file with its first entry.
        if (own.length === 0) continue;
        const name = `${prefix}-${server}-${ymd(dayStart * 1000)}.log`;
        files.set(`Logs/${name}`, {
          content: Buffer.from(own.map((e) => line(e)).join('\n')),
          lastModified: own.at(-1).timestamp,
        });
      }
    }
  }

  const categories = {
    getOverallMetrics: 'overall',
    getSalesMetrics: 'sales',
    getEcdnMetrics: 'ecdn',
    getThirdPartyMetrics: 'third-party',
    getScapiMetrics: 'scapi',
    getScapiHooksMetrics: 'scapi-hooks',
    getMrtMetrics: 'mrt',
    getControllerMetrics: 'controller',
    getOcapiMetrics: 'ocapi',
  };
  return {
    handlers: {
      ...Object.fromEntries(Object.entries(categories).map(([operation, category]) => [operation, metrics(category)])),
      searchLogEntries,
      getLogEntry,
      getStackTraceLogEntries,
    },
    files,
  };
}
