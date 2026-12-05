/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Command, Flags} from '@oclif/core';
import {ERROR_CODE, OAuthCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {createLogsClient, type LogsApiTypedFilter} from '@salesforce/b2c-tooling-sdk/clients';
import {
  isLogsApiEnabled,
  LOGS_API_FLAG_ENV,
  LOGS_SOURCES,
  type LogEntry,
  type LogsApiContext,
  type LogsApiQuery,
  type LogsSource,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {t} from '../../i18n/index.js';

/**
 * Logs API flags are hidden from help until the Logs API is enabled with
 * SFCC_LOGS_API. Remove `hidden` (and this constant) when the API is GA.
 */
const hidden = !isLogsApiEnabled();

/** `--source` for commands that can read from either backend. */
export const logsSourceFlags = {
  source: Flags.string({
    description: t(
      'flags.logs.source.description',
      'Where to read logs: "api" (Logs API), "webdav" (log files), or "auto" (Logs API when the instance has an API client, short code, and tenant ID; otherwise log files). Default: auto',
    ),
    options: [...LOGS_SOURCES],
    hidden,
  }),
};

/** Server-side filters available only with the Logs API. */
export const logsApiFilterFlags = {
  category: Flags.string({
    description: t(
      'flags.logs.category.description',
      'Logger category to include (repeatable). Categories match hierarchically: "custom" also matches "custom.payments". Logs API only',
    ),
    multiple: true,
    hidden,
  }),
  'exclude-category': Flags.string({
    description: t('flags.logs.excludeCategory.description', 'Logger category to exclude (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  thread: Flags.string({
    description: t('flags.logs.thread.description', 'Thread name to include (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  'request-id': Flags.string({
    description: t('flags.logs.requestId.description', 'Request ID to include (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  'session-id': Flags.string({
    description: t('flags.logs.sessionId.description', 'Session ID to include (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  'activity-id': Flags.string({
    description: t('flags.logs.activityId.description', 'Activity ID to include (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  'external-id': Flags.string({
    description: t('flags.logs.externalId.description', 'External ID to include (repeatable). Logs API only'),
    multiple: true,
    hidden,
  }),
  query: Flags.string({
    description: t(
      'flags.logs.query.description',
      'LogCenter query (LCQL), e.g. \'text:"timeout" AND NOT category:custom*\'. Fields: text, stackTrace, stackTraceUUID, category, thread, activityID, requestID, sessionID, externalID. Logs API only',
    ),
    hidden,
  }),
};

/** Flag values read by {@link buildApiQuery}. */
export interface LogsApiFilterFlagValues {
  'activity-id'?: string[];
  category?: string[];
  'exclude-category'?: string[];
  'external-id'?: string[];
  query?: string;
  'request-id'?: string[];
  'session-id'?: string[];
  thread?: string[];
}

const FILTER_FLAG_KEYS: Array<[keyof LogsApiFilterFlagValues, keyof LogsApiTypedFilter]> = [
  ['category', 'category'],
  ['thread', 'thread'],
  ['request-id', 'requestId'],
  ['session-id', 'sessionId'],
  ['activity-id', 'activityId'],
  ['external-id', 'externalId'],
];

/** True when any Logs API-only filter flag was given. */
export function hasApiOnlyFlags(flags: LogsApiFilterFlagValues): boolean {
  return Boolean(
    flags.query ||
    FILTER_FLAG_KEYS.some(([flag]) => (flags[flag] as string[] | undefined)?.length) ||
    flags['exclude-category']?.length,
  );
}

/**
 * Builds a Logs API query from filter flags plus the level and keyword
 * filters shared with WebDAV.
 */
export function buildApiQuery(
  flags: LogsApiFilterFlagValues,
  options: {keywords?: string; levels?: string[]} = {},
): LogsApiQuery {
  const filter: LogsApiTypedFilter = {};
  for (const [flag, key] of FILTER_FLAG_KEYS) {
    const values = flags[flag] as string[] | undefined;
    if (values?.length) (filter as Record<string, string[]>)[key] = values;
  }
  const query: LogsApiQuery = {};
  if (Object.keys(filter).length > 0) query.filter = filter;
  if (flags['exclude-category']?.length) query.notFilter = {category: flags['exclude-category']};
  if (options.levels?.length) query.severity = options.levels;
  if (options.keywords) query.keywords = options.keywords;
  if (flags.query) query.advanced = flags.query;
  return query;
}

/**
 * Reads the `logs search` positional words as keywords, or as an LCQL query
 * when `lcql` is set. Unquoted words arrive as separate arguments.
 */
export function searchText(words: string[], lcql: boolean): {advanced?: string; keywords?: string} {
  const text = words.join(' ').trim();
  if (!text) return {};
  return lcql ? {advanced: text} : {keywords: text};
}

/** The message shown when a Logs API feature is used without SFCC_LOGS_API. */
export function logsApiDisabledMessage(): string {
  return t('error.logsApiDisabled', 'The Logs API is releasing in B2C Commerce 27.1. Set {{env}}=1 to use it.', {
    env: LOGS_API_FLAG_ENV,
  });
}

/**
 * Resolves the requested `--source` and checks it against the feature flag
 * and the Logs API-only flags.
 *
 * @returns the source to use: `api`, `auto`, or `webdav`
 */
export function resolveRequestedSource(
  requested: string | undefined,
  apiOnly: boolean,
  error: (message: string) => never,
): LogsSource {
  const enabled = isLogsApiEnabled();
  if (!enabled) {
    if ((requested && requested !== 'webdav') || apiOnly) error(logsApiDisabledMessage());
    return 'webdav';
  }
  const source = (requested ?? 'auto') as LogsSource;
  if (apiOnly && source === 'webdav') {
    error(
      t(
        'error.logsApiOnlyFlags',
        '--category, --exclude-category, --thread, --request-id, --session-id, --activity-id, --external-id, and --query need the Logs API; remove --source webdav.',
      ),
    );
  }
  // API-only filters cannot be applied to files, so do not fall back.
  return apiOnly ? 'api' : source;
}

/**
 * Recognizes a LogCenter UI link, which identifies a document in LogCenter's
 * own store and cannot be resolved through the Logs API.
 */
export function isLogCenterUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) && /\/logcenter\b|\/_doc\//i.test(value);
}

/**
 * Formats a Logs API entry with its correlation fields, for detail views.
 */
export function formatEntryDetails(entry: LogEntry): string {
  const fields: Array<[string, string | undefined]> = [
    ['Timestamp', entry.timestamp],
    ['Severity', entry.level],
    ['Category', entry.category],
    ['Thread', entry.thread],
    ['Request ID', entry.requestId],
    ['Session ID', entry.sessionId],
    ['Activity ID', entry.activityId],
    ['External ID', entry.externalId],
    ['Stack trace ID', entry.stackTraceId],
    ['Log entry ID', entry.logEntryId],
  ];
  const width = Math.max(...fields.map(([label]) => label.length));
  const lines = fields.filter(([, value]) => value).map(([label, value]) => `${label.padEnd(width)}  ${value}`);
  if (entry.fields && Object.keys(entry.fields).length > 0) {
    lines.push(`${'Fields'.padEnd(width)}  ${JSON.stringify(entry.fields)}`);
  }
  return `${lines.join('\n')}\n\n${entry.message}\n`;
}

/**
 * Base command for Logs API-only commands (`logs search`, `logs entry`,
 * `logs stack-trace`). Needs a short code, tenant ID, and an API client with
 * the `sfcc.logs` scope; no instance hostname is required.
 */
export abstract class LogsApiCommand<T extends typeof Command> extends OAuthCommand<T> {
  /** Hidden until the Logs API is enabled. */
  static hidden = hidden;

  /** Errors unless the Logs API is enabled, then builds the client context. */
  protected getLogsApiContext(): LogsApiContext {
    if (!isLogsApiEnabled()) this.error(logsApiDisabledMessage(), {code: ERROR_CODE.VALIDATION});

    const {shortCode, tenantId} = this.resolvedConfig.values;
    if (!shortCode) {
      this.error(
        t(
          'error.shortCodeRequired',
          'SCAPI short code required. Provide --short-code, set SFCC_SHORTCODE, or configure short-code in dw.json.',
        ) + this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    if (!tenantId) {
      this.error(
        t(
          'error.tenantIdRequired',
          'tenant-id is required. Provide via --tenant-id flag, SFCC_TENANT_ID env var, or tenant-id in dw.json.',
        ) + this.configDocsHint(),
        {code: ERROR_CODE.VALIDATION},
      );
    }
    this.requireOAuthCredentials();
    return {
      client: createLogsClient({shortCode, tenantId}, this.getOAuthStrategy()),
      tenantId,
      shortCode,
    };
  }
}

/** Time-range flags for Logs API commands. */
/** Continues a previous search from its `nextCursor`. */
export const logsCursorFlag = {
  cursor: Flags.string({
    description: t(
      'flags.logs.cursor.description',
      'Continue from the nextCursor of a previous run (same query) to get the next, older page. Replaces --from, --to, and --window',
    ),
    exclusive: ['from', 'to', 'window'],
  }),
};

export const logsWindowFlags = {
  from: Flags.string({
    description: t(
      'flags.logs.from.description',
      'Start of the range: relative ("2h" ago, "3d") or ISO 8601. The Logs API keeps 15 days. Default: 1 hour before --to',
    ),
  }),
  to: Flags.string({
    description: t('flags.logs.to.description', 'End of the range: relative ("1h" ago) or ISO 8601. Default: now'),
  }),
  window: Flags.string({
    description: t(
      'flags.logs.window.description',
      'Range duration ("30m", "2d"). With --from: forward from it; with --to: back from it; alone: the last <window>',
    ),
  }),
};
