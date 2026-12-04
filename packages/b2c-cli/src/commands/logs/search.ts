/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Args, Flags, ux} from '@oclif/core';
import {ERROR_CODE} from '@salesforce/b2c-tooling-sdk/cli';
import {
  apiEntryToLogEntry,
  resolveLogsWindow,
  searchLogEntriesRange,
  type LogEntry,
  type ResolvedLogsWindow,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {t, withDocs} from '../../i18n/index.js';
import {
  buildApiQuery,
  formatEntryDetails,
  logsApiFilterFlags,
  LogsApiCommand,
  logsCursorFlag,
  logsWindowFlags,
  searchText,
} from '../../utils/logs/api.js';
import {formatEntry, setupPathNormalizer} from '../../utils/logs/index.js';

interface LogsSearchResult {
  count: number;
  entries: LogEntry[];
  from: string;
  to: string;
  /** Matching entries the API reported across the windows read. A lower bound when `totalIsApproximate`. */
  total: number;
  totalIsApproximate: boolean;
  /** More entries matched than were returned. */
  truncated: boolean;
  /** 24-hour windows that could not be read past the 10,000-entry cap. */
  cappedWindows: Array<{from: string; to: string}>;
  /** Pass to --cursor for the next, older page. Absent on the last page. */
  nextCursor?: string;
}

// The search argument replaces --query here; --lcql reads it as LCQL.
const {query: _query, ...searchFilterFlags} = logsApiFilterFlags;

export default class LogsSearch extends LogsApiCommand<typeof LogsSearch> {
  static args = {
    query: Args.string({
      description: t(
        'args.logs.search.query',
        'Words to find in the message or stack trace (all must match). With --lcql, a LogCenter query',
      ),
      required: false,
    }),
  };

  static description = withDocs(
    t(
      'commands.logs.search.description',
      '[CLOSED BETA] Search log entries with the Logs API: keywords, severity, category, request, session, and time range, up to 15 days back',
    ),
    '/cli/logs.html#b2c-logs-search',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> OutOfMemoryError',
    '<%= config.bin %> <%= command.id %> payment not found --from 3d',
    '<%= config.bin %> <%= command.id %> --level error --level fatal --from 3d',
    '<%= config.bin %> <%= command.id %> --category custom.payments --window 2h',
    '<%= config.bin %> <%= command.id %> --request-id abc123 --details',
    '<%= config.bin %> <%= command.id %> --lcql \'text:"timeout" AND NOT category:custom*\'',
    '<%= config.bin %> <%= command.id %> --lcql \'stackTrace:NullPointerException OR text:("payment failed")\' --from 3d',
    '<%= config.bin %> <%= command.id %> --from "2026-01-25T10:00:00" --to "2026-01-25T11:00:00" --json',
    '<%= config.bin %> <%= command.id %> --level error --from 1d --cursor <nextCursor>',
  ];

  static flags = {
    ...LogsApiCommand.baseFlags,
    lcql: Flags.boolean({
      description: t(
        'flags.logs.search.lcql',
        'Read the search as a LogCenter query (LCQL), e.g. \'text:"timeout" AND NOT category:custom*\'',
      ),
      default: false,
    }),
    level: Flags.string({
      description: t(
        'flags.logs.level.description',
        'Severity to include (repeatable): TRACE, DEBUG, INFO, WARN, ERROR, FATAL',
      ),
      multiple: true,
    }),
    ...searchFilterFlags,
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

  static strict = false;

  async run(): Promise<LogsSearchResult> {
    const context = this.getLogsApiContext();
    const {cursor} = this.flags;
    const window = cursor ? undefined : this.resolveWindow();
    const useColor = !this.flags['no-color'] && process.stdout.isTTY && !this.jsonEnabled();
    const pathNormalizer = setupPathNormalizer(this.flags['cartridge-path'], this.flags['no-normalize']);
    const {argv} = await this.parse(LogsSearch);
    const {advanced, keywords} = searchText(argv as string[], this.flags.lcql);
    const query = buildApiQuery({...this.flags, query: advanced}, {keywords, levels: this.flags.level});

    if (window && !this.jsonEnabled()) {
      this.log(
        t('commands.logs.search.searching', 'Searching logs from {{from}} to {{to}}...', {
          from: window.from.toISOString(),
          to: window.to.toISOString(),
        }),
      );
    }

    let result;
    try {
      result = await searchLogEntriesRange(context, query, {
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
    const output: LogsSearchResult = {
      count: entries.length,
      entries,
      from: result.from.toISOString(),
      to: result.to.toISOString(),
      total: result.total,
      totalIsApproximate: result.totalIsApproximate,
      truncated: result.truncated,
      cappedWindows: result.cappedWindows.map((w) => ({from: w.from.toISOString(), to: w.to.toISOString()})),
      ...(result.nextCursor ? {nextCursor: result.nextCursor} : {}),
    };
    if (this.jsonEnabled()) return output;

    if (entries.length === 0) {
      ux.stdout(t('commands.logs.search.noEntries', 'No log entries found.'));
      return output;
    }
    for (const entry of entries) {
      ux.stdout(this.flags.details ? formatEntryDetails(entry) : formatEntry(entry, useColor));
    }

    const total = `${result.total}${result.totalIsApproximate ? '+' : ''}`;
    if (result.nextCursor) {
      this.log(
        cursor
          ? t('commands.logs.search.summaryPage', '\nShowing {{count}} more entries, newest first.', {
              count: entries.length,
            })
          : t(
              'commands.logs.search.summaryTruncated',
              '\nShowing {{count}} of {{total}} matching entries, newest first.',
              {count: entries.length, total},
            ),
      );
      this.log(
        t('commands.logs.search.nextPage', 'Next page: repeat the command with --cursor {{cursor}}', {
          cursor: result.nextCursor,
        }),
      );
    } else {
      this.log(t('commands.logs.search.summary', '\nFound {{count}} log entries.', {count: entries.length}));
    }
    if (result.cappedWindows.length > 0) {
      this.warn(
        t(
          'commands.logs.search.capped',
          'Some periods have more than 10,000 matches in one second and could not be read completely. Narrow the query.',
        ),
      );
    }
    return output;
  }

  private resolveWindow(): ResolvedLogsWindow {
    let window: ResolvedLogsWindow;
    try {
      window = resolveLogsWindow({from: this.flags.from, to: this.flags.to, window: this.flags.window});
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), {code: ERROR_CODE.VALIDATION});
    }
    if (window.clampedFrom && !this.jsonEnabled()) {
      this.warn(
        t('commands.logs.search.clampedFrom', 'The Logs API keeps 15 days of entries; searching from {{from}}.', {
          from: window.from.toISOString(),
        }),
      );
    }
    return window;
  }
}
