/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Questions a running tool call asks the user.
 *
 * Code deep inside a tool (a safety check on an HTTP request, a browser login)
 * can ask the user for input without the tool knowing about it. The question
 * becomes an input-required result: 2026-07-28 clients get the result and retry
 * the call; the SDK's legacy shim sends 2025-era clients an
 * `elicitation/create` request and re-invokes the handler. Either way the retry
 * resumes the original call, which keeps running in the background and may ask
 * again, so one call can ask several questions in turn.
 */

import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {inputRequired} from '@modelcontextprotocol/server';
import type {ToolResult} from './types.js';

const STATE_PREFIX = 'interaction.';
/** Questions nobody answers, and results nobody collects, are dropped after this long. */
export const INTERACTION_RETENTION_MS = 10 * 60 * 1000;

/** What the user did with a question. */
export interface InteractionResponse {
  action: 'accept' | 'cancel' | 'decline';
  content?: Record<string, unknown>;
}

/**
 * A question for the user: a form (approve or decline) or a URL to open.
 * `name` keys the request on the wire (`inputRequests`); the tasks extension
 * adds its own counter, so the same name can be asked again.
 */
export type InteractionRequest =
  | {kind: 'form'; message: string; name: string}
  | {kind: 'url'; message: string; name: string; url: string};

/** Which kinds of question the calling client can show. */
export interface InteractionCapabilities {
  form: boolean;
  url: boolean;
}

/** Handle for the tool call running in the current async context. */
export interface ToolInteractionScope {
  readonly capabilities: InteractionCapabilities;
  /** Ask the user; resolves when the client answers (or with `cancel` when it never does). */
  ask(request: InteractionRequest): Promise<InteractionResponse>;
  /** Run `handler` if the client abandons a resumed call. */
  onAbort(handler: () => void): void;
  /** Text appended to the call's result when it succeeds; repeated text is added once. */
  note(text: string): void;
}

type Outcome = {error: unknown; ok: false} | {ok: true; result: ToolResult};

interface Question {
  key: string;
  request: InteractionRequest;
  answer(response: InteractionResponse): void;
}

interface Call<T> {
  abortHandlers: Array<() => void>;
  asked: Question[];
  /** Whatever the caller attached to the run, such as where a resumed call reports progress. */
  channel?: T;
  notes: string[];
  outcome: Promise<Outcome>;
  wake?: () => void;
}

const interactionScope = new AsyncLocalStorage<ToolInteractionScope>();

/** The interaction scope of the tool call running now, if any. */
export function currentToolInteractions(): ToolInteractionScope | undefined {
  return interactionScope.getStore();
}

function normalizeResponse(value: unknown): InteractionResponse {
  const response = value as undefined | {action?: unknown; content?: unknown};
  const action = response?.action;
  if (action !== 'accept' && action !== 'decline') return {action: 'cancel'};
  const content =
    response?.content && typeof response.content === 'object'
      ? (response.content as Record<string, unknown>)
      : undefined;
  return {action, content};
}

/**
 * Tool calls waiting on the user, keyed by the `requestState` handed to the client.
 * `T` is whatever the caller attaches to a run, such as where a resumed call reports progress.
 */
export class ToolInteractions<T = unknown> {
  private readonly pending = new Map<string, {call: Call<T>; question: Question}>();

  /** What was attached to the run that `requestState` resumes, if it is still pending. */
  channel(requestState: string): T | undefined {
    return this.pending.get(requestState)?.call.channel;
  }

  /** Whether `requestState` resumes a call waiting on the user. */
  isContinuation(requestState: unknown): requestState is string {
    return typeof requestState === 'string' && requestState.startsWith(STATE_PREFIX);
  }

  /** Resumes a call with the client's answer, then waits for its result or its next question. */
  async resume(
    requestState: string,
    inputResponses?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    const entry = this.pending.get(requestState);
    if (!entry) {
      return {
        isError: true,
        content: [{type: 'text', text: 'This tool call is no longer waiting for input. Call the tool again.'}],
      };
    }
    this.pending.delete(requestState);
    const {call, question} = entry;
    question.answer(normalizeResponse(inputResponses?.[question.key]));

    const onAbort = () => {
      for (const handler of call.abortHandlers.splice(0)) handler();
    };
    signal?.addEventListener('abort', onAbort, {once: true});
    try {
      return await this.next(call);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Runs a tool handler. When the handler asks the user something, returns an
   * input-required result while the handler keeps waiting in the background.
   */
  async run(
    capabilities: InteractionCapabilities,
    handler: () => Promise<ToolResult>,
    channel?: T,
  ): Promise<ToolResult> {
    const call: Call<T> = {abortHandlers: [], asked: [], channel, notes: [], outcome: undefined!};
    const scope: ToolInteractionScope = {
      capabilities,
      ask(request) {
        if (!capabilities[request.kind]) {
          return Promise.reject(new Error(`This client cannot show a ${request.kind} request.`));
        }
        return new Promise((resolve) => {
          const timer = setTimeout(() => resolve({action: 'cancel'}), INTERACTION_RETENTION_MS);
          timer.unref();
          call.asked.push({
            key: request.name,
            request,
            answer(response) {
              clearTimeout(timer);
              resolve(response);
            },
          });
          call.wake?.();
        });
      },
      onAbort(handler) {
        call.abortHandlers.push(handler);
      },
      note(text) {
        if (!call.notes.includes(text)) call.notes.push(text);
      },
    };
    call.outcome = interactionScope.run(scope, handler).then(
      (result) => ({ok: true, result}),
      (error: unknown) => ({ok: false, error}),
    );
    return this.next(call);
  }

  /** Wait for the call to finish or ask its next question. */
  private async next(call: Call<T>): Promise<ToolResult> {
    const asked = new Promise<void>((resolve) => {
      call.wake = resolve;
      if (call.asked.length > 0) resolve();
    });
    const first = await Promise.race([call.outcome, asked.then(() => {})]);
    call.wake = undefined;

    if (first) {
      if (!first.ok) throw first.error;
      const {result} = first;
      if (result.isError || call.notes.length === 0) return result;
      return {...result, content: [...result.content, ...call.notes.map((text) => ({type: 'text' as const, text}))]};
    }

    const question = call.asked.shift()!;
    const requestState = `${STATE_PREFIX}${randomUUID()}`;
    this.pending.set(requestState, {call, question});
    const forget = () => this.pending.delete(requestState);
    setTimeout(forget, INTERACTION_RETENTION_MS).unref();
    const {request} = question;
    return {
      ...inputRequired({
        requestState,
        inputRequests: {
          [question.key]:
            request.kind === 'url'
              ? inputRequired.elicitUrl({message: request.message, url: request.url})
              : inputRequired.elicit({
                  message: request.message,
                  // No fields: the client's own accept/decline/cancel buttons carry the decision.
                  requestedSchema: {type: 'object', properties: {}},
                }),
        },
      }),
      // Keep the local tool result shape; the SDK dispatches by resultType before content.
      content: [],
    };
  }
}
