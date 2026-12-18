/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {
  McpServer,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  CLIENT_CAPABILITIES_META_KEY,
} from '@modelcontextprotocol/server';
import type {
  CallToolResult,
  GetPromptResult,
  Implementation,
  ToolAnnotations,
  McpServerOptions,
  Transport,
  ServerContext,
  ClientCapabilities,
} from '@modelcontextprotocol/server';

import {SkillsExtension, type SkillSource} from '@modelcontextprotocol/server/ext/skills';
import {z, type ZodRawShape} from 'zod';
import type {Telemetry} from '@salesforce/b2c-tooling-sdk/telemetry';
import {getLogger} from '@salesforce/b2c-tooling-sdk/logging';
import {redactAccessTokens} from '@salesforce/b2c-tooling-sdk/clients';
import {ToolInteractions} from './utils/tool-interactions.js';
import {ProjectDirectoryGate} from './utils/project-directory-gate.js';
import {ToolTasks, type ToolCallRetry, type ToolCallTask} from './tasks.js';
import type {ContentRead, McpPrompt, McpToolConfig, ToolContext} from './utils/types.js';

/** Requests that identify a stateless client besides tools/call. */
const CLIENT_RECORDING_METHODS = [
  'prompts/get',
  'resources/read',
  'skills/list',
  'skills/get',
  'resources/directory/read',
];

/**
 * Agent ids, matching environment agent detection, for MCP clients that name
 * themselves in `clientInfo`. Keys are lowercase. Clients spawned with no
 * agent environment markers (Codex, for one) are only identifiable this way.
 */
const CLIENT_AGENTS: Record<string, string> = {
  'claude-code': 'claude-code',
  'codex-mcp-client': 'codex',
  'copilot-cli': 'copilot-cli',
  cursor: 'cursor-agent',
  'cursor-vscode': 'cursor-agent',
  'gemini-cli-mcp-client': 'gemini-cli',
  opencode: 'opencode',
  pi: 'pi',
  'q dev cli': 'amazon-q',
  'visual studio code': 'vscode-copilot-agent',
};

/** Telemetry instances that already sent CLIENT_CONNECTED; stdio may build more than one server per process. */
const reportedClients = new WeakSet<Telemetry>();

/**
 * Extended server options.
 */
export interface B2CDxMcpServerOptions extends McpServerOptions {
  /** Release debugger sessions and log watches owned by this server instance. */
  cleanup?: () => Promise<void>;
  /** Configured `--project-directory`; bounds the per-call `projectDirectory` argument with client roots. */
  projectDirectory?: string;
  /** Serve the Tasks extension, so tools that call `continueAsTask` can finish in the background. */
  tasks?: boolean;
  /**
   * Telemetry instance for tracking server and tool events.
   * If not provided, telemetry is disabled.
   */
  telemetry?: Telemetry;
}

/**
 * A server implementation that extends the base MCP server.
 *
 * @augments {McpServer}
 */
/** Drop JSON Schema keys that cost tokens in every tools/list without telling the model anything. */
function stripSchemaNoise(node: unknown): unknown {
  if (Array.isArray(node)) return node.map((item) => stripSchemaNoise(item));
  if (node === null || typeof node !== 'object') return node;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema') continue;
    // z.number().int() adds the safe-integer range to every integer field.
    if ((key === 'minimum' || key === 'maximum') && Math.abs(value as number) === Number.MAX_SAFE_INTEGER) continue;
    result[key] = stripSchemaNoise(value);
  }
  return result;
}

/** Make the MCP SDK list a schema without `$schema` and default safe-integer bounds; validation is unchanged. */
export function compactJsonSchema<T extends z.ZodType>(schema: T): T {
  const standard = schema['~standard'] as StandardJsonSchemaProps;
  const {jsonSchema} = standard;
  if (!jsonSchema) return schema;
  (schema as {'~standard': StandardJsonSchemaProps})['~standard'] = {
    ...standard,
    jsonSchema: {
      input: (options) => stripSchemaNoise(jsonSchema.input(options)) as Record<string, unknown>,
      output: (options) => stripSchemaNoise(jsonSchema.output(options)) as Record<string, unknown>,
    },
  };
  return schema;
}

