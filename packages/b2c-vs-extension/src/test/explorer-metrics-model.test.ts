/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as assert from 'assert';
import type {MetricsDataResponse} from '@salesforce/b2c-tooling-sdk/clients';
import {MetricsRequestError} from '@salesforce/b2c-tooling-sdk/operations/metrics';
import {
  buildEntryFigures,
  buildMetricLanes,
  downsample,
  entryMetricsPlan,
  jobEvents,
  metricsAvailabilityFor,
  threadDimension,
} from '../logs/explorer-metrics-model.js';
import {groupEvents, linePath, zoomAround} from '../webview-ui/logs-explorer/chart-geometry.js';
import {entryJobRun, jobRunAt} from '../webview-ui/logs-explorer/entry-thread.js';
import {formatMetricValue} from '../webview-ui/logs-explorer/metric-format.js';

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const MIN = 60_000;

function series(id: string, values: number[], start = T0) {
  return {id, name: id, data: values.map((value, i) => ({timestamp: start + i * MIN, value}))};
}

const controllerResponse: MetricsDataResponse = {
  data: [
    {
      metricId: 'totalCalls',
      title: 'Total Calls',
      description: '',
      unit: 'count',
      dataSeries: [
        series('zzxy_prd.Product-Show', [10, 20, 30]),
        series('zzxy_prd.Cart-Show', [1, 2, 3]),
        series('totalCalls', []),
      ],
    },
    {
      metricId: 'totalErrors',
      title: 'Total Errors',
      description: '',
      unit: 'count',
      dataSeries: [series('zzxy_prd.Cart-Show', [0, 5, 0])],
    },
  ],
};

