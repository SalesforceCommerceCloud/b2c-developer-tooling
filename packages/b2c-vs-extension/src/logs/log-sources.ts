/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Cartridge source references in log messages, resolved to workspace files.
// Kept free of `vscode` imports so it can be unit tested.
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  findLogSourceRefs,
  logSourceRemotePath,
  resolveLogSourceRef,
  type LogSourceRef,
  type ResolvedLogSource,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import type {CartridgeMapping} from '@salesforce/b2c-tooling-sdk/operations/code';
import type {ExplorerSourceRef} from '../webview-ui/logs-explorer/protocol.js';

export type {ExplorerSourceRef} from '../webview-ui/logs-explorer/protocol.js';

/** Resolves references against the workspace cartridges, checking each file once. */
export class SourceResolver {
  private readonly files = new Map<string, boolean>();

  constructor(
    private readonly cartridges: readonly CartridgeMapping[],
    private readonly exists: (file: string) => boolean = fs.existsSync,
  ) {}

  get hasCartridges(): boolean {
    return this.cartridges.length > 0;
  }

  resolve(ref: Pick<LogSourceRef, 'cartridge' | 'column' | 'line' | 'path'>): ResolvedLogSource | undefined {
    return resolveLogSourceRef(ref, this.cartridges, {
      exists: (file) => {
        let known = this.files.get(file);
        if (known === undefined) {
          known = this.exists(file);
          this.files.set(file, known);
        }
        return known;
      },
    });
  }
}

/** Splits `app_x/cartridge/a.js` into the cartridge and the path inside it. */
export function splitRemotePath(remotePath: string): {cartridge: string; path: string} | undefined {
  const slash = remotePath.indexOf('/');
  if (slash <= 0 || slash === remotePath.length - 1) return undefined;
  return {cartridge: remotePath.slice(0, slash), path: remotePath.slice(slash + 1)};
}

/**
 * The source references in a message for the Logs Explorer, with the local
 * file shown relative to the workspace root when it resolves.
 */
export function explorerSourceRefs(
  message: string,
  resolver: SourceResolver,
  workspaceRoot?: string,
): ExplorerSourceRef[] {
  return findLogSourceRefs(message).map((ref) => {
    const out: ExplorerSourceRef = {
      start: ref.start,
      end: ref.end,
      locationEnd: ref.locationEnd,
      remotePath: logSourceRemotePath(ref),
    };
    if (ref.line !== undefined) out.line = ref.line;
    if (ref.column !== undefined) out.column = ref.column;
    if (ref.function) out.function = ref.function;
    const resolved = resolver.resolve(ref);
    if (resolved) {
      out.local = workspaceRoot ? path.relative(workspaceRoot, resolved.file).split(path.sep).join('/') : resolved.file;
    }
    return out;
  });
}

/**
 * Stack frames to step through: references with a line that resolve to a
 * local file, top frame first, each file and line once.
 */
export function resolvedFrames(message: string, resolver: SourceResolver): Array<ResolvedLogSource & {line: number}> {
  const seen = new Set<string>();
  const frames: Array<ResolvedLogSource & {line: number}> = [];
  for (const ref of findLogSourceRefs(message)) {
    if (ref.line === undefined) continue;
    const resolved = resolver.resolve(ref);
    if (!resolved || resolved.line === undefined) continue;
    const key = `${resolved.file}:${resolved.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    frames.push(resolved as ResolvedLogSource & {line: number});
  }
  return frames;
}

/**
 * A LogCenter query for log entries that cite a file, or a line of it.
 * Stack traces write `File.js:93`; script error messages write `File.js#93`.
 */
export function sourceSearchQuery(remotePath: string, line?: number): string {
  const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;
  if (line === undefined) return `stackTrace:${quoted(remotePath)} OR text:${quoted(remotePath)}`;
  return [
    `stackTrace:${quoted(`${remotePath}:${line}`)}`,
    `text:${quoted(`${remotePath}#${line}`)}`,
    `text:${quoted(`${remotePath}:${line}`)}`,
  ].join(' OR ');
}
