/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DEFAULT_PUBLIC_CLIENT_ID} from '@salesforce/b2c-tooling-sdk';
import sinon from 'sinon';
import SetupCyberduck from '../../../src/commands/setup/cyberduck.js';
import {expectError, makeCommandThrowOnError, stubCommandConfigAndLogger} from '../../helpers/test-setup.js';

describe('setup cyberduck', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'b2c-setup-cyberduck-'));
  });

  afterEach(async () => {
    sinon.restore();
    await fs.rm(dir, {recursive: true, force: true});
  });

  const CONFIG = {
    hostname: 'abcd-001.dx.commercecloud.salesforce.com',
    instanceName: 'abcd-001',
    clientId: 'configured-api-client',
    clientSecret: 'real-secret',
  };

  function createCommand(values: Record<string, unknown>, flags: Record<string, unknown> = {}, argv: string[] = []) {
    const command = new SetupCyberduck(argv, {} as any) as any;
    stubCommandConfigAndLogger(command);
    makeCommandThrowOnError(command);
    command.flags = {output: dir, open: false, force: false, root: 'impex', ...flags};
    Object.defineProperty(command, 'resolvedConfig', {value: {values}, configurable: true});
    return command;
  }

  it('writes a profile for the built-in client, ignoring a configured API client', async () => {
    const result = await createCommand(CONFIG).run();

    expect(result).to.include({
      name: 'abcd-001',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      clientId: DEFAULT_PUBLIC_CLIENT_ID,
      builtInClient: true,
      opened: false,
    });
    expect(result.file).to.equal(path.join(dir, 'B2C Commerce (abcd-001).cyberduckprofile'));
    const content = await fs.readFile(result.file, 'utf8');
    expect(content).to.include(DEFAULT_PUBLIC_CLIENT_ID);
    expect(content).to.not.include('configured-api-client');
    expect(content).to.not.include('real-secret');
    expect(JSON.stringify(result)).to.not.include('real-secret');
  });

  it('uses --client-id only when given on the command line', async () => {
    const command = createCommand(CONFIG, {'client-id': 'my-public-client', 'redirect-uri': 'http://localhost:9000'}, [
      '--client-id',
      'my-public-client',
      '--redirect-uri',
      'http://localhost:9000',
    ]);

    const result = await command.run();

    expect(result).to.include({
      clientId: 'my-public-client',
      builtInClient: false,
      redirectUri: 'http://localhost:9000',
    });
  });

  it('starts the bookmark in the selected WebDAV root', async () => {
    const defaults = await createCommand(CONFIG).run();
    expect(defaults).to.include({root: 'Impex', path: '/on/demandware.servlet/webdav/Sites/Impex'});

    const result = await createCommand(CONFIG, {root: 'cartridges', force: true}).run();
    expect(result).to.include({root: 'Cartridges', path: '/on/demandware.servlet/webdav/Sites/Cartridges'});
    expect(await fs.readFile(result.file, 'utf8')).to.include(
      '<string>/on/demandware.servlet/webdav/Sites/Cartridges</string>',
    );
  });

  it('prefers the WebDAV hostname', async () => {
    const result = await createCommand({
      ...CONFIG,
      webdavHostname: 'cert.abcd-001.dx.commercecloud.salesforce.com',
    }).run();

    expect(result.hostname).to.equal('cert.abcd-001.dx.commercecloud.salesforce.com');
  });

  it('rejects --client-secret', async () => {
    const command = createCommand(CONFIG, {'client-secret': 'x'}, ['--client-secret', 'x']);

    await expectError(() => command.run(), /cannot sign in with an API client secret/);
  });

  it('requires a server', async () => {
    await expectError(() => createCommand({}).run(), /No server configured/);
  });

  it('does not overwrite an existing profile without --force', async () => {
    await createCommand(CONFIG).run();

    await expectError(() => createCommand(CONFIG).run(), /already exists/);

    const result = await createCommand(CONFIG, {force: true, name: 'abcd-001'}).run();
    expect(result.file).to.equal(path.join(dir, 'B2C Commerce (abcd-001).cyberduckprofile'));
  });

  it('writes to a file path given with --output', async () => {
    const file = path.join(dir, 'nested', 'sandbox.cyberduckprofile');

    const result = await createCommand(CONFIG, {output: file}).run();

    expect(result.file).to.equal(file);
    expect(await fs.readFile(file, 'utf8')).to.include('<plist version="1.0">');
  });
});
