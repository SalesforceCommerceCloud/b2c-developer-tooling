/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  buildApiQuery,
  formatEntryDetails,
  hasApiOnlyFlags,
  isLogCenterUrl,
  resolveRequestedSource,
  searchText,
} from '../../../src/utils/logs/api.js';

const fail = (message: string): never => {
  throw new Error(message);
};

describe('utils/logs/api', () => {
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env.SFCC_LOGS_API;
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.SFCC_LOGS_API;
    else process.env.SFCC_LOGS_API = saved;
  });

  describe('searchText', () => {
    it('joins the words into keywords', () => {
      expect(searchText(['payment', 'not', 'found'], false)).to.deep.equal({keywords: 'payment not found'});
    });

    it('reads the words as LCQL with --lcql', () => {
      expect(searchText(['text:"timeout"', 'AND', 'category:job'], true)).to.deep.equal({
        advanced: 'text:"timeout" AND category:job',
      });
    });

    it('returns nothing for an empty search', () => {
      expect(searchText([], true)).to.deep.equal({});
      expect(searchText(['  '], false)).to.deep.equal({});
    });
  });

  describe('buildApiQuery', () => {
    it('maps flags to filters', () => {
      const query = buildApiQuery(
        {category: ['custom'], 'request-id': ['r1'], 'exclude-category': ['job'], query: 'text:x'},
        {keywords: 'boom', levels: ['ERROR']},
      );
      expect(query).to.deep.equal({
        filter: {category: ['custom'], requestId: ['r1']},
        notFilter: {category: ['job']},
        severity: ['ERROR'],
        keywords: 'boom',
        advanced: 'text:x',
      });
    });

    it('returns an empty query without flags', () => {
      expect(buildApiQuery({})).to.deep.equal({});
    });
  });

  describe('hasApiOnlyFlags', () => {
    it('detects API-only filters', () => {
      expect(hasApiOnlyFlags({})).to.equal(false);
      expect(hasApiOnlyFlags({thread: ['t']})).to.equal(true);
      expect(hasApiOnlyFlags({'exclude-category': ['x']})).to.equal(true);
      expect(hasApiOnlyFlags({query: 'a'})).to.equal(true);
    });
  });

  describe('resolveRequestedSource', () => {
    it('uses WebDAV when the flag is off', () => {
      delete process.env.SFCC_LOGS_API;
      expect(resolveRequestedSource(undefined, false, fail)).to.equal('webdav');
      expect(resolveRequestedSource('webdav', false, fail)).to.equal('webdav');
    });

    it('rejects Logs API options when the flag is off', () => {
      delete process.env.SFCC_LOGS_API;
      expect(() => resolveRequestedSource('api', false, fail)).to.throw(/SFCC_LOGS_API/);
      expect(() => resolveRequestedSource(undefined, true, fail)).to.throw(/SFCC_LOGS_API/);
    });

    it('defaults to auto when the flag is on', () => {
      process.env.SFCC_LOGS_API = '1';
      expect(resolveRequestedSource(undefined, false, fail)).to.equal('auto');
      expect(resolveRequestedSource('webdav', false, fail)).to.equal('webdav');
    });

    it('requires the API for API-only filters', () => {
      process.env.SFCC_LOGS_API = '1';
      expect(resolveRequestedSource('auto', true, fail)).to.equal('api');
      expect(() => resolveRequestedSource('webdav', true, fail)).to.throw(/need the Logs API/);
    });
  });

  describe('isLogCenterUrl', () => {
    it('recognizes LogCenter links', () => {
      expect(isLogCenterUrl('https://example.com/logcenter/search/idx/_doc/abc')).to.equal(true);
      expect(isLogCenterUrl('log_AQC4AQ')).to.equal(false);
    });
  });

  describe('formatEntryDetails', () => {
    it('lists the set fields and the message', () => {
      const text = formatEntryDetails({
        file: 'custom.payments',
        level: 'ERROR',
        message: 'boom',
        raw: '',
        timestamp: '2026-12-03 14:27:52.386 GMT',
        requestId: 'r1',
        fields: {a: 1},
      });
      expect(text).to.match(/Request ID\s+r1/);
      expect(text).to.match(/Fields\s+\{"a":1\}/);
      expect(text).not.to.include('Session ID');
      expect(text.trimEnd().endsWith('boom')).to.equal(true);
    });
  });
});
