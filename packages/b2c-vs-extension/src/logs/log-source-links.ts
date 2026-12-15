/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Editor integration for cartridge paths in logs: links in the B2C Logs output
// channel and opened log entries, opening a frame at its line, peeking all the
// frames of an entry, and searching logs for the current file and line.
import {findLogSourceRefs, localFileToLogPath} from '@salesforce/b2c-tooling-sdk/operations/logs';
import * as vscode from 'vscode';
import type {CartridgeService} from '../cartridges/cartridge-service.js';
import {resolvedFrames, SourceResolver, splitRemotePath} from './log-sources.js';

/** Read-only documents for opened Logs Explorer entries. */
export const ENTRY_SCHEME = 'b2c-log-entry';

/** A file reference to open: the path as the log wrote it, and the line. */
interface OpenSourceArgs {
  column?: number;
  line?: number;
  remotePath: string;
}

export class LogSources {
  constructor(private readonly cartridges: CartridgeService) {}

  /** A resolver over the current workspace cartridges. */
  resolver(): SourceResolver {
    return new SourceResolver(this.cartridges.getCartridges());
  }

  /** The cartridge path logs use for a local file. */
  logPath(file: vscode.Uri): string | undefined {
    return localFileToLogPath(file.fsPath, this.cartridges.getCartridges());
  }

  /**
   * Opens a referenced file at its line. When the cartridge or file is not in
   * the workspace, says so instead.
   */
  async open(args: OpenSourceArgs, options: {preview?: boolean; viewColumn?: vscode.ViewColumn} = {}): Promise<void> {
    const parts = splitRemotePath(args.remotePath);
    const resolved = parts && this.resolver().resolve({...parts, line: args.line, column: args.column});
    if (!resolved) {
      const cartridge = parts?.cartridge ?? args.remotePath;
      void vscode.window.showInformationMessage(
        `B2C DX: ${args.remotePath} is not in this workspace (no local cartridge "${cartridge}" with that file).`,
      );
      return;
    }
    const position = new vscode.Position(
      Math.max(0, (resolved.line ?? 1) - 1),
      Math.max(0, (resolved.column ?? 1) - 1),
    );
    await vscode.window.showTextDocument(vscode.Uri.file(resolved.file), {
      selection: new vscode.Range(position, position),
      preview: options.preview ?? true,
      viewColumn: options.viewColumn,
    });
  }

  /**
   * Shows every local stack frame of a message in a peek view, top frame
   * first, so they can be stepped through.
   *
   * @returns false when no frame resolves to a workspace file.
   */
  async peek(message: string): Promise<boolean> {
    const frames = resolvedFrames(message, this.resolver());
    if (frames.length === 0) return false;
    const locations = frames.map(
      (f) =>
        new vscode.Location(vscode.Uri.file(f.file), new vscode.Position(f.line - 1, Math.max(0, (f.column ?? 1) - 1))),
    );
    const first = locations[0];
    const editor = await vscode.window.showTextDocument(first.uri, {selection: first.range, preview: true});
    await vscode.commands.executeCommand(
      'editor.action.peekLocations',
      editor.document.uri,
      first.range.start,
      locations,
      'peek',
    );
    return true;
  }
}

/**
 * Links cartridge paths in log text to the workspace files, without changing
 * the text. Only paths that resolve to a workspace file are linked.
 */
class LogSourceLinkProvider implements vscode.DocumentLinkProvider {
  constructor(private readonly sources: LogSources) {}

  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    // The output channel model is named after its channel; only link ours.
    if (document.uri.scheme === 'output' && !/B2C Logs/.test(decodeURIComponent(document.uri.toString()))) {
      return [];
    }
    const resolver = this.sources.resolver();
    if (!resolver.hasCartridges) return [];
    const text = document.getText();
    const links: vscode.DocumentLink[] = [];
    for (const ref of findLogSourceRefs(text)) {
      const resolved = resolver.resolve(ref);
      if (!resolved) continue;
      const range = new vscode.Range(document.positionAt(ref.start), document.positionAt(ref.locationEnd));
      // VS Code opens `#L<line>,<column>` file links at that position.
      const fragment = resolved.line ? `L${resolved.line}${resolved.column ? `,${resolved.column}` : ''}` : '';
      const link = new vscode.DocumentLink(range, vscode.Uri.file(resolved.file).with({fragment}));
      link.tooltip = `Open ${vscode.workspace.asRelativePath(resolved.file)}${resolved.line ? `:${resolved.line}` : ''}`;
      links.push(link);
    }
    return links;
  }
}

/**
 * Registers the link provider and the source commands. `onSearch` opens the
 * Logs Explorer with a search for the given file (and line).
 */
export function registerLogSourceLinks(
  context: vscode.ExtensionContext,
  sources: LogSources,
  onSearch: (remotePath: string, line?: number) => Promise<void>,
): void {
  const provider = new LogSourceLinkProvider(sources);
  context.subscriptions.push(
    vscode.languages.registerDocumentLinkProvider([{scheme: 'output'}, {scheme: ENTRY_SCHEME}], provider),
    vscode.commands.registerCommand('b2c-dx.logs.searchForLine', async () => {
      const editor = vscode.window.activeTextEditor;
      const remotePath = editor && sources.logPath(editor.document.uri);
      if (!editor || !remotePath) {
        void vscode.window.showInformationMessage('B2C DX: This file is not in a cartridge.');
        return;
      }
      await onSearch(remotePath, editor.selection.active.line + 1);
    }),
    vscode.commands.registerCommand('b2c-dx.logs.searchForFile', async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      const remotePath = target && sources.logPath(target);
      if (!remotePath) {
        void vscode.window.showInformationMessage('B2C DX: This file is not in a cartridge.');
        return;
      }
      await onSearch(remotePath);
    }),
  );
}
