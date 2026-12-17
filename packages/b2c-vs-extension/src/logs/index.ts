/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as vscode from 'vscode';
import type {CartridgeService} from '../cartridges/cartridge-service.js';
import type {B2CExtensionConfig} from '../config-provider.js';
import {registerSafeCommand} from '../safety.js';
import {LogSearchLibrary} from './log-search-library.js';
import {LogSources, registerLogSourceLinks} from './log-source-links.js';
import {ExplorerMetricsSource} from './explorer-metrics.js';
import {LogsExplorer} from './logs-explorer.js';
import {logsApiFeatureEnabled} from './logs-explorer-model.js';
import {LogTailManager} from './logs-tail.js';
import {describeQuery} from '../webview-ui/logs-explorer/saved-searches.js';

/** Context key that shows Logs API commands. */
const LOGS_API_CONTEXT_KEY = 'b2c-dx.logsApiEnabled';

function useLogsApi(): boolean {
  return logsApiFeatureEnabled(vscode.workspace.getConfiguration('b2c-dx').get<boolean>('logs.useLogsApi', false));
}

const LOGS_API_HINT =
  'B2C DX: The Logs Explorer uses the Logs API (releasing in B2C Commerce 27.1). Enable the "B2C DX > Logs: Use Logs API" setting to try it.';

export function registerLogs(
  context: vscode.ExtensionContext,
  configProvider: B2CExtensionConfig,
  cartridges: CartridgeService,
): void {
  const logManager = new LogTailManager(useLogsApi);
  const sources = new LogSources(cartridges);
  const library = new LogSearchLibrary(context.workspaceState);
  const metrics = new ExplorerMetricsSource();
  const explorer = new LogsExplorer(configProvider, context.extensionUri, library, sources, metrics);

  registerLogSourceLinks(context, sources, async (remotePath, line) => {
    if (!useLogsApi()) {
      vscode.window.showInformationMessage(LOGS_API_HINT);
      return;
    }
    explorer.searchSource(remotePath, line);
  });

  const updateContextKey = () => vscode.commands.executeCommand('setContext', LOGS_API_CONTEXT_KEY, useLogsApi());
  void updateContextKey();
  const settingListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('b2c-dx.logs.useLogsApi')) void updateContextKey();
    if (event.affectsConfiguration('b2c-dx.logs.explorerMetrics')) explorer.refreshContext();
  });

  const startTail = registerSafeCommand('b2c-dx.logs.startTail', async () => {
    const instance = configProvider.getInstance();
    if (!instance) {
      vscode.window.showErrorMessage('B2C DX: No B2C Commerce instance configured. Configure dw.json first.');
      return;
    }
    await logManager.startTail(instance);
  });

  const stopTail = registerSafeCommand('b2c-dx.logs.stopTail', async () => {
    await logManager.stopTail();
  });

  const openExplorer = registerSafeCommand('b2c-dx.logs.openExplorer', async () => {
    if (!useLogsApi()) {
      vscode.window.showInformationMessage(LOGS_API_HINT);
      return;
    }
    explorer.show();
  });

  const runSavedSearch = registerSafeCommand('b2c-dx.logs.runSavedSearch', async () => {
    if (!useLogsApi()) {
      vscode.window.showInformationMessage(LOGS_API_HINT);
      return;
    }
    const saved = library.list();
    if (saved.length === 0) {
      vscode.window.showInformationMessage('B2C DX: No saved log searches. Save one from the Logs Explorer.');
      return;
    }
    const pick = await vscode.window.showQuickPick(
      saved.map((s) => ({
        label: s.name,
        description: s.scope === 'shared' ? 'Shared' : undefined,
        detail: describeQuery(s),
        id: s.id,
      })),
      {title: 'Run Saved Log Search', matchOnDetail: true},
    );
    if (pick) explorer.runSaved(pick.id);
  });

  // Stop tailing when config changes (instance might be different)
  configProvider.onDidReset(async () => {
    metrics.reset();
    explorer.configurationChanged();
    if (logManager.isTailing) {
      await logManager.stopTail();
    }
  });

  context.subscriptions.push(
    logManager,
    explorer,
    library,
    settingListener,
    startTail,
    stopTail,
    openExplorer,
    runSavedSearch,
  );
}
