/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Logs Explorer: searches the Logs API from a webview panel.
import {randomBytes} from 'node:crypto';
import {createInstanceManager, type InstanceInfo} from '@salesforce/b2c-tooling-sdk/config';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk/instance';
import {
  createLogsApiContext,
  getStackTraceLogEntriesRange,
  resolveLogsWindow,
  searchLogEntriesRange,
  type LogsApiContext,
  type SearchLogEntriesRangeResult,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import * as vscode from 'vscode';
import type {B2CExtensionConfig} from '../config-provider.js';
import {createWorkspaceInstanceSelection} from '../instance-selection.js';
import type {ExplorerMetricsSource} from './explorer-metrics.js';
import {buildEntryFigures, buildMetricLanes, entryMetricsPlan, threadDimension} from './explorer-metrics-model.js';
import type {LogSearchLibrary} from './log-search-library.js';
import {ENTRY_SCHEME, type LogSources} from './log-source-links.js';
import {explorerSourceRefs, sourceSearchQuery} from './log-sources.js';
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
import type {
  ExplorerInstanceOption,
  ExplorerMetricCategory,
  FromHostMessage,
  LogSearchQuery,
  ToHostMessage,
} from '../webview-ui/logs-explorer/protocol.js';
import {describeQuery, queryFromForm} from '../webview-ui/logs-explorer/saved-searches.js';

/** An instance picked in the Explorer, other than the workspace's active one. */
interface PickedInstance {
  info: InstanceInfo;
  instance: B2CInstance;
  label: string;
}

/** Metrics shown around a selected entry: this long before and after it. */
const ENTRY_WINDOW_MS = 30 * 60_000;

/** Whether the Explorer shows Metrics API charts (`b2c-dx.logs.explorerMetrics`). */
export function explorerMetricsEnabled(): boolean {
  return vscode.workspace.getConfiguration('b2c-dx').get<boolean>('logs.explorerMetrics', true);
}

const NO_API_MESSAGE =
  'The Logs API needs a short code, tenant ID, and an API client (client ID and secret) with the sfcc.logs scope. Browser sign-in is not supported.';

export class LogsExplorer implements vscode.Disposable {
  private readonly entries = new Map<string, string>();
  private readonly entryProvider: vscode.Disposable;
  private readonly libraryListener: vscode.Disposable;
  private panel: vscode.WebviewPanel | undefined;
  /** Instance picked in the Explorer; undefined reads from the active instance. */
  private picked: PickedInstance | undefined;
  /** A search to run once the webview is ready. */
  private pendingQuery: LogSearchQuery | undefined;
  private ready = false;
  private requestSeq = 0;
  /** Reads the next page of the current results, while there is one. */
  private nextPage: (() => Promise<void>) | undefined;
  private loadingMore = false;
  /** Guards against an older metrics, events, or entry response replacing a newer one. */
  private metricsSeq = 0;
  private eventsSeq = 0;
  private entrySeq = 0;
  /** Counts configuration reloads, so the webview drops charts for the old configuration. */
  private generation = 0;

  constructor(
    private readonly configProvider: B2CExtensionConfig,
    private readonly extensionUri: vscode.Uri,
    private readonly library: LogSearchLibrary,
    private readonly sources: LogSources,
    private readonly metricsSource: ExplorerMetricsSource,
  ) {
    this.entryProvider = vscode.workspace.registerTextDocumentContentProvider(ENTRY_SCHEME, {
      provideTextDocumentContent: (uri) => this.entries.get(uri.toString()) ?? '',
    });
    this.libraryListener = library.onDidChange(() => this.postLibrary());
  }

  /**
   * Opens the panel, or reveals it when already open. With a query, replaces
   * the search with it and runs it.
   */
  show(query?: LogSearchQuery): void {
    if (this.panel) {
      this.panel.reveal();
      if (query) {
        if (this.ready) this.post({type: 'apply', query});
        else this.pendingQuery = query;
      }
      return;
    }
    this.pendingQuery = query;
    this.ready = false;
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
      this.ready = false;
      this.requestSeq++;
      this.metricsSeq++;
      this.eventsSeq++;
      this.entrySeq++;
      this.nextPage = undefined;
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

  /**
   * Opens the Explorer with a search for errors that cite a file, or a line of
   * it. Errors only, so per-request debug lines that name the script do not
   * crowd out failures; widen the severities in the Explorer to see them.
   */
  searchSource(remotePath: string, line?: number): void {
    this.show({search: sourceSearchQuery(remotePath, line), lcql: true, levels: ['ERROR', 'FATAL'], filters: []});
  }

  /** Opens the Explorer and runs a saved search. */
  runSaved(id: string): void {
    const saved = this.library.get(id);
    if (!saved) return;
    const {id: _id, name: _name, scope: _scope, ...query} = saved;
    this.show(query);
  }

  /** Re-sends the context after a setting change. */
  refreshContext(): void {
    void this.postContext();
  }

  /** After the configuration is reloaded: the webview asks again for metrics and job runs. */
  configurationChanged(): void {
    this.generation++;
    void this.postContext();
  }

  dispose(): void {
    this.panel?.dispose();
    this.entryProvider.dispose();
    this.libraryListener.dispose();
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
        this.ready = true;
        await this.postContext();
        this.postLibrary();
        if (this.pendingQuery) {
          this.post({type: 'apply', query: this.pendingQuery});
          this.pendingQuery = undefined;
        }
        break;
      case 'search':
        void this.library.addRecent(queryFromForm(message.form));
        await this.search(message.form);
        break;
      case 'saveSearch':
        await this.saveSearch(message.form);
        break;
      case 'deleteSearch':
        await this.deleteSearch(message.id);
        break;
      case 'selectInstance':
        await this.selectInstance(message.key);
        break;
      case 'openSource':
        await this.sources.open(message, {viewColumn: vscode.ViewColumn.Beside});
        break;
      case 'peekFrames':
        if (!(await this.sources.peek(message.row.message))) {
          void vscode.window.showInformationMessage('B2C DX: None of the stack frames are files in this workspace.');
        }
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
      case 'metrics':
        await this.postMetrics(message.category, message.from, message.to);
        break;
      case 'retryMetrics':
        this.metricsSource.reset();
        break;
      case 'events':
        await this.postEvents(message.from, message.to, Boolean(message.systemJobs));
        break;
      case 'entryMetrics':
        await this.postEntryMetrics(message.key, message.thread, message.timestampMs);
        break;
    }
  }

  /** The instance the Explorer reads from: the one picked in it, or the active one. */
  private instance(): B2CInstance | undefined {
    return this.picked?.instance ?? this.configProvider.getInstance() ?? undefined;
  }

  private async postMetrics(category: ExplorerMetricCategory, from: number, to: number): Promise<void> {
    const seq = ++this.metricsSeq;
    if (!explorerMetricsEnabled()) {
      this.post({type: 'metricsStatus', status: {state: 'disabled'}});
      return;
    }
    const instance = this.instance();
    const known = this.metricsSource.knownStatus(instance, category);
    if (!known) this.post({type: 'metricsStatus', status: {state: 'available'}, loading: true});
    const result = await this.metricsSource.metrics(instance, category, from, to);
    if (seq !== this.metricsSeq || instance !== this.instance()) return;
    if (result.status.state !== 'available' || !('response' in result)) {
      this.post({type: 'metricsStatus', status: result.status});
      return;
    }
    this.post({type: 'metricsStatus', status: result.status});
    this.post({
      type: 'metrics',
      metrics: buildMetricLanes(result.response, {category, from, to, tenantId: result.tenantId}),
    });
  }

  private async postEvents(from: number, to: number, systemJobs: boolean): Promise<void> {
    const seq = ++this.eventsSeq;
    const instance = this.instance();
    if (!instance) {
      this.post({
        type: 'events',
        events: {events: [], from, to, notes: ['No instance is configured.'], truncated: false},
      });
      return;
    }
    const events = await this.metricsSource.events(instance, from, to, {systemJobs});
    if (seq !== this.eventsSeq || instance !== this.instance()) return;
    this.post({type: 'events', events});
  }

  /**
   * Metrics for the part of the platform an entry's thread belongs to, around its
   * time. The webview adds the job run behind a job thread's entry itself.
   */
  private async postEntryMetrics(key: string, thread: string | undefined, at: number): Promise<void> {
    const seq = ++this.entrySeq;
    const instance = this.instance();
    const plan = entryMetricsPlan(threadDimension(thread));
    const from = at - ENTRY_WINDOW_MS;
    const to = Math.min(Date.now(), at + ENTRY_WINDOW_MS);
    const result = explorerMetricsEnabled()
      ? await this.metricsSource.metrics(instance, plan.category, from, to)
      : undefined;
    if (seq !== this.entrySeq || instance !== this.instance()) return;
    const figures =
      result && 'response' in result
        ? buildEntryFigures(result.response, plan, {at, from, to, tenantId: result.tenantId})
        : [];
    if (figures.length === 0) {
      this.post({type: 'entryMetrics', key});
      return;
    }
    this.post({type: 'entryMetrics', key, context: {key, at, from, to, dimension: plan.dimension, figures}});
  }

  private instanceLabel(): string | undefined {
    if (this.picked) return this.picked.label;
    return labelFor(this.configProvider.getConfig()?.values);
  }

  private context(): LogsApiContext | undefined {
    const instance = this.picked?.instance ?? this.configProvider.getInstance();
    return instance ? createLogsApiContext(instance) : undefined;
  }

  /** Configured instances, for the Explorer's instance menu. */
  private async listInstances(): Promise<InstanceInfo[]> {
    try {
      const all = await createInstanceManager().listAllInstances(this.configProvider.getInstanceCatalogOptions());
      return all.filter((i) => i.name);
    } catch {
      return [];
    }
  }

  private async postContext(): Promise<void> {
    if (!this.panel) return;
    const instances = await this.listInstances();
    const options: ExplorerInstanceOption[] = [
      {key: '', label: 'Workspace instance', description: labelFor(this.configProvider.getConfig()?.values)},
      ...instances.map((i) => ({key: instanceKey(i), label: i.name, description: i.hostname})),
    ];
    this.post({
      type: 'context',
      instance: this.instanceLabel(),
      instanceKey: this.picked ? instanceKey(this.picked.info) : '',
      instances: options,
      lcql: lcqlSuggestions(),
      generation: this.generation,
      metrics: explorerMetricsEnabled(),
    });
  }

  private postLibrary(): void {
    this.post({type: 'library', saved: this.library.list(), recent: this.library.recent()});
  }

  /** Reads from another configured instance, or the active one for an empty key. */
  private async selectInstance(key: string): Promise<void> {
    if (!key) {
      this.picked = undefined;
      await this.postContext();
      return;
    }
    const info = (await this.listInstances()).find((i) => instanceKey(i) === key);
    const selection = info && createWorkspaceInstanceSelection(info);
    if (!info || !selection) {
      this.post({type: 'error', message: 'That instance is no longer configured.'});
      await this.postContext();
      return;
    }
    try {
      const config = await this.configProvider.resolveInstance(selection);
      if (!config.hasB2CInstanceConfig()) throw new Error(`Instance "${info.name}" has no hostname.`);
      const instance = config.createB2CInstance(await this.configProvider.getUserAuthOptions());
      this.picked = {info, instance, label: labelFor(config.values) ?? info.name};
    } catch (error) {
      this.post({type: 'error', message: error instanceof Error ? error.message : String(error)});
    }
    await this.postContext();
  }

  private async saveSearch(form: ExplorerSearchForm): Promise<void> {
    let query = queryFromForm(form);
    if (form.from && form.to) {
      const time = await vscode.window.showQuickPick(
        [
          {label: `Last ${form.window || '1h'}`, description: 'Runs over a new period each time', keep: false},
          {label: 'This exact time range', description: `${form.from} – ${form.to}`, keep: true},
        ],
        {title: 'Save Log Search', placeHolder: 'Time range to save'},
      );
      if (!time) return;
      query = queryFromForm(form, {keepTime: time.keep});
    }
    const existing = this.library.findMatching(query);
    const name = await vscode.window.showInputBox({
      title: 'Save Log Search',
      prompt: describeQuery(query),
      value: existing?.name ?? '',
      placeHolder: 'Name, such as "Checkout errors"',
      validateInput: (value) => (value.trim() ? undefined : 'Enter a name.'),
    });
    if (!name) return;
    const scope = await vscode.window.showQuickPick(
      [
        {label: 'This workspace', description: 'Kept by VS Code for this workspace', scope: 'workspace' as const},
        {
          label: 'Shared',
          description: 'Written to the workspace settings (b2c-dx.logs.savedSearches) to commit and share',
          scope: 'shared' as const,
        },
      ],
      {title: 'Save Log Search', placeHolder: 'Where to save it'},
    );
    if (!scope) return;
    await this.library.save(name, query, scope.scope);
    vscode.window.setStatusBarMessage(`Saved log search "${name.trim()}"`, 3000);
  }

  private async deleteSearch(id: string): Promise<void> {
    const saved = this.library.get(id);
    if (!saved) return;
    const answer = await vscode.window.showWarningMessage(
      `Delete the saved log search "${saved.name}"?`,
      {modal: true, detail: saved.scope === 'shared' ? 'It is removed from .vscode/settings.json.' : undefined},
      'Delete',
    );
    if (answer === 'Delete') await this.library.delete(id);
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

    const resolver = this.sources.resolver();
    const root = this.configProvider.getWorkingDirectory() || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const toResults = (result: SearchLogEntriesRangeResult) => {
      total += result.total;
      cappedWindows += result.cappedWindows.length;
      approximate ||= result.totalIsApproximate;
      this.nextPage = result.nextCursor ? () => more(result.nextCursor!) : undefined;
      return {
        rows: result.entries.map((entry) => {
          const row = toExplorerRow(entry);
          const sources = explorerSourceRefs(row.message, resolver, root);
          return sources.length > 0 ? {...row, sources} : row;
        }),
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
        const result = await fetch(ctx, {cursor}, pageSize);
        if (seq !== this.requestSeq) return;
        this.post({type: 'more', results: toResults(result)});
      } catch (error) {
        if (seq !== this.requestSeq) return;
        this.post({type: 'moreError', message: error instanceof Error ? error.message : String(error)});
      }
    };

    try {
      range = resolveLogsWindow(explorerWindow(form));
      const result = await fetch(ctx, range, pageSize);
      // A newer search replaced this one.
      if (seq !== this.requestSeq) return;
      this.post({type: 'results', results: toResults(result)});
    } catch (error) {
      if (seq !== this.requestSeq) return;
      this.post({type: 'error', message: error instanceof Error ? error.message : String(error)});
    }
  }

  private post(message: FromHostMessage): void {
    void this.panel?.webview.postMessage(message);
  }
}

/** `tenant (short code)` for the Logs API, or the hostname. */
function labelFor(values: {hostname?: string; shortCode?: string; tenantId?: string} | undefined): string | undefined {
  if (!values) return undefined;
  return values.shortCode && values.tenantId ? `${values.tenantId} (${values.shortCode})` : values.hostname;
}

/** Identifies a configured instance across listings. */
function instanceKey(info: InstanceInfo): string {
  return [info.source, info.location ?? '', info.name].join('\u0000');
}
