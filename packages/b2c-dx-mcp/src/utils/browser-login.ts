/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Account Manager browser logins started by tool calls.
 *
 * A tool call that needs a login (the built-in WebDAV client, or an API client
 * configured without a secret) blocks until the user signs in. When the client
 * supports URL elicitation, the login URL goes to the client as a question for
 * the user (see `ToolInteractions`) instead of the server opening a
 * browser itself; the call completes once the redirect arrives. Other clients
 * keep the system browser.
 */

import {openUrlInBrowser, type BrowserLogin} from '@salesforce/b2c-tooling-sdk/auth';
import {currentToolInteractions} from './tool-interactions.js';

/** How long a browser login may stay pending before the waiting tool call fails. */
export const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

const LOGIN_MESSAGE = 'Sign in to Account Manager to access your B2C Commerce instance.';
/** Appended to the result of a call that completed after a browser login. */
export const SIGNED_IN_NOTE =
  'Signed in to Account Manager in the browser. Later calls reuse this sign-in without prompting, ' +
  "including for other instances that use the same client; each instance's Business Manager roles decide access.";

/**
 * `openBrowser` hook for logins started by MCP tools. Hands the URL to the
 * calling tool's client when it can open it; otherwise opens the system
 * browser. The login fails after {@link LOGIN_TIMEOUT_MS}.
 */
export async function openBrowserForTool(url: string, login?: BrowserLogin): Promise<void> {
  if (login) {
    const minutes = LOGIN_TIMEOUT_MS / 60_000;
    setTimeout(
      () => login.cancel(`Timed out after ${minutes} minutes waiting for the Account Manager login.`),
      LOGIN_TIMEOUT_MS,
    ).unref();
  }
  const scope = currentToolInteractions();
  if (!scope?.capabilities.url) {
    await openUrlInBrowser(url);
    return;
  }
  scope.onAbort(() => login?.cancel('Account Manager login cancelled.'));
  // The login itself waits for the redirect; the answer only says whether the user went ahead.
  scope.ask({kind: 'url', message: LOGIN_MESSAGE, name: 'account_manager_login', url}).then((response) => {
    if (response.action === 'accept') scope.note(SIGNED_IN_NOTE);
    else login?.cancel(`Account Manager login ${response.action === 'decline' ? 'declined' : 'cancelled'}.`);
  });
}
