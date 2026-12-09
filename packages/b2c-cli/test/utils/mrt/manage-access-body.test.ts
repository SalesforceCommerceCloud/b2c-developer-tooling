/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {parseManageAccessBody} from '../../../src/utils/mrt/manage-access.js';

describe('parseManageAccessBody', () => {
  it('parses all keys', () => {
    expect(parseManageAccessBody('{"ui":"b2c","scapi":true,"legacy-mrt-api":false}')).to.deep.equal({
      ui: 'b2c',
      scapi: true,
      'legacy-mrt-api': false,
    });
  });

  it('accepts a subset of keys', () => {
    expect(parseManageAccessBody('{"legacy-mrt-api":true}')).to.deep.equal({'legacy-mrt-api': true});
  });

  const invalid: [string, string, RegExp][] = [
    ['malformed JSON', '{ui:', /not valid JSON/],
    ['a non-object', '["ui"]', /expected a JSON object/],
    ['null', 'null', /expected a JSON object/],
    ['an empty object', '{}', /at least one of ui, scapi, legacy-mrt-api/],
    ['an unknown key', '{"ui":"b2c","legacyMrtApi":false}', /unknown key\(s\) "legacyMrtApi"/],
    ['an invalid ui', '{"ui":"bm"}', /"ui" must be "mrt" or "b2c" \(got "bm"\)/],
    ['a string boolean', '{"scapi":"true"}', /"scapi" must be true or false \(got "true"\)/],
    ['a null boolean', '{"legacy-mrt-api":null}', /"legacy-mrt-api" must be true or false \(got null\)/],
  ];

  for (const [label, raw, message] of invalid) {
    it(`rejects ${label}`, () => {
      expect(() => parseManageAccessBody(raw)).to.throw(message);
    });
  }
});
