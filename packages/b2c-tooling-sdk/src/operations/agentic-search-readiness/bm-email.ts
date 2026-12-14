/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Explicit boundary for platform-specific Product email validation.
 *
 * Generic address parsers do not establish the same accepted addresses as Business Manager,
 * including international-email and domain policy. An approximation must not become a
 * customer-data finding, so every value is reported as not assessed.
 *
 * @internal
 */
import {codePointLength} from './compat.js';

/** One result per email: always unknown, with the reason it could not be assessed. */
export interface EmailAnswer {
  valid: boolean | null;
  reason: string;
}

/** Input budgets. */
export interface EmailLimits {
  maxValues: number;
  maxValue: number;
  maxInputBytes: number;
}

/** The default budgets, which match the reference implementation. */
export const DEFAULT_EMAIL_LIMITS: Readonly<EmailLimits> = {
  maxValues: 20_000,
  maxValue: 4096,
  maxInputBytes: 4 * 1024 * 1024,
};

const UNASSESSED =
  'Platform-specific email validation is not assessed by this local review. ' +
  'Review the indicated Product attribute value in Business Manager if needed; ' +
  'no email correction has been established.';

/** A UTF-16 surrogate without its pair, which has no UTF-8 encoding. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/**
 * Preserves one bounded, honest result per supplied value. Nothing is ever executed or sent anywhere.
 * The policy is accepted as unknown input so that a non-boolean requirement is reported instead of coerced.
 */
export function validateEmails(
  values: readonly unknown[],
  options: {internationalEmailEnabled?: unknown; limits?: Partial<EmailLimits>} = {},
): EmailAnswer[] {
  const limits = {...DEFAULT_EMAIL_LIMITS, ...options.limits};
  const policy = options.internationalEmailEnabled;
  if (policy !== undefined && policy !== null && typeof policy !== 'boolean') {
    return values.map(() => ({
      valid: null,
      reason: 'Confirm whether International Email is enabled using a true/false requirement.',
    }));
  }
  const answers: EmailAnswer[] = [];
  let inputBytes = 0;
  for (const [index, value] of values.entries()) {
    if (index >= limits.maxValues || typeof value !== 'string' || codePointLength(value) > limits.maxValue) {
      answers.push({valid: null, reason: 'The exported email or input count exceeds the local validation limit.'});
      continue;
    }
    if (LONE_SURROGATE.test(value)) {
      answers.push({valid: null, reason: 'The exported email has an unsupported text encoding.'});
      continue;
    }
    const size = Buffer.byteLength(value, 'utf8');
    if (inputBytes + size > limits.maxInputBytes) {
      answers.push({valid: null, reason: 'The local email validation input byte limit was exceeded.'});
      continue;
    }
    inputBytes += size;
    answers.push({valid: null, reason: UNASSESSED});
  }
  return answers;
}
