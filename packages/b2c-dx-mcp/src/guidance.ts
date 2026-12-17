/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {ProtocolError, ProtocolErrorCode, ResourceNotFoundError} from '@modelcontextprotocol/server';
import type {Skill, SkillSource} from '@modelcontextprotocol/server/ext/skills';
import {
  GuidanceError,
  GUIDANCE_INDEX_URI,
  loadBundledGuidanceCatalog,
  type GuidanceCatalog,
  type GuidanceSkill,
} from '@salesforce/b2c-tooling-sdk/guidance';
import {z} from 'zod';
import type {B2CDxMcpServer} from './server.js';
import {TOOLSETS} from './utils/constants.js';
import type {ContentRead, McpTool, ToolResult} from './utils/types.js';

const inputSchema = {
  workspace: z
    .enum(['cartridges', 'sfra', 'pwa-kit-v3', 'storefront-next'])
    .optional()
    .describe('Optional storefront ranking preference; no project detection.'),
  query: z.string().trim().min(1).max(512).optional().describe('Search skills; returns five hits by default.'),
  id: z.string().min(1).max(256).optional().describe('Exact skill ID from discovery.'),
  uri: z.string().max(1024).optional().describe('Skill resource URI; replaces id and file.'),
  file: z.string().max(512).optional().describe('Relative reference path listed by an entrypoint.'),
  section: z.string().max(256).optional().describe('Exact heading ID returned by a read.'),
  collection: z.string().max(128).optional().describe('Filter by collection.'),
  limit: z.number().int().min(1).max(20).optional().describe('Page size: directory 20, search 5; maximum 20.'),
  maxLength: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Read character limit; defaults to the full file or section.'),
  offset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Entry offset for discovery; character offset for reads. Default 0.'),
};

const collectionSchema = z.object({
  id: z.string(),
  title: z.string(),
});
const pageFields = {
  collections: z.array(collectionSchema),
  entries: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
      uri: z.string(),
      score: z.number().optional(),
    }),
  ),
  total: z.number().int(),
  offset: z.number().int(),
  nextOffset: z.number().int().optional(),
};
const outputSchema = {
  result: z.discriminatedUnion('kind', [
    z.object({kind: z.enum(['directory', 'search']), ...pageFields}),
    z.object({
      kind: z.literal('read'),
      id: z.string(),
      uri: z.string(),
      source: z.string(),
      content: z.string(),
      totalLength: z.number().int(),
      offset: z.number().int(),
      truncated: z.boolean().optional(),
      nextOffset: z.number().int().optional(),
      sections: z.array(z.object({id: z.string(), title: z.string()})),
      references: z.array(z.string()),
    }),
  ]),
};

function catalogLoader(collections?: readonly string[]): () => GuidanceCatalog {
  let catalog: GuidanceCatalog | undefined;
  return () => {
    catalog ??= loadBundledGuidanceCatalog({allowNonGa: true, collections});
    return catalog;
  };
}

function errorResult(error: unknown): ToolResult {
  const detail =
    error instanceof GuidanceError
      ? error
      : new GuidanceError('SKILLS_UNAVAILABLE', 'Packaged skills are unavailable. Rebuild or reinstall the MCP.');
  const structuredContent = {
    error: {
      code: detail.code,
      message: detail.message,
      ...(detail.sections
        ? {sections: detail.sections}
        : {suggestions: ['Use skills_read({}) to discover available IDs.']}),
    },
  };
  return {isError: true, structuredContent, content: [{type: 'text', text: JSON.stringify(structuredContent)}]};
}

/** Read-only guidance does not load instance configuration or credentials. */
export function createGuidanceTool(): McpTool {
  const getCatalog = catalogLoader();
  return {
    name: 'skills_read',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    title: 'Read B2C Skills',
    alwaysLoad: true,
    description:
      'Read B2C skills: b2c (development), b2c-cli, b2c-ops (operations), b2c-agentic (Agentic Commerce Search, Shopper Agent), storefront-next, mcp (setup/workflows); fallback for skill:// resources, full catalog. No args lists; query searches; collection filters; id or uri reads.',
    inputSchema,
    outputSchema,
    toolsets: [...TOOLSETS],
    async handler(args, context) {
      const parsed = z.object(inputSchema).strict().safeParse(args);
      if (!parsed.success)
        return errorResult(
          new GuidanceError(
            'INVALID_REQUEST',
            parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
          ),
        );
      try {
        const result = getCatalog().read(parsed.data);
        if (result.kind === 'read') {
          context?.recordContentRead?.({
            ...skillRead(result.uri),
            ...(parsed.data.section && {section: parsed.data.section}),
            offset: result.offset,
          });
        }
        const structuredContent = {result};
        return {structuredContent, content: [{type: 'text', text: JSON.stringify(structuredContent)}]};
      } catch (error) {
        return errorResult(error);
      }
    },
  };
}

