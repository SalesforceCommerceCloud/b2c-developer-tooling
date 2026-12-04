/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Logs Explorer: searches the Logs API from a webview panel.
import {randomBytes} from 'node:crypto';
import {
  createLogsApiContext,
  discoverAndCreateNormalizer,
  getStackTraceLogEntriesRange,
  resolveLogsWindow,
  searchLogEntriesRange,
  type LogsApiContext,
  type SearchLogEntriesRangeResult,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import * as vscode from 'vscode';
import type {B2CExtensionConfig} from '../config-provider.js';
import {
  buildExplorerQuery,
  explorerCount,
  explorerWindow,
  formatExplorerRow,
  lcqlSuggestions,
  toExplorerRow,
  type ExplorerSearchForm,
} from './logs-explorer-model.js';
import {renderLogsExplorerHtml} from './logs-explorer-html.js';
import type {FromHostMessage, ToHostMessage} from '../webview-ui/logs-explorer/protocol.js';

/** Read-only documents for "Open in editor", so closing one never asks to save. */
const ENTRY_SCHEME = 'b2c-log-entry';

const NO_API_MESSAGE =
  'The Logs API needs a short code, tenant ID, and an API client (client ID and secret) with the sfcc.logs scope. Browser sign-in is not supported.';

export class LogsExplorer implements vscode.Disposable {
  private readonly entries = new Map<string, string>();
  private readonly entryProvider: vscode.Disposable;
  private panel: vscode.WebviewPanel | undefined;
  private pathNormalizer: ((message: string) => string) | undefined;
  private normalizerLoaded = false;
  private requestSeq = 0;
  /** Reads the next page of the current results, while there is one. */
  private nextPage: (() => Promise<void>) | undefined;
  private loadingMore = false;

  constructor(
    private readonly configProvider: B2CExtensionConfig,
    private readonly extensionUri: vscode.Uri,
  ) {
    this.entryProvider = vscode.workspace.registerTextDocumentContentProvider(ENTRY_SCHEME, {
      provideTextDocumentContent: (uri) => this.entries.get(uri.toString()) ?? '',
    });
  }

  /** Opens the panel, or reveals it when already open. */
  show(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'b2c-dx.logsExplorer',
      'B2C DX · Logs Explorer',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.webviewUiUri, this.stylesUri],
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      this.panel = undefined;
    });
    panel.webview.onDidReceiveMessage((message: ToHostMessage) => this.handle(message));
    const webview = panel.webview;
    panel.webview.html = renderLogsExplorerHtml({
      nonce: randomBytes(16).toString('hex'),
      cspSource: webview.cspSource,
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(this.webviewUiUri, 'logs-explorer.js')).toString(),
      styleUris: [
        webview.asWebviewUri(vscode.Uri.joinPath(this.stylesUri, 'cip-styles.css')).toString(),
        webview.asWebviewUri(vscode.Uri.joinPath(this.webviewUiUri, 'logs-explorer.css')).toString(),
      ],
    });
  }

  /** Re-sends the instance label after a configuration change. */
  refreshContext(): void {
    this.post({type: 'context', instance: this.instanceLabel(), lcql: lcqlSuggestions()});
  }

  dispose(): void {
    this.panel?.dispose();
    this.entryProvider.dispose();
  }

  /** The bundled webview scripts (esbuild output). */
  private get webviewUiUri(): vscode.Uri {
    return vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview-ui');
  }

  /** The shared webview stylesheet. */
  private get stylesUri(): vscode.Uri {
    return vscode.Uri.joinPath(this.extensionUri, 'dist', 'cip-analytics');
  }

  private async handle(message: ToHostMessage): Promise<void> {
    switch (message?.type) {
      case 'ready':
        this.refreshContext();
        break;
      case 'search':
        await this.search(message.form);
        break;
      case 'stackTrace':
        await this.stackTrace(message.stackTraceId, message.form);
        break;
      case 'loadMore':
        await this.loadMore();
        break;
      case 'openEntry': {
        const time = message.row.timestamp.replace(/[^0-9]/g, '').slice(0, 17);
        const uri = vscode.Uri.from({scheme: ENTRY_SCHEME, path: `${time}-${message.row.level || 'log'}.log`});
        this.entries.set(uri.toString(), formatExplorerRow(message.row));
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.languages.setTextDocumentLanguage(doc, 'log');
        await vscode.window.showTextDocument(doc, {preview: true, viewColumn: vscode.ViewColumn.Beside});
        break;
      }
      case 'copy':
        await vscode.env.clipboard.writeText(message.text);
        void vscode.window.setStatusBarMessage('Copied to clipboard', 2000);
        break;
    }
  }

  private instanceLabel(): string | undefined {
    const config = this.configProvider.getConfig();
    const values = config?.values;
    if (!values) return undefined;
    return values.shortCode && values.tenantId ? `${values.tenantId} (${values.shortCode})` : values.hostname;
  }

  private context(): LogsApiContext | undefined {
    const instance = this.configProvider.getInstance();
    return instance ? createLogsApiContext(instance) : undefined;
  }

  private async normalizer(): Promise<((message: string) => string) | undefined> {
    if (this.normalizerLoaded) return this.pathNormalizer;
    this.normalizerLoaded = true;
    const workDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (workDir) {
      try {
        this.pathNormalizer = await discoverAndCreateNormalizer(workDir);
      } catch {
        // Optional: messages keep server paths.
      }
    }
    return this.pathNormalizer;
  }

  private async search(form: ExplorerSearchForm): Promise<void> {
    const query = buildExplorerQuery(form);
    await this.run(form, undefined, (ctx, range, maxEntries) =>
      searchLogEntriesRange(ctx, query, {...range, maxEntries}),
    );
  }

  private async stackTrace(stackTraceId: string, form: ExplorerSearchForm): Promise<void> {
    await this.run(form, stackTraceId, (ctx, range, maxEntries) =>
      getStackTraceLogEntriesRange(ctx, stackTraceId, {...range, maxEntries}),
    );
  }

  private async loadMore(): Promise<void> {
    if (!this.nextPage || this.loadingMore) return;
    this.loadingMore = true;
    try {
      await this.nextPage();
    } finally {
      this.loadingMore = false;
    }
  }

  private async run(
    form: ExplorerSearchForm,
    stackTraceId: string | undefined,
    fetch: (
      ctx: LogsApiContext,
      range: {cursor: string} | {from: Date; to: Date},
      maxEntries: number,
    ) => Promise<SearchLogEntriesRangeResult>,
  ): Promise<void> {
    const ctx = this.context();
    if (!ctx) {
      this.post({type: 'error', message: NO_API_MESSAGE});
      return;
    }
    const seq = ++this.requestSeq;
    this.nextPage = undefined;
    this.post({type: 'loading'});
    const pageSize = explorerCount(form);
    let range: {from: Date; to: Date};
    // Cumulative over the pages loaded, so the status line reads like one result.
    let total = 0;
    let cappedWindows = 0;
    let approximate = false;

    const toResults = (result: SearchLogEntriesRangeResult, normalizer?: (message: string) => string) => {
      total += result.total;
      cappedWindows += result.cappedWindows.length;
      approximate ||= result.totalIsApproximate;
      this.nextPage = result.nextCursor ? () => more(result.nextCursor!) : undefined;
      return {
        rows: result.entries.map((entry) => toExplorerRow(entry, normalizer)),
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        total,
        totalIsApproximate: approximate,
        truncated: result.truncated,
        hasMore: Boolean(result.nextCursor),
        cappedWindows,
        stackTraceId,
      };
    };

    const more = async (cursor: string) => {
      this.post({type: 'loadingMore'});
      try {
        const [result, normalizer] = await Promise.all([fetch(ctx, {cursor}, pageSize), this.normalizer()]);
        if (seq !== this.requestSeq) return;
        this.post({type: 'more', results: toResults(result, normalizer)});
      } catch (error) {
        if (seq !== this.requestSeq) return;
        this.post({type: 'moreError', message: error instanceof Error ? error.message : String(error)});
      }
    };

    try {
      range = resolveLogsWindow(explorerWindow(form));
      const [result, normalizer] = await Promise.all([fetch(ctx, range, pageSize), this.normalizer()]);
      // A newer search replaced this one.
      if (seq !== this.requestSeq) return;
      this.post({type: 'results', results: toResults(result, normalizer)});
    } catch (error) {
      if (seq !== this.requestSeq) return;
      this.post({type: 'error', message: error instanceof Error ? error.message : String(error)});
    }
  }

  private post(message: FromHostMessage): void {
    void this.panel?.webview.postMessage(message);
  }
}
