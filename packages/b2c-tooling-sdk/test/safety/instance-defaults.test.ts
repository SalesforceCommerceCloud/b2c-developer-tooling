/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {
  SafetyBlockedError,
  SafetyGuard,
  checkLevelViolation,
  classifyInstance,
  getInstanceSafetyDefault,
  hasSafetyRestrictions,
  instanceTypeFromHostname,
  isOperationAlwaysBlocked,
  isReadOnlySearch,
  operationTargetsInstance,
  rememberApprovals,
  resolveEffectiveSafetyConfig,
  type SafetyEvaluation,
  type SafetyOperation,
} from '@salesforce/b2c-tooling-sdk/safety';
import {createSafetyMiddleware} from '@salesforce/b2c-tooling-sdk/clients';

const PROD = {tenantId: 'abcd_prd', hostname: 'production-eu01-acme.demandware.net'};
const STG = {tenantId: 'abcd_stg', hostname: 'staging-eu01-acme.demandware.net'};

function http(method: string, url: string): SafetyOperation {
  return {type: 'http', method, url, path: new URL(url).pathname};
}

describe('safety/instance-defaults', () => {
  describe('classifyInstance', () => {
    it('reads the tenant ID suffix in any accepted form', () => {
      expect(classifyInstance({tenantId: 'abcd_prd'})).to.equal('production');
      expect(classifyInstance({tenantId: 'f_ecom_abcd_stg'})).to.equal('staging');
      expect(classifyInstance({tenantId: 'abcd-dev'})).to.equal('development');
      expect(classifyInstance({tenantId: 'abcd_001'})).to.equal('sandbox');
    });

    it('prefers the tenant ID over the hostname', () => {
      expect(classifyInstance({tenantId: 'abcd_001', hostname: 'production-eu01-acme.demandware.net'})).to.equal(
        'sandbox',
      );
    });

    it('falls back to the hostname, then the WebDAV hostname', () => {
      expect(
        classifyInstance({hostname: 'www.example.com', webdavHostname: 'cert.staging.eu01.acme.demandware.net'}),
      ).to.equal('staging');
      expect(classifyInstance({hostname: 'shop.example.com'})).to.equal(undefined);
    });

    it('recognizes Salesforce hostname conventions', () => {
      expect(instanceTypeFromHostname('production-eu01-acme.demandware.net')).to.equal('production');
      expect(instanceTypeFromHostname('https://staging.eu01.acme.demandware.net:443/on/demandware.store')).to.equal(
        'staging',
      );
      expect(instanceTypeFromHostname('cert.staging.eu01.acme.demandware.net')).to.equal('staging');
      expect(instanceTypeFromHostname('development-eu01-acme.demandware.net')).to.equal('development');
      expect(instanceTypeFromHostname('abcd-prd.my.commercecloud.salesforce.com')).to.equal('production');
      expect(instanceTypeFromHostname('abcd-stg.my.commercecloud.salesforce.com')).to.equal('staging');
      expect(instanceTypeFromHostname('abcd-001.dx.commercecloud.salesforce.com')).to.equal('sandbox');
      expect(instanceTypeFromHostname('acme.demandware.net')).to.equal(undefined);
    });
  });

  describe('getInstanceSafetyDefault', () => {
    it('makes production read-only and asks before staging changes', () => {
      expect(getInstanceSafetyDefault(PROD)).to.include({
        instanceType: 'production',
        level: 'READ_ONLY',
        action: 'block',
      });
      expect(getInstanceSafetyDefault(STG)).to.include({
        instanceType: 'staging',
        level: 'READ_ONLY',
        action: 'confirm',
      });
    });

    it('has no default for sandboxes, development, or unknown instances', () => {
      expect(getInstanceSafetyDefault({tenantId: 'abcd_001'})).to.equal(undefined);
      expect(getInstanceSafetyDefault({tenantId: 'abcd_dev'})).to.equal(undefined);
      expect(getInstanceSafetyDefault({hostname: 'shop.example.com'})).to.equal(undefined);
    });
  });

  describe('operationTargetsInstance', () => {
    const def = getInstanceSafetyDefault({...PROD, webdavHostname: 'cert.production-eu01-acme.demandware.net'})!;

    it('matches requests to the instance hostnames', () => {
      expect(
        operationTargetsInstance(
          def,
          http(
            'PUT',
            'https://production-eu01-acme.demandware.net/on/demandware.servlet/webdav/Sites/Cartridges/a.zip',
          ),
        ),
      ).to.equal(true);
      expect(operationTargetsInstance(def, http('PUT', 'https://cert.production-eu01-acme.demandware.net/x'))).to.equal(
        true,
      );
    });

    it('matches SCAPI and SLAS Admin requests for the tenant', () => {
      expect(
        operationTargetsInstance(
          def,
          http(
            'PATCH',
            'https://abcd.api.commercecloud.salesforce.com/product/products/v1/organizations/f_ecom_abcd_prd/products/p1',
          ),
        ),
      ).to.equal(true);
      expect(
        operationTargetsInstance(
          def,
          http('POST', 'https://abcd.api.commercecloud.salesforce.com/shopper/auth-admin/v1/tenants/abcd_prd/clients'),
        ),
      ).to.equal(true);
    });

    it('does not match other tenants or services', () => {
      expect(
        operationTargetsInstance(
          def,
          http(
            'PATCH',
            'https://abcd.api.commercecloud.salesforce.com/product/products/v1/organizations/f_ecom_abcd_001/products/p1',
          ),
        ),
      ).to.equal(false);
      expect(operationTargetsInstance(def, http('POST', 'https://runtime.example.com/api/projects/'))).to.equal(false);
      // A Managed Runtime organization slug that looks like the tenant is not the tenant.
      expect(
        operationTargetsInstance(def, http('POST', 'https://runtime.example.com/api/organizations/abcd-prd/projects/')),
      ).to.equal(false);
      expect(
        operationTargetsInstance(def, http('POST', 'https://admin.dx.commercecloud.salesforce.com/api/v1/sandboxes')),
      ).to.equal(false);
      expect(
        operationTargetsInstance(def, http('POST', 'https://account.demandware.com/dwsso/oauth2/access_token')),
      ).to.equal(false);
    });

    it('matches non-HTTP operations', () => {
      expect(operationTargetsInstance(def, {type: 'job', jobId: 'x'})).to.equal(true);
    });
  });

  describe('resolveEffectiveSafetyConfig with a target', () => {
    it('adds the default only when a target is given', () => {
      expect(resolveEffectiveSafetyConfig(undefined, undefined, {}).instanceDefault).to.equal(undefined);
      expect(resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: PROD}).instanceDefault).to.include({
        instanceType: 'production',
      });
    });

    it('applies only when no source configures safety', () => {
      const optOuts: Array<[string, Parameters<typeof resolveEffectiveSafetyConfig>]> = [
        ['instance level', [{level: 'NONE'}, undefined, {}]],
        ['instance rules only', [{rules: [{command: 'code:deploy', action: 'confirm'}]}, undefined, {}]],
        ['instance confirm only', [{confirm: false}, undefined, {}]],
        ['global level', [undefined, {level: 'NONE'}, {}]],
        ['global rules only', [undefined, {rules: [{command: 'sandbox:delete', action: 'block'}]}, {}]],
        ['SFCC_SAFETY_LEVEL', [undefined, undefined, {SFCC_SAFETY_LEVEL: 'NO_DELETE'}]],
        ['SFCC_SAFETY_CONFIRM', [undefined, undefined, {SFCC_SAFETY_CONFIRM: 'true'}]],
        ['SFCC_SAFETY_CONFIRM=1', [undefined, undefined, {SFCC_SAFETY_CONFIRM: '1'}]],
      ];
      for (const [name, [instance, global, env]] of optOuts) {
        expect(resolveEffectiveSafetyConfig(instance, global, env, {target: PROD}).instanceDefault, name).to.equal(
          undefined,
        );
      }
      const notConfigured: Array<Parameters<typeof resolveEffectiveSafetyConfig>> = [
        [{}, {}, {}],
        [{rules: []}, undefined, {SFCC_SAFETY_LEVEL: 'bogus', SFCC_SAFETY_CONFIRM: ''}],
        [undefined, undefined, {SFCC_SAFETY_CONFIRM: 'false'}],
        [undefined, undefined, {SFCC_SAFETY_CONFIRM: '0'}],
        [{confirm: 'true' as never}, undefined, {}],
      ];
      for (const [instance, global, env] of notConfigured) {
        expect(resolveEffectiveSafetyConfig(instance, global, env, {target: PROD}).instanceDefault).to.include({
          instanceType: 'production',
        });
      }
    });

    it('counts as a restriction', () => {
      expect(hasSafetyRestrictions({level: 'NONE'})).to.equal(false);
      expect(hasSafetyRestrictions(resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: STG}))).to.equal(
        true,
      );
    });
  });

  describe('SafetyGuard with an instance default', () => {
    const prod = new SafetyGuard(resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: PROD}));
    const stg = new SafetyGuard(resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: STG}));
    const ocapi = (method: string, path: string, host = PROD.hostname) =>
      http(method, `https://${host}/s/-/dw/data/v24_5${path}`);

    it('blocks production writes and allows reads and searches', () => {
      const write = prod.evaluate(ocapi('PATCH', '/products/p1'));
      expect(write).to.include({action: 'block', source: 'instance-default'});
      expect(write.reason).to.include('production instance');
      expect(prod.evaluate(ocapi('GET', '/products/p1')).action).to.equal('allow');
      expect(prod.evaluate(ocapi('POST', '/product_search')).action).to.equal('allow');
    });

    it('allows shopper sign-in, which reads no commerce data', () => {
      const slas = (path: string) =>
        http(
          'POST',
          `https://abcd.api.commercecloud.salesforce.com/shopper/auth/v1/organizations/f_ecom_abcd_prd${path}`,
        );
      expect(prod.evaluate(slas('/oauth2/token')).action).to.equal('allow');
      expect(prod.evaluate(slas('/oauth2/login')).action).to.equal('allow');
      expect(prod.evaluate(slas('/oauth2/password/reset')).action).to.equal('block');
    });

    it('reports the default level when the default blocks', () => {
      expect(() => prod.assert(ocapi('PATCH', '/products/p1')))
        .to.throw(SafetyBlockedError)
        .with.property('safetyLevel', 'READ_ONLY');
    });

    it('asks before staging writes', () => {
      const write = stg.evaluate(ocapi('DELETE', '/products/p1', STG.hostname));
      expect(write).to.include({action: 'confirm', source: 'instance-default'});
      expect(write.reason).to.include('staging instance');
    });

    it('leaves requests to other services alone', () => {
      expect(prod.evaluate(http('POST', 'https://runtime.example.com/api/projects/')).action).to.equal('allow');
    });

    it('takes the stricter of the configured level and the default', () => {
      const confirmAll = new SafetyGuard({
        ...resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: PROD}),
        level: 'NO_DELETE',
        confirm: true,
      });
      expect(confirmAll.evaluate(ocapi('DELETE', '/products/p1')).action).to.equal('block');
    });

    it('lets explicit rules win', () => {
      const guard = new SafetyGuard({
        ...resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: PROD}),
        rules: [{method: 'PATCH', path: '/s/-/dw/data/*/products/*', action: 'allow'}],
      });
      expect(guard.evaluate(ocapi('PATCH', '/products/p1')).action).to.equal('allow');
    });

    it('reports production writes as always blocked', () => {
      expect(isOperationAlwaysBlocked(prod.config, ocapi('PATCH', '/products/p1'))).to.equal(true);
      expect(isOperationAlwaysBlocked(stg.config, ocapi('PATCH', '/products/p1', STG.hostname))).to.equal(false);
    });
  });

  describe('READ_ONLY', () => {
    it('blocks WebDAV methods that change files', () => {
      for (const method of ['MKCOL', 'MOVE', 'COPY', 'PROPPATCH']) {
        expect(checkLevelViolation(method, '/on/demandware.servlet/webdav/Sites/Impex/x', 'READ_ONLY'), method).to.be.a(
          'string',
        );
      }
      expect(checkLevelViolation('PROPFIND', '/on/demandware.servlet/webdav/Sites/Impex', 'READ_ONLY')).to.equal(
        undefined,
      );
    });

    it('treats CIP queries as reads', () => {
      const url = 'https://jdbc.analytics.commercecloud.salesforce.com/abcd_prd';
      expect(isReadOnlySearch('POST', '/abcd_prd', url)).to.equal(true);
      expect(checkLevelViolation('POST', '/abcd_prd', 'READ_ONLY', url)).to.equal(undefined);
      expect(checkLevelViolation('POST', '/abcd_prd', 'READ_ONLY', 'https://example.com/abcd_prd')).to.be.a('string');
    });
  });

  describe('createSafetyMiddleware confirm option', () => {
    const guard = new SafetyGuard(resolveEffectiveSafetyConfig(undefined, undefined, {}, {target: STG}));
    const request = () => new Request(`https://${STG.hostname}/s/-/dw/data/v24_5/products/p1`, {method: 'PATCH'});
    const send = (confirm: (evaluation: SafetyEvaluation) => Promise<boolean>) =>
      createSafetyMiddleware(guard, undefined, {confirm}).onRequest!({request: request()} as never);

    it('sends the request when approved', async () => {
      expect(await send(async () => true)).to.be.instanceOf(Request);
    });

    it('fails with SafetyBlockedError when declined', async () => {
      try {
        await send(async () => false);
        expect.fail('expected a block');
      } catch (error) {
        expect((error as Error).name).to.equal('SafetyBlockedError');
        expect((error as Error).message).to.include('cancelled');
      }
    });

    it('fails with SafetyConfirmationRequired without a handler', async () => {
      try {
        await createSafetyMiddleware(guard).onRequest!({request: request()} as never);
        expect.fail('expected a confirmation');
      } catch (error) {
        expect((error as Error).name).to.equal('SafetyConfirmationRequired');
      }
    });
  });

  describe('rememberApprovals', () => {
    const evaluation = (rule?: object, method = 'PUT', url = 'https://host.example.com/x'): SafetyEvaluation => ({
      action: 'confirm',
      reason: 'test',
      operation: {type: 'http', method, path: new URL(url).pathname, url},
      ...(rule ? {rule: rule as SafetyEvaluation['rule']} : {source: 'instance-default'}),
    });

    it('asks once per rule or source and runs prompts one at a time', async () => {
      let asked = 0;
      let active = 0;
      const confirm = rememberApprovals(async () => {
        asked++;
        active++;
        expect(active).to.equal(1);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return true;
      });
      const rule = {method: 'PUT', action: 'confirm'};
      const answers = await Promise.all([
        confirm(evaluation()),
        confirm(evaluation()),
        confirm(evaluation(rule)),
        confirm(evaluation(rule)),
      ]);
      expect(answers).to.deep.equal([true, true, true, true]);
      expect(asked).to.equal(2);
    });

    it('remembers a decline, so queued requests do not ask again', async () => {
      let asked = 0;
      const confirm = rememberApprovals(async () => {
        asked++;
        return false;
      });
      expect(await Promise.all([confirm(evaluation()), confirm(evaluation())])).to.deep.equal([false, false]);
      expect(asked).to.equal(1);
    });

    it('asks separately for deletes', async () => {
      const asked: string[] = [];
      const confirm = rememberApprovals(async (e) => {
        asked.push(e.operation.method!);
        return true;
      });
      await confirm(evaluation(undefined, 'PATCH'));
      await confirm(evaluation(undefined, 'POST'));
      await confirm(evaluation(undefined, 'DELETE', 'https://host.example.com/cartridges/app'));
      await confirm(evaluation(undefined, 'DELETE', 'https://host.example.com/cartridges/other'));
      expect(asked).to.deep.equal(['PATCH', 'DELETE']);
    });

    it('treats deleting a file an approved PUT uploaded as part of that change', async () => {
      const asked: string[] = [];
      const confirm = rememberApprovals(async (e) => {
        asked.push(e.operation.method!);
        return true;
      });
      const archive = 'https://host.example.com/webdav/Cartridges/v1.zip';
      await confirm(evaluation(undefined, 'PUT', archive));
      await confirm(evaluation(undefined, 'POST', archive));
      await confirm(evaluation(undefined, 'DELETE', archive));
      expect(asked).to.deep.equal(['PUT']);
    });

    it('does not remember an answer when asking fails', async () => {
      let asked = 0;
      const confirm = rememberApprovals(async () => {
        asked++;
        if (asked === 1) throw new Error('cannot ask');
        return true;
      });
      await confirm(evaluation()).then(
        () => expect.fail('expected the first ask to fail'),
        (error: Error) => expect(error.message).to.equal('cannot ask'),
      );
      expect(await confirm(evaluation())).to.equal(true);
    });
  });
});
