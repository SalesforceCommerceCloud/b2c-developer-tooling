/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Deployed code: the instance's code versions over SCAPI (`dx/scripts/v1`) and the cartridge files
 * under WebDAV `Cartridges/`, including the `.version` file the server keeps there.
 *
 * Scenario field `codeVersions`: `[{id, dir?, activated?, modified, compatibilityMode}]` in the
 * server's order. The first version with an activation time is active and the second is the
 * rollback version, as the server records them. `dir` is a folder under `mock/` whose cartridges
 * are deployed in that version; `activated` and `modified` are durations before now (`"3d"`).
 *
 * Response shapes and the `.version` format are copied from a recorded instance. Only the active
 * version lists `cartridges`, as recorded.
 */
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MOCK_HOSTNAME} from './identity.mjs';
import {problem} from './scapi-handlers.mjs';

const mockDir = path.dirname(fileURLToPath(import.meta.url));

const VERSION_FILE_HEADER = [
  '###########################################',
  '# Generated file, do not edit.',
  '# Copyright (c) 2026 by Demandware, Inc.',
  '###########################################',
  'fileVersion=1',
  'maxVersions=10',
];

function duration(value) {
  const match = /^(\d+)([dhm])$/.exec(value);
  if (!match) throw new Error(`Invalid duration "${value}"`);
  return Number(match[1]) * {d: 86_400_000, h: 3_600_000, m: 60_000}[match[2]];
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

function walk(root, dir = root) {
  return readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(root, full) : [path.relative(root, full).split(path.sep).join('/')];
  });
}

function codeVersion(v) {
  return {
    ...(v.activated === undefined ? {} : {activationTime: iso(v.activated)}),
    active: v.active,
    ...(v.active ? {cartridges: v.cartridges} : {}),
    compatibilityMode: v.compatibilityMode,
    id: v.id,
    lastModificationTime: iso(v.modified),
    rollback: v.rollback,
    webDavUrl: `https://${MOCK_HOSTNAME}/on/demandware.servlet/webdav/Sites/Cartridges/${v.id}`,
  };
}

export function createCode(scenario, now = Date.now()) {
  const files = new Map();
  const folders = new Map();
  const versions = (scenario.codeVersions ?? []).map((version, index, all) => {
    const activated = version.activated ? now - duration(version.activated) : undefined;
    const position = all.slice(0, index + 1).filter((v) => v.activated).length;
    const modified = now - duration(version.modified);
    const cartridges = new Set();
    folders.set(`Cartridges/${version.id}`, modified);
    if (version.dir) {
      const root = path.join(mockDir, version.dir);
      for (const file of walk(root)) {
        cartridges.add(file.split('/')[0]);
        files.set(`Cartridges/${version.id}/${file}`, {
          content: readFileSync(path.join(root, file)),
          lastModified: modified,
        });
      }
    }
    return {
      id: version.id,
      active: activated !== undefined && position === 1,
      rollback: activated !== undefined && position === 2,
      activated,
      modified,
      compatibilityMode: version.compatibilityMode,
      cartridges: [...cartridges].sort(),
    };
  });

  if (versions.length > 0) {
    const lines = versions.map((v) => `${v.id}/${v.activated ?? ''}/${v.modified}`);
    const content = Buffer.from([...VERSION_FILE_HEADER, ...lines, '# end of file marker'].join('\n'));
    const lastActivation = Math.max(...versions.map((v) => v.activated ?? 0));
    files.set('Cartridges/.version', {content, lastModified: lastActivation || now});
  }

  return {
    files,
    folders,
    handlers: {
      getCodeVersions: () => ({
        status: 200,
        body: {limit: versions.length, data: versions.map((v) => codeVersion(v)), total: versions.length},
      }),
      getCodeVersion({params}) {
        const version = versions.find((v) => v.id === params.codeVersionId);
        if (version) return {status: 200, body: codeVersion(version)};
        // Extrapolated; not recorded.
        return problem(404, {
          title: 'Not Found',
          type: 'code-version-not-found',
          detail: `Code version '${params.codeVersionId}' not found.`,
        });
      },
    },
  };
}
