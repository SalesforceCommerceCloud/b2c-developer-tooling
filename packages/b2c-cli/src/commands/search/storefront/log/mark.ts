/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {markSearchLog, type ServerLogMark} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {logsSourceFlags} from '../../../../utils/logs/api.js';
import {searchLogWebDavNotes} from '../../../../utils/search/search-log.js';
import {searchLogClients} from '../../../../utils/search/search-log-source.js';

export default class SearchStorefrontLogMarkCommand extends InstanceCommand<typeof SearchStorefrontLogMarkCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.mark.description',
      '[BETA] Record the size of each internal server log file before the storefront searches\n\nWrites the time and the size of each Logs/internal/server-*.log file now, so "b2c search storefront log read" reads only what the searches add. With the Logs API (closed beta: SFCC_LOGS_API=1 and an API client with the sfcc.logs scope) the read uses the time; otherwise it reads the debug log over WebDAV from the sizes, which is slow for many searches, so load only a few ("b2c search storefront log pick"). The WebDAV login comes from the instance configuration (SFCC_USERNAME and SFCC_PASSWORD with a WebDAV access key, an API client, or the browser sign-in). Nothing on the instance changes.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = ['<%= config.bin %> <%= command.id %> --server my-sandbox.demandware.net --output log-mark.json'];

  static flags = {
    ...InstanceCommand.baseFlags,
    output: Flags.string({char: 'o', description: 'Mark file to write', required: true}),
    ...logsSourceFlags,
  };

  protected operations = {markSearchLog};

  async run(): Promise<ServerLogMark> {
    this.requireServer();
    const {clients, source, notTried} = searchLogClients(
      this.instance,
      this.resolvedConfig.values.hostname!,
      this.flags.source,
      (message) => this.error(message, {code: ERROR_CODE.VALIDATION}),
    );
    let result: Awaited<ReturnType<typeof markSearchLog>>;
    try {
      result = await this.operations.markSearchLog(clients, source);
    } catch (error) {
      this.error((error as Error).message);
    }
    const {mark} = result;
    fs.writeFileSync(this.flags.output, JSON.stringify(mark, null, 2));
    if (!this.jsonEnabled()) {
      ux.stdout(
        mark.files
          ? `Marked ${mark.files.length} server log files.`
          : 'Marked the time; the read uses the Logs API (no log file sizes).',
      );
      if (result.warning) ux.stdout(`WARN: ${result.warning}`);
      if (result.via === 'webdav') for (const line of searchLogWebDavNotes(notTried)) ux.stdout(line);
    }
    return mark;
  }
}
