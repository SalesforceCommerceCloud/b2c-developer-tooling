/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {getLogger} from '../logging/logger.js';
import {getInstanceSafetyDefault, type InstanceSafetyDefault, type SafetyTarget} from './instance-defaults.js';
import {isReadOnlyRequest} from './read-only-searches.js';
import type {SafetyRule} from './types.js';
import {normalizeSafetyRule} from './types.js';
import type {SafetyEvaluation} from './types.js';

/**
 * Safety levels for preventing destructive operations.
 *
 * - NONE: No safety restrictions (default)
 * - NO_DELETE: Block DELETE operations only
 * - NO_UPDATE: Block DELETE and destructive operations (reset, stop, restart, batch logout)
 * - READ_ONLY: Block all write operations (allows read methods such as GET and PROPFIND, plus POST to
 *   known search endpoints and CIP queries; see READ_ONLY_SEARCH_PATHS and READ_ONLY_QUERY_HOSTS)
 */
export type SafetyLevel = 'NONE' | 'NO_DELETE' | 'NO_UPDATE' | 'READ_ONLY';

/**
 * Safety configuration.
 *
 * Supports both simple level-based blocking and granular per-rule actions.
 */
export interface SafetyConfig {
  /** The base safety level. */
  level: SafetyLevel;
  /** When true, operations that the level would block require confirmation instead of hard-blocking. */
  confirm?: boolean;
  /** Ordered list of rules. First matching rule wins. */
  rules?: SafetyRule[];
  /**
   * Default policy for a production or staging instance, applied to requests
   * that reach that instance. Set by {@link resolveEffectiveSafetyConfig} when
   * no safety settings are configured (see {@link isSafetyConfigured}). Where
   * both this and {@link level} apply, the stricter decides.
   */
  instanceDefault?: InstanceSafetyDefault;
}

/**
 * Ordering of safety levels from least to most restrictive.
 */
const LEVEL_ORDER: Record<SafetyLevel, number> = {
  NONE: 0,
  NO_DELETE: 1,
  NO_UPDATE: 2,
  READ_ONLY: 3,
};

/**
 * Valid safety level strings.
 */
const VALID_LEVELS: readonly SafetyLevel[] = ['NONE', 'NO_DELETE', 'NO_UPDATE', 'READ_ONLY'] as const;

/**
 * Returns the more restrictive of two safety levels.
 */
export function maxSafetyLevel(a: SafetyLevel, b: SafetyLevel): SafetyLevel {
  return LEVEL_ORDER[a] >= LEVEL_ORDER[b] ? a : b;
}

/**
 * Check if a string is a valid SafetyLevel.
 */
export function isValidSafetyLevel(value: string): value is SafetyLevel {
  return VALID_LEVELS.includes(value as SafetyLevel);
}

/**
 * Parse a string to a SafetyLevel, returning undefined for invalid values.
 * Accepts case-insensitive input and converts dashes to underscores.
 */
export function parseSafetyLevelString(value: string | undefined): SafetyLevel | undefined {
  if (!value) return undefined;
  const normalized = value.toUpperCase().replace(/-/g, '_');
  return isValidSafetyLevel(normalized) ? normalized : undefined;
}

/**
 * Safety error thrown when an operation is blocked by safety configuration.
 */
export class SafetyBlockedError extends Error {
  constructor(
    message: string,
    public readonly method: string,
    public readonly url: string,
    public readonly safetyLevel: SafetyLevel,
  ) {
    super(message);
    this.name = 'SafetyBlockedError';
  }
}

/**
 * Error thrown when an operation requires interactive confirmation.
 *
 * Callers can catch this error, prompt the user, and retry the operation
 * using {@link withSafetyConfirmation}.
 */
export class SafetyConfirmationRequired extends Error {
  constructor(public readonly evaluation: SafetyEvaluation) {
    super(`Confirmation required: ${evaluation.reason}`);
    this.name = 'SafetyConfirmationRequired';
  }
}

/**
 * Checks if an HTTP operation should be blocked based on a safety level.
 *
 * This is the low-level level check. For full rule-based evaluation,
 * use {@link SafetyGuard.evaluate}.
 *
 * @param method - HTTP method (GET, POST, PUT, PATCH, DELETE, or a WebDAV method)
 * @param path - URL pathname
 * @param level - Safety level to check against
 * @param url - Full request URL; lets `READ_ONLY` recognize CIP queries as reads
 * @returns Error message if blocked, undefined if allowed
 */
