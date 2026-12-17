/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {approvalScope, SafetyConfirmationRequired, type SafetyEvaluation} from '@salesforce/b2c-tooling-sdk/safety';
import {currentToolInteractions} from './tool-interactions.js';

/**
 * Ask the user, through the calling tool's MCP client, to approve a request
 * that Safety Mode holds for confirmation.
 *
 * @returns true when the user approves; false when they decline or cancel
 * @throws SafetyConfirmationRequired when the client cannot show the question
 */
export async function askToApproveRequest(evaluation: SafetyEvaluation): Promise<boolean> {
  const scope = currentToolInteractions();
  if (!scope?.capabilities.form) {
    const error = new SafetyConfirmationRequired(evaluation);
    error.message += ' This MCP client cannot ask the user for approval, so the request was not sent.';
    throw error;
  }
  const {operation} = evaluation;
  const host = operation.url ? new URL(operation.url).host : undefined;
  const message = [
    `Approve B2C Commerce request: ${operation.method?.toUpperCase()} ${operation.path}`,
    ...(host ? [`Host: ${host}`] : []),
    evaluation.reason,
    `Accepting sends this request and approves other ${approvalScope(evaluation) === 'delete' ? 'DELETE requests' : 'changes (not deletes)'} ` +
      'held for the same reason for the rest of this tool call. Declining stops the request.',
  ].join('\n');
  const response = await scope.ask({kind: 'form', message, name: 'safety_approval'});
  return response.action === 'accept';
}
