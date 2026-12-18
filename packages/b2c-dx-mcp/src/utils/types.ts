/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {CallToolResult} from '@modelcontextprotocol/server';
import type {ScapiSchemaDocument} from '@salesforce/b2c-tooling-sdk/scapi';
import type {z, ZodRawShape} from 'zod';
import type {Toolset} from './constants.js';

/**
 * Result returned from MCP tool execution.
 * Matches the MCP SDK's CallToolResult type.
 */
export type ToolResult = CallToolResult;

/** Protocol input stays separate from model-supplied tool arguments. */
export interface ToolContext {
  signal?: AbortSignal;
  requestState?: unknown;
  inputResponses?: Record<string, unknown>;
  supportsElicitation?: boolean;
  /** Legacy elicitation keeps the originating request open between handler entries. */
  keepCancellation?: boolean;
  /** Record content returned to the client; sent as CONTENT_READ telemetry when the call succeeds. */
  recordContentRead?: (read: ContentRead) => void;
  /**
   * Send a `notifications/progress` message for this call, or once the call is a task, set the task's
   * status message. Present when the client sent a progress token or can take a task; updates after
   * the call settles are dropped.
   */
  reportProgress?: (message: string) => void;
  /**
   * Answer the request now with a task and keep running in the background (Tasks extension). Present only
   * when the client declared the extension on this call. Call it after validation and after signing in
   * (`B2CInstance.authenticate`), so predictable prompts come while the user waits on the call; a later
   * sign-in or input request reaches the client through the task. Later calls are ignored.
   */
  continueAsTask?: (statusMessage?: string) => void;
}

/** Identifies a skill file, doc, or schema returned to the client. Never includes queries. */
export interface ContentRead {
  contentType: 'doc' | 'schema' | 'skill';
  /** Skill entry ID (`mcp/b2c-mcp-cip`), doc ID, or schema ID. */
  contentId: string;
  /** Skill file URI. */
  contentUri?: string;
  /** Doc category. */
  category?: string;
  /** Requested skill section. */
  section?: string;
  /** Paging offset; nonzero for continuation reads. */
  offset?: number;
}

/** Effects of advertised operations; annotations are derived at registration. */
export interface ToolEffects {
  effect: 'destructive' | 'read' | 'write';
  /** Repeating the same arguments causes no additional effects, even if results differ. */
  idempotent: boolean;
  /** Interacts with external entities rather than only a bounded local domain. */
  openWorld: boolean;
}

/**
 * Configuration for an MCP tool.
 */
export interface McpToolConfig<T extends ZodRawShape = ZodRawShape> extends ToolEffects {
  /** Tool name (used in MCP protocol) */
  name: string;
  /** Human-readable description */
  description: string;
  /** Optional display title and object-root result schema. */
  title?: string;
  outputSchema?: ZodRawShape;
  /** Zod schema for input validation */
  inputSchema: T;
  /** Toolsets this tool belongs to */
  toolsets: Toolset[];
  /**
   * Load this tool's schema at session start instead of behind client tool search.
   * Reserve for the few entry points nearly every session uses; each costs context upfront.
   */
  alwaysLoad?: boolean;
  /**
   * Extra words Claude Code's tool search matches (synonyms, task phrasing) without sending them to the model.
   * Put vocabulary here when only search needs it; descriptions are paid for in every listing.
   */
  searchHint?: string;
}

/**
 * MCP Tool definition with handler.
 */
export interface McpTool<T extends ZodRawShape = ZodRawShape> extends McpToolConfig<T> {
  /** Handler function that executes the tool */
  handler: (args: z.infer<z.ZodObject<T>>, context?: ToolContext) => Promise<ToolResult>;
}

/**
 * A user-started workflow served as an MCP prompt (`prompts/list`, `prompts/get`). Clients show prompts as slash
 * commands or in a prompt picker; the model never starts one. Keep the workflow itself in a skill and embed it.
 */
export interface McpPrompt {
  /** Lowercase, hyphenated; clients show it as the command name. */
  name: string;
  title: string;
  /** One line for the client's picker: what the workflow does for the user. */
  description: string;
  /** Prompt arguments. MCP sends them as strings, so use (optional) string fields only. */
  arguments?: ZodRawShape;
  /** Tools the workflow relies on. The prompt is served only when every one is registered. */
  tools: readonly string[];
  /** `skill://` URI of the skill embedded ahead of the instructions, so clients need no resource support. */
  skill?: string;
  /** The user message, built from the arguments. */
  instructions(args: Record<string, string | undefined>): string;
}

/**
 * Startup flags passed to the MCP server.
 */
export interface StartupFlags {
  /** Comma-separated list of toolsets to enable */
  toolsets?: string[];
  /** Specific individual tools to enable */
  tools?: string[];
  /** Path to config file (dw.json format) */
  configPath?: string;
  /** Default project directory for configuration and project operations. */
  projectDirectory?: string;
  /**
   * Comma-separated allowlist of documentation categories the docs tools may
   * expose (from `--docs-topics` / `SFCC_DOCS_TOPICS`). Bounds the whole docs
   * corpus at startup; unset means all categories.
   */
  docsTopics?: string;
  /**
   * Developer-supplied SCAPI contracts loaded from `--scapi-schemas` / `SFCC_SCAPI_SCHEMAS`.
   * They replace bundled and live contracts with the same id in scapi_search and scapi_execute.
   */
  scapiSchemas?: readonly ScapiSchemaDocument[];
  /** Prompt names to serve (`--prompts` / `SFCC_PROMPTS`, experimental), or `all`. Unset serves none. */
  prompts?: string[];
}
