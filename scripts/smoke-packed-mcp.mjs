#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 *
 * Install the packed MCP server the way users get it and check that it starts.
 *
 * Packs @salesforce/b2c-tooling-sdk and @salesforce/b2c-dx-mcp, installs both
 * tarballs with npm into an empty directory, starts the server over stdio, and
 * sends initialize and tools/list. Workspace tests can't catch a dependency
 * missing from the published package: pnpm's hoisted node_modules provides it
 * from another package. `--help` isn't enough either, since oclif answers it
 * from the manifest without loading the server.
 *
 * Requires built packages (`pnpm -r run build`).
 *
 *   node scripts/smoke-packed-mcp.mjs
 */

import {execFileSync, spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = 60_000;

const workDir = mkdtempSync(join(tmpdir(), 'b2c-mcp-smoke-'));
const packDir = join(workDir, 'pack');
const installDir = join(workDir, 'install');

function run(command, args, cwd) {
  execFileSync(command, args, {cwd, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32'});
}

function startServer() {
  const bin = join(installDir, 'node_modules/@salesforce/b2c-dx-mcp/bin/run.js');
  // A clean environment so the server doesn't pick up the runner's instance config.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('SFCC_') && !key.startsWith('MRT_')),
  );
  const child = spawn(process.execPath, [bin, '--toolsets', 'all'], {cwd: installDir, env});

  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));

  const pending = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });

  const exited = new Promise((_, reject) => {
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}\n${stderr}`)));
  });

  let nextId = 1;
  function request(method, params) {
    const id = nextId++;
    const response = new Promise((resolve) => pending.set(id, resolve));
    child.stdin.write(`${JSON.stringify({jsonrpc: '2.0', id, method, params})}\n`);
    return Promise.race([exited, response]).then((message) => {
      if (message.error) throw new Error(`${method} failed: ${JSON.stringify(message.error)}`);
      return message.result;
    });
  }

  function notify(method) {
    child.stdin.write(`${JSON.stringify({jsonrpc: '2.0', method})}\n`);
  }

  return {child, notify, request, stderr: () => stderr};
}

async function main() {
  run('pnpm', ['--filter', '@salesforce/b2c-tooling-sdk', 'pack', '--pack-destination', packDir], repoRoot);
  run('pnpm', ['--filter', '@salesforce/b2c-dx-mcp', 'pack', '--pack-destination', packDir], repoRoot);
  const tarballs = readdirSync(packDir).map((name) => join(packDir, name));
  console.log(`Packed ${tarballs.map((path) => path.slice(packDir.length + 1)).join(', ')}`);

  mkdirSync(installDir);
  run('npm', ['init', '-y'], installDir);
  run('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock', ...tarballs], installDir);
  console.log('Installed into an empty directory');

  const server = startServer();
  const timer = setTimeout(() => {
    console.error(`Timed out after ${TIMEOUT_MS / 1000}s\n${server.stderr()}`);
    server.child.kill();
    process.exit(1);
  }, TIMEOUT_MS);

  try {
    const init = await server.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: {name: 'smoke-packed-mcp', version: '0'},
    });
    console.log(`Started ${init.serverInfo.name}@${init.serverInfo.version}`);
    server.notify('notifications/initialized');

    const {tools} = await server.request('tools/list', {});
    if (!tools?.length) throw new Error('tools/list returned no tools');
    console.log(`Listed ${tools.length} tools`);
  } finally {
    clearTimeout(timer);
    server.child.kill();
  }
}

try {
  await main();
  rmSync(workDir, {recursive: true, force: true});
} catch (error) {
  console.error(`Packed MCP smoke test failed: ${error.message}`);
  console.error(`Work directory kept for inspection: ${workDir}`);
  process.exit(1);
}
