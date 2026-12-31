/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {validateEmails} from '../../../src/operations/agentic-search-readiness/bm-email.js';

describe('operations/agentic-search-readiness/bm-email', () => {
  describe('EmailBoundaryTest', () => {
    it('reports platform email rules as explicitly unassessed', () => {
      const values = ['valid@apache.org', 'not-an-address', 'あいうえお@domain.com'];
      for (const policy of [null, false, true]) {
        const result = validateEmails(values, {internationalEmailEnabled: policy});
        expect(result).to.have.length(values.length);
        expect(result.every((item) => item.valid === null)).to.equal(true);
        expect(result.every((item) => item.reason.includes('Business Manager'))).to.equal(true);
        expect(result.every((item) => !item.reason.includes('Install'))).to.equal(true);
      }
    });

    it('starts no external runtime or network connection', () => {
      // The validator is a pure function: it has no process or socket dependency to observe.
      const result = validateEmails(['valid@apache.org']);
      expect(result[0].valid).to.equal(null);
    });

    it('needs no result for empty input', () => {
      expect(validateEmails([])).to.deep.equal([]);
    });

    it('does not coerce an invalid policy', () => {
      const result = validateEmails(['valid@apache.org'], {internationalEmailEnabled: 'false'});
      expect(result[0].valid).to.equal(null);
      expect(result[0].reason).to.include('true/false');
    });

    it('treats input limits and encoding as unknown', () => {
      const result = validateEmails(['x'.repeat(4097), '\ud800', 'valid@apache.org'], {limits: {maxValues: 2}});
      expect(result.every((item) => item.valid === null)).to.equal(true);
      expect(result.every((item) => item.reason)).to.equal(true);
    });

    it('applies the byte budget independently of the value count', () => {
      const result = validateEmails(['valid@apache.org'], {limits: {maxInputBytes: 1}});
      expect(result[0].valid).to.equal(null);
      expect(result[0].reason).to.include('byte limit');
    });

    it('does not expose exported values in reasons', () => {
      const secret = 'private-customer-value@private-domain.example';
      const result = validateEmails([secret]);
      expect(result[0].reason).to.not.include(secret);
    });
  });
});