export function checkLevelViolation(
  method: string,
  path: string,
  level: SafetyLevel,
  url?: string,
): string | undefined {
  const upperMethod = method.toUpperCase();

  switch (level) {
    case 'NONE':
      return undefined;

    case 'NO_DELETE':
      if (upperMethod === 'DELETE') {
        return `Delete operation blocked: DELETE ${path} (NO_DELETE mode prevents deletions)`;
      }
      return undefined;

    case 'NO_UPDATE': {
      if (upperMethod === 'DELETE') {
        return `Delete operation blocked: DELETE ${path} (NO_UPDATE mode prevents deletions)`;
      }
      const destructivePatterns = ['/reset', '/stop', '/restart', '/operations', '/batch-logout'];
      if (destructivePatterns.some((pattern) => path.includes(pattern)) && upperMethod === 'POST') {
        return `Destructive operation blocked: POST ${path} (NO_UPDATE mode prevents reset/stop/restart/batch-logout)`;
      }
      return undefined;
    }

    case 'READ_ONLY':
      if (isReadOnlyRequest(upperMethod, path, url)) return undefined;
      return `Write operation blocked: ${upperMethod} ${path} (READ_ONLY mode prevents all modifications)`;

    default:
      return undefined;
  }
}

/**
 * Checks if an HTTP operation should be blocked based on safety configuration.
 *
 * @param method - HTTP method (GET, POST, PUT, PATCH, DELETE)
 * @param url - Request URL
 * @param config - Safety configuration
 * @returns Error message if blocked, undefined if allowed
 * @deprecated Use {@link SafetyGuard.evaluate} for full rule-based evaluation.
 */
export function checkSafetyViolation(method: string, url: string, config: SafetyConfig): string | undefined {
  const path = new URL(url, 'http://dummy').pathname;
  return checkLevelViolation(method, path, config.level, url);
}

/**
 * Parse safety level from environment variable.
 *
 * Reads from SFCC_SAFETY_LEVEL. Valid values: NONE, NO_DELETE, NO_UPDATE, READ_ONLY
 * (case-insensitive; dashes converted to underscores). Invalid values are logged
 * as a warning and the default level is returned.
 *
 * @param defaultLevel - Default level if no environment variable is set or value is invalid
 * @param environment - Environment snapshot; defaults to the process environment
 * @returns Parsed safety level
 */
export function getSafetyLevel(
  defaultLevel: SafetyLevel = 'NONE',
  environment: Record<string, string | undefined> = process.env,
): SafetyLevel {
  const safetyLevelEnv = environment['SFCC_SAFETY_LEVEL'];
  if (safetyLevelEnv) {
    const parsed = parseSafetyLevelString(safetyLevelEnv);
    if (parsed) return parsed;

    getLogger().warn(
      {envValue: safetyLevelEnv, validValues: VALID_LEVELS},
      'SFCC_SAFETY_LEVEL has an invalid value; using default safety level',
    );
  }

  return defaultLevel;
}

/**
 * Get a user-friendly description of the safety level.
 */
export function describeSafetyLevel(level: SafetyLevel): string {
  switch (level) {
    case 'NONE':
      return 'No safety restrictions';
    case 'NO_DELETE':
      return 'Delete operations blocked';
    case 'NO_UPDATE':
      return 'Destructive operations blocked (delete, reset, stop, restart)';
    case 'READ_ONLY':
      return 'Read-only mode - all write operations blocked';
    default:
      return 'Unknown safety level';
  }
}

/** Shape of the global safety.json file (unvalidated strings, same as dw.json safety). */
interface RawSafetyConfig {
  level?: string;
  confirm?: boolean;
  rules?: unknown[];
}

/** Validated safety config fragment (shared by global and per-instance). */
export interface SafetyConfigFragment {
  level?: SafetyLevel;
  confirm?: boolean;
  rules?: SafetyRule[];
}

/**
 * Load global safety configuration from a JSON file.
 *
 * Resolution order:
 * 1. `SFCC_SAFETY_CONFIG` env var — explicit path to a safety config file
 * 2. `{configDir}/safety.json` — oclif config directory (e.g., `~/.config/b2c/safety.json`)
 *
 * The file has the same shape as the `safety` object in dw.json:
 * ```json
 * { "level": "NO_DELETE", "confirm": true, "rules": [...] }
 * ```
 *
 * @param configDir - oclif config directory path (e.g., `this.config.configDir`)
 * @param environment - Environment snapshot; defaults to the process environment
 * @param directory - Base for a relative SFCC_SAFETY_CONFIG path
 * @returns Validated safety config fragment, or undefined if no file found
 */
export function loadGlobalSafetyConfig(
  configDir?: string,
  environment: Record<string, string | undefined> = process.env,
  directory: string = process.cwd(),
): SafetyConfigFragment | undefined {
  const logger = getLogger();

  // 1. Check SFCC_SAFETY_CONFIG env var
  const envPath = environment['SFCC_SAFETY_CONFIG'];
  const filePath = envPath ? resolve(directory, envPath) : configDir ? join(configDir, 'safety.json') : undefined;

  if (!filePath || !existsSync(filePath)) {
    return undefined;
  }

  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as RawSafetyConfig;
    const result: SafetyConfigFragment = {};

    if (raw.level) {
      const parsed = parseSafetyLevelString(raw.level);
      if (parsed) {
        result.level = parsed;
      } else {
        logger.warn({level: raw.level, file: filePath}, 'Invalid safety level in global safety config; ignoring');
      }
    }

    if (raw.confirm !== undefined) {
      result.confirm = raw.confirm === true;
    }

    if (raw.rules && Array.isArray(raw.rules)) {
      result.rules = raw.rules.flatMap((r) => {
        const rule = normalizeSafetyRule(r);
        if (!rule) {
          logger.warn({rule: r, file: filePath}, 'Invalid safety rule in global safety config; skipping rule');
          return [];
        }
        return [rule];
      });
    }

    logger.trace({filePath, level: result.level, ruleCount: result.rules?.length}, 'Loaded global safety config');
    return result;
  } catch (error) {
    logger.warn({error, file: filePath}, 'Failed to load global safety config; ignoring');
    return undefined;
  }
}