/** `skill://<collection>/<entry>/<path>` identifies entry `<collection>/<entry>`; `skill://index` is `index`. */
/** Telemetry record for a skill file returned to the client. */
export function skillRead(uri: string): ContentRead {
  const [collection, entry] = uri.slice('skill://'.length).split('/');
  return {contentType: 'skill', contentId: entry ? `${collection}/${entry}` : collection, contentUri: uri};
}

function protocolError(error: unknown): ProtocolError {
  const detail =
    error instanceof GuidanceError
      ? error
      : new GuidanceError('SKILLS_UNAVAILABLE', 'Packaged skills are unavailable.');
  return new ProtocolError(ProtocolErrorCode.InvalidParams, detail.message, {code: detail.code});
}

function invalidCursor(): ProtocolError {
  return new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid cursor.');
}

/** `undefined` for URIs the catalog does not serve; other catalog failures keep their code. */
function servedOrUndefined<T>(load: () => T): T | undefined {
  try {
    return load();
  } catch (error) {
    if (error instanceof GuidanceError && ['INVALID_PATH', 'INVALID_URI', 'NOT_FOUND'].includes(error.code))
      return undefined;
    throw protocolError(error);
  }
}

/** Same shape as the SDK's `Skill`; SDK interfaces only lack its loose index signature. */
const asSkill = (skill: GuidanceSkill): Skill => skill as Skill;

/** The bundled catalog as an SDK skill source. Every listing fits one page, so any cursor is invalid. */
function catalogSkillSource(catalog: GuidanceCatalog, server: B2CDxMcpServer): SkillSource {
  return {
    async list({cursor}) {
      if (cursor !== undefined) throw invalidCursor();
      // Featured skills only; skills/get answers for every served skill.
      return {skills: catalog.skills().map((skill) => asSkill(skill))};
    },
    async get(uri) {
      const skill = servedOrUndefined(() => catalog.skill(uri));
      if (!skill) return;
      server.recordContentRead('skills/get', skillRead(skill.uri));
      return asSkill(skill);
    },
    async read(uri) {
      if (catalog.directory(uri)) {
        throw new ResourceNotFoundError(uri, `${uri} is a directory; use resources/directory/read.`);
      }
      const text = servedOrUndefined(() => catalog.readResource(uri));
      if (text !== undefined) server.recordContentRead('resources/read', skillRead(uri));
      return text === undefined ? undefined : {text, mimeType: 'text/markdown'};
    },
    async readDirectory(uri, {cursor}) {
      const children = catalog.directory(uri);
      if (children && cursor !== undefined) throw invalidCursor();
      return children && {resources: children};
    },
    async listResources() {
      return [
        {
          name: 'skill-index',
          uri: GUIDANCE_INDEX_URI,
          title: 'B2C Skill Index',
          description: 'Available skills by collection, with summaries and file URIs.',
          mimeType: 'text/markdown',
        },
        ...catalog.resources(),
      ];
    },
  };
}

/**
 * Serve the catalog through the MCP skills extension (SEP-2640): skills/list and skills/get, the `skill://` resource
 * template, resources/directory/read, and an index plus featured skills in resources/list. Returns a reader over the
 * same catalog.
 */
export function registerGuidanceResources(server: B2CDxMcpServer, includeSharedSkills = true): (uri: string) => string {
  const catalog = catalogLoader(includeSharedSkills ? undefined : ['mcp'])();
  server.serveSkills(catalogSkillSource(catalog, server));
  // The same catalog, for prompts that embed a skill.
  return (uri) => catalog.readResource(uri);
}