/**
 * Progress notifications for one tool call, when the client sent a progress
 * token. The progress value counts updates, so it always increases as the
 * spec requires; the message carries the detail.
 */
function progressReporter(context: ServerContext, toolName: string): ProgressReporter | undefined {
  const progressToken = context.mcpReq?._meta?.progressToken;
  if (typeof progressToken !== 'string' && typeof progressToken !== 'number') return undefined;
  let progress = 0;
  let open = true;
  return {
    close() {
      open = false;
    },
    report(message) {
      if (!open) return;
      progress += 1;
      context.mcpReq
        .notify({method: 'notifications/progress', params: {progressToken, progress, message}})
        .catch((error: unknown) => getLogger().debug({err: error, toolName}, '[mcp] progress notification failed'));
    },
  };
}

interface ProgressReporter {
  close(): void;
  report(message: string): void;
}

/**
 * Where a tool call's progress, background request and cancellation go. A call
 * resumed by a later request, such as a retry after a browser sign-in, reports
 * to that request instead of the one it started on.
 */
class CallChannel {
  public readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  /** The latest progress message, for a task that starts after it was reported. */
  private lastMessage?: string;
  private progress?: ProgressReporter;
  private task?: ToolCallTask;
  private unlink?: () => void;
  /** The tool asked to continue as a task; kept for a request that resumes the call later. */
  private wantsTask = false;

  public constructor() {
    this.signal = this.controller.signal;
  }

  /** Report to this request from now on; its cancellation (or its task's) cancels the call. */
  public bind(task: ToolCallTask | undefined, progress: ProgressReporter | undefined, signal?: AbortSignal): void {
    this.unlink?.();
    this.unlink = undefined;
    this.task = task;
    this.progress = progress;
    // A sign-in can finish before the client's retry arrives, so the call may have passed the point where it
    // continues as a task while no request was attached. The retry's task picks it up.
    if (this.wantsTask) task?.start(this.lastMessage);
    const source = task?.signal ?? signal;
    if (!source) return;
    const abort = () => this.controller.abort(source.reason);
    if (source.aborted) {
      abort();
      return;
    }
    source.addEventListener('abort', abort, {once: true});
    this.unlink = () => source.removeEventListener('abort', abort);
  }

  public continueAsTask(statusMessage?: string): void {
    this.wantsTask = true;
    if (statusMessage !== undefined) this.lastMessage = statusMessage;
    this.task?.start(statusMessage);
  }

  public report(message: string): void {
    this.lastMessage = message;
    if (!this.task?.status(message)) this.progress?.report(message);
  }
}

type StandardJsonSchemaProps = z.ZodType['~standard'] & {
  jsonSchema?: Record<'input' | 'output', (options: {target: string}) => Record<string, unknown>>;
};

export class B2CDxMcpServer extends McpServer {
  private readonly cleanup?: () => Promise<void>;
  private clientLogged = false;
  private closePromise?: Promise<void>;
  private readonly interactions = new ToolInteractions<CallChannel>();
  /** The 2025-era client's `roots/list` result, refreshed when the client reports a change. */
  private legacyRoots?: Promise<unknown>;
  private readonly projectDirectories: ProjectDirectoryGate;
  private readonly tasks?: ToolTasks;
  private telemetry?: Telemetry;

