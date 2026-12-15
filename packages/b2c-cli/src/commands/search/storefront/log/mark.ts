/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {markServerLogs, type ServerLogMark} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {SEARCH_LOG_WEBDAV_CAVEAT} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {requireWebDavAccessKey} from '../../../../utils/search/search-log.js';

export default class SearchStorefrontLogMarkCommand extends InstanceCommand<typeof SearchStorefrontLogMarkCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.mark.description',
      '[BETA] Record the size of each internal server log file before the storefront searches\n\nWrites the time and the size of each Logs/internal/server-*.log file now, so "b2c search storefront log read" reads only what the searches add, from the debug log over WebDAV, which is slow for many searches, so load only a few ("b2c search storefront log pick"). The WebDAV login is a Business Manager user and its WebDAV access key, set in SFCC_USERNAME and SFCC_PASSWORD (or dw.json); the user needs read access to Logs. Nothing on the instance changes.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = ['<%= config.bin %> <%= command.id %> --server my-sandbox.demandware.net --output log-mark.json'];

  static flags = {
    ...InstanceCommand.baseFlags,
    output: Flags.string({char: 'o', description: 'Mark file to write', required: true}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {markServerLogs};

  async run(): Promise<ServerLogMark> {
    this.requireServer();
    requireWebDavAccessKey(this.resolvedConfig.values, (message) => this.error(message, {code: ERROR_CODE.VALIDATION}));
    let mark: ServerLogMark;
    try {
      mark = await this.operations.markServerLogs(this.instance.webdav, this.resolvedConfig.values.hostname!);
    } catch (error) {
      this.error((error as Error).message);
    }
    fs.writeFileSync(this.flags.output, JSON.stringify(mark, null, 2));
    if (!this.jsonEnabled()) {
      ux.stdout(`Marked ${mark.files?.length ?? 0} server log files.`);
      ux.stdout(`NOTE: ${SEARCH_LOG_WEBDAV_CAVEAT}`);
    }
    return mark;
  }
}
