/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {fileURLToPath} from 'node:url';
import {Config} from '@oclif/core';
import {detectAgentContext} from '@salesforce/b2c-tooling-sdk/ux';
import {expect} from 'chai';
import B2CHelp from '../src/help.js';

class TestHelp extends B2CHelp {
  output: string[] = [];

  protected log(...args: string[]): void {
    this.output.push(args.join(' '));
  }

  setAgent(env: Record<string, string>): this {
    this.agentContext = detectAgentContext(env);
    return this;
  }
}

describe('B2CHelp', () => {
  let config: Config;

  before(async () => {
    config = await Config.load({root: fileURLToPath(new URL('..', import.meta.url))});
  });

  it('is registered as the oclif help class', () => {
    expect(config.pjson.oclif.helpClass).to.equal('./dist/help');
  });

  it('adds discovery pointers without agent guidance for humans', async () => {
    const help = new TestHelp(config).setAgent({});
    await help.showHelp([]);
    const text = help.output.join('\n');
    expect(text).to.include('DISCOVER');
    expect(text).to.include('docs skill');
    expect(text).to.not.include('AGENT GUIDANCE');
  });

  it('points topic and command help at the covering skill', async () => {
    const topic = new TestHelp(config).setAgent({});
    await topic.showHelp(['code']);
    expect(topic.output.join('\n')).to.include('docs skill b2c-code');

    const command = new TestHelp(config).setAgent({});
    await command.showHelp(['auth', 'login']);
    expect(command.output.join('\n')).to.include('docs skill b2c-config');
  });

  it('omits the skill pointer for topics without a skill', async () => {
    const help = new TestHelp(config).setAgent({});
    await help.showHelp(['preferences']);
    expect(help.output.join('\n')).to.not.include('SKILL');
  });

  it('appends agent guidance to root help when an agent is detected', async () => {
    const help = new TestHelp(config).setAgent({CLAUDECODE: '1'});
    await help.showHelp([]);
    const text = help.output.join('\n');
    expect(text).to.include('AGENT GUIDANCE');
    expect(text).to.include('Claude Code');
    expect(text).to.include('commands search');
    expect(text).to.include('docs skill --search');
    expect(text).to.not.include('setup skills');
  });

  it('appends topic-scoped search guidance to topic help', async () => {
    const help = new TestHelp(config).setAgent({SFCC_AGENT: 'test'});
    await help.showHelp(['mrt']);
    expect(help.output.join('\n')).to.include('--topic "mrt"');
  });

  it('tailors command help notes to the command flags', async () => {
    const help = new TestHelp(config).setAgent({SFCC_AGENT: 'test'});
    await help.showHelp(['sandbox', 'delete']);
    const text = help.output.join('\n');
    expect(text).to.include('AGENT NOTES');
    expect(text).to.include('--json');
    expect(text).to.include('pass --force');
  });

  it('explains WebDAV authentication for WebDAV-backed commands', async () => {
    const logs = new TestHelp(config).setAgent({});
    await logs.showHelp(['logs', 'get']);
    const text = logs.output.join('\n');
    expect(text).to.include('WEBDAV AUTHENTICATION');
    expect(text).to.include('/logs in Business Manager');
    expect(text).to.include('Browser login');
    expect(text).to.include('Basic auth is used when both Basic auth and an API client are configured');

    const deploy = new TestHelp(config).setAgent({});
    await deploy.showHelp(['code', 'deploy']);
    expect(deploy.output.join('\n')).to.include('/cartridges in Business Manager');
  });

  it('omits WebDAV authentication for other commands', async () => {
    const help = new TestHelp(config).setAgent({});
    await help.showHelp(['code', 'list']);
    expect(help.output.join('\n')).to.not.include('WEBDAV AUTHENTICATION');
  });

  it('omits WebDAV authentication for Logs API-only logs commands', async () => {
    const help = new TestHelp(config).setAgent({});
    await help.showHelp(['logs', 'search']);
    expect(help.output.join('\n')).to.not.include('WEBDAV AUTHENTICATION');
  });

  it('lists required scopes for SCAPI-backed commands', async () => {
    const run = new TestHelp(config).setAgent({});
    await run.showHelp(['job', 'run']);
    const text = run.output.join('\n');
    expect(text).to.include('REQUIRED SCOPES');
    expect(text).to.include('- sfcc.jobs.rw');
    expect(text).to.include('Allowed Scopes');
    expect(text).to.include('guide/authentication.html#scopes-by-command');

    const deploy = new TestHelp(config).setAgent({});
    await deploy.showHelp(['code', 'deploy']);
    expect(deploy.output.join('\n')).to.include('- With --activate or --reload: sfcc.scripts.rw');
  });

  it('omits required scopes for commands that request none', async () => {
    const help = new TestHelp(config).setAgent({});
    await help.showHelp(['sandbox', 'list']);
    expect(help.output.join('\n')).to.not.include('REQUIRED SCOPES');
  });

  it('omits the confirmation note for commands without --force/--yes', async () => {
    const help = new TestHelp(config).setAgent({SFCC_AGENT: 'test'});
    await help.showHelp(['code', 'list']);
    const text = help.output.join('\n');
    expect(text).to.include('AGENT NOTES');
    expect(text).to.not.include('Interactive prompts are disabled');
  });
});
