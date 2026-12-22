/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * The Metrics API `scapi` category for a tenant with headless traffic.
 *
 * The recorded tenants had no SCAPI traffic, so their responses hold only placeholder series. The
 * shapes here follow the documented behaviour of populated tenants (see the b2c-ops metrics
 * signals reference and the SDK's series tag parser): per-`apiFamily` series with ids like
 * `<realm>_<env>.product`, an `aggregation=overall` latency rollup, `statusClass` series in
 * `responseCount`, `cacheStatus` series per family, and an `apiFamily` filter that drills into
 * per-API series (`<family>.<api>`). The filter value is not always the series label (`products`
 * filters the `product` family); an unknown value returns placeholders.
 *
 * Scenario field `scapiTraffic`:
 *   {callsPerMinute, statusShare: {2xx, 3xx, 4xx, 5xx}, families: [{label, filter, share, latency,
 *    hitShare, apis: [...]}], incidents: [{apiFamily?, start, end?, ramp?, latencyFactor?, hitShare?,
 *    errorShare5xx?}]}
 * Scenario field `scapiIncidents` adds incidents in the same form; `extends` appends it.
 */

const sig = (v) => Number(v.toPrecision(4));

export function createScapiMetrics({
  traffic,
  extraIncidents = [],
  definitions,
  instance,
  realm,
  environment,
  nowSec,
  hash,
  duration,
}) {
  const incidents = [...(traffic.incidents ?? []), ...extraIncidents].map((incident) => ({
    ...incident,
    startSec: nowSec - duration(incident.start),
    endSec: incident.end ? nowSec - duration(incident.end) : Infinity,
    rampSec: incident.ramp ? duration(incident.ramp) : 0,
  }));
  const baseTags = {realm, environment};

  /** The family's state at time t, with incidents applied. */
  function family(f, t) {
    let latency = f.latency;
    let hitShare = f.hitShare ?? 0;
    let error5xx = traffic.statusShare['5xx'];
    for (const incident of incidents) {
      if (incident.apiFamily && incident.apiFamily !== f.label) continue;
      if (t < incident.startSec || t >= incident.endSec) continue;
      const w = incident.rampSec ? Math.min(1, (t - incident.startSec) / incident.rampSec) : 1;
      if (incident.latencyFactor) latency *= 1 + (incident.latencyFactor - 1) * w;
      if (incident.hitShare !== undefined) hitShare += (incident.hitShare - hitShare) * w;
      if (incident.errorShare5xx !== undefined) error5xx += (incident.errorShare5xx - error5xx) * w;
    }
    return {latency, hitShare, error5xx};
  }

  const jitter = (key, t, noise) => 1 + noise * (2 * hash(key, t) - 1);

  function points(from, to, key, valueAt) {
    const data = [];
    for (let t = Math.ceil(from / 60) * 60; t <= Math.min(to, nowSec); t += 60) {
      const value = valueAt(t);
      if (value !== undefined) data.push({timestamp: t, value});
    }
    return data;
  }

  /** Units of traffic: families, or the APIs of one family when filtered. */
  function units(filter) {
    if (!filter)
      return traffic.families.map((f) => ({
        f,
        share: f.share,
        id: `${instance}.${f.label}`,
        tags: {apiFamily: f.label},
      }));
    const f = traffic.families.find((candidate) => candidate.filter === filter);
    if (!f) return;
    return f.apis.map((api) => ({
      f,
      share: f.share / f.apis.length,
      id: `${instance}.${f.label}.${api}`,
      tags: {apiFamily: f.label, apiName: api},
    }));
  }

  const calls = (unit, t) => traffic.callsPerMinute * unit.share * jitter(`${unit.id}/calls`, t, 0.25);

  function build(definition, list, from, to) {
    const series = (id, tags, valueAt, extra = {}) => ({
      id,
      name: id,
      tags: {...baseTags, ...tags},
      ...extra,
      data: points(from, to, id, valueAt),
    });
    const rollupLatency = (t) => {
      let total = 0;
      let weighted = 0;
      for (const unit of list) {
        const c = calls(unit, t);
        total += c;
        weighted += c * family(unit.f, t).latency;
      }
      return total ? weighted / total : 0;
    };
    switch (definition.metricId) {
      case 'cacheHitRate': {
        return list
          .filter((unit) => unit.f.hitShare !== undefined)
          .flatMap((unit) =>
            ['HIT', 'MISS'].map((cacheStatus) =>
              series(`${unit.id} ${cacheStatus}`, {...unit.tags, cacheStatus}, (t) => {
                const hit = family(unit.f, t).hitShare;
                return Math.round(calls(unit, t) * (cacheStatus === 'HIT' ? hit : 1 - hit));
              }),
            ),
          );
      }
      case 'errors4xx':
      case 'errors5xx': {
        const statusClass = definition.metricId === 'errors4xx' ? '4xx' : '5xx';
        const out = list.map((unit) =>
          series(`${unit.id} ${statusClass}`, {...unit.tags, statusClass}, (t) => {
            const share = statusClass === '5xx' ? family(unit.f, t).error5xx : traffic.statusShare['4xx'];
            const value = Math.round(calls(unit, t) * share);
            return value > 0 ? value : undefined;
          }),
        );
        const nonEmpty = out.filter((s) => s.data.length > 0);
        return nonEmpty.length > 0
          ? nonEmpty
          : [{id: definition.metricId, name: definition.metricId, tags: {...baseTags, statusClass}, data: []}];
      }
      case 'p95Latency': {
        return [series(`${instance} p95 latency`, {}, (t) => sig(rollupLatency(t) * 3.2 * jitter('p95', t, 0.2)))];
      }
      case 'requestLatency': {
        return [
          ...list.map((unit) =>
            series(unit.id, unit.tags, (t) => sig(family(unit.f, t).latency * jitter(`${unit.id}/lat`, t, 0.15))),
          ),
          series(`${instance} Average overall latency`, {}, (t) => sig(rollupLatency(t)), {aggregation: 'overall'}),
        ];
      }
      case 'responseCount': {
        const total = (t) => list.reduce((sum, unit) => sum + calls(unit, t), 0);
        const share5xx = (t) =>
          list.reduce((s, u) => s + u.share * family(u.f, t).error5xx, 0) / list.reduce((s, u) => s + u.share, 0);
        return [
          ...list.map((unit) => series(unit.id, unit.tags, (t) => Math.round(calls(unit, t)))),
          ...['2xx', '3xx', '4xx', '5xx'].map((statusClass) =>
            series(`${instance} ${statusClass}`, {statusClass}, (t) => {
              const share = statusClass === '5xx' ? share5xx(t) : traffic.statusShare[statusClass];
              return Math.round(total(t) * share);
            }),
          ),
        ];
      }
      default: {
        return definition.series.map(({profile: _profile, step: _step, ...rest}) => ({...rest, data: []}));
      }
    }
  }

  return (query, from, to) => {
    const list = units(query.get('apiFamily') ?? undefined);
    return definitions.map(({series: recorded, ...definition}) => ({
      ...definition,
      dataSeries: list
        ? build({...definition, series: recorded}, list, from, to)
        : recorded.map(({profile: _profile, step: _step, ...rest}) => ({...rest, data: []})),
    }));
  };
}
