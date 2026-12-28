/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {fileURLToPath} from 'node:url';
import {Config} from '@oclif/core';
import {expect} from 'chai';
import {COMMAND_SCOPES, formatScopeAlternatives, scopesForCommand} from '../../src/lib/command-scopes.js';

describe('lib/command-scopes', () => {
  it('formats alternatives in the order the CLI tries them', () => {
    expect(formatScopeAlternatives([['sfcc.jobs.rw'], ['sfcc.jobs']])).to.equal('sfcc.jobs.rw or sfcc.jobs');
    expect(formatScopeAlternatives([['a', 'b']])).to.equal('a + b');
  });

  it('prefers an exact command entry over its topic', () => {
    expect(formatScopeAlternatives(scopesForCommand('job:search')!.requirements[0].scopes)).to.equal(
      'sfcc.jobs.rw or sfcc.jobs',
    );
    expect(formatScopeAlternatives(scopesForCommand('job run')!.requirements[0].scopes)).to.equal('sfcc.jobs.rw');
  });

  it('treats a null entry as no scopes under a scoped topic', () => {
    expect(scopesForCommand('ecdn:firewall:create')).to.not.equal(undefined);
    expect(scopesForCommand('ecdn:mtls:issue')).to.equal(undefined);
  });

  it('returns nothing for commands that request no scope', () => {
    expect(scopesForCommand('webdav:ls')).to.equal(undefined);
    expect(scopesForCommand('sandbox:list')).to.equal(undefined);
    expect(scopesForCommand('mrt:org:list')).to.equal(undefined);
  });

  it('only names real commands and topics', async () => {
    const config = await Config.load({root: fileURLToPath(new URL('../..', import.meta.url))});
    const known = new Set<string>(config.commandIDs);
    for (const id of config.commandIDs) {
      const parts = id.split(':');
      for (let length = 1; length < parts.length; length++) known.add(parts.slice(0, length).join(':'));
    }
    const unknown = Object.keys(COMMAND_SCOPES).filter((key) => !known.has(key));
    expect(unknown).to.deep.equal([]);
  });
});
