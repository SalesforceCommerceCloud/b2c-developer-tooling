/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Finds references to cartridge source files in log messages and resolves
 * them to local files, without changing the message text.
 *
 * B2C Commerce writes script locations in several forms:
 *
 * - `(app_storefront/cartridge/controllers/Cart.js#170)`: `#` before the line
 * - `at app_storefront/cartridge/controllers/Cart.js:170 (anonymous)`
 * - `'app_storefront/cartridge/controllers/Cart.js'`
 * - `int_jobs/cartridge/scripts/steps/export.js#execute`: `#` before a function
 * - `"int_hooks/cartridge/scripts/hooks/order/authorize"`: a module, no extension
 * - `modules/server/route.js:93`: the SFRA `modules` cartridge, which has no
 *   `cartridge/` directory
 */
import fs from 'node:fs';
import path from 'node:path';
import type {CartridgeMapping} from '../code/cartridges.js';

/** A cartridge source location found in a log message. */
export interface LogSourceRef {
  /** Cartridge name, such as `app_storefront_base` or `modules`. */
  cartridge: string;
  /** Column, when the log gives one. */
  column?: number;
  /** End offset of the reference in the message (exclusive). */
  end: number;
  /** Function name, from `file.js#execute` or a trailing `(name)` in a stack frame. */
  function?: string;
  /** Line number, when the log gives one. */
  line?: number;
  /**
   * End offset of the path and line/column (exclusive), before a trailing
   * ` (function)` of a stack frame. Replace `start`–`locationEnd` to rewrite
   * the location and keep the function name.
   */
  locationEnd: number;
  /** Path inside the cartridge, such as `cartridge/controllers/Cart.js` or `server/route.js`. */
  path: string;
  /** Start offset of the reference in the message. */
  start: number;
  /** The text that was matched. */
  text: string;
}

/** A source reference resolved to a local file. */
export interface ResolvedLogSource {
  /** Column, when the log gives one. */
  column?: number;
  /** Absolute path to the local file. */
  file: string;
  /** Line number, when the log gives one. */
  line?: number;
}

/** Options for {@link resolveLogSourceRef}. */
export interface ResolveLogSourceOptions {
  /** Checks that a file exists; defaults to `fs.existsSync`. */
  exists?: (file: string) => boolean;
}

// The path ends at whitespace, quotes, brackets, commas, or a line/function
// marker. A reference must not continue a longer path or identifier, so
// `https://example.com/x/cartridge/a.js` and `foo.app/cartridge` are skipped.
const PATH_CHARS = String.raw`[^\s()'"\[\]{},;:#<>|]+`;
const LOCATION = String.raw`(?:[:#](\d+)(?::(\d+))?|#([A-Za-z_$][\w$]*))?`;
const FRAME_FUNCTION = String.raw`(?: \(([A-Za-z_$][\w$.<>]*)\))?`;
const CARTRIDGE_REF = new RegExp(
  String.raw`(?<![\w./\\-])([A-Za-z0-9_.-]+)\/(cartridge\/${PATH_CHARS})${LOCATION}${FRAME_FUNCTION}`,
  'g',
);
// SFRA's `modules` cartridge: only paths with a script extension, so prose
// such as "modules/foo" is not taken for a file.
const MODULES_REF = new RegExp(
  String.raw`(?<![\w./\\-])(modules)\/(${PATH_CHARS}\.(?:js|ds|json))${LOCATION}${FRAME_FUNCTION}`,
  'g',
);

/** Extensions tried, in order, for a module path written without one. */
const MODULE_EXTENSIONS = ['.js', '.ds'];

/** Drops trailing dots without a regex, which is linear on long runs of dots. */
function trimTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '.') end--;
  return value.slice(0, end);
}

/**
 * Finds the cartridge source references in a log message, in message order.
 *
 * @example
 * ```typescript
 * findLogSourceRefs('TypeError (app_storefront/cartridge/controllers/Cart.js#170)');
 * // [{cartridge: 'app_storefront', path: 'cartridge/controllers/Cart.js', line: 170, ...}]
 * ```
 */