  /**
   * Creates a new B2CDxMcpServer instance
   *
   * @param serverInfo - The server implementation details
   * @param options - Optional server configuration
   */
  public constructor(serverInfo: Implementation, options?: B2CDxMcpServerOptions) {
    const {cleanup, projectDirectory, tasks, telemetry, ...serverOptions} = options ?? {};
    const toolTasks = tasks ? new ToolTasks() : undefined;
    // The bundled SDK patch supports zero for human-paced approval with no server deadline.
    super(serverInfo, {
      ...serverOptions,
      extensions: [...(serverOptions.extensions ?? []), ...(toolTasks ? [toolTasks] : [])],
      inputRequired: {maxRounds: 20, roundTimeoutMs: 0, ...serverOptions.inputRequired},
    });
    this.tasks = toolTasks;
    this.cleanup = cleanup;
    this.telemetry = telemetry;
    this.projectDirectories = new ProjectDirectoryGate(projectDirectory);

    // Set up oninitialized handler
    this.server.oninitialized = (): void => {
      this.recordClient(this.server.getClientVersion());
      // Prime roots so the first call that passes projectDirectory does not wait on them.
      if (this.server.getClientCapabilities()?.roots) this.fetchLegacyRoots();
    };
    this.server.setNotificationHandler('notifications/roots/list_changed', () => {
      this.legacyRoots = undefined;
    });
    // 2026-07-28 clients skip initialize; each request's envelope names the client. Tools record it in addTool.
    for (const method of CLIENT_RECORDING_METHODS) {
      this.server.use(method, (request, context, next) => {
        this.recordRequestClient(context);
        return next(request, context);
      });
    }
  }

  /**
   * Register a prompt. `build` answers each `prompts/get` with the parsed arguments. Register before connecting;
   * the SDK declares the `prompts` capability with the first prompt.
   */
  public addPrompt(prompt: McpPrompt, build: (args: Record<string, string | undefined>) => GetPromptResult): void {
    const get = (args: Record<string, string | undefined>): GetPromptResult => {
      this.telemetry?.sendEventAndFlush('PROMPT_GET', {promptName: prompt.name}).catch((error: unknown) => {
        getLogger().debug({err: error, promptName: prompt.name}, '[mcp] telemetry sendEventAndFlush failed');
      });
      return build(args);
    };
    const config = {title: prompt.title, description: prompt.description};
    if (prompt.arguments) {
      this.registerPrompt(prompt.name, {...config, argsSchema: z.object(prompt.arguments)}, (args) =>
        get(args as Record<string, string | undefined>),
      );
    } else {
      this.registerPrompt(prompt.name, config, () => get({}));
    }
  }

