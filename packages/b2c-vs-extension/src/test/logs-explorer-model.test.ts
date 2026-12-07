/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as assert from 'assert';
import type {LogsApiEntry} from '@salesforce/b2c-tooling-sdk/clients';
import {renderLogsExplorerHtml} from '../logs/logs-explorer-html.js';
import {bucketRows, loadedFrom} from '../webview-ui/logs-explorer/Histogram.js';
import {lcqlCompletions, lcqlValue} from '../webview-ui/logs-explorer/lcql.js';
import {appendPage} from '../webview-ui/logs-explorer/pages.js';
import {formatLoadedEdge, RETENTION_MS, validateRange} from '../webview-ui/logs-explorer/time.js';
import {
  buildExplorerQuery,
  explorerCount,
  explorerWindow,
  formatExplorerRow,
  lcqlSuggestions,
  logsApiFeatureEnabled,
  MAX_EXPLORER_COUNT,
  toExplorerRow,
} from '../logs/logs-explorer-model.js';

function entry(overrides: Partial<LogsApiEntry> = {}): LogsApiEntry {
  return {
    logEntryId: 'log_1',
    timestamp: 1_796_308_072_386,
    severity: 'error',
    category: 'custom.payments',
    thread: 'main',
    message: 'Payment failed',
    requestId: 'req-1',
    ...overrides,
  } as LogsApiEntry;
}

