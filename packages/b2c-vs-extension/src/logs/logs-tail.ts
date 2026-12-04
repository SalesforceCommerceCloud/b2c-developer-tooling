/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {
  createLogsApiContext,
  listLogFiles,
  LogsApiRequestError,
  prefixesToQueries,
  searchLogEntries,
  tailLogEntries,
  tailLogs,
  type LogsApiContext,
  type TailLogsResult,
  type LogEntry,
  discoverAndCreateNormalizer,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import * as vscode from 'vscode';
import {customLoggerOptions, STANDARD_PREFIX_OPTIONS, type LogPrefixOption} from './prefix-options.js';

/** How long the tail picker waits for the instance's log listing before giving up on custom logger options. */
const CUSTOM_LOGGER_DISCOVERY_TIMEOUT_MS = 10_000;

/**
 * Manages the log tailing lifecycle: Output Channel, status bar, and SDK integration.
 */
export class LogTailManager implements vscode.Disposable {
  private outputChannel: vscode.LogOutputChannel;
  private statusBar: vscode.StatusBarItem;
  private tailResult: Pick<TailLogsResult, 'done' | 'stop'> | undefined;
  private entryCount = 0;
  private lastErrorMessage: string | undefined;
  // Maps a discovered log file name to its prefix (e.g. "error", "customerror")
  // so each entry can be tagged with its source. onEntry only carries the file
  // name; the prefix arrives on the LogFile in onFileDiscovered.
  private fileToPrefix = new Map<string, string>();

  /** @param useLogsApi whether the Logs API may be used; checked on each start. */
  constructor(private readonly useLogsApi: () => boolean = () => false) {
    // `{log: true}` makes this a LogOutputChannel: the same single "B2C Logs"
    // channel, but VS Code renders per-level colors (error/warn/info/debug) and
    // adds a built-in level-filter dropdown. No extra channel is created.
    this.outputChannel = vscode.window.createOutputChannel('B2C Logs', {log: true});
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 48);
    this.statusBar.command = 'b2c-dx.logs.stopTail';
    this.updateStatusBar();
  }

  get isTailing(): boolean {
    return this.tailResult !== undefined;
  }

  async startTail(instance: B2CInstance): Promise<void> {
    if (this.tailResult) {
      vscode.window.showWarningMessage('B2C DX: Already tailing logs. Stop the current session first.');
      return;
    }

    const prefixes = await this.pickPrefixes(instance);
    if (!prefixes || prefixes.length === 0) return;

    // Try to create a path normalizer for clickable file links
    const workDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    let pathNormalizer: ((message: string) => string) | undefined;
    if (workDir) {
      try {
        pathNormalizer = await discoverAndCreateNormalizer(workDir);
      } catch {
        // Path normalizer is optional
      }
    }

    this.outputChannel.clear();
    this.outputChannel.show(true);
    this.outputChannel.info(`--- Tailing logs: ${prefixes.join(', ')} ---`);
    this.entryCount = 0;
    this.fileToPrefix.clear();

    const apiContext = await this.resolveApiContext(instance);
    if (apiContext) {
      await this.startApiTail(apiContext, prefixes, pathNormalizer);
      return;
    }

    try {
      this.tailResult = await tailLogs(instance, {
        prefixes,
        pathNormalizer,
        onEntry: (entry) => {
          this.entryCount++;
          this.writeEntry(entry);
          // A live entry means the instance is reachable again — clear the
          // dedup latch so the next distinct error is shown.
          this.lastErrorMessage = undefined;
          this.updateStatusBar();
        },
        onError: (error) => {
          // Tailing polls on an interval; an unreachable instance produces the
          // same error every tick. Collapse consecutive identical errors into a
          // single line so the channel doesn't fill with duplicates.
          if (error.message === this.lastErrorMessage) return;
          this.lastErrorMessage = error.message;
          this.outputChannel.error(error.message);
        },
        onFileDiscovered: (file) => {
          this.fileToPrefix.set(file.name, file.prefix);
          this.outputChannel.info(`Discovered: ${file.name}`);
        },
        onFileRotated: (file) => {
          this.outputChannel.info(`File rotated: ${file.name}`);
        },
      });
      this.updateStatusBar();
    } catch (err) {
      this.tailResult = undefined;
      this.updateStatusBar();
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Failed to start log tailing: ${message}`);
    }
  }

  /**
   * The Logs API context when the Logs API is enabled, the instance has an API
   * client, short code, and tenant ID, and a one-entry search succeeds. Tail
   * errors arrive only after the tail starts, so the probe decides up front.
   */
  private async resolveApiContext(instance: B2CInstance): Promise<LogsApiContext | undefined> {
    if (!this.useLogsApi()) return undefined;
    const context = createLogsApiContext(instance);
    if (!context) return undefined;
    const now = Date.now();
    try {
      await searchLogEntries(context, {}, {from: now - 60_000, to: now, limit: 1});
      return context;
    } catch (error) {
      // Unavailable (auth, scope, not provisioned) falls back quietly; anything
      // else is shown, and log files are still tailed.
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof LogsApiRequestError && error.isUnavailable) {
        this.outputChannel.warn(`Logs API unavailable (${message}); tailing log files instead.`);
      } else {
        this.outputChannel.error(`Logs API check failed (${message}); tailing log files instead.`);
      }
      return undefined;
    }
  }

  /** Tails through the Logs API, translating the picked file prefixes to queries. */
  private async startApiTail(
    context: LogsApiContext,
    prefixes: string[],
    pathNormalizer: ((message: string) => string) | undefined,
  ): Promise<void> {
    const mapping = prefixesToQueries(prefixes);
    if (mapping.unmapped.length > 0) {
      this.outputChannel.warn(
        `The Logs API has no log files, so these prefixes were skipped: ${mapping.unmapped.join(', ')}. ` +
          'Use the Logs Explorer to filter by category.',
      );
    }
    const queries = mapping.queries;
    if (queries.length === 0) {
      vscode.window.showErrorMessage('B2C DX: None of the selected prefixes select Logs API entries.');
      return;
    }
    this.outputChannel.info('Reading from the Logs API.');
    try {
      const result = await tailLogEntries(context, queries, {
        pathNormalizer,
        onEntry: (entry) => {
          this.entryCount++;
          this.writeEntry(entry);
          this.lastErrorMessage = undefined;
          this.updateStatusBar();
        },
        onError: (error) => {
          if (error.message === this.lastErrorMessage) return;
          this.lastErrorMessage = error.message;
          this.outputChannel.error(error.message);
        },
      });
      this.tailResult = result;
      // The tail stops by itself on permission errors; stopTail clears tailResult first.
      result.done
        .then(() => {
          if (this.tailResult !== result) return;
          this.outputChannel.info(`--- Logs API tail stopped (${this.entryCount} entries) ---`);
          this.tailResult = undefined;
          this.entryCount = 0;
          this.updateStatusBar();
        })
        .catch(() => {});
      this.updateStatusBar();
    } catch (err) {
      this.tailResult = undefined;
      this.updateStatusBar();
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Failed to start log tailing: ${message}`);
    }
  }

  async stopTail(): Promise<void> {
    if (!this.tailResult) {
      vscode.window.showInformationMessage('B2C DX: Not currently tailing logs.');
      return;
    }
    const tail = this.tailResult;
    this.tailResult = undefined;
    try {
      await tail.stop();
    } catch {
      // Best effort
    }
    this.outputChannel.info(`--- Stopped tailing (${this.entryCount} entries) ---`);
    this.entryCount = 0;
    this.fileToPrefix.clear();
    this.updateStatusBar();
  }

  /**
   * Writes a parsed log entry to the channel, routing by level so VS Code
   * colors it, tagging it with its source prefix, and indenting continuation
   * lines (stack traces) so each multi-line entry reads as one block.
   *
   * The server's GMT timestamp leads each entry — it is the authoritative time
   * the event occurred on the instance. (VS Code's LogOutputChannel also adds
   * its own local timestamp, but that only reflects when the line was polled,
   * so the server time is shown explicitly as the source of truth.)
   *
   * The source prefix is shown only when it adds information beyond the level
   * VS Code prints (e.g. `[customerror]` for an ERROR entry, but nothing for an
   * `error` file).
   */
  /**
   * Shows the prefix picker right away with the standard prefixes, then adds the
   * instance's custom logger categories once its Logs directory has been listed.
   * If the listing fails or is slow, the picker keeps the standard options
   * (which include "custom-" for all custom logger files).
   */
  private async pickPrefixes(instance: B2CInstance): Promise<string[] | undefined> {
    const quickPick = vscode.window.createQuickPick<LogPrefixOption & vscode.QuickPickItem>();
    quickPick.title = 'Select log prefixes to tail';
    quickPick.placeholder = 'Select one or more log file prefixes';
    quickPick.canSelectMany = true;
    quickPick.matchOnDescription = true;
    const standard = STANDARD_PREFIX_OPTIONS.map((option) => ({...option}));
    quickPick.items = standard;
    quickPick.selectedItems = standard.filter((option) => option.picked);
    quickPick.busy = true;

    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const discovery = Promise.race([
      listLogFiles(instance),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), CUSTOM_LOGGER_DISCOVERY_TIMEOUT_MS);
      }),
    ]);
    discovery
      .then((files) => {
        const custom = customLoggerOptions(files);
        if (done || custom.length === 0) return;
        const selected = quickPick.selectedItems;
        quickPick.items = [
          ...standard,
          {label: 'Custom loggers on this instance', kind: vscode.QuickPickItemKind.Separator},
          ...custom,
        ];
        quickPick.selectedItems = selected;
      })
      .catch(() => {
        // Optional: tailLogs reports connection/auth problems once tailing starts.
      })
      .finally(() => {
        clearTimeout(timer);
        if (!done) quickPick.busy = false;
      });

    const result = await new Promise<string[] | undefined>((resolve) => {
      quickPick.onDidAccept(() => resolve(quickPick.selectedItems.map((item) => item.label)));
      quickPick.onDidHide(() => resolve(undefined));
      quickPick.show();
    });
    done = true;
    quickPick.dispose();
    return result;
  }

  private writeEntry(entry: LogEntry): void {
    const prefix = this.fileToPrefix.get(entry.file) ?? entry.file;
    // Skip the tag when it would just duplicate VS Code's level (e.g. an "error"
    // file emitting an ERROR entry → VS Code already shows "[error]").
    const showTag = prefix.toLowerCase() !== (entry.level ?? '').toLowerCase();
    const tag = showTag ? `[${prefix}] ` : '';
    // Server event time (GMT) — the accurate time the event occurred. Leads the
    // entry so it is unambiguously the source of truth over VS Code's poll time.
    const serverTs = entry.timestamp ? `${entry.timestamp} ` : '';
    // Path normalization is applied in the SDK before onEntry, so entry.message
    // already carries local cartridge paths — keep it intact for clickable links.
    const body = entry.message.split('\n').join('\n    ');
    const line = `${serverTs}${tag}${body}`;

    switch (entry.level) {
      case 'ERROR':
      case 'FATAL':
        this.outputChannel.error(line);
        break;
      case 'WARN':
        this.outputChannel.warn(line);
        break;
      case 'DEBUG':
      case 'TRACE':
        this.outputChannel.debug(line);
        break;
      default:
        // INFO and unparsed entries (no recognized level)
        this.outputChannel.info(line);
        break;
    }
  }

  private updateStatusBar(): void {
    if (this.tailResult) {
      this.statusBar.text = `$(pulse) Tailing Logs (${this.entryCount})`;
      this.statusBar.tooltip = 'Click to stop tailing B2C logs';
      this.statusBar.show();
    } else {
      this.statusBar.hide();
    }
  }

  dispose(): void {
    if (this.tailResult) {
      this.tailResult.stop().catch(() => {});
      this.tailResult = undefined;
    }
    this.statusBar.dispose();
    this.outputChannel.dispose();
  }
}