  /**
   * Register a tool with the server.
   *
   * This method provides a convenient way to register tools.
   *
   * @param name - Tool name
   * @param description - Tool description
   * @param inputSchema - Zod schema for input validation
   * @param handler - Function to handle tool invocations
   */
  public addTool(
    name: string,
    description: string,
    inputSchema: ZodRawShape,
    handler: (args: Record<string, unknown>, context?: ToolContext) => Promise<CallToolResult>,
    metadata: Pick<McpToolConfig, 'outputSchema' | 'title'> & {
      annotations?: ToolAnnotations;
      _meta?: Record<string, unknown>;
    } = {},
  ): void {
    const wrappedHandler = async (args: Record<string, unknown>, context: ServerContext): Promise<CallToolResult> => {
      this.recordRequestClient(context);
      const startTime = Date.now();
      const progress = progressReporter(context, name);
      const task = this.tasks?.callTask(context);
      const envelope = context.mcpReq?.envelope as
        | undefined
        | {[CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities; [PROTOCOL_VERSION_META_KEY]?: string};
      const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? this.server.getClientCapabilities();
      const elicitation = capabilities?.elicitation;
      const retry: ToolCallRetry = {
        inputResponses: context.mcpReq?.inputResponses,
        requestState: context.mcpReq?.requestState?.(),
      };
      const resumed = this.interactions.isContinuation(retry.requestState)
        ? this.interactions.channel(retry.requestState)
        : undefined;
      const channel = resumed ?? new CallChannel();

      const call = async ({inputResponses, requestState}: ToolCallRetry): Promise<CallToolResult> => {
        const contentReads: ContentRead[] = [];
        let toolContext: ToolContext = {
          signal: channel.signal,
          requestState,
          inputResponses,
          supportsElicitation:
            elicitation !== undefined && (elicitation.form !== undefined || Object.keys(elicitation).length === 0),
          keepCancellation: !envelope?.[PROTOCOL_VERSION_META_KEY],
          recordContentRead: (read) => contentReads.push(read),
          ...((progress || task) && {reportProgress: (message: string) => channel.report(message)}),
          ...(task && {continueAsTask: (statusMessage?: string) => channel.continueAsTask(statusMessage)}),
        };
        if (typeof args.projectDirectory === 'string') {
          const decision = await this.projectDirectories.check(args.projectDirectory, toolContext, {
            declared: capabilities?.roots !== undefined,
            fetch: envelope?.[PROTOCOL_VERSION_META_KEY] ? undefined : () => this.fetchLegacyRoots(),
          });
          if (!decision.ok) return decision.result;
          toolContext = decision.context;
        }
        // A retry after the user answered a question (an approval, a browser login)
        // resumes the original call instead of running the handler again.
        const result = this.interactions.isContinuation(requestState)
          ? await this.interactions.resume(requestState, inputResponses, channel.signal)
          : await this.interactions.run(
              {form: toolContext.supportsElicitation === true, url: elicitation?.url !== undefined},
              () => handler(args, toolContext),
              channel,
            );
        if (!result.isError) {
          for (const read of contentReads) this.telemetry?.sendEvent('CONTENT_READ', {...read, via: name});
        }
        return result;
      };

      const recorded = async (outcome: Promise<CallToolResult>): Promise<CallToolResult> => {
        try {
          const result = await outcome;
          // Extract error message from CallToolResult content when isError is true
          const errorMessage = result.isError ? result.content?.find((c) => c.type === 'text')?.text : undefined;
          await this.telemetry
            ?.sendEventAndFlush('TOOL_CALLED', {
              toolName: name,
              runTimeMs: Date.now() - startTime,
              isError: result.isError ?? false,
              ...(errorMessage ? {errorMessage} : {}),
              ...(task?.isTask ? {task: true} : {}),
            })
            .catch((error_: unknown) => {
              getLogger().debug({err: error_, toolName: name}, '[mcp] telemetry sendEventAndFlush failed');
            });
          return result;
        } catch (error) {
          await this.telemetry
            ?.sendEventAndFlush('TOOL_CALLED', {
              toolName: name,
              runTimeMs: Date.now() - startTime,
              isError: true,
              errorMessage: redactAccessTokens(error instanceof Error ? error.message : String(error)),
              ...(task?.isTask ? {task: true} : {}),
              ...(error instanceof Error && error.cause ? {errorCause: redactAccessTokens(String(error.cause))} : {}),
            })
            .catch((error_: unknown) => {
              getLogger().debug({err: error_, toolName: name}, '[mcp] telemetry sendEventAndFlush failed');
            });
          throw error;
        }
      };

      // A task that needs input continues the call with the answers, as a client retry would.
      task?.onInput((answers) => recorded(call(answers)));
      // After onInput: binding replays a continueAsTask from before this request, and the task it starts
      // must be able to continue with answers.
      channel.bind(task, progress, context.mcpReq?.signal);
      try {
        return await recorded(call(retry));
      } finally {
        // A token belongs to one request; a handler resumed by a later request must not reuse it.
        progress?.close();
      }
    };

    // Use the new registerTool API (tool() is deprecated)
    this.registerTool(
      name,
      {
        description,
        inputSchema: compactJsonSchema(z.object(inputSchema).strict()),
        ...metadata,
        outputSchema: metadata.outputSchema ? compactJsonSchema(z.object(metadata.outputSchema)) : undefined,
      },
      wrappedHandler,
    );
  }

  public override close(): Promise<void> {
    this.closePromise ??= (async () => {
      try {
        this.tasks?.close();
        await this.cleanup?.();
      } finally {
        await super.close();
      }
    })();
    return this.closePromise;
  }

  /**
   * Connect to a transport.
   */
  public override async connect(transport: Transport): Promise<void> {
    try {
      if (this.isConnected()) throw new Error('Already connected to a transport. Create a new server instance.');
      await super.connect(transport);
      const statusPromise = this.isConnected()
        ? this.telemetry?.sendEventAndFlush('SERVER_STATUS', {status: 'started'})
        : this.telemetry?.sendEventAndFlush('SERVER_STATUS', {
            status: 'error',
            errorMessage: 'Server not connected after connect() call',
          });
      await (statusPromise ?? Promise.resolve()).catch(() => {});
    } catch (error) {
      const errorPromise = this.telemetry?.sendEventAndFlush('SERVER_STATUS', {
        status: 'error',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      await (errorPromise ?? Promise.resolve()).catch(() => {});
      throw error;
    }
  }

  /**
   * Record skill or doc content returned outside a tool call. `via` names the
   * avenue (`resources/read`, `skills/get`) so dashboards can compare them.
   */
  public recordContentRead(via: string, read: ContentRead): void {
    this.telemetry?.sendEventAndFlush('CONTENT_READ', {...read, via}).catch((error: unknown) => {
      getLogger().debug({err: error, via}, '[mcp] telemetry sendEventAndFlush failed');
    });
  }

  /**
   * Serve skills through the SDK's MCP skills extension (SEP-2640): skills/list, skills/get, the `skill://` resource
   * template, and resources/directory/read when the source reads directories. Register before connecting.
   */
  public serveSkills(source: SkillSource): void {
    new SkillsExtension({
      source,
      // Stable for the server's lifetime; a package update restarts it. Sent on 2026-07-28 only.
      cacheHint: {ttlMs: 300_000, cacheScope: 'private'},
      onWarning: (warning) => getLogger().warn({warning}, '[mcp] skills extension warning'),
    }).attach(this);
  }

  /**
   * Request `roots/list` from a 2025-era client, once per change. Some clients
   * send bare paths where the spec requires `file://` URIs, so the result is
   * parsed leniently rather than with the SDK's strict schema.
   */
  private fetchLegacyRoots(): Promise<unknown> {
    this.legacyRoots ??= this.server
      .request({method: 'roots/list'}, z.object({roots: z.array(z.looseObject({uri: z.string()}))}).loose())
      .catch((error: unknown) => {
        getLogger().debug({err: error}, '[mcp] roots/list failed');
        return null;
      });
    return this.legacyRoots;
  }

  /**
   * Record the client's identity once it is known, from `initialize` (legacy
   * protocol) or any request envelope (modern protocol). Every later event
   * carries the client name, and the first identification per process sends
   * CLIENT_CONNECTED, so sessions that never call a tool still report which
   * client and agent started them.
   */
  private recordClient(clientInfo?: Implementation, protocolVersion?: string): void {
    const protocolEra = protocolVersion ? 'modern' : 'legacy';
    if (!this.clientLogged) {
      getLogger().debug(
        {protocolEra, protocolVersion, clientName: clientInfo?.name, clientVersion: clientInfo?.version},
        'MCP client connected',
      );
      this.clientLogged = true;
    }
    const {telemetry} = this;
    if (!clientInfo?.name || !telemetry) return;
    telemetry.addAttributes({clientName: clientInfo.name, clientVersion: clientInfo.version});
    if (reportedClients.has(telemetry)) return;
    reportedClients.add(telemetry);
    const agent = CLIENT_AGENTS[clientInfo.name.toLowerCase()];
    if (agent) telemetry.setAgentFallback(agent);
    telemetry
      .sendEventAndFlush('CLIENT_CONNECTED', {protocolEra, ...(protocolVersion && {protocolVersion})})
      .catch((error_) => getLogger().debug({err: error_}, '[mcp] telemetry sendEventAndFlush failed'));
  }

  private recordRequestClient(context: ServerContext): void {
    const envelope = context.mcpReq?.envelope as
      | undefined
      | {
          [CLIENT_INFO_META_KEY]?: Implementation;
          [PROTOCOL_VERSION_META_KEY]?: string;
        };
    if (envelope) this.recordClient(envelope[CLIENT_INFO_META_KEY], envelope[PROTOCOL_VERSION_META_KEY]);
  }
}
