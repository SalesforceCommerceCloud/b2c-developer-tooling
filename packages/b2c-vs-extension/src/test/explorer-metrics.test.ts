/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as assert from 'assert';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import {MetricsRequestError} from '@salesforce/b2c-tooling-sdk/operations/metrics';
import {ExplorerMetricsSource, type ExplorerMetricsDeps} from '../logs/explorer-metrics.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

const auth = {
  fetch: async () => new Response('{}'),
  getAuthorizationHeader: async () => 'Bearer test',
};

function fakeInstance(options: {configured?: boolean; hostname?: string} = {}): B2CInstance {
  return {
    config: {hostname: options.hostname ?? 'zzxy-001.example.com'},
    scapiClientConfig: options.configured === false ? undefined : {shortCode: 'kv7kzm78', tenantId: 'zzxy_prd', auth},
    auth: {oauth: {clientId: 'test-client'}},
  } as unknown as B2CInstance;
}

function failure(status: number, detail: string): MetricsRequestError {
  return new MetricsRequestError(`Failed to get metrics: ${detail}`, {status, detail});
}

/** Metrics reads that fail per category as configured, and are counted. */
function metricsDeps(failures: Record<string, MetricsRequestError | undefined> = {}) {
  const calls: string[] = [];
  const metricsRange: ExplorerMetricsDeps['metricsRange'] = async (_client, _tenant, category) => {
    calls.push(category);
    const error = failures[category];
    if (error) throw error;
    return {data: []};
  };
  return {calls, metricsRange};
}

/** Job runs, newest first, one per minute back from `newest`. */
function jobPages(newest: number, options: {fail?: () => boolean} = {}) {
  const calls: number[] = [];
  const searchJobExecutions: ExplorerMetricsDeps['searchJobExecutions'] = async (_instance, params) => {
    calls.push(params.start);
    if (options.fail?.()) throw new Error('Forbidden\nmore detail');
    const hits = Array.from({length: params.count}, (_, i) => {
      const start = newest - (params.start + i) * MIN;
      return {
        id: `run-${params.start + i}`,
        job_id: 'ErpOrderExport',
        start_time: new Date(start).toISOString(),
        end_time: new Date(start + 10_000).toISOString(),
        execution_status: 'finished',
        exit_status: {code: 'OK'},
      };
    });
    return {hits, total: 100_000};
  };
  return {calls, searchJobExecutions};
}

