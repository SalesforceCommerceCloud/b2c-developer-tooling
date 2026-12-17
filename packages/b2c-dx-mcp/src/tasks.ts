/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Tasks extension (`io.modelcontextprotocol/tasks`, protocol revision 2026-07-28) for tool calls.
 *
 * A tool call runs as usual until its handler calls `continueAsTask` (see `ToolContext` in utils/types). From then
 * on the client gets a task instead of waiting: `tools/call` answers with `resultType: "task"`, the handler
 * keeps running, and the client polls `tasks/get` for its status and, at the end, the tool result. Work
 * before that point, such as validation, sign-in and input requests, stays on the original request.
 *
 * A task that needs input later (a tool result with `resultType: "input_required"`, such as a browser
 * sign-in) moves to `input_required` and lists the requests in `tasks/get`. The client answers them with
 * `tasks/update`, and the tool call continues as it would on a retry with those answers.
 *
 * Only requests whose envelope declares the extension get a task; everyone else waits for the result.
 */

import {randomBytes} from 'node:crypto';
import {
  CLIENT_CAPABILITIES_META_KEY,
  MissingRequiredClientCapabilityError,
  ProtocolError,
  ProtocolErrorCode,
} from '@modelcontextprotocol/server';
import type {
  ClientCapabilities,
  Result,
  ServerContext,
  ServerExtension,
  ServerExtensionContext,
} from '@modelcontextprotocol/server';
import {z} from 'zod';

export const TASKS_EXTENSION_ID = 'io.modelcontextprotocol/tasks';

/** How long a task is kept after it finishes. A task still working or waiting on input is kept. */
export const TASK_TTL_MS = 60 * 60 * 1000;
/** Suggested `tasks/get` interval. */
export const TASK_POLL_INTERVAL_MS = 3000;

type TaskStatus = 'cancelled' | 'completed' | 'failed' | 'input_required' | 'working';

/** The answers a tool call continues with, as on a retry of an input-required result. */
export interface ToolCallRetry {
  inputResponses?: Record<string, unknown>;
  requestState?: string;
}

/** Continues a tool call with answers to its input requests. */
export type ToolCallContinuation = (retry: ToolCallRetry) => Promise<Result>;

/** Input requests a task is waiting on, under task-unique keys. */
interface PendingInput {
  readonly answers: Map<string, unknown>;
  /** Task key to the key the tool used. */
  readonly keys: Map<string, string>;
  readonly requests: Record<string, unknown>;
  readonly requestState?: string;
}

interface TaskRecord {
  readonly abort: AbortController;
  readonly continuation?: ToolCallContinuation;
  readonly createdAt: string;
  error?: {code: number; data?: unknown; message: string};
  expiry: NodeJS.Timeout;
  /** When the task may be discarded, in epoch milliseconds. */
  expiresAt: number;
  /** Counts input requests, so each key is unique over the task's lifetime. */
  inputCount: number;
  lastUpdatedAt: string;
  pending?: PendingInput;
  result?: Record<string, unknown>;
  status: TaskStatus;
  statusMessage?: string;
  readonly taskId: string;
}

const INPUT_LOST_RESULT = {
  content: [{type: 'text', text: 'The tool needed input after it moved to the background. Run it again.'}],
  isError: true,
};

const TaskParamsSchema = z.looseObject({taskId: z.string()});

