/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags, ux} from '@oclif/core';
import {ERROR_CODE, InstanceCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  readSearchLog,
  DEFAULT_SEARCH_LOG_MAX_MB,
  DEFAULT_SEARCH_LOG_MAX_SECONDS,
  type SearchLogSourceReadResult,
  type ServerLogMark,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import {t, withDocs} from '../../../../i18n/index.js';
import {logsSourceFlags} from '../../../../utils/logs/api.js';
import {searchLogReport, searchLogResult, type SearchLogCommandResult} from '../../../../utils/search/search-log.js';
import {searchLogClients} from '../../../../utils/search/search-log-source.js';

export default class SearchStorefrontLogReadCommand extends InstanceCommand<typeof SearchStorefrontLogReadCommand> {
  static description = withDocs(
    t(
      'commands.search.storefront.log.read.description',
      '[BETA] Read the search lines the internal server log got since a mark\n\nWith the Logs API (closed beta: SFCC_LOGS_API=1 and an API client with the sfcc.logs scope), asks it for the search lines written between the mark and the --until mark (or now), so nothing large is downloaded. Otherwise, or when the Logs API is not available or finds no search line, it falls back to the debug log over WebDAV: it streams what was written to Logs/internal/server-*.log since "b2c search storefront log mark" (HTTP Range), up to the --until mark or else the size now. Debug logging writes every system logger, often gigabytes in minutes, and WebDAV reads about 1 MB/s, so that read is slow and can time out for many searches; load only a few ("b2c search storefront log pick"). Either way it keeps the search lines: per search request, the engine that served it, each request to Agentic Commerce Search with its payload (without session data), the hits and facet IDs it returned, how long it took, and slow calls or errors. The raw log is never written. Debug logging must be on in Business Manager while the searches run.',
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
    ...logsSourceFlags,
  };

  protected operations = {readSearchLog};

  async run(): Promise<SearchLogCommandResult> {
    this.requireServer();
    const {flags} = this;
    const mark = this.readMark(flags.mark);
    const until = flags.until ? this.readMark(flags.until) : undefined;
    const maxMb = flags['max-mb'] ?? DEFAULT_SEARCH_LOG_MAX_MB;

    const {clients, source, notTried} = searchLogClients(
      this.instance,
      this.resolvedConfig.values.hostname!,
      flags.source,
      (message) => this.error(message, {code: ERROR_CODE.VALIDATION}),
    );

    let result: SearchLogSourceReadResult;
    try {
      result = await this.operations.readSearchLog(clients, mark, source, {
        maxBytes: maxMb * 2 ** 20,
        maxSeconds: flags['max-seconds'] ?? DEFAULT_SEARCH_LOG_MAX_SECONDS,
        until,
      });
    } catch (error) {
      this.error((error as Error).message);
    }

    const {nextMark, via, fallback: fellBack, ...log} = result;
    const fallback = via === 'webdav' ? (fellBack ?? notTried) : undefined;
    fs.writeFileSync(flags.output, JSON.stringify(log, null, 2));
    if (flags['next-mark']) fs.writeFileSync(flags['next-mark'], JSON.stringify(nextMark, null, 2));
    if (!this.jsonEnabled())
      for (const line of searchLogReport(log, {mode: 'read', maxMb, via, fallback})) ux.stdout(line);
    return searchLogResult(log, flags.output, flags['next-mark'], {via, fallback});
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
