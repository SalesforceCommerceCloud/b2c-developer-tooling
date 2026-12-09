/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {ux} from '@oclif/core';
import {OAuthCommand} from '@salesforce/b2c-tooling-sdk/cli';
import type {AccessTokenResponse} from '@salesforce/b2c-tooling-sdk/auth';
import {t, withDocs} from '../../i18n/index.js';

/**
 * JSON output structure for the token command
 */
interface TokenJsonOutput {
  accessToken: string;
  expires: string;
  scopes: string[];
}

export default class AuthToken extends OAuthCommand<typeof AuthToken> {
  static description = withDocs(
    t('commands.auth.token.description', 'Get an OAuth access token'),
    '/cli/auth.html#b2c-auth-token',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --auth-scope sfcc.orders --auth-scope sfcc.products',
    '<%= config.bin %> <%= command.id %> --json',
  ];

  /**
   * `--default-client` returns a built-in client token. dw.json `default-client` is ignored, so
   * scripts that read a token for API calls keep getting the configured client's.
   */
  protected override get useDefaultClient(): boolean {
    return this.defaultClientFlag;
  }

  protected override acceptsDefaultClient(): boolean {
    return true;
  }

  async run(): Promise<TokenJsonOutput> {
    this.requireOAuthCredentials();

    const strategy = this.getOAuthStrategy();
    const tokenResponse: AccessTokenResponse = await strategy.getTokenResponse();

    const output: TokenJsonOutput = {
      accessToken: tokenResponse.accessToken,
      expires: tokenResponse.expires.toISOString(),
      scopes: tokenResponse.scopes,
    };

    // In JSON mode, return the full token response
    if (this.jsonEnabled()) {
      return output;
    }

    // In normal mode, output just the raw token to stdout
    ux.stdout(tokenResponse.accessToken);

    return output;
  }
}
