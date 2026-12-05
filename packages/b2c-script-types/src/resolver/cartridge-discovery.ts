/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Standalone helpers for finding and ordering cartridges without any of the
// plugin's mutable state. They take the `ts` namespace (and, where needed, a
// `fileExists` probe) as plain arguments and return data, so they're easy to
// read and test in isolation. index.ts wires them into the plugin's
// auto-discovery step.

import {statSync} from 'node:fs';
import path from 'node:path';

import type tsserver from 'typescript/lib/tsserverlibrary';

import {BASE_CARTRIDGE_RANK, DISCOVERY_IGNORE, DISCOVERY_MAX_DEPTH, MAX_JSON_BYTES} from './constants';
import type {ConfiguredCartridge} from './constants';

/**
 * Parses a workspace JSON file (dw.json, a cartridge's package.json) with a
 * hard size ceiling (see MAX_JSON_BYTES). Never throws: a missing, oversized,
 * or malformed file yields `undefined`, and callers treat that as "absent"
 * rather than failing the whole request.
 *
 * The size check uses `fs.statSync` rather than `ts.sys.getFileSize`
 * (which is optional per the TS API and, when absent, would otherwise force
 * `ts.sys.readFile` to load the whole file before we can measure it) so the
 * DoS guard holds on every host. A file `fs` can't stat (a host whose
 * `ts.sys` serves a virtual filesystem) is still capped by the length check
 * after the read.
 */
/** The file's size on disk, or 0 when `fs` can't stat it. */
function statSize(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

export function readJsonFile(ts: typeof tsserver, filePath: string): unknown {
  try {
    if (statSize(filePath) > MAX_JSON_BYTES) return undefined;
    const content = ts.sys.readFile(filePath);
    if (content === undefined || content.length > MAX_JSON_BYTES) return undefined;
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

/**
 * Recursively walks projectRoot for `.project` markers. Stops descending into
 * a cartridge once found (cartridges don't nest). Depth-limited to keep
 * tsserver startup snappy on huge monorepos.
 */
export function discoverCartridgesOnDisk(
  ts: typeof tsserver,
  projectRoot: string,
  fileExists: (p: string) => boolean,
): ConfiguredCartridge[] {
  const found: ConfiguredCartridge[] = [];
  const stack: {dir: string; depth: number}[] = [{dir: projectRoot, depth: 0}];
  while (stack.length > 0) {
    const {dir, depth} = stack.pop()!;
    if (fileExists(path.join(dir, '.project'))) {
      found.push({name: path.basename(dir), src: dir});
      continue;
    }
    if (depth >= DISCOVERY_MAX_DEPTH) continue;
    let subdirs: readonly string[] = [];
    try {
      subdirs = ts.sys.getDirectories(dir);
    } catch {
      subdirs = [];
    }
    for (const sub of subdirs) {
      if (DISCOVERY_IGNORE.has(sub)) continue;
      stack.push({dir: path.join(dir, sub), depth: depth + 1});
    }
  }
  // Stable ordering for deterministic auto-discovery output.
  found.sort((a, b) => a.src.localeCompare(b.src));
  return found;
}

/**
 * Reads the top-level dw.json `cartridges` field (string with comma/colon
 * separators OR array of names) for an explicit cartridge-path order.
 * Mirrors what the b2c CLI's resolved config exposes; we don't try to honor
 * SFCC_CARTRIDGES / .env / plugins here — hosts that need that complexity
 * should push the resolved list in via configurePlugin().
 */
export function readDwJsonCartridges(
  ts: typeof tsserver,
  projectRoot: string,
  fileExists: (p: string) => boolean,
): string[] | undefined {
  const dwJsonPath = path.join(projectRoot, 'dw.json');
  if (!fileExists(dwJsonPath)) return undefined;
  const parsed = readJsonFile(ts, dwJsonPath);
  const value = (parsed as {cartridges?: unknown})?.cartridges;
  if (typeof value === 'string') {
    return value
      .split(/[,:]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((s): s is string => typeof s === 'string' && s.length > 0);
  }
  return undefined;
}

/** The configured cartridges that exist, in configured order, then every other discovered one in discovery order. */
function namedFirst(discovered: ConfiguredCartridge[], configured: string[]): ConfiguredCartridge[] {
  const byName = new Map(discovered.map((c) => [c.name, c]));
  const named = [...new Set(configured)].flatMap((name) => byName.get(name) ?? []);
  const namedNames = new Set(named.map((c) => c.name));
  return [...named, ...discovered.filter((c) => !namedNames.has(c.name))];
}

/** Discovery order with the known base cartridges moved last (the sort is stable). */
function baseCartridgesLast(discovered: ConfiguredCartridge[]): ConfiguredCartridge[] {
  // hasOwn guard so a cartridge directory literally named `__proto__` or
  // `constructor` can't read an inherited Object.prototype value here (which
  // would make the rank a non-number and corrupt the sort comparator).
  const rankOf = (name: string): number =>
    Object.prototype.hasOwnProperty.call(BASE_CARTRIDGE_RANK, name) ? BASE_CARTRIDGE_RANK[name] : 0;
  return [...discovered].sort((a, b) => rankOf(a.name) - rankOf(b.name));
}

/**
 * Applies cartridge ordering: if `configured` is set, named-first then any
 * remaining discovered cartridges in their original order; otherwise
 * discovery order with the known base cartridges sorted last.
 */
export function orderCartridges(
  discovered: ConfiguredCartridge[],
  configured: string[] | undefined,
): ConfiguredCartridge[] {
  return configured && configured.length > 0 ? namedFirst(discovered, configured) : baseCartridgesLast(discovered);
}

/**
 * Finds the byte ranges of each `declare module 'X' { ... }` block in a .d.ts
 * file, so go-to-definition results landing inside the bundled SFRA
 * server.d.ts can be mapped back to the module they belong to. Linear scan
 * with brace-matching — the regex only matches the block opener, never the
 * whole (possibly huge) body.
 */
export function parseDeclareModuleRanges(content: string): Array<{start: number; end: number; module: string}> {
  const ranges: Array<{start: number; end: number; module: string}> = [];
  const re = /declare module ['"]([^'"]+)['"]\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const start = m.index;
    // Walk forward from the opening brace to find the matching close.
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < content.length && depth > 0) {
      const ch = content[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    ranges.push({start, end: i, module: m[1]});
  }
  return ranges;
}
