/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import path from 'node:path';
import {expect} from 'chai';
import {
  findLogSourceRefs,
  localFileToLogPath,
  logSourceRemotePath,
  resolveLogSourceRef,
} from '@salesforce/b2c-tooling-sdk/operations/logs';

const root = path.resolve('/work/project');
const cartridges = [
  {name: 'app_storefront_base', src: path.join(root, 'cartridges', 'app_storefront_base'), dest: 'app_storefront_base'},
  {name: 'modules', src: path.join(root, 'cartridges', 'modules'), dest: 'modules'},
  {name: 'int_hooks', src: path.join(root, 'int_hooks'), dest: 'int_hooks'},
];

// Lines as B2C Commerce writes them (error and customerror logs).
const SCRIPT_ERROR = [
  'Error while executing script \'app_storefront_base/cartridge/controllers/ConsentTracking.js\': TypeError: Cannot read property "online" from null (app_storefront_base/cartridge/controllers/ConsentTracking.js#93)',
  '\tat app_storefront_base/cartridge/controllers/ConsentTracking.js:93 (anonymous)',
  '\tat modules/server/route.js:93 (next)',
  '\tat app_storefront_base/cartridge/scripts/middleware/csrf.js:62 (generateToken)',
  '\tat script3.org.mozilla.javascript.gen.app_storefront_base_cartridge_controllers_ConsentTracking_js_33._c_anonymous_4(app_storefront_base/cartridge/controllers/ConsentTracking.js:93)',
  '\tat app_storefront_base/cartridge/controllers/Error.js:23',
].join('\n');

