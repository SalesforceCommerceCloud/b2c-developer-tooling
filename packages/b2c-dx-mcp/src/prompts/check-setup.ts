/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {z} from 'zod';
import type {McpPrompt} from '../utils/types.js';

/** Read-only setup check: what instance, project and auth this server resolves, and what is missing. */
export const checkSetupPrompt: McpPrompt = {
  name: 'check-setup',
  title: 'Check B2C setup',
  description: 'Check which instance, project, and sign-in this server will use, and what is missing.',
  arguments: {
    goal: z.string().optional().describe('What you want to do next, such as deploy code or query analytics.'),
  },
  tools: ['config_inspect'],
  skill: 'skill://mcp/b2c-mcp-config/SKILL.md',
  instructions: ({goal}) =>
    [
      `Check the B2C Commerce setup this MCP server will use${goal ? ` to ${goal}` : ''}.`,
      'Run config_inspect, then tell me which instance and project it resolves, how it will authenticate,',
      'and anything missing or misconfigured, with the fix for each. Follow the attached skill.',
      'Do not edit configuration files or call tools that change the instance.',
    ].join(' '),
};