suite('logs explorer model', () => {
  test('logsApiFeatureEnabled follows the setting', () => {
    const previous = process.env.SFCC_LOGS_API;
    delete process.env.SFCC_LOGS_API;
    try {
      assert.strictEqual(logsApiFeatureEnabled(false), false);
      assert.strictEqual(logsApiFeatureEnabled(true), true);
      process.env.SFCC_LOGS_API = '1';
      assert.strictEqual(logsApiFeatureEnabled(false), true);
    } finally {
      if (previous === undefined) delete process.env.SFCC_LOGS_API;
      else process.env.SFCC_LOGS_API = previous;
    }
  });

  test('buildExplorerQuery maps form fields and drops empty ones', () => {
    const query = buildExplorerQuery({
      search: ' timeout ',
      levels: ['ERROR'],
      filters: [
        {field: 'category', value: 'custom.payments'},
        {field: 'category', value: 'job'},
        {field: 'category', value: 'job'},
        {field: 'category', value: 'custom.noisy', exclude: true},
        {field: 'requestId', value: ' '},
      ],
    });
    assert.deepStrictEqual(query, {
      filter: {category: ['custom.payments', 'job']},
      notFilter: {category: ['custom.noisy']},
      severity: ['ERROR'],
      keywords: 'timeout',
    });
    assert.deepStrictEqual(buildExplorerQuery({}), {});
  });

  test('buildExplorerQuery sends the search as LCQL when lcql is set', () => {
    assert.deepStrictEqual(buildExplorerQuery({search: 'requestID:abc', lcql: true}), {advanced: 'requestID:abc'});
    assert.deepStrictEqual(buildExplorerQuery({search: '  ', lcql: true}), {});
  });

  test('lcqlSuggestions offers every field and the uppercase operators', () => {
    const suggestions = lcqlSuggestions();
    const requestId = suggestions.find((s) => s.label === 'requestID');
    assert.strictEqual(requestId?.insert, 'requestID:');
    assert.strictEqual(requestId?.kind, 'field');
    assert.deepStrictEqual(
      suggestions.filter((s) => s.kind === 'operator').map((s) => s.label),
      ['AND', 'OR', 'NOT'],
    );
    assert.ok(suggestions.every((s) => s.detail));
  });

  test('explorerCount clamps', () => {
    assert.strictEqual(explorerCount({}), 200);
    assert.strictEqual(explorerCount({count: 0}), 200);
    assert.strictEqual(explorerCount({count: 99_999}), MAX_EXPLORER_COUNT);
  });

  test('explorerWindow prefers explicit bounds over the preset', () => {
    assert.deepStrictEqual(explorerWindow({window: '6h'}), {window: '6h'});
    assert.deepStrictEqual(explorerWindow({window: '6h', from: '2d'}), {from: '2d', to: undefined});
    assert.deepStrictEqual(explorerWindow({}), {window: '1h'});
  });

  test('toExplorerRow formats an entry and keys it by content', () => {
    const row = toExplorerRow(entry({stackTrace: 'java.lang.Error\n\tat x', stackTraceId: 'st1'}));
    assert.strictEqual(row.level, 'ERROR');
    assert.strictEqual(row.summary, 'Payment failed');
    assert.strictEqual(row.message, 'Payment failed\njava.lang.Error\n\tat x');
    assert.strictEqual(row.stackTraceId, 'st1');
    assert.strictEqual(
      row.key,
      toExplorerRow(entry({logEntryId: 'log_2', stackTrace: 'java.lang.Error\n\tat x', stackTraceId: 'st1'})).key,
    );
  });

  test('formatExplorerRow lists the present fields then the message', () => {
    const text = formatExplorerRow(toExplorerRow(entry()));
    assert.match(text, /^Timestamp\s+2026-12-03 14:27:52\.386 GMT$/m);
    assert.match(text, /^Request ID\s+req-1$/m);
    assert.doesNotMatch(text, /Session ID/);
    assert.ok(text.endsWith('\n\nPayment failed\n'));
  });

  test('the webview locks scripts to the nonce', () => {
    const html = renderLogsExplorerHtml({
      nonce: 'abc123',
      cspSource: 'vscode-resource:',
      scriptUri: 'x.js',
      styleUris: ['a.css'],
    });
    assert.match(html, /script-src 'nonce-abc123'/);
    assert.match(html, /<script type="module" nonce="abc123" src="x.js">/);
    assert.match(html, /<link rel="stylesheet" href="a.css"/);
  });

  test('lcqlCompletions suggests fields, operators after a term, and known values', () => {
    const suggestions = lcqlSuggestions();
    const fields = lcqlCompletions('req', 3, suggestions);
    assert.strictEqual(fields?.from, 0);
    assert.ok(fields?.items.some((s) => s.label === 'requestID'));
    const ops = lcqlCompletions('timeout A', 9, suggestions);
    assert.ok(ops?.items.some((s) => s.label === 'AND'));
    const values = lcqlCompletions('category:cu', 11, suggestions, {values: {category: ['custom.payments', 'job']}});
    assert.deepStrictEqual(
      values?.items.map((s) => s.label),
      ['custom.payments'],
    );
    assert.strictEqual(lcqlCompletions('"req', 4, suggestions), undefined);
    assert.strictEqual(lcqlValue('a b'), '"a b"');
    assert.strictEqual(lcqlValue('job'), 'job');
  });

  test('validateRange enforces order, now, and retention', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    assert.strictEqual(validateRange(now - 3_600_000, now, now), undefined);
    assert.ok(validateRange(now, now - 1, now));
    assert.ok(validateRange(now - 1000, now + 3_600_000, now));
    assert.ok(validateRange(now - RETENTION_MS - 3_600_000, now, now));
  });

  test('bucketRows counts rows by severity', () => {
    const from = Date.parse('2026-12-03T11:00:00Z');
    const to = from + 3_600_000;
    const rows = [
      toExplorerRow(entry({timestamp: from + 1000})),
      toExplorerRow(entry({timestamp: from + 2000, severity: 'warn'} as Partial<LogsApiEntry>)),
      toExplorerRow(entry({timestamp: to - 1000, severity: 'info'} as Partial<LogsApiEntry>)),
    ];
    const {buckets} = bucketRows(rows, from, to);
    assert.strictEqual(
      buckets.reduce((n, b) => n + b.total, 0),
      3,
    );
    assert.strictEqual(buckets[0].counts.error, 1);
    assert.strictEqual(buckets[0].counts.warn, 1);
    assert.strictEqual(buckets.at(-1)?.counts.other, 1);
  });

  test('loadedFrom marks the range older than the loaded entries only when truncated', () => {
    const from = Date.parse('2026-12-03T11:00:00Z');
    const rows = [toExplorerRow(entry({timestamp: from + 600_000})), toExplorerRow(entry({timestamp: from + 900_000}))];
    assert.strictEqual(loadedFrom(rows, from, true), from + 600_000);
    assert.strictEqual(loadedFrom(rows, from, false), undefined);
    assert.strictEqual(loadedFrom([], from, true), undefined);
  });

  test('formatLoadedEdge shows the time, with the date when the day differs', () => {
    const ref = Date.parse('2026-12-04T09:00:00Z');
    assert.strictEqual(formatLoadedEdge(Date.parse('2026-12-04T01:04:09.500Z'), ref), '01:04:09');
    assert.strictEqual(formatLoadedEdge(Date.parse('2026-12-02T23:15:00Z'), ref), '12-02 23:15');
  });

  test('appendPage adds the next page after the rows shown, without repeats', () => {
    const a = toExplorerRow(entry({timestamp: 3000, message: 'a'}));
    const b = toExplorerRow(entry({timestamp: 2000, message: 'b'}));
    const c = toExplorerRow(entry({timestamp: 1000, message: 'c'}));
    const base = {cappedWindows: 0, from: 'f', to: 't', totalIsApproximate: false, truncated: true};
    const merged = appendPage(
      {...base, rows: [a, b], total: 3, hasMore: true},
      {...base, rows: [b, c], total: 3, hasMore: false, truncated: false},
    );
    assert.deepStrictEqual(
      merged.rows.map((r) => r.message),
      ['a', 'b', 'c'],
    );
    assert.strictEqual(merged.hasMore, false);
  });
});
