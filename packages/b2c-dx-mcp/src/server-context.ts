/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {LogEntryRefs} from './tools/diagnostics/log-entry-refs.js';
import {LogWatchRegistry} from './tools/diagnostics/log-watch-registry.js';
import {MrtLogWatchRegistry} from './tools/diagnostics/mrt-log-watch-registry.js';
import {DebugSessionRegistry} from './tools/diagnostics/session-registry.js';
import {ScapiExecutionRegistry} from './tools/scapi/execution-registry.js';
import type {UpdateCheck} from './update-check.js';

/**
 * Server-scoped persistent state that lives for the lifetime of the MCP
 * server process. Holds registries for stateful resources (debug sessions,
 * log watches) that need to span multiple tool invocations.
 *
 * ## Multi-agent / shared-state caveats
 *
 * One `ServerContext` is created per MCP server process. With the default
 * stdio transport, each MCP client connection spawns its own server
 * subprocess, so this state is naturally isolated per client/agent.
 *
 * If this server is ever wired up to a shared transport (e.g. HTTP with
 * multiple connected clients), `ServerContext` state would be shared
 * across all connected clients. Sub-agents that run within the same MCP
 * client would also share the same context. Tools that mutate registries
 * (like the debug tools) should not assume single-tenant access.
 *
 * The registries dedup on an internal stable key (host plus MCP-owned debugger client ID, hostname for
 * SFCC log watches, project/environment/origin for MRT log watches), so
 * multi-agent use is functional but agents may see each other's
 * sessions/watches via list tools.
 */
export class ServerContext {
  readonly debugSessions: DebugSessionRegistry;
  /** Short refs for Logs API entries in tool results, resolved by logs_get_entry. */
  readonly logEntryRefs = new LogEntryRefs();
  readonly logWatches: LogWatchRegistry;
  readonly mrtLogWatches: MrtLogWatchRegistry;
  readonly scapiExecutions: ScapiExecutionRegistry;
  /** Process-wide server update check, shared by every server instance. */
  readonly updateCheck?: UpdateCheck;

  constructor(options: {updateCheck?: UpdateCheck} = {}) {
    this.updateCheck = options.updateCheck;
    this.debugSessions = new DebugSessionRegistry();
    this.logWatches = new LogWatchRegistry();
    this.mrtLogWatches = new MrtLogWatchRegistry();
    this.scapiExecutions = new ScapiExecutionRegistry();
  }

  async destroyAll(): Promise<void> {
    await Promise.allSettled([
      this.debugSessions.destroyAll(),
      this.logWatches.destroyAll(),
      this.mrtLogWatches.destroyAll(),
      this.scapiExecutions.destroyAll(),
    ]);
  }
}
