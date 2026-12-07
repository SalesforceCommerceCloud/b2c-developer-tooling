/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {ESLint, Linter} from 'eslint';
import {SCRIPT_RULES} from './rules/index.js';

/** The plugin, typed with ESLint's own types so it fits `eslint.config.ts` and `defineConfig`. */
export type B2CSecurityPlugin = ESLint.Plugin & {
  rules: NonNullable<ESLint.Plugin['rules']>;
  configs: {recommended: Linter.Config};
};

/**
 * The built-in Script API security rules (the ones `b2c security scan` runs on
 * cartridge JavaScript) as an ESLint v9 plugin, also loadable by oxlint through
 * `jsPlugins`. Rules are named `b2c-security/<rule-id>`.
 *
 * Rules see one file at a time. `sfra-replace-drops-middleware` needs the
 * project index and the site data rules (services.xml, preferences, OCAPI
 * settings) read XML, so those run only in `b2c security scan`.
 *
 * @example
 * ```javascript
 * // eslint.config.mjs
 * import b2cSecurity from '@salesforce/b2c-tooling-sdk/security/eslint-plugin';
 *
 * export default [{files: ['cartridges/**\/*.js'], ...b2cSecurity.configs.recommended}];
 * ```
 * @module security/eslint-plugin
 */
const rules = Object.fromEntries(SCRIPT_RULES.map((r) => [r.meta.b2c.id, r])) as unknown as B2CSecurityPlugin['rules'];

const plugin: B2CSecurityPlugin = {
  meta: {name: 'b2c-security'},
  rules,
  configs: {recommended: {}},
};

plugin.configs.recommended = {
  name: 'b2c-security/recommended',
  plugins: {'b2c-security': plugin},
  // Script API files are CommonJS modules.
  languageOptions: {sourceType: 'commonjs'},
  rules: Object.fromEntries(
    SCRIPT_RULES.map((r) => [
      `b2c-security/${r.meta.b2c.id}`,
      r.meta.b2c.severity === 'critical' || r.meta.b2c.severity === 'high' ? 'error' : 'warn',
    ]),
  ),
};

export default plugin;
