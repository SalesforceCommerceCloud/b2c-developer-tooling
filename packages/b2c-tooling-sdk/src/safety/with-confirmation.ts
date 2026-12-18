/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Confirmation flow utility for safety-guarded operations.
 *
 * @module safety/with-confirmation
 */

import type {SafetyGuard} from './safety-guard.js';
import type {SafetyEvaluation} from './types.js';
import {SafetyBlockedError, SafetyConfirmationRequired} from './safety-middleware.js';

/**
 * Handler that prompts a user for confirmation.
 *
 * Implementations vary by context:
 * - CLI: readline-based prompt
 * - VS Code: `vscode.window.showWarningMessage({ modal: true })`
 * - MCP/non-interactive: always returns `false`
 *
 * @param evaluation - The safety evaluation that triggered confirmation
 * @returns true if the user confirmed, false to cancel
 */
export type ConfirmHandler = (evaluation: SafetyEvaluation) => Promise<boolean>;

/**
 * Execute an operation with safety confirmation support.
 *
 * If the operation throws {@link SafetyConfirmationRequired}, the
 * `confirmHandler` is called. If the user confirms, the operation
 * is retried with a temporary exemption. If the user cancels (or
 * the handler returns false), a {@link SafetyBlockedError} is thrown.
 *
 * Non-confirmation errors are re-thrown as-is.
 *
 * @param guard - The SafetyGuard instance
 * @param operation - The operation to execute
 * @param confirmHandler - Context-specific confirmation handler
 * @returns The operation's return value
 *
 * @example
 * ```typescript
 * // CLI usage
 * const result = await withSafetyConfirmation(
 *   guard,
 *   () => instance.ocapi.POST('/jobs/import/executions', ...),
 *   async (eval) => {
 *     if (!process.stdin.isTTY) return false;
 *     return confirm(`Safety: ${eval.reason}. Proceed?`);
 *   },
 * );
 *
 * // VS Code usage
 * const result = await withSafetyConfirmation(
 *   guard,
 *   () => runJobImport(),
 *   async (eval) => {
 *     const choice = await vscode.window.showWarningMessage(eval.reason, { modal: true }, 'Proceed');
 *     return choice === 'Proceed';
 *   },
 * );
 * ```
 */
export async function withSafetyConfirmation<T>(
  guard: SafetyGuard,
  operation: () => Promise<T>,
  confirmHandler: ConfirmHandler,
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (err instanceof SafetyConfirmationRequired) {
      const confirmed = await confirmHandler(err.evaluation);
      if (!confirmed) {
        throw new SafetyBlockedError(
          `Operation cancelled: ${err.evaluation.reason}`,
          err.evaluation.operation.method ?? '',
          err.evaluation.operation.url ?? '',
          guard.config.level,
        );
      }

      // Temporarily allow this specific operation and retry
      const cleanup = guard.temporarilyAllow(err.evaluation.operation);
      try {
        return await operation();
      } finally {
        cleanup();
      }
    }
    throw err;
  }
}

/**
 * Which approvals one answer covers: deletes are approved separately from
 * other changes.
 *
 * @param evaluation - The evaluation that needs approval
 * @returns `delete` for DELETE requests, otherwise `change`
 */
export function approvalScope(evaluation: Pick<SafetyEvaluation, 'operation'>): 'change' | 'delete' {
  return evaluation.operation.method?.toUpperCase() === 'DELETE' ? 'delete' : 'change';
}

/**
 * Wrap a confirm handler so prompts run one at a time and each answer is
 * remembered. An answer covers later operations that need approval for the
 * same reason (the same rule, level, or instance default) and of the same
 * {@link approvalScope}, for the life of the returned handler: a command or
 * tool call that sends many requests asks once for changes and once for
 * deletes. Deleting a file that an approved PUT uploaded in the same command or
 * call (such as a deploy's temporary archive) counts as part of that change. A
 * decline is remembered too, so queued requests do not ask again.
 *
 * @param confirm - Handler that asks the user
 * @returns Handler that asks at most once per reason and scope
 */
export function rememberApprovals(confirm: ConfirmHandler): ConfirmHandler {
  const answers = new Map<unknown, Map<string, boolean>>();
  /** URLs uploaded by approved PUTs; deleting one again is part of the same change. */
  const uploaded = new Set<string>();
  const reasonOf = (evaluation: SafetyEvaluation) => evaluation.rule ?? evaluation.source ?? 'level';
  const scopeOf = (evaluation: SafetyEvaluation) => {
    const scope = approvalScope(evaluation);
    const {url} = evaluation.operation;
    return scope === 'delete' && url && uploaded.has(url) ? 'change' : scope;
  };
  const settle = (evaluation: SafetyEvaluation, ok: boolean) => {
    const {method, url} = evaluation.operation;
    if (ok && url && method?.toUpperCase() === 'PUT') uploaded.add(url);
    return ok;
  };
  let queue: Promise<unknown> = Promise.resolve();
  return (evaluation) => {
    const known = answers.get(reasonOf(evaluation))?.get(scopeOf(evaluation));
    if (known !== undefined) return Promise.resolve(settle(evaluation, known));
    const answer = queue.then(async () => {
      const decided = answers.get(reasonOf(evaluation))?.get(scopeOf(evaluation));
      if (decided !== undefined) return settle(evaluation, decided);
      const scope = scopeOf(evaluation);
      const ok = await confirm(evaluation);
      const reason = reasonOf(evaluation);
      if (!answers.has(reason)) answers.set(reason, new Map());
      answers.get(reason)!.set(scope, ok);
      return settle(evaluation, ok);
    });
    queue = answer.catch(() => false);
    return answer;
  };
}
