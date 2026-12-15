/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Security-critical path containment and cartridge ownership, extracted out of
// index.ts so these can be read and tested against plain data (a cartridge
// list) without a full LanguageService fixture. Cartridge-style require()
// resolution itself lives in @salesforce/b2c-tooling-sdk/cartridges
// (CartridgeResolver); index.ts contains every path it returns with
// isWithinRoot from here.

import path from 'node:path';

import type tsserver from 'typescript/lib/tsserverlibrary';

import type {NormalizedCartridge} from './constants';

export interface PathContainment {
  normalize(p: string): string;
  isWithinRoot(candidate: string, rootDir: string): boolean;
}

/**
 * Builds the two path-safety primitives every resolver below is checked
 * against: `normalize` (forward slashes, case-folded on case-insensitive
 * filesystems) and `isWithinRoot` (true when `candidate` resolves to a
 * location at or beneath `rootDir`). This is the trust boundary for every
 * cartridge resolution the plugin does: import specifiers, cartridge names, and a
 * cartridge's package.json `main` are all attacker-controlled in a cloned
 * repository, so a resolved path that escapes its intended root (via `..`,
 * an absolute/UNC/drive form, or a symlink) must be rejected rather than
 * read into the TS program.
 *
 * `isWithinRoot` resolves symlinks once, at check time, via
 * `ts.sys.realpath` — it does not re-check immediately before the caller's
 * subsequent `fileExists`/`readFile`. A symlink swapped in between those two
 * calls (e.g. by a build script running concurrently in the cloned repo)
 * could in principle bypass containment. The accepted threat model here is
 * malicious *content* in a cloned repository, not an active attacker
 * racing the filesystem during a single hover/completion request, so this
 * gap is left unaddressed; revisit if that threat model changes.
 */
export function createPathContainment(ts: typeof tsserver, caseSensitive: boolean): PathContainment {
  const normalize = (p: string): string => {
    const slashed = p.replace(/\\/g, '/');
    return caseSensitive ? slashed : slashed.toLowerCase();
  };

  // Canonical, real form of a path for containment checks: resolve symlinks
  // (ts.sys.realpath) so an in-repo symlink can't point a require() at a file
  // outside its root, then collapse `.`/`..` and fold to the same slash/case
  // convention cartridge roots use. Falls back to a purely lexical resolve
  // when the path doesn't exist or realpath is unavailable, so a crafted
  // non-existent candidate is still `..`-collapsed before the check.
  const canonicalPath = (p: string): string => {
    let real = p;
    try {
      if (ts.sys.realpath) real = ts.sys.realpath(p);
    } catch {
      // Non-existent path (or realpath failure) — fall back to lexical.
    }
    return normalize(path.resolve(real));
  };

  const isWithinRoot = (candidate: string, rootDir: string): boolean => {
    const root = canonicalPath(rootDir);
    const resolved = canonicalPath(candidate);
    return (resolved + '/').startsWith(root.endsWith('/') ? root : root + '/');
  };

  return {normalize, isWithinRoot};
}

export function ownerCartridge(
  cartridges: NormalizedCartridge[],
  normalize: (p: string) => string,
  containingFile: string,
): NormalizedCartridge | undefined {
  const f = normalize(containingFile);
  return cartridges.find((c) => f.startsWith(c.root));
}
