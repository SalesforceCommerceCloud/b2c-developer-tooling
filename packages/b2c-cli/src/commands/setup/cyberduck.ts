/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {Flags} from '@oclif/core';
import {InstanceCommand, VALID_ROOTS} from '@salesforce/b2c-tooling-sdk/cli';
import {buildCyberduckProfile, CyberduckProfileError} from '@salesforce/b2c-tooling-sdk/cyberduck';
import open from 'open';
import {t, withDocs} from '../../i18n/index.js';

/**
 * JSON output for the setup cyberduck command. Profiles contain no secrets.
 */
interface SetupCyberduckResponse {
  file: string;
  name: string;
  vendor: string;
  hostname: string;
  root: string;
  path: string;
  accountManagerHost: string;
  clientId: string;
  builtInClient: boolean;
  redirectUri: string;
  scopes: string[];
  opened: boolean;
}

export default class SetupCyberduck extends InstanceCommand<typeof SetupCyberduck> {
  static description = withDocs(
    t(
      'commands.setup.cyberduck.description',
      'Create a Cyberduck connection profile that signs in to WebDAV with your Account Manager account',
    ),
    '/cli/setup.html#b2c-setup-cyberduck',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --instance staging --root cartridges --open',
    '<%= config.bin %> <%= command.id %> --server my-sandbox.dx.commercecloud.salesforce.com --output ~/Downloads',
    '<%= config.bin %> <%= command.id %> --client-id my-public-client --redirect-uri http://localhost:9000',
  ];

  static flags = {
    ...InstanceCommand.baseFlags,
    name: Flags.string({
      description: 'Bookmark and profile name (default: the instance name or first part of the hostname)',
    }),
    output: Flags.string({
      char: 'o',
      description: 'File or directory to write the profile to (default: current directory)',
    }),
    'redirect-uri': Flags.string({
      description: "Redirect URI registered for --client-id (default: the built-in client's, http://localhost:8080)",
    }),
    root: Flags.string({
      char: 'r',
      description: 'WebDAV root the bookmark starts in',
      default: 'impex',
      options: VALID_ROOTS.map((r) => r.toLowerCase()),
    }),
    open: Flags.boolean({
      description: 'Open the profile to install it in Cyberduck',
      default: false,
    }),
    force: Flags.boolean({
      char: 'f',
      description: 'Overwrite an existing profile file',
      default: false,
    }),
  };

  async run(): Promise<SetupCyberduckResponse> {
    const {flags} = this;
    const config = this.resolvedConfig.values;

    const hostname = config.webdavHostname || config.hostname;
    if (!hostname) {
      this.error(
        t(
          'commands.setup.cyberduck.noServer',
          'No server configured. Provide --server or --instance, or set hostname in dw.json.',
        ),
      );
    }

    // Cyberduck has no client credentials grant, so an API client from configuration
    // (dw.json, SFCC_CLIENT_ID) would not work. Use another client only when asked for on the command line.
    if (this.flagTypedOnCommandLine('--client-secret')) {
      this.error(
        t(
          'commands.setup.cyberduck.noClientSecret',
          'Cyberduck cannot sign in with an API client secret. Omit --client-secret to sign in with your account, or use --client-id with a public client that allows Authorization Code + PKCE.',
        ),
      );
    }
    const clientId = this.flagTypedOnCommandLine('--client-id') ? flags['client-id'] : undefined;
    const scopes = this.flagTypedOnCommandLine('--auth-scope') ? flags['auth-scope'] : undefined;

    let profile;
    try {
      profile = buildCyberduckProfile({
        hostname,
        name: flags.name ?? config.instanceName,
        accountManagerHost: config.accountManagerHost,
        clientId,
        redirectUri: flags['redirect-uri'],
        scopes,
        root: flags.root,
      });
    } catch (error) {
      if (error instanceof CyberduckProfileError) this.error(error.message);
      throw error;
    }

    const file = await this.resolveOutputFile(flags.output, profile.fileName);
    try {
      await fs.writeFile(file, profile.content, {flag: flags.force ? 'w' : 'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        this.error(
          t('commands.setup.cyberduck.exists', '{{file}} already exists. Use --force to overwrite it.', {file}),
        );
      }
      throw error;
    }

    const response: SetupCyberduckResponse = {
      file,
      name: profile.name,
      vendor: profile.vendor,
      hostname: profile.hostname,
      root: profile.root,
      path: profile.path,
      accountManagerHost: profile.accountManagerHost,
      clientId: profile.clientId,
      builtInClient: profile.builtInClient,
      redirectUri: profile.redirectUri,
      scopes: profile.scopes,
      opened: false,
    };

    if (flags.open) {
      await open(file);
      response.opened = true;
    }

    this.log(t('commands.setup.cyberduck.written', 'Wrote Cyberduck profile: {{file}}', {file}));
    this.log(
      t(
        'commands.setup.cyberduck.details',
        '  Server: {{hostname}} ({{root}})\n  Sign-in: {{amHost}} with {{client}}',
        {
          hostname: profile.hostname,
          root: profile.root,
          amHost: profile.accountManagerHost,
          client: profile.builtInClient
            ? t('commands.setup.cyberduck.builtInClient', 'the built-in client')
            : t('commands.setup.cyberduck.customClient', 'client {{clientId}} ({{redirectUri}})', {
                clientId: profile.clientId,
                redirectUri: profile.redirectUri,
              }),
        },
      ),
    );
    this.log('');
    this.log(
      response.opened
        ? t(
            'commands.setup.cyberduck.openedNext',
            'Cyberduck opens a bookmark for "{{name}}". Connect to sign in with your account in the browser.',
            {name: profile.name},
          )
        : t(
            'commands.setup.cyberduck.next',
            'Open the file (or run this command with --open) to install it in Cyberduck, then connect to sign in with your account in the browser.',
          ),
    );

    return response;
  }

  /** Whether a flag was passed on the command line, as opposed to coming from configuration or the environment. */
  private flagTypedOnCommandLine(flag: string): boolean {
    return this._rawArgv.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
  }

  private async resolveOutputFile(output: string | undefined, fileName: string): Promise<string> {
    if (!output) return path.resolve(fileName);
    const target = path.resolve(output);
    const stat = await fs.stat(target).catch(() => null);
    if (stat?.isDirectory() || output.endsWith(path.sep) || output.endsWith('/')) {
      await fs.mkdir(target, {recursive: true});
      return path.join(target, fileName);
    }
    await fs.mkdir(path.dirname(target), {recursive: true});
    return target;
  }
}
