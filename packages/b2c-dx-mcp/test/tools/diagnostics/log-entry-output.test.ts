/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import type {LogEntry} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {
  ENTRIES_BUDGET,
  MIN_MESSAGE_LENGTH,
  toToolLogEntries,
  toToolLogEntry,
} from '../../../src/tools/diagnostics/log-entry-output.js';
import {LogEntryRefs} from '../../../src/tools/diagnostics/log-entry-refs.js';

function apiEntry(message: string, overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    file: 'system.core',
    category: 'system.core',
    level: 'ERROR',
    severity: 'error',
    timestamp: '2026-12-07 14:27:00.671 GMT',
    timestampMs: 1_796_653_620_671,
    thread: 'PipelineCallServlet|223394024|Sites-RefArch-Site|Product-ShowQuickView|PipelineCall|6j1tV_HXBo',
    requestId: '90feMd3BFmsBAAB_-0-00',
    stackTraceId: 'b8c6b1c2-6f0e-4a59-9d8b-2a3f4c5d6e7f',
    logEntryId: `log_${'A'.repeat(380)}`,
    message,
    stackTrace: message,
    raw: `[..] ${message}`,
    source: 'api',
    ...overrides,
  };
}

describe('tools/diagnostics log entry output', () => {
  it('drops fields that repeat others on Logs API entries', () => {
    const entry = toToolLogEntry(apiEntry('short'), 2000);
    expect(entry).to.not.have.any.keys('raw', 'stackTrace', 'file', 'severity', 'timestampMs', 'source');
    expect(entry).to.include({category: 'system.core', level: 'ERROR', message: 'short'});
    expect(entry.stackTraceId).to.be.a('string');
  });

  it('gives only truncated entries a ref, in place of the logEntryId', () => {
    const refs = new LogEntryRefs();
    expect(toToolLogEntry(apiEntry('short'), 2000, refs)).to.not.have.any.keys('logEntryId', 'ref');
    const truncated = toToolLogEntry(apiEntry('x'.repeat(50)), 10, refs);
    expect(truncated).to.include({message: 'x'.repeat(10), truncatedChars: 40, ref: 'e1'});
    expect(truncated).to.not.have.property('logEntryId');
    expect(refs.resolve('e1')).to.equal(`log_${'A'.repeat(380)}`);
  });

  it('keeps file and source on entries read from log files', () => {
    const entry = toToolLogEntry({file: 'error-blade1.log', message: 'm', raw: 'r', source: 'webdav'}, 2000);
    expect(entry).to.deep.equal({file: 'error-blade1.log', message: 'm', source: 'webdav'});
  });

  it('shortens long messages to fit the budget and keeps short ones whole', () => {
    const entries = [
      ...Array.from({length: 10}, (_, i) => apiEntry(`TypeError ${i} `.padEnd(11_000, 'at Product.js:65\n'))),
      ...Array.from({length: 10}, (_, i) => apiEntry(`Product-ShowQuickView pid=p${i}`, {level: 'INFO'})),
    ];
    const {entries: shaped, messageLimit} = toToolLogEntries(entries, undefined, {refs: new LogEntryRefs()});
    expect(messageLimit).to.be.within(MIN_MESSAGE_LENGTH, 1999);
    expect(JSON.stringify(shaped).length).to.be.at.most(ENTRIES_BUDGET);
    expect(shaped[0].message).to.have.length(messageLimit!);
    expect(shaped[0].message).to.match(/^TypeError 0/);
    expect(shaped[15]).to.include({message: 'Product-ShowQuickView pid=p5'});
    expect(shaped[0].ref).to.equal('e1');
    expect(shaped[15]).to.not.have.property('ref');
  });

  it('leaves results under the budget alone', () => {
    const result = toToolLogEntries([apiEntry('a'.repeat(3000)), apiEntry('b')]);
    expect(result.messageLimit).to.equal(undefined);
    expect(result.entries[0].message).to.have.length(2000);
  });

  it('leaves out the oldest entries when even the shortest messages do not fit', () => {
    const entries = Array.from({length: 400}, (_, i) => apiEntry(`${i} `.padEnd(1000, 'y')));
    const result = toToolLogEntries(entries);
    expect(result.omitted).to.be.greaterThan(0);
    expect(result.entries.length + result.omitted!).to.equal(400);
    expect(result.entries[0].message).to.match(/^0 /);
    expect(JSON.stringify(result.entries).length).to.be.at.most(ENTRIES_BUDGET);
  });

  it('keeps every entry with keepAll, at the shortest message length', () => {
    const result = toToolLogEntries(
      Array.from({length: 400}, () => apiEntry('y'.repeat(1000))),
      undefined,
      {keepAll: true},
    );
    expect(result.entries).to.have.length(400);
    expect(result.omitted).to.equal(undefined);
    expect(result.messageLimit).to.equal(MIN_MESSAGE_LENGTH);
  });

  it('caps no message when maxMessageLength is 0, but still fits the budget', () => {
    const small = toToolLogEntries([apiEntry('z'.repeat(5000)), apiEntry('b')], 0);
    expect(small.messageLimit).to.equal(undefined);
    expect(small.entries[0].message).to.have.length(5000);

    const big = toToolLogEntries(
      Array.from({length: 20}, () => apiEntry('z'.repeat(5000))),
      0,
    );
    expect(big.messageLimit).to.be.below(5000);
    expect(JSON.stringify(big.entries).length).to.be.at.most(ENTRIES_BUDGET);
  });

  describe('LogEntryRefs', () => {
    it('reuses the ref for an entry seen again', () => {
      const refs = new LogEntryRefs();
      expect(refs.add('log_a')).to.equal('e1');
      expect(refs.add('log_b')).to.equal('e2');
      expect(refs.add('log_a')).to.equal('e1');
    });

    it('takes other values as logEntryIds and rejects refs it does not keep', () => {
      const refs = new LogEntryRefs(2);
      refs.add('log_a');
      refs.add('log_b');
      refs.add('log_c');
      expect(refs.resolve('e3')).to.equal('log_c');
      expect(refs.resolve('log_x')).to.equal('log_x');
      expect(() => refs.resolve('e1')).to.throw('Unknown ref e1');
    });
  });
});
