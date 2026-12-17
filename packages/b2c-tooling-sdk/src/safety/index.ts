/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Safety module for preventing destructive operations.
 *
 * @module safety
 */

// Types
export type {SafetyAction, SafetyRule, SafetyOperation, SafetyEvaluation} from './types.js';
export {isValidSafetyAction, normalizeSafetyRule, VALID_SAFETY_ACTIONS} from './types.js';

// Core safety config and levels
export type {SafetyLevel, SafetyConfig, SafetyConfigFragment, ResolveSafetyOptions} from './safety-middleware.js';
export {
  SafetyBlockedError,
  SafetyConfirmationRequired,
  checkSafetyViolation,
  checkLevelViolation,
  getSafetyLevel,
  describeSafetyLevel,
  maxSafetyLevel,
  isValidSafetyLevel,
  parseSafetyLevelString,
  resolveEffectiveSafetyConfig,
  loadGlobalSafetyConfig,
  hasSafetyRestrictions,
  isSafetyConfigured,
} from './safety-middleware.js';

// Production and staging defaults
export type {InstanceSafetyDefault, SafetyInstanceType, SafetyTarget} from './instance-defaults.js';
export {
  INSTANCE_SAFETY_DEFAULTS,
  classifyInstance,
  getInstanceSafetyDefault,
  instanceTypeFromHostname,
  instanceTypeFromTenantId,
  operationTargetsInstance,
} from './instance-defaults.js';

// SafetyGuard
export {SafetyGuard, extractJobIdFromPath, isOperationAlwaysBlocked} from './safety-guard.js';
export {
  READ_METHODS,
  READ_ONLY_QUERY_HOSTS,
  READ_ONLY_SEARCH_PATHS,
  isReadOnlyRequest,
  isReadOnlySearch,
} from './read-only-searches.js';

// Confirmation utility
export type {ConfirmHandler} from './with-confirmation.js';
export {approvalScope, rememberApprovals, withSafetyConfirmation} from './with-confirmation.js';
