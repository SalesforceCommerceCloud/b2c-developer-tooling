/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import * as vscode from 'vscode';
import type {B2CExtensionConfig} from '../config-provider.js';
import {registerSafeCommand} from '../safety.js';
import {LogsExplorer} from './logs-explorer.js';
import {logsApiFeatureEnabled} from './logs-explorer-model.js';
import {LogTailManager} from './logs-tail.js';

/** Context key that shows Logs API commands. */
const LOGS_API_CONTEXT_KEY = 'b2c-dx.logsApiEnabled';

function useLogsApi(): boolean {
  return logsApiFeatureEnabled(vscode.workspace.getConfiguration('b2c-dx').get<boolean>('logs.useLogsApi', false));
}

export function registerLogs(context: vscode.ExtensionContext, configProvider: B2CExtensionConfig): void {
  const logManager = new LogTailManager(useLogsApi);
  const explorer = new LogsExplorer(configProvider, context.extensionUri);

  const updateContextKey = () => vscode.commands.executeCommand('setContext', LOGS_API_CONTEXT_KEY, useLogsApi());
  void updateContextKey();
  const settingListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('b2c-dx.logs.useLogsApi')) void updateContextKey();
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
      vscode.window.showInformationMessage(
        'B2C DX: The Logs Explorer uses the Logs API (closed beta). Enable the "B2C DX > Logs: Use Logs API" setting to try it.',
      );
      return;
    }
    explorer.show();
  });

  // Stop tailing when config changes (instance might be different)
  configProvider.onDidReset(async () => {
    explorer.refreshContext();
    if (logManager.isTailing) {
      await logManager.stopTail();
    }
  });

  context.subscriptions.push(logManager, explorer, settingListener, startTail, stopTail, openExplorer);
}
