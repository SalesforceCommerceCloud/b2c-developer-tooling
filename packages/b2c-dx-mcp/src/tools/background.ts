/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * When a long tool call may move to the background as an MCP task.
 *
 * A task cannot ask the user anything, so a tool continues as a task only after
 * validation and after every step that could prompt, such as an Account Manager
 * browser sign-in. These helpers decide that for uploads.
 *
 * @module tools/background
 */
import type {InstanceAuthSummary, InstanceAuthTarget} from '@salesforce/b2c-tooling-sdk/auth';
import type {Services} from '../services.js';

/** Archives larger than this go to the background as their upload starts; smaller ones upload in seconds. */
export const BACKGROUND_UPLOAD_BYTES = 10 * 1024 * 1024;
/** A browser session's access token must outlast a large upload to count as signed in. */
const SESSION_MARGIN_MS = 10 * 60 * 1000;

/**
 * Whether the given request types authenticate without asking the user to sign
 * in: basic, client credentials, JWT, or a browser session that is renewable or
 * valid for a while yet.
 */
export function signsInSilently(
  auth: InstanceAuthSummary,
  targets: readonly InstanceAuthTarget[] = ['webdav', 'ocapi', 'scapi'],
  now = Date.now(),
): boolean {
  return targets.every((target) => {
    const path = auth[target];
    if (path.method === 'basic' || path.method === 'client-credentials' || path.method === 'jwt') return true;
    if (path.method !== 'user') return false;
    const session = auth.sessions.find((entry) => entry.clientId === path.clientId);
    if (!session) return false;
    if (session.canRefresh) return true;
    const expiresAt = session.accessTokenExpiresAt ? Date.parse(session.accessTokenExpiresAt) : Number.NaN;
    return session.accessTokenValid && expiresAt - now > SESSION_MARGIN_MS;
  });
}

/** {@link signsInSilently} for the call's configuration; false when auth cannot be described. */
export function silentSignIn(services: Services, targets?: readonly InstanceAuthTarget[]): boolean {
  try {
    return signsInSilently(services.getInstanceAuth(), targets);
  } catch {
    return false;
  }
}