suite('explorer metrics source', () => {
  const now = Date.now();
  const from = now - 2 * HOUR;
  const to = now - HOUR;

  suite('metrics', () => {
    test('a refused scope makes every category unavailable without asking again', async () => {
      const deps = metricsDeps({overall: failure(403, 'Forbidden')});
      const source = new ExplorerMetricsSource(deps);
      const instance = fakeInstance();
      const first = await source.metrics(instance, 'overall', from, to);
      assert.ok(first.status.state === 'unavailable' && first.status.reason === 'scope');
      const second = await source.metrics(instance, 'controller', from, to);
      assert.ok(second.status.state === 'unavailable' && second.status.reason === 'scope');
      assert.deepStrictEqual(deps.calls, ['overall']);
    });

    test('a category that is not enabled leaves the others working', async () => {
      const deps = metricsDeps({mrt: failure(404, 'Not Found')});
      const source = new ExplorerMetricsSource(deps);
      const instance = fakeInstance();
      const mrt = await source.metrics(instance, 'mrt', from, to);
      assert.ok(mrt.status.state === 'unavailable' && mrt.status.reason === 'category');
      assert.match(mrt.status.message, /Managed Runtime metrics aren't enabled/);
      assert.strictEqual((await source.metrics(instance, 'overall', from, to)).status.state, 'available');
      assert.strictEqual(source.knownStatus(instance, 'overall'), undefined);
      assert.strictEqual(source.knownStatus(instance, 'mrt')?.reason, 'category');
      await source.metrics(instance, 'mrt', from, to);
      assert.deepStrictEqual(deps.calls, ['mrt', 'overall']);
    });

    test('a server error is shown but not remembered', async () => {
      const failures: Record<string, MetricsRequestError | undefined> = {overall: failure(503, 'down')};
      const deps = metricsDeps(failures);
      const source = new ExplorerMetricsSource(deps);
      const instance = fakeInstance();
      assert.strictEqual((await source.metrics(instance, 'overall', from, to)).status.state, 'error');
      failures.overall = undefined;
      assert.strictEqual((await source.metrics(instance, 'overall', from, to)).status.state, 'available');
      assert.deepStrictEqual(deps.calls, ['overall', 'overall']);
    });

    test('reuses a response for the same minute, and reset forgets it and unavailability', async () => {
      const failures: Record<string, MetricsRequestError | undefined> = {controller: failure(403, 'Forbidden')};
      const deps = metricsDeps(failures);
      const source = new ExplorerMetricsSource(deps);
      const instance = fakeInstance();
      // Two ranges a second apart within the same minute, whatever the clock reads.
      const start = Math.floor(from / MIN) * MIN;
      const end = start + HOUR;
      await source.metrics(instance, 'controller', start + 1000, end + 1000);
      failures.controller = undefined;
      source.reset();
      assert.strictEqual(
        (await source.metrics(instance, 'controller', start + 1000, end + 1000)).status.state,
        'available',
      );
      await source.metrics(instance, 'controller', start + 2000, end + 2000);
      assert.deepStrictEqual(deps.calls, ['controller', 'controller']);
    });

    test('needs a short code and tenant', async () => {
      const source = new ExplorerMetricsSource(metricsDeps());
      const result = await source.metrics(fakeInstance({configured: false}), 'overall', from, to);
      assert.ok(result.status.state === 'unavailable' && result.status.reason === 'not-configured');
    });
  });

  suite('events', () => {
    test('stamps each answer with the range asked for, reusing the runs read', async () => {
      const jobs = jobPages(to);
      const source = new ExplorerMetricsSource({...metricsDeps(), ...jobs});
      const instance = fakeInstance();
      // A relative range resolved twice within the same minute.
      const start = Math.floor(from / MIN) * MIN;
      const first = await source.events(instance, start + 1000, to);
      const second = await source.events(instance, start + 20_000, to + 20_000, {systemJobs: true});
      assert.deepStrictEqual([first.from, first.to], [start + 1000, to]);
      assert.deepStrictEqual([second.from, second.to], [start + 20_000, to + 20_000]);
      assert.ok(second.events.length > 0);
      assert.deepStrictEqual(jobs.calls, [0]);
    });

    test('stops reading at a run older than the range, and marks a long history as truncated', async () => {
      const recent = jobPages(to);
      const shortRange = await new ExplorerMetricsSource({...metricsDeps(), ...recent}).events(
        fakeInstance(),
        to - 30 * MIN,
        to,
      );
      assert.deepStrictEqual(recent.calls, [0]);
      assert.strictEqual(shortRange.truncated, false);

      const busy = jobPages(to);
      const longRange = await new ExplorerMetricsSource({...metricsDeps(), ...busy}).events(
        fakeInstance(),
        to - 24 * HOUR,
        to,
      );
      assert.deepStrictEqual(busy.calls, [0, 200, 400, 600, 800]);
      assert.strictEqual(longRange.truncated, true);
    });

    test('a failure to read runs is a note, and is asked again next time', async () => {
      let fail = true;
      const jobs = jobPages(to, {fail: () => fail});
      const source = new ExplorerMetricsSource({...metricsDeps(), ...jobs});
      const instance = fakeInstance();
      const failed = await source.events(instance, from, to);
      assert.deepStrictEqual(failed.events, []);
      assert.deepStrictEqual(failed.notes, ['Job runs could not be read: Forbidden']);
      fail = false;
      const next = await source.events(instance, from, to);
      assert.deepStrictEqual(next.notes, []);
      assert.strictEqual(jobs.calls.length, 2);
    });
  });
});
