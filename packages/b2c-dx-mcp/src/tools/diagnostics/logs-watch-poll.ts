/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {z} from 'zod';
import type {LogFile} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {McpTool} from '../../utils/index.js';
import type {Services} from '../../services.js';
import type {ServerContext} from '../../server-context.js';
import {createToolAdapter, jsonResult} from '../adapter.js';
import {messageLimitHint, toToolLogEntries, type ToolLogEntry} from './log-entry-output.js';
import {getLogWatchRegistry} from './log-watch-registry.js';

interface PollInput {
  max_entries?: number;
  timeout_ms?: number;
  watch_id: string;
}

interface PollOutput {
  buffered_remaining: number;
  dropped_entries: number;
  entries: ToolLogEntry[];
  errors: Array<{at: string; message: string}>;
  files_discovered: LogFile[];
  files_rotated: LogFile[];
  hint?: string;
  /** Set when long messages were shortened to fit the output budget. */
  message_limit?: number;
  stopped: boolean;
  truncated: boolean;
  watch_id: string;
}

const DEFAULT_TIMEOUT_MS = 5000;
/** Longer waits are shortened: the poll cannot be cancelled while it waits. */
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 20;

export function createLogsWatchPollTool(
  loadServices: () => Promise<Services> | Services,
  serverContext?: ServerContext,
): McpTool {
  return createToolAdapter<PollInput, PollOutput>(
    {
      name: 'logs_watch_poll',
      searchHint: 'read new lines output from log watch tail stream',
      effect: 'read',
      idempotent: true,
      openWorld: false,
      description:
        'Read new lines buffered by a B2C log watch; wait when empty. Repeat if truncated. Includes rotation and error events.',
      toolsets: ['CARTRIDGES', 'DIAGNOSTICS', 'SCAPI'],
      inputSchema: {
        watch_id: z.string(),
        timeout_ms: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Wait when empty, in milliseconds. Default: 5000, max 60000; 0 returns immediately.'),
        max_entries: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(`Maximum entries; the rest stay buffered. Default: ${DEFAULT_MAX_ENTRIES}.`),
      },
      async execute(args, context) {
        const {watch} = getLogWatchRegistry(context).getWatchOrThrow(args.watch_id);
        const batch = await watch.poll({
          timeoutMs: Math.min(args.timeout_ms ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
          maxEntries: args.max_entries ?? DEFAULT_MAX_ENTRIES,
        });
        // Polled entries leave the buffer, so keep them all and only shorten messages.
        const {entries, messageLimit} = toToolLogEntries(batch.entries, undefined, {
          keepAll: true,
          refs: context.serverContext?.logEntryRefs,
        });
        return {
          buffered_remaining: batch.bufferedRemaining,
          dropped_entries: batch.droppedEntries,
          entries,
          errors: batch.errors,
          files_discovered: batch.filesDiscovered,
          files_rotated: batch.filesRotated,
          stopped: batch.stopped,
          truncated: batch.truncated,
          watch_id: args.watch_id,
          ...(messageLimit === undefined
            ? {}
            : {message_limit: messageLimit, hint: messageLimitHint(messageLimit, 'max_entries')}),
        };
      },
      formatOutput: (output) => jsonResult(output),
    },
    loadServices,
    serverContext,
  );
}
