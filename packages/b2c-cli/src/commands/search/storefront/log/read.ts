/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  readSearchLogSinceMark,
  DEFAULT_SEARCH_LOG_MAX_MB,
  DEFAULT_SEARCH_LOG_MAX_SECONDS,
  type SearchLogReadResult,
  type ServerLogMark,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {
  requireWebDavAccessKey,
  searchLogReport,
  searchLogResult,
  type SearchLogCommandResult,
} from '../../../../utils/search/search-log.js';

export default class SearchStorefrontLogReadCommand extends InstanceCommand<typeof SearchStorefrontLogReadCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.read.description',
      '[BETA] Read the search lines the internal server log got since a mark\n\nReads the debug log over WebDAV: it streams what was written to Logs/internal/server-*.log since "b2c search storefront log mark" (HTTP Range), up to the --until mark or else the size now. Debug logging writes every system logger, often gigabytes in minutes, and WebDAV reads about 1 MB/s, so that read is slow and can time out for many searches; load only a few ("b2c search storefront log pick"). It keeps the search lines: per search request, the engine that served it, each request to Agentic Commerce Search with its payload (without session data), the hits and facet IDs it returned, how long it took, and slow calls or errors. The raw log is never written. Debug logging must be on in Business Manager while the searches run. The WebDAV login is a Business Manager user and its WebDAV access key, set in SFCC_USERNAME and SFCC_PASSWORD (or dw.json); the user needs read access to Logs.',
    ),
    '/cli/search.html#b2c-search-storefront-log',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> --server my-sandbox.demandware.net --mark log-mark.json --output search-log.json',
    '<%= config.bin %> <%= command.id %> --mark log-mark.json --until log-mark-end.json --next-mark log-mark-next.json --output search-log.json',
  ];

  static flags = {
    ...InstanceCommand.baseFlags,
    mark: Flags.string({description: 'Mark file taken before the searches', required: true}),
    until: Flags.string({
      description: 'Mark file taken right after the searches: read up to it instead of the size now',
    }),
    'next-mark': Flags.string({description: 'Write where the read stopped to this mark file, for a later read'}),
    output: Flags.string({char: 'o', description: 'Search log JSON to write', required: true}),
    'max-mb': Flags.integer({
      description: `Most MB read per file (default ${DEFAULT_SEARCH_LOG_MAX_MB})`,
      min: 1,
    }),
    'max-seconds': Flags.integer({
      description: `Most seconds the read takes; what was read is kept (default ${DEFAULT_SEARCH_LOG_MAX_SECONDS})`,
      min: 1,
    }),
  };

  // A step of "b2c search storefront run", hidden from help; run, capture, and report are the public commands.
  static hidden = true;

  protected operations = {readSearchLogSinceMark};

  async run(): Promise<SearchLogCommandResult> {
    this.requireServer();
    requireWebDavAccessKey(this.resolvedConfig.values, (message) => this.error(message, {code: ERROR_CODE.VALIDATION}));
    const {flags} = this;
    const mark = this.readMark(flags.mark);
    const until = flags.until ? this.readMark(flags.until) : undefined;
    const maxMb = flags['max-mb'] ?? DEFAULT_SEARCH_LOG_MAX_MB;

    let result: SearchLogReadResult;
    try {
      result = await this.operations.readSearchLogSinceMark(
        this.instance.webdav,
        mark,
        this.resolvedConfig.values.hostname!,
        {
          maxBytes: maxMb * 2 ** 20,
          maxSeconds: flags['max-seconds'] ?? DEFAULT_SEARCH_LOG_MAX_SECONDS,
          until,
        },
      );
    } catch (error) {
      this.error((error as Error).message);
    }

    const {nextMark, ...log} = result;
    fs.writeFileSync(flags.output, JSON.stringify(log, null, 2));
    if (flags['next-mark']) fs.writeFileSync(flags['next-mark'], JSON.stringify(nextMark, null, 2));
    if (!this.jsonEnabled()) for (const line of searchLogReport(log, {mode: 'read', maxMb})) ux.stdout(line);
    return searchLogResult(log, flags.output, flags['next-mark'], true);
  }

  private readMark(file: string): ServerLogMark {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as ServerLogMark;
    } catch (error) {
      this.error(
        t('commands.search.storefront.log.read.markError', 'Could not read {{file}}: {{message}}', {
          file,
          message: (error as Error).message,
        }),
        {code: ERROR_CODE.VALIDATION},
      );
    }
  }
}