/** Options for {@link resolveEffectiveSafetyConfig}. */
export interface ResolveSafetyOptions {
  /**
   * The instance the policy is for. When it is a production or staging
   * instance (see `classifyInstance`) and no safety settings are configured
   * anywhere (see {@link isSafetyConfigured}), its default policy applies
   * (see `INSTANCE_SAFETY_DEFAULTS`). Omit to apply no instance default.
   */
  target?: SafetyTarget;
}

/** Whether a safety fragment sets anything: a level, `confirm`, or at least one rule. */
function fragmentConfigured(fragment?: SafetyConfigFragment): boolean {
  return Boolean(
    fragment && (fragment.level !== undefined || typeof fragment.confirm === 'boolean' || fragment.rules?.length),
  );
}

/**
 * Whether the user configured Safety Mode in any source: the instance's
 * `safety` settings, the global safety file, or a `SFCC_SAFETY_LEVEL` /
 * `SFCC_SAFETY_CONFIRM` environment variable. Configured safety replaces the
 * production and staging defaults.
 *
 * @param instanceSafety - Per-instance safety config from dw.json
 * @param globalSafety - Global safety config from safety.json
 * @param environment - Environment snapshot; defaults to the process environment
 */
export function isSafetyConfigured(
  instanceSafety?: SafetyConfigFragment,
  globalSafety?: SafetyConfigFragment,
  environment: Record<string, string | undefined> = process.env,
): boolean {
  return (
    fragmentConfigured(instanceSafety) ||
    fragmentConfigured(globalSafety) ||
    parseSafetyLevelString(environment['SFCC_SAFETY_LEVEL']) !== undefined ||
    environment['SFCC_SAFETY_CONFIRM'] === 'true' ||
    environment['SFCC_SAFETY_CONFIRM'] === '1'
  );
}

/**
 * Compute effective safety config by merging environment variables, global
 * safety config, and per-instance config.
 *
 * Merge strategy:
 * - **Level**: `max(env, global, instance)` — most restrictive wins
 * - **Confirm**: OR across all sources
 * - **Rules**: instance rules first, then global rules (first-match-wins,
 *   so instance rules can override global policy)
 * - **Instance default**: with `options.target`, a production or staging
 *   instance gets its default policy when no source configures safety
 *   (see {@link isSafetyConfigured}).
 *
 * @param instanceSafety - Per-instance safety config from dw.json
 * @param globalSafety - Global safety config from safety.json
 * @param environment - Environment snapshot; defaults to the process environment
 * @param options - The target instance, for instance defaults
 * @returns Merged SafetyConfig
 */
export function resolveEffectiveSafetyConfig(
  instanceSafety?: SafetyConfigFragment,
  globalSafety?: SafetyConfigFragment,
  environment: Record<string, string | undefined> = process.env,
  options: ResolveSafetyOptions = {},
): SafetyConfig {
  const envLevel = getSafetyLevel('NONE', environment);
  const envConfirm = environment['SFCC_SAFETY_CONFIRM'] === 'true' || environment['SFCC_SAFETY_CONFIRM'] === '1';

  const instanceLevel = instanceSafety?.level ?? 'NONE';
  const globalLevel = globalSafety?.level ?? 'NONE';

  // Merge rules: instance first, then global (first-match-wins)
  const instanceRules = instanceSafety?.rules ?? [];
  const globalRules = globalSafety?.rules ?? [];
  const mergedRules = [...instanceRules, ...globalRules];

  const instanceDefault =
    options.target && !isSafetyConfigured(instanceSafety, globalSafety, environment)
      ? getInstanceSafetyDefault(options.target)
      : undefined;

  return {
    level: maxSafetyLevel(envLevel, maxSafetyLevel(globalLevel, instanceLevel)),
    confirm: envConfirm || instanceSafety?.confirm === true || globalSafety?.confirm === true,
    rules: mergedRules.length > 0 ? mergedRules : undefined,
    ...(instanceDefault ? {instanceDefault} : {}),
  };
}

/** Whether a safety config can restrict anything (a level, rules, or an instance default). */
export function hasSafetyRestrictions(config: SafetyConfig): boolean {
  return config.level !== 'NONE' || Boolean(config.rules?.length) || config.instanceDefault !== undefined;
}
