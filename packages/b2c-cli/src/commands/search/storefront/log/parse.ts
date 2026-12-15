/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {BaseCommand, ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {parseSearchLogFiles, type SearchLog} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {searchLogReport, searchLogResult, type SearchLogCommandResult} from '../../../../utils/search/search-log.js';

export default class SearchStorefrontLogParseCommand extends BaseCommand<typeof SearchStorefrontLogParseCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.parse.description',
      '[BETA] Keep the search lines of server log files already on disk\n\nThe same as "b2c search storefront log read", for internal server log files downloaded earlier.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = ['<%= config.bin %> <%= command.id %> --file server-blade1-20260101.log --output search-log.json'];

  static flags = {
    ...BaseCommand.baseFlags,
    file: Flags.string({description: 'Server log file (repeatable)', multiple: true, required: true}),
    output: Flags.string({char: 'o', description: 'Search log JSON to write', required: true}),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {parseSearchLogFiles};

  async run(): Promise<SearchLogCommandResult> {
    const {flags} = this;
    for (const file of flags.file) {
      if (!fs.existsSync(file)) {
        this.error(t('commands.search.storefront.log.parse.missing', '{{file}} does not exist.', {file}), {
          code: ERROR_CODE.VALIDATION,
        });
      }
    }
    let log: SearchLog;
    try {
      log = await this.operations.parseSearchLogFiles(flags.file);
    } catch (error) {
      this.error((error as Error).message);
    }
    fs.writeFileSync(flags.output, JSON.stringify(log, null, 2));
    if (!this.jsonEnabled())
      for (const line of searchLogReport(log, {mode: 'parse', fileCount: flags.file.length})) ux.stdout(line);
    return searchLogResult(log, flags.output);
  }
}