describe('operations/logs/source-refs', () => {
  it('handles long runs of dots in a path quickly', () => {
    const dots = '.'.repeat(100_000);
    const start = Date.now();
    const [ref] = findLogSourceRefs(`at a/cartridge/x${dots}y.js:1 and a/cartridge/b.js${dots}`);
    expect(Date.now() - start).to.be.below(1000);
    expect(ref.line).to.equal(1);
    expect(findLogSourceRefs(`a/cartridge/b.js${dots}`)[0].path).to.equal('cartridge/b.js');
  });

  describe('findLogSourceRefs', () => {
    it('finds every frame form in a script error, in order', () => {
      const refs = findLogSourceRefs(SCRIPT_ERROR);
      expect(refs.map((r) => [logSourceRemotePath(r), r.line, r.function])).to.deep.equal([
        ['app_storefront_base/cartridge/controllers/ConsentTracking.js', undefined, undefined],
        ['app_storefront_base/cartridge/controllers/ConsentTracking.js', 93, undefined],
        ['app_storefront_base/cartridge/controllers/ConsentTracking.js', 93, 'anonymous'],
        ['modules/server/route.js', 93, 'next'],
        ['app_storefront_base/cartridge/scripts/middleware/csrf.js', 62, 'generateToken'],
        ['app_storefront_base/cartridge/controllers/ConsentTracking.js', 93, undefined],
        ['app_storefront_base/cartridge/controllers/Error.js', 23, undefined],
      ]);
    });

    it('reports offsets that cover the matched text', () => {
      const message = 'boom (app_storefront_base/cartridge/controllers/Cart.js#170) end';
      const [ref] = findLogSourceRefs(message);
      expect(message.slice(ref.start, ref.end)).to.equal(ref.text);
      expect(ref.text).to.equal('app_storefront_base/cartridge/controllers/Cart.js#170');
    });

    it('ends the location before a frame function name', () => {
      const message = '\tat modules/server/route.js:93 (next)';
      const [ref] = findLogSourceRefs(message);
      expect(message.slice(ref.start, ref.locationEnd)).to.equal('modules/server/route.js:93');
      expect(message.slice(ref.locationEnd, ref.end)).to.equal(' (next)');
    });

    it('reads #name as a function, not a line', () => {
      const [ref] = findLogSourceRefs('"typeInfo":"int_pim/cartridge/scripts/steps/tax.js#execute"');
      expect(ref).to.include({cartridge: 'int_pim', path: 'cartridge/scripts/steps/tax.js', function: 'execute'});
      expect(ref.line).to.equal(undefined);
    });

    it('finds module paths without an extension', () => {
      const [ref] = findLogSourceRefs('"scripts" : [ "int_hooks/cartridge/scripts/hooks/order/authorizeOrder" ]');
      expect(ref).to.include({cartridge: 'int_hooks', path: 'cartridge/scripts/hooks/order/authorizeOrder'});
    });

    it('reads line and column', () => {
      const [ref] = findLogSourceRefs('at app_x/cartridge/a.js:10:4');
      expect(ref).to.include({line: 10, column: 4});
    });

    it('drops a sentence-ending period', () => {
      const [ref] = findLogSourceRefs('Failed in app_x/cartridge/scripts/a.js.');
      expect(ref.path).to.equal('cartridge/scripts/a.js');
      expect(ref.text).to.equal('app_x/cartridge/scripts/a.js');
    });

    it('skips paths inside URLs, absolute paths, and Java frames', () => {
      expect(findLogSourceRefs('GET https://example.com/app_x/cartridge/static/a.js')).to.deep.equal([]);
      expect(
        findLogSourceRefs("Using '/build/27.1/system/resources/cartridges/sfra/cartridge/x.js' as main"),
      ).to.deep.equal([]);
      expect(
        findLogSourceRefs('\tat com.demandware.wa.handler.BaseWAHandler.handle(BaseWAHandler.java:151)'),
      ).to.deep.equal([]);
    });

    it('needs a script extension for modules paths', () => {
      expect(findLogSourceRefs('loaded modules/server for the request')).to.deep.equal([]);
    });
  });

  describe('resolveLogSourceRef', () => {
    const files = new Set([
      path.join(root, 'cartridges', 'app_storefront_base', 'cartridge', 'controllers', 'Cart.js'),
      path.join(root, 'cartridges', 'modules', 'server', 'route.js'),
      path.join(root, 'int_hooks', 'cartridge', 'scripts', 'hooks', 'authorize.ds'),
    ]);
    const exists = (file: string) => files.has(file);

    it('resolves to the cartridge named in the log', () => {
      const [ref] = findLogSourceRefs('(app_storefront_base/cartridge/controllers/Cart.js#170)');
      expect(resolveLogSourceRef(ref, cartridges, {exists})).to.deep.equal({
        file: path.join(root, 'cartridges', 'app_storefront_base', 'cartridge', 'controllers', 'Cart.js'),
        line: 170,
      });
    });

    it('resolves the SFRA modules cartridge', () => {
      const [ref] = findLogSourceRefs('at modules/server/route.js:93 (next)');
      expect(resolveLogSourceRef(ref, cartridges, {exists})?.file).to.equal(
        path.join(root, 'cartridges', 'modules', 'server', 'route.js'),
      );
    });

    it('tries .js then .ds for module paths', () => {
      const [ref] = findLogSourceRefs('"int_hooks/cartridge/scripts/hooks/authorize"');
      expect(resolveLogSourceRef(ref, cartridges, {exists})?.file).to.equal(
        path.join(root, 'int_hooks', 'cartridge', 'scripts', 'hooks', 'authorize.ds'),
      );
    });

    it('returns undefined for a cartridge or file not in the workspace', () => {
      expect(resolveLogSourceRef({cartridge: 'int_other', path: 'cartridge/a.js'}, cartridges, {exists})).to.equal(
        undefined,
      );
      expect(
        resolveLogSourceRef({cartridge: 'app_storefront_base', path: 'cartridge/missing.js'}, cartridges, {exists}),
      ).to.equal(undefined);
    });

    it('does not leave the cartridge directory', () => {
      const escape = {cartridge: 'app_storefront_base', path: 'cartridge/../../../secret.js'};
      expect(resolveLogSourceRef(escape, cartridges, {exists: () => true})).to.equal(undefined);
    });
  });

  describe('localFileToLogPath', () => {
    it('maps a local file to its log path', () => {
      const file = path.join(root, 'cartridges', 'app_storefront_base', 'cartridge', 'controllers', 'Cart.js');
      expect(localFileToLogPath(file, cartridges)).to.equal('app_storefront_base/cartridge/controllers/Cart.js');
    });

    it('returns undefined outside the cartridges', () => {
      expect(localFileToLogPath(path.join(root, 'README.md'), cartridges)).to.equal(undefined);
    });
  });
});
