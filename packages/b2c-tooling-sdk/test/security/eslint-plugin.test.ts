/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {Linter} from 'eslint';
import b2cSecurity from '@salesforce/b2c-tooling-sdk/security/eslint-plugin';
import {SCRIPT_RULES} from '../../src/security/rules/index.js';

describe('security/eslint-plugin', () => {
  it('exposes every Script API rule under b2c-security/', () => {
    expect(Object.keys(b2cSecurity.rules)).to.have.members(SCRIPT_RULES.map((r) => r.meta.b2c.id));
    expect(Object.keys(b2cSecurity.configs.recommended.rules ?? {})).to.have.length(SCRIPT_RULES.length);
  });

  it('runs in ESLint with the recommended config: error for high severity, warn below', () => {
    const linter = new Linter({configType: 'flat'});
    const code = [
      "var server = require('server');",
      "server.get('Back', function (req, res, next) { res.redirect(req.querystring.url); next(); });",
      'eval(request.httpParameterMap.code.stringValue);',
      'module.exports = server.exports();',
    ].join('\n');
    const messages = linter.verify(code, [{files: ['**/*.js'], ...b2cSecurity.configs.recommended}], {
      filename: 'cartridges/app_custom/cartridge/controllers/Back.js',
    });
    const byRule = Object.fromEntries(messages.map((m) => [m.ruleId, m.severity]));
    expect(byRule).to.deep.include({'b2c-security/open-redirect': 1, 'b2c-security/dynamic-code': 2});
    expect(messages.every((m) => !m.fatal)).to.equal(true);
  });
});
