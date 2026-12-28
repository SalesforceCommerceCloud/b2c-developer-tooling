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
 * supports URL elicitation, the call returns `inputRequired.elicitUrl(...)`
 * instead of opening a browser itself: 2026-07-28 clients get an input-required
 * result and retry the call; the SDK's legacy shim sends 2025-era clients an
 * `elicitation/create` request in URL mode and re-invokes the handler. Either
 * way the retry resumes the original call, which completes once the redirect
 * arrives. Other clients keep the system browser.
 */

import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {inputRequired} from '@modelcontextprotocol/server';
import {openUrlInBrowser, type BrowserLogin} from '@salesforce/b2c-tooling-sdk/auth';
import type {ToolResult} from './types.js';

/** How long a browser login may stay pending before the waiting tool call fails. */
export const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

const STATE_PREFIX = 'am-login.';
const INPUT_KEY = 'account_manager_login';
/** Pending entries whose client never retries are dropped this long after the call settles. */
const RETENTION_MS = 10 * 60 * 1000;
const LOGIN_MESSAGE = 'Sign in to Account Manager to access your B2C Commerce instance.';
/** Appended to the result of a call that completed after a browser login. */
export const SIGNED_IN_NOTE =
  'Signed in to Account Manager in the browser. Later calls reuse this sign-in without prompting, ' +
  "including for other instances that use the same client; each instance's Business Manager roles decide access.";

interface StartedLogin {
  url: string;
  login?: BrowserLogin;
}

interface LoginScope {
  started(login: StartedLogin): void;
}

type Outcome = {error: unknown; ok: false} | {ok: true; result: ToolResult};

const loginScope = new AsyncLocalStorage<LoginScope>();

/**
 * `openBrowser` hook for logins started by MCP tools. Hands the URL to the
 * calling tool when its client can open it; otherwise opens the system browser.
 * The login fails after {@link LOGIN_TIMEOUT_MS}.
 */
export async function openBrowserForTool(url: string, login?: BrowserLogin): Promise<void> {
  if (login) {
    const minutes = LOGIN_TIMEOUT_MS / 60_000;
    setTimeout(
      () => login.cancel(`Timed out after ${minutes} minutes waiting for the Account Manager login.`),
      LOGIN_TIMEOUT_MS,
    ).unref();
  }
  const scope = loginScope.getStore();
  if (scope) {
    scope.started({url, login});
    return;
  }
  await openUrlInBrowser(url);
}

/**
 * One handler run inside a login scope. Its logins come one after another (for
 * example WebDAV, then an API client), and each is handed out in turn.
 */
class LoginRun<T> {
  public readonly outcome: Promise<Outcome>;
  /** Whether the user accepted a login during this run. */
  public signedIn = false;
  private readonly queue: StartedLogin[] = [];
  private waiting?: (login: StartedLogin) => void;

  public constructor(
    handler: () => Promise<ToolResult>,
    public readonly channel: T | undefined,
  ) {
    this.outcome = loginScope.run({started: (login) => this.started(login)}, handler).then(
      (result) => ({ok: true, result}),
      (error: unknown) => ({ok: false, error}),
    );
  }

  /** The next login the handler starts. */
  public nextLogin(): Promise<StartedLogin> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => {
      this.waiting = resolve;
    });
  }

  private started(login: StartedLogin): void {
    const {waiting} = this;
    this.waiting = undefined;
    if (waiting) waiting(login);
    else this.queue.push(login);
  }
}

/**
 * Tool calls waiting on a browser login, keyed by the `requestState` handed to the client.
 * `T` is whatever the caller attaches to a run, such as where a resumed call reports progress.
 */
export class BrowserLoginContinuations<T = unknown> {
  private readonly pending = new Map<string, {login?: BrowserLogin; run: LoginRun<T>}>();

  /** What was attached to the run that `requestState` resumes, if it is still pending. */
  channel(requestState: string): T | undefined {
    return this.pending.get(requestState)?.run.channel;
  }

  /** Whether `requestState` resumes a call waiting on a browser login. */
  isContinuation(requestState: unknown): requestState is string {
    return typeof requestState === 'string' && requestState.startsWith(STATE_PREFIX);
  }

  /**
   * Resumes a call after the client handled the login URL. Accepting waits for
   * the login to finish, or for the next login the call starts; declining or
   * cancelling the request ends it.
   */
  async resume(
    requestState: string,
    inputResponses?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    const entry = this.pending.get(requestState);
    if (!entry) {
      return {
        isError: true,
        content: [
          {type: 'text', text: 'The Account Manager login for this call is no longer pending. Call the tool again.'},
        ],
      };
    }
    this.pending.delete(requestState);

    const action = (inputResponses?.[INPUT_KEY] as undefined | {action?: unknown})?.action;
    if (action === 'decline') entry.login?.cancel('Account Manager login declined.');
    else if (action === 'cancel') entry.login?.cancel('Account Manager login cancelled.');
    else entry.run.signedIn = true;
    const onAbort = () => entry.login?.cancel('Account Manager login cancelled.');
    signal?.addEventListener('abort', onAbort, {once: true});
    try {
      return await this.settle(entry.run);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Runs a tool handler. When it starts a browser login and the client
   * supports URL elicitation, returns a URL elicitation while the handler
   * keeps waiting for the login in the background.
   */
  async run(supportsUrlElicitation: boolean, handler: () => Promise<ToolResult>, channel?: T): Promise<ToolResult> {
    if (!supportsUrlElicitation) return handler();
    return this.settle(new LoginRun(handler, channel));
  }

  /** The run's result, or a URL elicitation for the next login it starts. */
  private async settle(run: LoginRun<T>): Promise<ToolResult> {
    const first = await Promise.race([run.outcome, run.nextLogin().then((login) => ({login}))]);
    if (!('login' in first)) {
      if (!first.ok) throw first.error;
      if (!run.signedIn || first.result.isError) return first.result;
      return {...first.result, content: [...first.result.content, {type: 'text', text: SIGNED_IN_NOTE}]};
    }

    const requestState = `${STATE_PREFIX}${randomUUID()}`;
    this.pending.set(requestState, {login: first.login.login, run});
    run.outcome.then(() => setTimeout(() => this.pending.delete(requestState), RETENTION_MS).unref());
    return {
      ...inputRequired({
        requestState,
        inputRequests: {[INPUT_KEY]: inputRequired.elicitUrl({message: LOGIN_MESSAGE, url: first.login.url})},
      }),
      // Keep the local tool result shape; the SDK dispatches by resultType before content.
      content: [],
    };
  }
}
