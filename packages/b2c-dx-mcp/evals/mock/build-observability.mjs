/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Builds a scenario's Metrics API catalog from recorded 24-hour responses.
 *
 *   node evals/mock/build-observability.mjs <scenario.json> <recording.jsonl>... [--host <name>]...
 *
 * For each recorded category it keeps the metric definitions and series (IDs, names, tags,
 * aggregation) and replaces the values with a profile: the step, the share of steps that have a
 * point, the mean per UTC hour, the typical noise within an hour, and whether values are whole
 * numbers. Series the tenant returned empty stay empty. Hosts identify a tenant's integrations,
 * so each recorded host is renamed, in order of appearance, to the next `--host` name (default
 * `external-<n>.example.com`), keeping its traffic profile.
 *
 * The realm and environment are rewritten to the mock identity. Other scenario fields are kept.
 */
import {readFileSync, writeFileSync} from 'node:fs';
import process from 'node:process';

const args = process.argv.slice(2);
const hostNames = [];
for (let i = args.indexOf('--host'); i !== -1; i = args.indexOf('--host'))
  hostNames.push(...args.splice(i, 2).slice(1));
const [scenarioFile, ...recordings] = args;
if (!scenarioFile || recordings.length === 0) {
  throw new Error('usage: node evals/mock/build-observability.mjs <scenario.json> <recording.jsonl>...');
}

const MOCK_REALM = 'zzmk';
const METRICS_PATH = /\/observability\/metrics\/v1\/organizations\/[^/]+\/metrics\/([a-z-]+)$/;

const hosts = new Map();
function hostName(host) {
  if (!hosts.has(host)) hosts.set(host, hostNames[hosts.size] ?? `external-${hosts.size + 1}.example.com`);
  return hosts.get(host);
}

const sig = (value) => Number(value.toPrecision(4));
const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

function profileOf(points) {
  const counts = new Map();
  for (let i = 1; i < points.length; i++) {
    const diff = points[i].timestamp - points[i - 1].timestamp;
    counts.set(diff, (counts.get(diff) ?? 0) + 1);
  }
  const step = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 60;
  const values = points.map((point) => point.value);
  const mean = average(values);
  const byHour = Array.from({length: 24}, () => []);
  for (const point of points) byHour[new Date(point.timestamp * 1000).getUTCHours()].push(point.value);
  const spreads = byHour
    .filter((hour) => hour.length > 1)
    .map((hour) => {
      const m = average(hour);
      return m === 0 ? 0 : Math.sqrt(average(hour.map((v) => (v - m) ** 2))) / m;
    })
    .sort((a, b) => a - b);
  return {
    step,
    coverage: sig(Math.min(1, points.length / Math.floor(86_400 / step))),
    noise: sig(Math.min(1, spreads[Math.floor(spreads.length / 2)] ?? 0.1)),
    integer: values.every((value) => Number.isInteger(value)),
    hourly: byHour.map((hour) => sig(hour.length > 0 ? average(hour) : mean)),
  };
}

function seriesOf(series) {
  const realm = series.tags?.realm;
  let text = JSON.stringify({id: series.id, name: series.name, tags: {...series.tags, realm: MOCK_REALM}});
  if (series.tags?.host) text = text.replaceAll(series.tags.host, hostName(series.tags.host));
  const out = JSON.parse(realm ? text.replaceAll(`${realm}_`, `${MOCK_REALM}_`) : text);
  if (series.aggregation) out.aggregation = series.aggregation;
  if (series.data.length > 1) out.profile = profileOf(series.data);
  return out;
}

const metrics = {};
for (const file of recordings) {
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const recorded = JSON.parse(line);
    const url = new URL(recorded.url);
    const category = url.pathname.match(METRICS_PATH)?.[1];
    if (!category || recorded.status !== 200) continue;
    if (Number(url.searchParams.get('to')) - Number(url.searchParams.get('from')) < 80_000) continue;
    metrics[category] = recorded.responseBody.data.map((metric) => ({
      metricId: metric.metricId,
      title: metric.title,
      description: metric.description,
      unit: metric.unit,
      series: metric.dataSeries.map((series) => seriesOf(series)),
    }));
  }
}

const scenario = JSON.parse(readFileSync(scenarioFile, 'utf8'));
scenario.metrics = metrics;
writeFileSync(scenarioFile, `${JSON.stringify(scenario, null, 2)}\n`);
console.log(
  `${scenarioFile}: ${Object.keys(metrics).length} categories, ${Object.values(metrics).flat().length} metrics`,
);