export function findLogSourceRefs(message: string): LogSourceRef[] {
  const refs: LogSourceRef[] = [];
  for (const pattern of [CARTRIDGE_REF, MODULES_REF]) {
    for (const match of message.matchAll(new RegExp(pattern.source, pattern.flags))) {
      const [text, cartridge, rawPath, line, column, hashFunction, frameFunction] = match;
      // Trailing dots end a sentence, not a path ("... in a/cartridge/b.js.").
      const trimmedPath = trimTrailingDots(rawPath);
      const location = line || column || hashFunction;
      const trimmed = trimmedPath.length < rawPath.length && !location && !frameFunction;
      const matched = trimmed ? text.slice(0, text.length - (rawPath.length - trimmedPath.length)) : text;
      const ref: LogSourceRef = {
        cartridge,
        path: trimmedPath,
        start: match.index,
        end: match.index + matched.length,
        locationEnd: match.index + matched.length - (frameFunction ? frameFunction.length + 3 : 0),
        text: matched,
      };
      if (line) ref.line = Number(line);
      if (column) ref.column = Number(column);
      const fn = hashFunction || frameFunction;
      if (fn) ref.function = fn;
      refs.push(ref);
    }
  }
  return refs.sort((a, b) => a.start - b.start);
}

/**
 * The server-side path of a reference: `<cartridge>/<path>`, as written in
 * logs and matched by Logs API `stackTrace:` and `text:` queries.
 */
export function logSourceRemotePath(ref: Pick<LogSourceRef, 'cartridge' | 'path'>): string {
  return `${ref.cartridge}/${ref.path}`;
}

/**
 * Resolves a reference to a local file using the workspace cartridges. The
 * cartridge named in the log is the one that ran, so only that cartridge is
 * looked in. A module path without an extension is tried as `.js`, then `.ds`.
 *
 * @returns The local file, or undefined when the cartridge or file is not in
 *   the workspace.
 */
export function resolveLogSourceRef(
  ref: Pick<LogSourceRef, 'cartridge' | 'column' | 'line' | 'path'>,
  cartridges: readonly CartridgeMapping[],
  options: ResolveLogSourceOptions = {},
): ResolvedLogSource | undefined {
  const cartridge = cartridges.find((c) => c.name === ref.cartridge);
  if (!cartridge) return undefined;
  const exists = options.exists ?? fs.existsSync;
  const base = path.join(cartridge.src, ...ref.path.split('/'));
  // Keep the resolved file inside the cartridge ("../" in a log must not escape it).
  const root = path.resolve(cartridge.src) + path.sep;
  const candidates = path.extname(base) ? [base] : [base, ...MODULE_EXTENSIONS.map((ext) => base + ext)];
  for (const candidate of candidates) {
    if (!path.resolve(candidate).startsWith(root)) continue;
    if (exists(candidate)) {
      const resolved: ResolvedLogSource = {file: candidate};
      if (ref.line !== undefined) resolved.line = ref.line;
      if (ref.column !== undefined) resolved.column = ref.column;
      return resolved;
    }
  }
  return undefined;
}

/**
 * Maps a local file to the cartridge path that logs use for it, such as
 * `app_storefront/cartridge/controllers/Cart.js`.
 *
 * @returns The remote path, or undefined when the file is not inside one of
 *   the cartridges.
 */
export function localFileToLogPath(file: string, cartridges: readonly CartridgeMapping[]): string | undefined {
  const resolved = path.resolve(file);
  // The deepest cartridge wins when cartridges are nested.
  const owner = [...cartridges]
    .sort((a, b) => b.src.length - a.src.length)
    .find((c) => resolved.startsWith(path.resolve(c.src) + path.sep));
  if (!owner) return undefined;
  const relative = path.relative(owner.src, resolved).split(path.sep).join('/');
  return `${owner.name}/${relative}`;
}
