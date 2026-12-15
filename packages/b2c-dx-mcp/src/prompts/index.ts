/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {GetPromptResult} from '@modelcontextprotocol/server';
import {getLogger} from '@salesforce/b2c-tooling-sdk/logging';
import {skillRead} from '../guidance.js';
import type {B2CDxMcpServer} from '../server.js';
import type {McpPrompt} from '../utils/types.js';
import {checkSetupPrompt} from './check-setup.js';

/**
 * Every prompt the server can serve. None is served unless `--prompts` names it (or `all`).
 * Keep this list short: each prompt is a user-facing command and a compatibility contract. Adding one, or serving one
 * by default, needs MCP maintainer review (see the Prompts section of the mcp-development skill).
 */
export const PROMPTS: readonly McpPrompt[] = [checkSetupPrompt];

export interface PromptRegistration {
  /** Names from `--prompts`; `all` selects every prompt. Unset or empty serves none. */
  enabled?: readonly string[];
  /** Names of the registered tools; a prompt needs all of its tools. */
  toolNames: ReadonlySet<string>;
  /** Reads a served skill file; throws when the catalog does not serve it. */
  readSkill: (uri: string) => string;
}

/** Messages for one `prompts/get`: the embedded skill (read fresh), then the instructions. */
export function promptMessages(
  prompt: McpPrompt,
  args: Record<string, string | undefined>,
  readSkill: (uri: string) => string,
): GetPromptResult {
  const skill = prompt.skill && {
    role: 'user' as const,
    content: {
      type: 'resource' as const,
      resource: {uri: prompt.skill, mimeType: 'text/markdown', text: readSkill(prompt.skill)},
    },
  };
  return {
    description: prompt.description,
    messages: [
      ...(skill ? [skill] : []),
      {role: 'user' as const, content: {type: 'text' as const, text: prompt.instructions(args)}},
    ],
  };
}

/**
 * Register the selected prompts whose tools and skill are available. The SDK declares the `prompts` capability only
 * when one is registered, so a server with none selected advertises no prompts at all.
 */
export function registerPrompts(
  server: B2CDxMcpServer,
  {enabled = [], toolNames, readSkill}: PromptRegistration,
  prompts: readonly McpPrompt[] = PROMPTS,
): string[] {
  const logger = getLogger();
  const all = enabled.includes('all');
  const known = new Set(prompts.map((prompt) => prompt.name));
  const unknown = enabled.filter((name) => name !== 'all' && !known.has(name));
  if (unknown.length > 0) {
    logger.warn({unknown, available: [...known]}, `Ignoring unknown prompt name(s): "${unknown.join('", "')}"`);
  }
  const registered: string[] = [];
  for (const prompt of prompts) {
    if (!all && !enabled.includes(prompt.name)) continue;
    const missingTools = prompt.tools.filter((tool) => !toolNames.has(tool));
    if (missingTools.length > 0) {
      logger.info({prompt: prompt.name, missingTools}, `Prompt "${prompt.name}" needs tools that are not enabled`);
      continue;
    }
    if (prompt.skill) {
      try {
        readSkill(prompt.skill);
      } catch {
        logger.warn({prompt: prompt.name, skill: prompt.skill}, `Prompt "${prompt.name}" skill is not available`);
        continue;
      }
    }
    server.addPrompt(prompt, (args) => {
      const result = promptMessages(prompt, args, readSkill);
      if (prompt.skill) server.recordContentRead('prompts/get', skillRead(prompt.skill));
      return result;
    });
    registered.push(prompt.name);
  }
  return registered;
}
