/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Args, Flags, ux} from '@oclif/core';
import {ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {apiEntryToLogEntry, getLogEntry, type LogEntry} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {t, withDocs} from '../../i18n/index.js';
import {formatEntryDetails, isLogCenterUrl, LogsApiCommand} from '../../utils/logs/api.js';
import {setupPathNormalizer} from '../../utils/logs/index.js';

export default class LogsEntry extends LogsApiCommand<typeof LogsEntry> {
  static args = {
    logEntryId: Args.string({
      description: t(
        'args.logs.entry.logEntryId',
        'The logEntryId from a recent logs search, get, or tail (JSON output). IDs expire after a short time',
      ),
      required: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.logs.entry.description',
      '[CLOSED BETA] Get one log entry with all its fields from the Logs API, by the logEntryId from an earlier result',
    ),
    '/cli/logs.html#b2c-logs-entry',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> log_eyJ2IjoxLC...',
    '<%= config.bin %> <%= command.id %> log_eyJ2IjoxLC... --json',
  ];

  static flags = {
    ...LogsApiCommand.baseFlags,
    'cartridge-path': Flags.string({
      description: 'Override cartridge path for path normalization (auto-discovered by default)',
    }),
    'no-normalize': Flags.boolean({
      description: 'Disable automatic path normalization',
      default: false,
    }),
  };

  async run(): Promise<LogEntry> {
    const {logEntryId} = this.args;
    if (isLogCenterUrl(logEntryId)) {
      this.error(
        t(
          'commands.logs.entry.logCenterUrl',
          'LogCenter links cannot be looked up through the Logs API. Copy the activity or request ID from the LogCenter entry and run: b2c logs search --activity-id <id> (or --request-id <id>).',
        ),
        {code: ERROR_CODE.VALIDATION},
      );
    }

    const context = this.getLogsApiContext();
    const pathNormalizer = setupPathNormalizer(this.flags['cartridge-path'], this.flags['no-normalize']);
    const entry = apiEntryToLogEntry(await getLogEntry(context, logEntryId), pathNormalizer);

    if (!this.jsonEnabled()) ux.stdout(formatEntryDetails(entry));
    return entry;
  }
}
