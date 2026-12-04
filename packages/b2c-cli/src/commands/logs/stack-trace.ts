/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Args, Flags, ux} from '@oclif/core';
import {ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  apiEntryToLogEntry,
  getStackTraceLogEntriesRange,
  resolveLogsWindow,
  type LogEntry,
  type ResolvedLogsWindow,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {t, withDocs} from '../../i18n/index.js';
import {formatEntryDetails, LogsApiCommand, logsCursorFlag, logsWindowFlags} from '../../utils/logs/api.js';
import {formatEntry, setupPathNormalizer} from '../../utils/logs/index.js';

interface LogsStackTraceResult {
  count: number;
  entries: LogEntry[];
  from: string;
  stackTraceId: string;
  to: string;
  total: number;
  totalIsApproximate: boolean;
  truncated: boolean;
  /** Pass to --cursor for the next, older page. Absent on the last page. */
  nextCursor?: string;
}

export default class LogsStackTrace extends LogsApiCommand<typeof LogsStackTrace> {
  static args = {
    stackTraceId: Args.string({
      description: t('args.logs.stackTrace.stackTraceId', 'Stack trace ID (the stackTraceId of a log entry)'),
      required: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.logs.stackTrace.description',
      '[CLOSED BETA] List every log entry that reported the same stack trace, to see how often and where an error occurs',
    ),
    '/cli/logs.html#b2c-logs-stack-trace',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> 0f8a5c1e-3c4b-4d7e-9a7c-2b1f0e6d5a43',
    '<%= config.bin %> <%= command.id %> 0f8a5c1e-3c4b-4d7e-9a7c-2b1f0e6d5a43 --from 7d --count 200',
    '<%= config.bin %> <%= command.id %> 0f8a5c1e-3c4b-4d7e-9a7c-2b1f0e6d5a43 --json',
    '<%= config.bin %> <%= command.id %> 0f8a5c1e-3c4b-4d7e-9a7c-2b1f0e6d5a43 --cursor <nextCursor>',
  ];

  static flags = {
    ...LogsApiCommand.baseFlags,
    ...logsWindowFlags,
    ...logsCursorFlag,
    count: Flags.integer({
      char: 'n',
      description: t('flags.logs.search.count', 'Maximum entries to return'),
      default: 50,
      min: 1,
      max: 10_000,
    }),
    details: Flags.boolean({
      description: t(
        'flags.logs.details.description',
        'Show category, thread, request, session, activity, and stack trace IDs for each entry',
      ),
      default: false,
    }),
    'cartridge-path': Flags.string({
      description: 'Override cartridge path for path normalization (auto-discovered by default)',
    }),
    'no-normalize': Flags.boolean({
      description: 'Disable automatic path normalization',
      default: false,
    }),
    'no-color': Flags.boolean({
      description: 'Disable colored output',
      default: false,
    }),
  };

  async run(): Promise<LogsStackTraceResult> {
    const context = this.getLogsApiContext();
    const {stackTraceId} = this.args;
    const useColor = !this.flags['no-color'] && process.stdout.isTTY && !this.jsonEnabled();
    const pathNormalizer = setupPathNormalizer(this.flags['cartridge-path'], this.flags['no-normalize']);

    const {cursor} = this.flags;
    let window: ResolvedLogsWindow | undefined;
    try {
      if (!cursor) window = resolveLogsWindow({from: this.flags.from, to: this.flags.to, window: this.flags.window});
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), {code: ERROR_CODE.VALIDATION});
    }

    let result;
    try {
      result = await getStackTraceLogEntriesRange(context, stackTraceId, {
        from: window?.from,
        to: window?.to,
        cursor,
        maxEntries: this.flags.count,
      });
    } catch (error) {
      if (error instanceof TypeError) this.error(error.message, {code: ERROR_CODE.VALIDATION});
      throw error;
    }
    const entries = result.entries.map((entry) => apiEntryToLogEntry(entry, pathNormalizer));
    const output: LogsStackTraceResult = {
      count: entries.length,
      entries,
      from: result.from.toISOString(),
      stackTraceId,
      to: result.to.toISOString(),
      total: result.total,
      totalIsApproximate: result.totalIsApproximate,
      truncated: result.truncated,
      ...(result.nextCursor ? {nextCursor: result.nextCursor} : {}),
    };
    if (this.jsonEnabled()) return output;

    if (entries.length === 0) {
      ux.stdout(
        t(
          'commands.logs.stackTrace.noEntries',
          'No log entries with this stack trace between {{from}} and {{to}}. Widen the range with --from (up to 15d).',
          {from: output.from, to: output.to},
        ),
      );
      return output;
    }
    for (const entry of entries) {
      ux.stdout(this.flags.details ? formatEntryDetails(entry) : formatEntry(entry, useColor));
    }
    const total = `${result.total}${result.totalIsApproximate ? '+' : ''}`;
    this.log(
      cursor
        ? t('commands.logs.search.summaryPage', '\nShowing {{count}} more entries, newest first.', {
            count: entries.length,
          })
        : t(
            'commands.logs.stackTrace.summary',
            '\n{{count}} of {{total}} entries with this stack trace, newest first.',
            {count: entries.length, total},
          ),
    );
    if (result.nextCursor) {
      this.log(
        t('commands.logs.search.nextPage', 'Next page: repeat the command with --cursor {{cursor}}', {
          cursor: result.nextCursor,
        }),
      );
    }
    return output;
  }
}