/** Whether the request's `_meta` envelope declares the Tasks extension. */
export function declaresTasks(context: ServerContext): boolean {
  const envelope = context.mcpReq?.envelope as undefined | {[CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities};
  const extensions = envelope?.[CLIENT_CAPABILITIES_META_KEY]?.extensions as Record<string, unknown> | undefined;
  return extensions?.[TASKS_EXTENSION_ID] !== undefined;
}

/**
 * One `tools/call` from a client that declared the extension. The handler uses it to continue as a task;
 * until then it behaves like the request it came with.
 */
export class ToolCallTask {
  /** Aborts when the client cancels the request, or after the call became a task, the task. */
  public readonly signal: AbortSignal;
  /** Resolves when the handler continues as a task. */
  public readonly started: Promise<TaskRecord>;
  private continuation?: ToolCallContinuation;
  private readonly controller = new AbortController();
  private open = true;
  private record?: TaskRecord;
  private resolveStarted!: (record: TaskRecord) => void;

  public constructor(
    private readonly tasks: ToolTasks,
    requestSignal?: AbortSignal,
  ) {
    this.signal = this.controller.signal;
    this.started = new Promise((resolve) => {
      this.resolveStarted = resolve;
    });
    const forward = (): void => {
      if (!this.record) this.controller.abort(requestSignal?.reason);
    };
    if (requestSignal?.aborted) forward();
    else requestSignal?.addEventListener('abort', forward, {once: true});
  }

  /** Whether the call continued as a task. */
  public get isTask(): boolean {
    return this.record !== undefined;
  }

  /** Stop accepting `start`: the request has been answered. */
  public close(): void {
    this.open = false;
  }

  /** How to continue the call when the task gets answers to its input requests. */
  public onInput(continuation: ToolCallContinuation): void {
    this.continuation = continuation;
  }

  /** Continue as a task, once. Ignored after the request was answered without one. */
  public start(statusMessage?: string): void {
    if (this.record || !this.open) return;
    const continuation: ToolCallContinuation | undefined = this.continuation && ((retry) => this.continuation!(retry));
    this.record = this.tasks.create(this.controller, statusMessage, continuation);
    this.resolveStarted(this.record);
  }

  /** Set the task's status message while it works. Returns false before the call is a task. */
  public status(message: string): boolean {
    if (!this.record) return false;
    // Waiting on input keeps the request's message; a finished task keeps its last one.
    if (this.record.status === 'working') this.tasks.update(this.record, {statusMessage: message});
    return true;
  }
}

/**
 * The Tasks extension. Install it through the server's `extensions` option; tool handlers reach their
 * call's {@link ToolCallTask} with {@link ToolTasks.callTask}.
 */
export class ToolTasks implements ServerExtension {
  public readonly id = TASKS_EXTENSION_ID;
  private readonly calls = new WeakMap<ServerContext, ToolCallTask>();
  private readonly tasks = new Map<string, TaskRecord>();

  /** The handle for a `tools/call` whose client declared the extension. */
  public callTask(context: ServerContext): ToolCallTask | undefined {
    return this.calls.get(context);
  }

  /** Stop every running task and forget them all. */
  public close(): void {
    for (const record of this.tasks.values()) {
      clearTimeout(record.expiry);
      record.abort.abort();
    }
    this.tasks.clear();
  }

  /** Create a working task for {@link ToolCallTask.start}. */
  public create(abort: AbortController, statusMessage?: string, continuation?: ToolCallContinuation): TaskRecord {
    const now = new Date().toISOString();
    // The id is the only credential for the task, so it carries 256 bits of entropy.
    const taskId = randomBytes(32).toString('base64url');
    const record: TaskRecord = {
      abort,
      continuation,
      createdAt: now,
      expiresAt: 0,
      expiry: this.retain(taskId),
      inputCount: 0,
      lastUpdatedAt: now,
      status: 'working',
      statusMessage,
      taskId,
    };
    record.expiresAt = Date.parse(now) + TASK_TTL_MS;
    this.tasks.set(taskId, record);
    return record;
  }

  public setup(ctx: ServerExtensionContext): void {
    ctx.use('tools/call', async (request, context, next) => {
      if (!declaresTasks(context)) return next(request, context);
      const call = new ToolCallTask(this, context.mcpReq?.signal);
      this.calls.set(context, call);
      const outcome = next(request, context);
      try {
        const first = await Promise.race([
          outcome.then((result) => ({result})),
          call.started.then((record) => ({record})),
        ]);
        if ('result' in first) return first.result;
        const {record} = first;
        outcome.then(
          (result) => this.complete(record, result),
          (error: unknown) => this.fail(record, error),
        );
        return {resultType: 'task', ...this.snapshot(record)} as Result;
      } finally {
        call.close();
      }
    });
    ctx.setRequestHandler('tasks/get', {params: TaskParamsSchema}, (params, context) => {
      const record = this.find(params.taskId, context, 'tasks/get');
      return {
        resultType: 'complete',
        ...this.snapshot(record),
        ...(record.status === 'input_required' && record.pending ? {inputRequests: this.outstanding(record)} : {}),
        ...(record.status === 'completed' ? {result: record.result} : {}),
        ...(record.status === 'failed' ? {error: record.error} : {}),
      } as Result;
    });
    ctx.setRequestHandler('tasks/cancel', {params: TaskParamsSchema}, (params, context) => {
      const record = this.find(params.taskId, context, 'tasks/cancel');
      if (isActive(record.status)) this.cancel(record);
      return {resultType: 'complete'} as Result;
    });
    ctx.setRequestHandler('tasks/update', {params: TaskParamsSchema}, (params, context) => {
      const record = this.find(params.taskId, context, 'tasks/update');
      // The SDK lifts `inputResponses` off the params onto the request context.
      const responses = context.mcpReq?.inputResponses ?? params.inputResponses;
      if (record.status === 'input_required' && isPlainObject(responses)) this.answer(record, responses);
      return {resultType: 'complete'} as Result;
    });
  }

  /** Patch a task and bump `lastUpdatedAt`; used by {@link ToolCallTask.status}. */
  public update(
    record: TaskRecord,
    patch: Partial<Pick<TaskRecord, 'error' | 'pending' | 'result' | 'status' | 'statusMessage'>>,
  ): void {
    const finished = patch.status !== undefined && !isActive(patch.status) && isActive(record.status);
    Object.assign(record, patch, {lastUpdatedAt: new Date().toISOString()});
    if (finished) this.extend(record);
  }

  /** Record answers to outstanding requests; continue the call once all are answered. Others are ignored. */
  private answer(record: TaskRecord, responses: Record<string, unknown>): void {
    const {pending} = record;
    if (!pending) return;
    for (const [key, response] of Object.entries(responses)) {
      const toolKey = pending.keys.get(key);
      if (toolKey !== undefined && !pending.answers.has(toolKey)) pending.answers.set(toolKey, response);
    }
    if (pending.answers.size < pending.keys.size) return;
    this.update(record, {pending: undefined, status: 'working', statusMessage: 'Continuing.'});
    this.continueWith(record, {
      inputResponses: Object.fromEntries(pending.answers),
      requestState: pending.requestState,
    });
  }

  /** Cancel the task. A call waiting on input gets `cancel` answers, so it can stop a sign-in it started. */
  private cancel(record: TaskRecord): void {
    const {pending} = record;
    this.update(record, {pending: undefined, status: 'cancelled', statusMessage: 'Cancelled by the client.'});
    record.abort.abort();
    if (pending && record.continuation) {
      const inputResponses = Object.fromEntries([...pending.keys.values()].map((key) => [key, {action: 'cancel'}]));
      record.continuation({inputResponses, requestState: pending.requestState}).catch(() => {});
    }
  }

  private complete(record: TaskRecord, result: Result): void {
    if (record.status !== 'working') return;
    const {resultType, ...callResult} = result as Record<string, unknown>;
    if (resultType === 'input_required') {
      this.requestInput(record, callResult);
      return;
    }
    this.update(record, {status: 'completed', result: callResult});
  }

  private continueWith(record: TaskRecord, retry: ToolCallRetry): void {
    record.continuation!(retry).then(
      (result) => this.complete(record, result),
      (error: unknown) => {
        // A tool that throws reports an error result, as on the original call; only protocol errors fail the task.
        if (error instanceof ProtocolError) this.fail(record, error);
        else this.complete(record, toolError(error));
      },
    );
  }

  /** Discard a finished task; keep one still working or waiting on input for another TTL. */
  private expire(taskId: string): void {
    const record = this.tasks.get(taskId);
    if (!record) return;
    if (isActive(record.status)) {
      this.extend(record);
      return;
    }
    this.tasks.delete(taskId);
  }

  /** Keep the task for a TTL from now. */
  private extend(record: TaskRecord): void {
    clearTimeout(record.expiry);
    record.expiry = this.retain(record.taskId);
    record.expiresAt = Date.now() + TASK_TTL_MS;
  }

  private fail(record: TaskRecord, error: unknown): void {
    if (record.status !== 'working') return;
    const failure =
      error instanceof ProtocolError
        ? {code: error.code, message: error.message, ...(error.data === undefined ? {} : {data: error.data})}
        : {code: ProtocolErrorCode.InternalError, message: error instanceof Error ? error.message : String(error)};
    this.update(record, {status: 'failed', error: failure});
  }

  private find(taskId: string, context: ServerContext, method: string): TaskRecord {
    if (!declaresTasks(context)) {
      throw new MissingRequiredClientCapabilityError(
        {requiredCapabilities: {extensions: {[TASKS_EXTENSION_ID]: {}}} as ClientCapabilities},
        `${method} requires the ${TASKS_EXTENSION_ID} extension.`,
      );
    }
    const record = this.tasks.get(taskId);
    if (!record) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Task not found or expired.');
    return record;
  }

  /** Unanswered requests, under their task keys. */
  private outstanding(record: TaskRecord): Record<string, unknown> {
    const {pending} = record;
    if (!pending) return {};
    return Object.fromEntries(
      Object.entries(pending.requests).filter(([key]) => !pending.answers.has(pending.keys.get(key)!)),
    );
  }

  /** Move to `input_required` with the call's requests, or end it when it cannot continue. */
  private requestInput(record: TaskRecord, result: Record<string, unknown>): void {
    const requestState = typeof result.requestState === 'string' ? result.requestState : undefined;
    const inputRequests = isPlainObject(result.inputRequests) ? result.inputRequests : {};
    if (!record.continuation) {
      this.update(record, {status: 'completed', result: INPUT_LOST_RESULT});
      return;
    }
    const entries = Object.entries(inputRequests);
    // Only state to carry: continue at once, as a client retry would.
    if (entries.length === 0) {
      this.continueWith(record, {inputResponses: {}, requestState});
      return;
    }
    const keys = new Map<string, string>();
    const requests: Record<string, unknown> = {};
    for (const [toolKey, request] of entries) {
      record.inputCount += 1;
      const key = `${toolKey}-${record.inputCount}`;
      keys.set(key, toolKey);
      requests[key] = request;
    }
    const message = (entries[0][1] as {params?: {message?: unknown}}).params?.message;
    this.update(record, {
      pending: {answers: new Map(), keys, requests, requestState},
      status: 'input_required',
      statusMessage: typeof message === 'string' ? message : 'Waiting for input.',
    });
  }

  private retain(taskId: string): NodeJS.Timeout {
    const expiry = setTimeout(() => this.expire(taskId), TASK_TTL_MS);
    expiry.unref();
    return expiry;
  }

  private snapshot(record: TaskRecord): Record<string, unknown> {
    return {
      taskId: record.taskId,
      status: record.status,
      ...(record.statusMessage ? {statusMessage: record.statusMessage} : {}),
      createdAt: record.createdAt,
      lastUpdatedAt: record.lastUpdatedAt,
      ttlMs: record.expiresAt - Date.parse(record.createdAt),
      pollIntervalMs: TASK_POLL_INTERVAL_MS,
    };
  }
}

/** Whether the task is still working or waiting on input. */
function isActive(status: TaskStatus): boolean {
  return status === 'working' || status === 'input_required';
}

function toolError(error: unknown): Result {
  return {content: [{type: 'text', text: error instanceof Error ? error.message : String(error)}], isError: true};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
