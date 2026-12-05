/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  LogsApiRequestError,
  mergeQueries,
  prefixesToQueries,
  resolveLogsSource,
  searchLogEntries,
  tailLogEntries,
  tailLogs,
  type LogEntry,
  type LogsApiContext,
  type LogsApiQuery,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {t} from '../../i18n/index.js';
import {
  buildApiQuery,
  hasApiOnlyFlags,
  logsApiFilterFlags,
  logsSourceFlags,
  resolveRequestedSource,
} from '../../utils/logs/api.js';
import {
  DEFAULT_PREFIXES,
  formatEntry,
  setupPathNormalizer,
  matchesLevel,
  matchesSearch,
} from '../../utils/logs/index.js';

/**
 * Default polling interval in milliseconds.
 */
const DEFAULT_INTERVAL = 3000;

export default class LogsTail extends InstanceCommand<typeof LogsTail> {
  static description = t('commands.logs.tail.description', 'Tail log files on a B2C Commerce instance in real-time');

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> --filter error --filter customerror --filter debug',
    '<%= config.bin %> <%= command.id %> --interval 5000',
    '<%= config.bin %> <%= command.id %> --cartridge-path ./cartridges',
    '<%= config.bin %> <%= command.id %> --last 5',
    '<%= config.bin %> <%= command.id %> --last 0',
    '<%= config.bin %> <%= command.id %> --level ERROR --level FATAL',
    '<%= config.bin %> <%= command.id %> --search "PaymentProcessor"',
    '<%= config.bin %> <%= command.id %> --level ERROR --search "OrderMgr"',
    '<%= config.bin %> <%= command.id %> --json',
  ];

  static flags = {
    ...InstanceCommand.baseFlags,
    filter: Flags.string({
      char: 'f',
      description:
        'Log prefixes to tail (can specify multiple); replaces the default (error, customerror), e.g. --filter custom- for custom logger files. Matches the start of the file name or of its category. Use a path like "internal/server" to tail logs in a subdirectory.',
      multiple: true,
      default: DEFAULT_PREFIXES,
    }),
    interval: Flags.integer({
      description: 'Polling interval in milliseconds (default 3000; with the Logs API, default 5000 and minimum 2000)',
    }),
    'cartridge-path': Flags.string({
      description: 'Override cartridge path for path normalization (auto-discovered by default)',
    }),
    'no-normalize': Flags.boolean({
      description: 'Disable automatic path normalization',
      default: false,
    }),
    last: Flags.integer({
      char: 'l',
      description: 'Show last N entries per file on startup (0 to skip); with the Logs API, the last N entries overall',
      default: 1,
    }),
    level: Flags.string({
      description: 'Filter by log level (ERROR, WARN, INFO, DEBUG, FATAL, TRACE)',
      multiple: true,
    }),
    search: Flags.string({
      char: 'g',
      description: 'Filter entries containing this text (case-insensitive)',
    }),
    'no-color': Flags.boolean({
      description: 'Disable colored output',
      default: false,
    }),
    ...logsSourceFlags,
    ...logsApiFilterFlags,
  };

  async run(): Promise<void> {
    this.requireServer();

    const requested = resolveRequestedSource(this.flags.source, hasApiOnlyFlags(this.flags), (message) =>
      this.error(message, {code: ERROR_CODE.VALIDATION}),
    );
    if (requested !== 'webdav') {
      const resolved = resolveLogsSource(this.instance, requested);
      if (resolved.source === 'api' && (requested === 'api' || (await this.apiReachable(resolved.context)))) {
        await this.runApi(resolved.context);
        return;
      }
      if (resolved.source === 'webdav' && resolved.reason) {
        this.logger.debug(`Tailing log files over WebDAV: ${resolved.reason}`);
      }
    }

    await this.runWebDav();
  }

  protected override supportsDefaultWebDavClient(): boolean {
    return true;
  }

  /**
   * For `--source auto`: a one-entry search to check the Logs API answers.
   * Returns false (after a warning) when it is unavailable, so the tail reads log files.
   */
  private async apiReachable(context: LogsApiContext): Promise<boolean> {
    const now = Date.now();
    try {
      await searchLogEntries(context, {}, {from: now - 60_000, to: now, limit: 1});
      return true;
    } catch (error) {
      if (!(error instanceof LogsApiRequestError) || !error.isUnavailable) throw error;
      this.logger.debug({err: error}, 'Logs API unavailable; tailing log files over WebDAV');
      this.warn(
        t('commands.logs.tail.apiFallback', 'Logs API unavailable ({{message}}); tailing log files instead.', {
          message: error.message,
        }),
      );
      return false;
    }
  }

  private emit(entry: LogEntry, useColor: boolean): void {
    if (this.jsonEnabled()) {
      // NDJSON output - one JSON object per line
      ux.stdout(JSON.stringify(entry));
    } else {
      ux.stdout(formatEntry(entry, useColor));
    }
  }

  /** Tails by polling the Logs API search, filtering on the server. */
  private async runApi(context: LogsApiContext): Promise<void> {
    const hostname = this.resolvedConfig.values.hostname!;
    const useColor = !this.flags['no-color'] && process.stdout.isTTY && !this.jsonEnabled();
    const pathNormalizer = setupPathNormalizer(this.flags['cartridge-path'], this.flags['no-normalize']);
    const extra = buildApiQuery(this.flags, {keywords: this.flags.search, levels: this.flags.level});

    // --filter replaces the default prefixes; with API-only filters and the default prefixes, tail everything.
    const isDefaultFilter = this.flags.filter.join(',') === DEFAULT_PREFIXES.join(',');
    let queries: LogsApiQuery[] = [extra];
    if (!(hasApiOnlyFlags(this.flags) && isDefaultFilter)) {
      const mapping = prefixesToQueries(this.flags.filter);
      if (mapping.unmapped.length > 0) {
        this.warn(
          t(
            'commands.logs.tail.unmappedPrefixes',
            'The Logs API has no log files, so these --filter prefixes were skipped: {{prefixes}}. Use --category (for example --category custom.payments) or --source webdav.',
            {prefixes: mapping.unmapped.join(', ')},
          ),
        );
      }
      queries = mapping.queries.map((q) => mergeQueries(q, extra)).filter((q): q is LogsApiQuery => q !== undefined);
      if (queries.length === 0) {
        this.error(
          t(
            'commands.logs.tail.noApiQueries',
            'No --filter prefix or --level combination selects any Logs API entries.',
          ),
          {code: ERROR_CODE.VALIDATION},
        );
      }
    }

    this.log(t('commands.logs.tail.startingApi', 'Tailing logs from {{hostname}} through the Logs API...', {hostname}));
    this.log(t('commands.logs.tail.interrupt', 'Press Ctrl+C to stop.\n'));

    const {stop, done} = await tailLogEntries(context, queries, {
      pollInterval: this.flags.interval,
      lastEntries: this.flags.last,
      pathNormalizer,
      onEntry: (entry) => this.emit(entry, useColor),
      onError: (error) => {
        this.warn(t('commands.logs.tail.error', 'Error: {{message}}', {message: error.message}));
      },
    });

    await this.waitForStop(stop, done);
  }

  /** Tails log files over WebDAV. */
  private async runWebDav(): Promise<void> {
    this.requireWebDavCredentials();

    const hostname = this.resolvedConfig.values.hostname!;
    const useColor = !this.flags['no-color'] && process.stdout.isTTY && !this.jsonEnabled();

    // Set up path normalizer for IDE click-to-open
    const pathNormalizer = setupPathNormalizer(this.flags['cartridge-path'], this.flags['no-normalize']);

    // Store filter flags for use in callback
    const levelFilter = this.flags.level;
    const searchFilter = this.flags.search;

    this.log(
      t('commands.logs.tail.starting', 'Tailing logs from {{hostname}} (prefixes: {{prefixes}})...', {
        hostname,
        prefixes: this.flags.filter.join(', '),
      }),
    );
    this.log(t('commands.logs.tail.interrupt', 'Press Ctrl+C to stop.\n'));

    const {stop, done} = await tailLogs(this.instance, {
      prefixes: this.flags.filter,
      pollInterval: this.flags.interval ?? DEFAULT_INTERVAL,
      lastEntries: this.flags.last,
      pathNormalizer,
      onEntry: (entry) => {
        // Apply filters
        if (levelFilter && levelFilter.length > 0 && !matchesLevel(entry, levelFilter)) {
          return;
        }
        if (searchFilter && !matchesSearch(entry, searchFilter)) {
          return;
        }
        this.emit(entry, useColor);
      },
      onFileDiscovered: (file) => {
        if (!this.jsonEnabled()) {
          this.log(t('commands.logs.tail.fileDiscovered', 'Discovered log file: {{name}}', {name: file.name}));
        }
      },
      onFileRotated: (file) => {
        if (!this.jsonEnabled()) {
          this.log(t('commands.logs.tail.fileRotated', 'Log file rotated: {{name}}', {name: file.name}));
        }
      },
      onError: (error) => {
        this.warn(t('commands.logs.tail.error', 'Error: {{message}}', {message: error.message}));
      },
    });

    await this.waitForStop(stop, done);
  }

  /** Stops `stop` on SIGINT/SIGTERM and waits for `done`. */
  private async waitForStop(stop: () => Promise<void>, done: Promise<void>): Promise<void> {
    // Capture handler refs so we can deregister on exit — otherwise repeated
    // invocations of this command (e.g. in tests) would stack handlers on the global process.
    let stopping = false;
    const handleSignal = (): void => {
      if (stopping) return;
      stopping = true;
      this.log(t('commands.logs.tail.stopping', '\nStopping log tail...'));
      stop().catch((error: unknown) => {
        this.logger.debug({err: error}, '[logs:tail] stop() failed during signal handling');
      });
    };

    process.on('SIGINT', handleSignal);
    process.on('SIGTERM', handleSignal);

    try {
      await done;
    } finally {
      process.removeListener('SIGINT', handleSignal);
      process.removeListener('SIGTERM', handleSignal);
    }

    this.log(t('commands.logs.tail.stopped', 'Log tailing stopped.'));
  }
}
