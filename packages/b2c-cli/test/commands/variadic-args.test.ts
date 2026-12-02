/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {Config} from '@oclif/core';
import {fileURLToPath} from 'node:url';
import {isolateConfig, restoreConfig} from '@salesforce/b2c-tooling-sdk/test-utils';
import ContentExport from '../../src/commands/content/export.js';
import ContentValidate from '../../src/commands/content/validate.js';
import DocsSkill from '../../src/commands/docs/skill.js';
import JobImport from '../../src/commands/job/import.js';
import MrtBundleDelete from '../../src/commands/mrt/bundle/delete.js';
import MrtEnvVarSet from '../../src/commands/mrt/env/var/set.js';
import ObjectTypesExport from '../../src/commands/object-types/export.js';
import ObjectTypesGroupsAssign from '../../src/commands/object-types/groups/assign.js';
import ObjectTypesGroupsUnassign from '../../src/commands/object-types/groups/unassign.js';
import PreferencesGlobalUpdate from '../../src/commands/preferences/global/update.js';
import PreferencesSiteUpdate from '../../src/commands/preferences/site/update.js';
import ProjectIndexCommand from '../../src/commands/project/index/index.js';
import SecurityBaselineCommand from '../../src/commands/security/baseline.js';
import SecurityScan from '../../src/commands/security/scan.js';
import Validate from '../../src/commands/validate/index.js';

/**
 * Parses real argv with oclif's parser against each command's declared args, so the
 * variadic (`multiple: true`) definitions keep accepting the positionals the commands
 * accepted when they used `strict = false`, including values mixed with flags.
 */
describe('variadic positional args', () => {
  let config: Config;

  before(async () => {
    isolateConfig();
    config = await Config.load({root: fileURLToPath(new URL('../..', import.meta.url))});
  });

  after(() => {
    restoreConfig();
  });

  async function parseArgs(Cls: any, argv: string[]): Promise<Record<string, unknown>> {
    const command: any = new Cls(argv, config);
    const {args} = await command.parse(Cls);
    return args;
  }

  const cases: Array<{Cls: any; argv: string[]; expected: Record<string, unknown>; name: string}> = [
    {name: 'validate', Cls: Validate, argv: ['a.xml', '--fail-fast', 'b.xml'], expected: {paths: ['a.xml', 'b.xml']}},
    {name: 'validate (no paths)', Cls: Validate, argv: [], expected: {}},
    {
      name: 'content validate',
      Cls: ContentValidate,
      argv: ['a.json', 'dir/*.json'],
      expected: {files: ['a.json', 'dir/*.json']},
    },
    {
      name: 'content export',
      Cls: ContentExport,
      argv: ['home', '--offline', 'about'],
      expected: {pages: ['home', 'about']},
    },
    {name: 'docs skill', Cls: DocsSkill, argv: ['code', 'deploy', '--json'], expected: {query: ['code', 'deploy']}},
    {
      name: 'job import',
      Cls: JobImport,
      argv: ['./dir', 'sites/RefArch', '--no-wait', 'libraries/lib'],
      expected: {target: './dir', paths: ['sites/RefArch', 'libraries/lib']},
    },
    {name: 'job import (target only)', Cls: JobImport, argv: ['a.zip'], expected: {target: 'a.zip'}},
    {name: 'mrt bundle delete', Cls: MrtBundleDelete, argv: ['1', '2', '--force'], expected: {bundleId: ['1', '2']}},
    {
      name: 'mrt env var set',
      Cls: MrtEnvVarSet,
      argv: ['A=1', 'B=two words'],
      expected: {variables: ['A=1', 'B=two words']},
    },
    {
      name: 'object-types export',
      Cls: ObjectTypesExport,
      argv: ['Product', 'Order'],
      expected: {'object-type': ['Product', 'Order']},
    },
    {
      name: 'object-types groups assign',
      Cls: ObjectTypesGroupsAssign,
      argv: ['Product', 'materials', 'c_fabric', 'c_lining'],
      expected: {'object-type': 'Product', group: 'materials', attributes: ['c_fabric', 'c_lining']},
    },
    {
      name: 'object-types groups unassign',
      Cls: ObjectTypesGroupsUnassign,
      argv: ['Product', 'materials', 'c_fabric'],
      expected: {'object-type': 'Product', group: 'materials', attributes: ['c_fabric']},
    },
    {
      name: 'preferences global update',
      Cls: PreferencesGlobalUpdate,
      argv: ['Group', 'c_a=1', 'c_b:=true'],
      expected: {'group-id': 'Group', assignments: ['c_a=1', 'c_b:=true']},
    },
    {
      name: 'preferences site update',
      Cls: PreferencesSiteUpdate,
      argv: ['Group', 'c_a='],
      expected: {'group-id': 'Group', assignments: ['c_a=']},
    },
    {name: 'project index', Cls: ProjectIndexCommand, argv: ['../a', '../b'], expected: {paths: ['../a', '../b']}},
    {
      name: 'security scan',
      Cls: SecurityScan,
      argv: ['cartridges', 'other'],
      expected: {paths: ['cartridges', 'other']},
    },
    {name: 'security baseline', Cls: SecurityBaselineCommand, argv: ['cartridges'], expected: {paths: ['cartridges']}},
  ];

  for (const {name, Cls, argv, expected} of cases) {
    it(`${name}: ${JSON.stringify(argv)}`, async () => {
      expect(await parseArgs(Cls, argv)).to.deep.include(expected);
    });
  }

  it('still rejects unknown flags', async () => {
    try {
      await parseArgs(Validate, ['a.xml', '--fial-fast']);
      expect.fail('expected a parse error');
    } catch (error) {
      expect((error as Error).message).to.include('Nonexistent flag: --fial-fast');
    }
  });

  it('still requires the first positional where it was required', async () => {
    try {
      await parseArgs(MrtEnvVarSet, []);
      expect.fail('expected a parse error');
    } catch (error) {
      expect((error as Error).message).to.include('Missing 1 required arg');
    }
  });
});