suite('explorer metrics model', () => {
  suite('buildMetricLanes', () => {
    const lanes = buildMetricLanes(controllerResponse, {
      category: 'controller',
      from: T0,
      to: T0 + 3 * MIN,
      tenantId: 'zzxy_prd',
    });

    test('orders metrics, dropping placeholder series', () => {
      assert.deepStrictEqual(
        lanes.lanes.map((l) => l.metricId),
        ['totalErrors', 'totalCalls'],
      );
      assert.deepStrictEqual(
        lanes.lanes[1].series.map((s) => s.label),
        ['Cart-Show', 'Product-Show'],
      );
    });

    test('keeps a series color across lanes', () => {
      const colorOf = (lane: number, label: string) => lanes.lanes[lane].series.find((s) => s.label === label)?.color;
      assert.strictEqual(colorOf(0, 'Cart-Show'), colorOf(1, 'Cart-Show'));
      assert.notStrictEqual(colorOf(1, 'Product-Show'), colorOf(1, 'Cart-Show'));
    });

    test('links controller series to their threads, errors only for error metrics', () => {
      const cart = lanes.lanes[0].series[0];
      assert.strictEqual(cart.query?.search, 'thread:"Cart-Show" AND thread:PipelineCallServlet*');
      assert.deepStrictEqual(cart.query?.levels, ['ERROR', 'FATAL']);
      assert.strictEqual(lanes.lanes[1].series[0].query?.levels, undefined);
    });

    test('folds series beyond five into a count', () => {
      const many: MetricsDataResponse = {
        data: [
          {
            metricId: 'totalCalls',
            title: 'Calls',
            description: '',
            unit: 'count',
            dataSeries: Array.from({length: 8}, (_, i) => series(`zzxy_prd.C${i}-Show`, [i + 1, i + 1])),
          },
        ],
      };
      const result = buildMetricLanes(many, {category: 'controller', from: T0, to: T0 + MIN, tenantId: 'zzxy_prd'});
      assert.strictEqual(result.lanes[0].series.length, 5);
      assert.strictEqual(result.lanes[0].more, 3);
      assert.strictEqual(result.lanes[0].series[0].label, 'C7-Show');
    });
  });

  suite('downsample', () => {
    test('leaves short series alone', () => {
      const points: Array<[number, number]> = [[T0, 1]];
      assert.deepStrictEqual(downsample(points, T0, T0 + MIN), {points});
    });

    test('keeps the peak of combined points', () => {
      const points: Array<[number, number]> = Array.from({length: 1440}, (_, i) => [T0 + i * MIN, i === 100 ? 99 : 1]);
      const result = downsample(points, T0, T0 + 1440 * MIN, 240);
      assert.ok(result.peakOfMs && result.peakOfMs >= 6 * MIN);
      assert.ok(result.points.length <= 240);
      assert.strictEqual(Math.max(...result.points.map((p) => p[1])), 99);
    });
  });

  suite('threadDimension', () => {
    test('reads controllers, SCAPI paths, jobs, and others', () => {
      assert.deepStrictEqual(
        threadDimension('PipelineCallServlet|1|Sites-MarketStreet-Site|Product-Show|PipelineCall|s'),
        {
          kind: 'controller',
          controller: 'Product-Show',
        },
      );
      assert.deepStrictEqual(
        threadDimension('ShopAPIServlet|1|MarketStreet|/_scapi/checkout/shopper-baskets/v1/organizations/x|POST|main'),
        {kind: 'scapi', family: 'checkout'},
      );
      assert.deepStrictEqual(threadDimension('CustomJobThread|7|ErpOrderExport'), {
        kind: 'job',
        jobId: 'ErpOrderExport',
      });
      assert.deepStrictEqual(threadDimension('background-executor-3'), {kind: 'overall'});
      assert.deepStrictEqual(threadDimension(undefined), {kind: 'overall'});
    });
  });

  suite('buildEntryFigures', () => {
    test('picks the series for the thread and compares to the typical value', () => {
      const plan = entryMetricsPlan({kind: 'controller', controller: 'Cart-Show'});
      const figures = buildEntryFigures(controllerResponse, plan, {
        at: T0 + 1 * MIN,
        from: T0,
        to: T0 + 3 * MIN,
        tenantId: 'zzxy_prd',
      });
      assert.deepStrictEqual(
        figures.map((f) => f.lane.metricId),
        ['totalErrors', 'totalCalls'],
      );
      assert.strictEqual(figures[0].atEntry, 5);
      assert.strictEqual(figures[0].typical, 0);
      assert.strictEqual(figures[1].atEntry, 2);
    });
  });

  suite('events', () => {
    const now = T0 + 60 * MIN;
    const runs = [
      {
        id: 'a',
        job_id: 'ErpOrderExport',
        start_time: new Date(T0 + 5 * MIN).toISOString(),
        end_time: new Date(T0 + 9 * MIN).toISOString(),
        execution_status: 'finished',
        exit_status: {code: 'ERROR', message: 'boom'},
      },
      {
        id: 'b',
        job_id: 'Old',
        start_time: new Date(T0 - 90 * MIN).toISOString(),
        end_time: new Date(T0 - 80 * MIN).toISOString(),
        execution_status: 'finished',
        exit_status: {code: 'OK'},
      },
      {id: 'c', job_id: 'Live', start_time: new Date(T0 + 20 * MIN).toISOString(), execution_status: 'running'},
    ];

    test('keeps job runs in range with status, and a search for the run', () => {
      const events = jobEvents(runs, T0, T0 + 30 * MIN, now);
      assert.deepStrictEqual(
        events.map((e) => [e.label, e.status]),
        [
          ['ErpOrderExport', 'error'],
          ['Live', 'running'],
        ],
      );
      assert.strictEqual(events[0].query?.search, 'thread:"ErpOrderExport"');
      assert.match(events[0].detail, /boom/);
    });

    test('leaves out finished platform jobs but keeps their failures', () => {
      const start = new Date(T0 + MIN).toISOString();
      const events = jobEvents(
        [
          {id: 'x', job_id: 'sfcc-update-object-counts', start_time: start, end_time: start, exit_status: {code: 'OK'}},
          {
            id: 'y',
            job_id: 'sfcc-update-object-counts',
            start_time: start,
            end_time: start,
            exit_status: {code: 'ERROR'},
          },
        ],
        T0,
        T0 + 10 * MIN,
        T0 + 60 * MIN,
      );
      assert.deepStrictEqual(
        events.map((e) => e.status),
        ['error'],
      );
    });

    test('keeps platform jobs people run, and the rest when asked', () => {
      const start = new Date(T0 + MIN).toISOString();
      const runs = ['sfcc-site-archive-import', 'sfcc-calculate-catalog-statistics'].map((jobId) => ({
        id: jobId,
        job_id: jobId,
        start_time: start,
        end_time: start,
        exit_status: {code: 'OK'},
      }));
      const labels = (systemJobs: boolean) =>
        jobEvents(runs, T0, T0 + 10 * MIN, T0 + 60 * MIN, {systemJobs}).map((e) => e.label);
      assert.deepStrictEqual(labels(false), ['sfcc-site-archive-import']);
      assert.strictEqual(labels(true).length, 2);
    });

    test('finds the run behind a job thread entry', () => {
      const events = jobEvents(runs, T0, T0 + 30 * MIN, now);
      assert.strictEqual(jobRunAt(events, 'ErpOrderExport', T0 + 6 * MIN)?.label, 'ErpOrderExport');
      assert.strictEqual(jobRunAt(events, 'ErpOrderExport', T0 + 29 * MIN), undefined);
      assert.strictEqual(jobRunAt(events, 'Missing', T0 + 6 * MIN), undefined);
      assert.strictEqual(
        entryJobRun(events, 'CustomJobThread|7|ErpOrderExport', T0 + 6 * MIN)?.label,
        'ErpOrderExport',
      );
      assert.strictEqual(
        entryJobRun(events, 'PipelineCallServlet|1|s|Cart-Show|PipelineCall|x', T0 + 6 * MIN),
        undefined,
      );
    });

    test('groups nearby events and ranks failures first', () => {
      const events = jobEvents(runs, T0, T0 + 30 * MIN, now);
      const groups = groupEvents(events, T0, T0 + 30 * MIN, 2);
      assert.strictEqual(groups.length, 2);
      const one = groupEvents(events, T0, T0 + 30 * MIN, 1);
      assert.strictEqual(one[0].status, 'error');
    });
  });

  suite('metricsAvailabilityFor', () => {
    const failure = (status: number, detail: string) =>
      new MetricsRequestError(`Failed to get overall metrics: ${detail}`, {status, detail});

    test('treats scope, organization, and category failures as unavailable', () => {
      const scope = metricsAvailabilityFor(failure(403, 'Unknown/invalid tenant scope'), 'zzxy_prd');
      assert.ok(scope.state === 'unavailable' && scope.reason === 'scope');
      const org = metricsAvailabilityFor(failure(403, "Organization 'f_ecom_zzxy_prd' is not enrolled"), 'zzxy_prd');
      assert.ok(org.state === 'unavailable' && org.reason === 'organization');
      assert.match(org.state === 'unavailable' ? org.message : '', /not enrolled/);
      const category = metricsAvailabilityFor(failure(404, 'Not Found'), 'zzxy_prd', 'sales');
      assert.ok(category.state === 'unavailable' && category.reason === 'category');
      assert.strictEqual(category.message, "Sales metrics aren't enabled for tenant zzxy_prd.");
    });

    test('treats other failures as retryable errors', () => {
      assert.strictEqual(metricsAvailabilityFor(failure(503, 'down'), 'zzxy_prd').state, 'error');
      assert.strictEqual(metricsAvailabilityFor(failure(400, 'bad range'), 'zzxy_prd').state, 'error');
      assert.strictEqual(metricsAvailabilityFor(new Error('network'), 'zzxy_prd').state, 'error');
    });
  });
});

suite('chart geometry', () => {
  test('breaks a line across gaps and keeps lone points visible', () => {
    const d = linePath(
      [
        [0, 1],
        [60_000, 1],
        [600_000, 1],
      ],
      {from: 0, to: 600_000, max: 1, height: 34},
    );
    assert.strictEqual((d.match(/M/g) ?? []).length, 2);
    assert.ok(d.endsWith('h0.4'));
  });

  test('zooms around a time without going past now', () => {
    const range = zoomAround(T0, T0 - 6 * 60 * MIN, T0 + 6 * 60 * MIN, T0 + MIN);
    assert.ok(range.to <= T0 + MIN);
    assert.ok(range.from < T0);
  });

  test('formats values with units', () => {
    assert.strictEqual(formatMetricValue(0.25, 's'), '250 ms');
    assert.strictEqual(formatMetricValue(1234, 'count'), '1.23K');
    assert.strictEqual(formatMetricValue(42, '%'), '42%');
  });
});
