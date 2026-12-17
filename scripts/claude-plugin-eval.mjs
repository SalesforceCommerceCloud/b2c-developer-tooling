#!/usr/bin/env node
/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Runs `claude plugin eval <args>` with the model access an interactive Claude Code session has.
 *
 * Eval runs get a temporary HOME and only an allowlist of shell variables, so login that lives in Claude Code
 * settings (an `apiKeyHelper`, provider variables in the settings `env` block) never reaches them and they fail with
 * "Not logged in". This resolves those settings the way Claude Code does and passes the result as variables:
 *
 * - Settings `env` entries that select or reach the model provider, unless the shell already sets them.
 * - The `apiKeyHelper` output as `ANTHROPIC_API_KEY`, unless the shell already has `ANTHROPIC_API_KEY` or
 *   `ANTHROPIC_AUTH_TOKEN`.
 *
 * Managed settings win over `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude/settings.json`). Shell variables
 * win over both. The key is never printed or written to disk.
 */
import {execSync, spawn} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

/** Settings `env` entries a run needs to reach the model: provider choice, endpoints, headers, region, proxy and CA. */
const PROVIDER_ENV =
  /^(?:ANTHROPIC_\w+|CLAUDE_CODE_(?:USE|SKIP)_\w+|AWS_\w+|CLOUD_ML_REGION|GOOGLE_\w+|VERTEX_\w+|(?:HTTPS?|NO)_PROXY|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA)$/i;

const MANAGED_SETTINGS = {
  darwin: '/Library/Application Support/ClaudeCode/managed-settings.json',
  linux: '/etc/claude-code/managed-settings.json',
  win32: 'C:\\ProgramData\\ClaudeCode\\managed-settings.json',
}[process.platform];

function readSettings(file) {
  if (!file || !existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    process.stderr.write(`claude-plugin-eval: skipping unreadable settings file ${file}\n`);
    return {};
  }
}

const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
// Lowest precedence first.
const layers = [readSettings(path.join(configDir, 'settings.json')), readSettings(MANAGED_SETTINGS)];

const env = {...process.env};
const settingsEnv = Object.assign({}, ...layers.map((settings) => settings.env ?? {}));
for (const [name, value] of Object.entries(settingsEnv)) {
  if (PROVIDER_ENV.test(name) && env[name] === undefined && typeof value === 'string') env[name] = value;
}

const apiKeyHelper = layers.map((settings) => settings.apiKeyHelper).findLast((helper) => typeof helper === 'string');
if (apiKeyHelper && !env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) {
  try {
    const key = execSync(apiKeyHelper, {env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 60_000});
    if (key.trim()) env.ANTHROPIC_API_KEY = key.trim();
    else process.stderr.write('claude-plugin-eval: apiKeyHelper printed nothing; runs may not be logged in\n');
  } catch {
    process.stderr.write('claude-plugin-eval: apiKeyHelper failed; runs may not be logged in\n');
  }
}

const child = spawn('claude', ['plugin', 'eval', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', (error) => {
  process.stderr.write(`claude-plugin-eval: could not start claude: ${error.message}\n`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
