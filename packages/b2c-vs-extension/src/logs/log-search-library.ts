/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Saved and recent Logs Explorer searches. Saved searches are kept in the
// workspace, or shared through the `b2c-dx.logs.savedSearches` setting (for
// example in a committed .vscode/settings.json). Recent searches are kept in
// the workspace automatically.
import {randomUUID} from 'node:crypto';
import * as vscode from 'vscode';
import {
  isMeaningfulQuery,
  parseSavedSearch,
  pushRecent,
  queryKey,
  toStoredSearch,
} from '../webview-ui/logs-explorer/saved-searches.js';
import type {LogSearchQuery, SavedLogSearch} from '../webview-ui/logs-explorer/protocol.js';

const SAVED_KEY = 'b2c-dx.logs.savedSearches';
const RECENT_KEY = 'b2c-dx.logs.recentSearches';
const SETTING_SECTION = 'b2c-dx';
const SETTING_NAME = 'logs.savedSearches';

export class LogSearchLibrary implements vscode.Disposable {
  readonly onDidChange: vscode.Event<void>;
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly settingListener: vscode.Disposable;

  constructor(private readonly workspaceState: vscode.Memento) {
    this.onDidChange = this.emitter.event;
    this.settingListener = vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${SETTING_SECTION}.${SETTING_NAME}`)) this.emitter.fire();
    });
  }

  dispose(): void {
    this.settingListener.dispose();
    this.emitter.dispose();
  }

  /** Workspace searches, then shared ones, each sorted by name. */
  list(): SavedLogSearch[] {
    const byName = (a: SavedLogSearch, b: SavedLogSearch) => a.name.localeCompare(b.name);
    return [...this.workspaceSearches().sort(byName), ...this.sharedSearches().sort(byName)];
  }

  get(id: string): SavedLogSearch | undefined {
    return this.list().find((s) => s.id === id);
  }

  recent(): LogSearchQuery[] {
    const stored = this.workspaceState.get<unknown[]>(RECENT_KEY);
    if (!Array.isArray(stored)) return [];
    return stored
      .map((value) => parseSavedSearch({name: 'recent', ...(value as object)}))
      .filter((q): q is NonNullable<typeof q> => Boolean(q))
      .map(({name: _name, ...query}) => query);
  }

  /** Remembers a search that was run, when it has words or filters. */
  async addRecent(query: LogSearchQuery): Promise<void> {
    if (!isMeaningfulQuery(query)) return;
    const next = pushRecent(this.recent(), query);
    await this.workspaceState.update(RECENT_KEY, next);
    this.emitter.fire();
  }

  /**
   * Saves a search. A search with the same name in the same place is replaced.
   *
   * @param scope - `workspace` for this workspace only; `shared` writes the
   *   workspace setting so it can be committed and shared.
   */
  async save(name: string, query: LogSearchQuery, scope: SavedLogSearch['scope']): Promise<void> {
    const stored = toStoredSearch(name, query);
    const sameName = (s: unknown) =>
      typeof (s as {name?: unknown})?.name === 'string' &&
      (s as {name: string}).name.trim().toLowerCase() === stored.name.toLowerCase();
    if (scope === 'shared') {
      const current = this.rawShared().filter((s) => !sameName(s));
      await vscode.workspace
        .getConfiguration(SETTING_SECTION)
        .update(SETTING_NAME, [...current, stored], vscode.ConfigurationTarget.Workspace);
    } else {
      const current = this.workspaceSearches().filter((s) => !sameName(s));
      await this.workspaceState.update(SAVED_KEY, [...current, {...stored, id: randomUUID(), scope: 'workspace'}]);
    }
    this.emitter.fire();
  }

  async delete(id: string): Promise<boolean> {
    const workspace = this.workspaceSearches();
    if (workspace.some((s) => s.id === id)) {
      await this.workspaceState.update(
        SAVED_KEY,
        workspace.filter((s) => s.id !== id),
      );
      this.emitter.fire();
      return true;
    }
    const raw = this.rawShared();
    const index = id.startsWith('shared:') ? Number(id.slice('shared:'.length)) : -1;
    if (!Number.isInteger(index) || index < 0 || index >= raw.length || !parseSavedSearch(raw[index])) return false;
    raw.splice(index, 1);
    await vscode.workspace
      .getConfiguration(SETTING_SECTION)
      .update(SETTING_NAME, raw, vscode.ConfigurationTarget.Workspace);
    this.emitter.fire();
    return true;
  }

  /** The saved search matching a query's words, LCQL mode, levels, and filters. */
  findMatching(query: LogSearchQuery): SavedLogSearch | undefined {
    const key = queryKey(query);
    return this.list().find((s) => queryKey(s) === key);
  }

  private workspaceSearches(): SavedLogSearch[] {
    const stored = this.workspaceState.get<unknown[]>(SAVED_KEY);
    if (!Array.isArray(stored)) return [];
    const out: SavedLogSearch[] = [];
    for (const value of stored) {
      const parsed = parseSavedSearch(value);
      const id = (value as {id?: unknown})?.id;
      if (parsed && typeof id === 'string') out.push({...parsed, id, scope: 'workspace'});
    }
    return out;
  }

  private rawShared(): unknown[] {
    const value = vscode.workspace.getConfiguration(SETTING_SECTION).get<unknown[]>(SETTING_NAME);
    return Array.isArray(value) ? [...value] : [];
  }

  /** Shared searches; ids are their index in the setting, which `delete` relies on. */
  private sharedSearches(): SavedLogSearch[] {
    const out: SavedLogSearch[] = [];
    this.rawShared().forEach((value, index) => {
      const parsed = parseSavedSearch(value);
      if (parsed) out.push({...parsed, id: `shared:${index}`, scope: 'shared'});
    });
    return out;
  }
}
