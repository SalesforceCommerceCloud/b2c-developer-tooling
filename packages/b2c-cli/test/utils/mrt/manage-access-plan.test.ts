/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {
  formatManageAccessApplied,
  formatManageAccessPlan,
  formatResolvedSummary,
  planManageAccessChanges,
  type ManageAccessState,
} from '../../../src/utils/mrt/manage-access.js';

const CURRENT: ManageAccessState = {ui: 'mrt', scapi: false, 'legacy-mrt-api': true};

const BM_ROLES_LINK = 'https://help.salesforce.com/s/articleView?id=cc.b2c_creating_roles.htm';
const SCAPI_CLIENT_LINK =
  'https://developer.salesforce.com/docs/commerce/commerce-api/guide/authorization-for-admin-apis.html';
const DEPRECATION_LINK =
  'https://developer.salesforce.com/docs/commerce/pwa-kit-managed-runtime/references/about-pwa-kit-managed-runtime/feature-retirement.html';

function render(requested: Parameters<typeof planManageAccessChanges>[1], current = CURRENT): string {
  const plan = planManageAccessChanges(current, requested);
  return formatManageAccessPlan(plan).join('\n');
}

describe('utils/mrt/manage-access plan', () => {
  describe('planManageAccessChanges', () => {
    it('returns every key in a fixed order; unrequested keys are unchanged', () => {
      expect(planManageAccessChanges(CURRENT, {'legacy-mrt-api': true, ui: 'b2c'})).to.deep.equal([
        {key: 'ui', from: 'mrt', to: 'b2c', changed: true},
        {key: 'scapi', from: false, to: false, changed: false},
        {key: 'legacy-mrt-api', from: true, to: true, changed: false},
      ]);
    });

    it('treats an unknown current value as changed when requested', () => {
      const scapi = planManageAccessChanges({...CURRENT, scapi: null}, {scapi: false}).find((e) => e.key === 'scapi');
      expect(scapi).to.deep.equal({key: 'scapi', from: null, to: false, changed: true});
    });
  });

  describe('formatManageAccessPlan', () => {
    it('renders changes with notes, then unchanged flags', () => {
      expect(render({ui: 'b2c', scapi: true, 'legacy-mrt-api': true})).to.equal(
        [
          'The following will change, across ALL environments/instances above:',
          '',
          '  ui: mrt -> b2c',
          '    [!] Runtime Admin becomes READ-ONLY for this storefront. BM users need a',
          '        role with Storefront management permission to continue managing it.',
          '        This command does not create BM roles for you.',
          `        Docs: Creating BM roles -> ${BM_ROLES_LINK}`,
          '',
          '  scapi: false -> true',
          '    [i] SCAPI MRT Admin API becomes available. Requires an API client with',
          '        storefront scope, or client requests will be blocked.',
          `        Docs: Setting up a SCAPI API client -> ${SCAPI_CLIENT_LINK}`,
          "        Run `b2c am clients create` if you haven't already.",
          '',
          '  legacy-mrt-api: true (unchanged)',
        ].join('\n'),
      );
    });

    it('lists unrequested flags as unchanged, grouped without notes', () => {
      expect(render({ui: 'b2c'}, {...CURRENT, scapi: true})).to.match(
        /\n\n {2}scapi: true \(unchanged\)\n {2}legacy-mrt-api: true \(unchanged\)$/,
      );
    });

    it('shows both notes when moving from b2c back to mrt', () => {
      expect(render({ui: 'mrt'}, {...CURRENT, ui: 'b2c'})).to.include(
        [
          '  ui: b2c -> mrt',
          '    [i] Runtime Admin becomes writable again. BM Dev Workspace becomes',
          '        read-only for this storefront instead.',
          '    [!] This does NOT revert automation already migrated to SCAPI.',
        ].join('\n'),
      );
    });

    it('warns when disabling SCAPI or legacy MRT API access', () => {
      const out = render({scapi: false, 'legacy-mrt-api': false}, {...CURRENT, scapi: true});
      expect(out).to.include('  scapi: true -> false\n    [!] SCAPI MRT Admin API becomes unavailable');
      expect(out).to.include(
        [
          '  legacy-mrt-api: true -> false',
          '    [!] Direct MRT API access will be BLOCKED immediately for this storefront,',
          '        across all environments/instances. Confirm CI/CD and scripts are',
          '        fully migrated to SCAPI first.',
          '        Some b2c CLI commands may stop working for this storefront.',
          '        Docs: SCAPI migration guide -> https://sfdc.co/mrt-scapi',
          '    [i] You can undo this later with `b2c mrt project manage-access set`, or',
          '        in Runtime Admin or Business Manager. Both can change these access',
          '        settings regardless of the `ui` value.',
        ].join('\n'),
      );
    });

    it('links the deprecation timeline when enabling legacy MRT API access', () => {
      const out = render({'legacy-mrt-api': true}, {...CURRENT, 'legacy-mrt-api': false});
      expect(out).to.include('  legacy-mrt-api: false -> true\n    [!] Direct MRT API access becomes allowed.');
      expect(out).to.include(`        Docs: MRT API deprecation timeline -> ${DEPRECATION_LINK}`);
    });

    it('says nothing changes when every value already matches', () => {
      expect(render({ui: 'mrt'})).to.equal(
        [
          'Nothing to change. The storefront already has the requested values:',
          '',
          '  ui: mrt (unchanged)',
          '  scapi: false (unchanged)',
          '  legacy-mrt-api: true (unchanged)',
        ].join('\n'),
      );
    });

    it('shows unknown for an unreported current value', () => {
      expect(render({scapi: true}, {...CURRENT, scapi: null})).to.include('  scapi: unknown -> true');
      expect(render({ui: 'b2c'}, {...CURRENT, scapi: null})).to.include('  scapi: unknown (unchanged)');
    });
  });

  describe('formatResolvedSummary', () => {
    it('pluralizes counts', () => {
      const env = {slug: 'a', name: 'a', instanceId: 'x', sites: []};
      expect(formatResolvedSummary('sf', [env], ['x'])).to.equal(
        'Resolving instances for "sf"... found 1 environment across 1 instance.',
      );
      expect(formatResolvedSummary('sf', [env, env], [])).to.equal(
        'Resolving instances for "sf"... found 2 environments across 0 instances.',
      );
    });
  });

  describe('formatManageAccessApplied', () => {
    const changedFor = (requested: Parameters<typeof planManageAccessChanges>[1]) =>
      planManageAccessChanges(CURRENT, requested).filter((e) => e.changed);

    it('renders all next steps when moving to b2c and enabling SCAPI', () => {
      expect(
        formatManageAccessApplied('my-storefront', changedFor({ui: 'b2c', scapi: true}), ['aaaa_prd', 'aaaa_stg']),
      ).to.equal(
        [
          'Storefront "my-storefront" permissions updated.',
          '',
          'Next steps:',
          '  1. Create a BM role with Storefront management permission in each instance:',
          '     - aaaa_prd',
          '     - aaaa_stg',
          '     BM UI: Business Manager > Administration > Roles & Permissions',
          '     CLI:   b2c bm roles create --help',
          '  2. Assign users to that role in each of the instances above.',
          '  3. Create a SCAPI API client for this storefront:',
          '     b2c am clients create --help',
          '  4. Update CI/CD to use the new SCAPI client credentials.',
          '',
          'Run `b2c mrt project manage-access get -p my-storefront` anytime to check state.',
        ].join('\n'),
      );
    });

    it('shows only SCAPI steps, renumbered, when only SCAPI is enabled', () => {
      const out = formatManageAccessApplied('sf', changedFor({scapi: true}), ['x']);
      expect(out).to.include('  1. Create a SCAPI API client for this storefront:');
      expect(out).to.include('  2. Update CI/CD to use the new SCAPI client credentials.');
      expect(out).to.not.include('BM role');
    });

    it('notes when no instances are connected', () => {
      expect(formatManageAccessApplied('sf', changedFor({ui: 'b2c'}), [])).to.include(
        '     (no B2C instances connected)',
      );
    });

    it('omits next steps when nothing needs follow-up', () => {
      expect(formatManageAccessApplied('sf', changedFor({'legacy-mrt-api': false}), ['x'])).to.equal(
        [
          'Storefront "sf" permissions updated.',
          '',
          'Run `b2c mrt project manage-access get -p sf` anytime to check state.',
        ].join('\n'),
      );
    });
  });
});
