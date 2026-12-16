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

/** How long a task is kept after it is created. */
export const TASK_TTL_MS = 60 * 60 * 1000;
/** Suggested `tasks/get` interval. */
export const TASK_POLL_INTERVAL_MS = 3000;

type TaskStatus = 'cancelled' | 'completed' | 'failed' | 'working';

interface TaskRecord {
  readonly abort: AbortController;
  readonly createdAt: string;
  error?: {code: number; data?: unknown; message: string};
  expiry: NodeJS.Timeout;
  lastUpdatedAt: string;
  result?: Record<string, unknown>;
  status: TaskStatus;
  statusMessage?: string;
  readonly taskId: string;
}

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

  /** Continue as a task, once. Ignored after the request was answered without one. */
  public start(statusMessage?: string): void {
    if (this.record || !this.open) return;
    this.record = this.tasks.create(this.controller, statusMessage);
    this.resolveStarted(this.record);
  }

  /** Set the task's status message. Returns false before the call is a task. */
  public status(message: string): boolean {
    if (!this.record) return false;
    this.tasks.update(this.record, {statusMessage: message});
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
  public create(abort: AbortController, statusMessage?: string): TaskRecord {
    const now = new Date().toISOString();
    // The id is the only credential for the task, so it carries 256 bits of entropy.
    const taskId = randomBytes(32).toString('base64url');
    const expiry = setTimeout(() => this.expire(taskId), TASK_TTL_MS);
    expiry.unref();
    const record: TaskRecord = {
      abort,
      createdAt: now,
      expiry,
      lastUpdatedAt: now,
      status: 'working',
      statusMessage,
      taskId,
    };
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
        ...(record.status === 'completed' ? {result: record.result} : {}),
        ...(record.status === 'failed' ? {error: record.error} : {}),
      } as Result;
    });
    ctx.setRequestHandler('tasks/cancel', {params: TaskParamsSchema}, (params, context) => {
      const record = this.find(params.taskId, context, 'tasks/cancel');
      if (record.status === 'working') {
        this.update(record, {status: 'cancelled', statusMessage: 'Cancelled by the client.'});
        record.abort.abort();
      }
      return {resultType: 'complete'} as Result;
    });
    // These tasks never ask for input, so there is never an outstanding key; the spec says to ignore them.
    ctx.setRequestHandler('tasks/update', {params: TaskParamsSchema}, (params, context) => {
      this.find(params.taskId, context, 'tasks/update');
      return {resultType: 'complete'} as Result;
    });
  }

  /** Patch a task and bump `lastUpdatedAt`; used by {@link ToolCallTask.status}. */
  public update(
    record: TaskRecord,
    patch: Partial<Pick<TaskRecord, 'error' | 'result' | 'status' | 'statusMessage'>>,
  ): void {
    Object.assign(record, patch, {lastUpdatedAt: new Date().toISOString()});
  }

  private complete(record: TaskRecord, result: Result): void {
    if (record.status !== 'working') return;
    const {resultType, ...callResult} = result as Record<string, unknown>;
    if (resultType === 'input_required') {
      // Input requests have no way to reach the client once the request has been answered.
      this.update(record, {
        status: 'completed',
        result: {
          content: [{type: 'text', text: 'The tool needed input after it moved to the background. Run it again.'}],
          isError: true,
        },
      });
      return;
    }
    this.update(record, {status: 'completed', result: callResult});
  }

  private expire(taskId: string): void {
    const record = this.tasks.get(taskId);
    if (!record) return;
    record.abort.abort();
    this.tasks.delete(taskId);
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

  private snapshot(record: TaskRecord): Record<string, unknown> {
    return {
      taskId: record.taskId,
      status: record.status,
      ...(record.statusMessage ? {statusMessage: record.statusMessage} : {}),
      createdAt: record.createdAt,
      lastUpdatedAt: record.lastUpdatedAt,
      ttlMs: TASK_TTL_MS,
      pollIntervalMs: TASK_POLL_INTERVAL_MS,
    };
  }
}
