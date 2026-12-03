/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {stub, type SinonStub} from 'sinon';

type ArgDefinitions = Record<string, {multiple?: boolean}>;

/**
 * Fill a variadic (`multiple: true`) arg from positional `argv` the way oclif does,
 * so tests that pass positionals keep working without repeating them in `args`.
 * Args before the variadic one take one value each from the front and args after it
 * from the back. Explicit values in `args` always win.
 */
function withVariadicArgs(command: unknown, args: Record<string, unknown>, argv: string[]): Record<string, unknown> {
  const definitions = ((command as {constructor?: {args?: ArgDefinitions}}).constructor?.args ?? {}) as ArgDefinitions;
  const names = Object.keys(definitions);
  const variadicIndex = names.findIndex((name) => definitions[name]?.multiple);
  if (variadicIndex === -1 || argv.length === 0) return args;

  const variadicName = names[variadicIndex];
  if (args[variadicName] !== undefined) return args;

  const after = names.length - variadicIndex - 1;
  const values = argv.slice(variadicIndex, argv.length - after);
  return values.length > 0 ? {...args, [variadicName]: values} : args;
}

export function stubParse(
  command: unknown,
  flags: Record<string, unknown> = {},
  args: Record<string, unknown> = {},
  argv: string[] = [],
): SinonStub {
  // Include silent log level by default to reduce test output noise.
  // Point config to /dev/null to prevent dw.json discovery from the working
  // directory — mirrors what isolateConfig() does via SFCC_CONFIG env var,
  // but stubParse bypasses oclif's env-to-flag mapping so we need it here.
  const defaultFlags = {'log-level': 'silent', config: '/dev/null'};
  return stub(command as {parse: unknown}, 'parse').resolves({
    args: withVariadicArgs(command, args, argv),
    flags: {...defaultFlags, ...flags},
    metadata: {},
    argv,
    raw: [],
    nonExistentFlags: {},
  });
}
