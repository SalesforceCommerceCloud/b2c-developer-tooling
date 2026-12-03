/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as assert from 'assert';
import type {LogsApiEntry} from '@salesforce/b2c-tooling-sdk/clients';
import {renderLogsExplorerHtml} from '../logs/logs-explorer-html.js';
import {
  buildExplorerQuery,
  explorerCount,
  explorerWindow,
  formatExplorerRow,
  logsApiFeatureEnabled,
  MAX_EXPLORER_COUNT,
  splitValues,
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

  test('splitValues splits on commas and newlines', () => {
    assert.deepStrictEqual(splitValues(' a, b\nc ,, '), ['a', 'b', 'c']);
    assert.deepStrictEqual(splitValues(undefined), []);
  });

  test('buildExplorerQuery maps form fields and drops empty ones', () => {
    const query = buildExplorerQuery({
      keywords: ' timeout ',
      levels: ['ERROR'],
      category: 'custom.payments, job',
      excludeCategory: 'custom.noisy',
      requestId: '',
      advanced: '  ',
    });
    assert.deepStrictEqual(query, {
      filter: {category: ['custom.payments', 'job']},
      notFilter: {category: ['custom.noisy']},
      severity: ['ERROR'],
      keywords: 'timeout',
    });
    assert.deepStrictEqual(buildExplorerQuery({}), {});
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
    const html = renderLogsExplorerHtml('abc123', 'vscode-resource:');
    assert.match(html, /script-src 'nonce-abc123'/);
    assert.match(html, /<script nonce="abc123">/);
  });
});
