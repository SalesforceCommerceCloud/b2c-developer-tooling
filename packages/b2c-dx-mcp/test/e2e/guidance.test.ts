/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/* eslint-disable no-await-in-loop -- Discovery pages and dependent reads must run in protocol order. */
import {createHash} from 'node:crypto';
import {expect} from 'chai';
import type {GuidanceRead, GuidancePage} from '@salesforce/b2c-tooling-sdk/guidance';
import {McpE2EClient} from './stdio-client.js';

interface GuidanceToolResult {
  isError?: boolean;
  content: {type: string; text: string}[];
  structuredContent: {result: GuidancePage | GuidanceRead; error?: {code: string; sections?: {id: string}[]}};
}

describe('guidance over real stdio', function () {
  this.timeout(30_000);
  let client: McpE2EClient;

  before(async () => {
    client = new McpE2EClient({args: ['--tools', 'skills_read', '--docs-topics', 'script-api']});
    await client.start();
  });

  after(async () => client.stop());

  async function call(args: Record<string, unknown>): Promise<GuidanceToolResult> {
    return (await client.call('tools/call', {name: 'skills_read', arguments: args})) as GuidanceToolResult;
  }

  it('keeps MCP resources available without skills_read and excludes shared collections', async () => {
    const restricted = new McpE2EClient({args: ['--tools', 'config_inspect']});
    await restricted.start();
    try {
      const {tools} = (await restricted.call('tools/list')) as {tools: {name: string}[]};
      expect(tools.map((tool) => tool.name)).to.deep.equal(['config_inspect']);
      const {resources} = (await restricted.call('resources/list')) as {resources: {uri: string}[]};
      expect(resources.map((resource) => resource.uri)).to.include.members([
        'skill://index',
        'skill://mcp/b2c-mcp-server/SKILL.md',
        'skill://mcp/b2c-mcp-config/SKILL.md',
        'skill://mcp/b2c-mcp-debugger/SKILL.md',
        'skill://mcp/b2c-mcp-scapi/SKILL.md',
        'skill://mcp/b2c-mcp-cip/SKILL.md',
      ]);
      for (const resource of resources) {
        const {contents} = (await restricted.call('resources/read', {uri: resource.uri})) as {
          contents: {text: string}[];
        };
        expect(contents[0].text.length).to.be.greaterThan(0);
        if (resource.uri === 'skill://index') {
          const links = [...contents[0].text.matchAll(/\]\((skill:\/\/[^)]+)\)/g)];
          expect(links.length).to.be.greaterThan(0);
          expect(links.every(([, uri]) => uri.startsWith('skill://mcp/'))).to.equal(true);
        }
      }
      const templates = (await restricted.call('resources/templates/list')) as {resourceTemplates: unknown[]};
      expect(templates.resourceTemplates).to.have.length(1);
      const root = (await restricted.call('resources/directory/read', {uri: 'skill://'})) as {
        resources: {uri: string}[];
      };
      expect(root.resources.map((resource) => resource.uri)).to.deep.equal(['skill://mcp']);
      // Joined onto the skills directory as a raw path, this would reach the unexposed b2c-cli collection.
      const escaped = await restricted.request('traversal', 'resources/read', {
        uri: 'skill://mcp/../b2c-cli/b2c-code/SKILL.md',
      });
      expect(escaped.error).to.exist;
      for (const id of [
        'b2c-cli/b2c-code',
        'b2c-ops/b2c-job-health',
        'b2c/b2c-onboarding',
        'storefront-next/sfnext-configuration',
      ]) {
        const response = await restricted.request(id, 'resources/read', {uri: `skill://${id}/SKILL.md`});
        expect(response.error, id).to.exist;
        const skill = await restricted.request(`get:${id}`, 'skills/get', {uri: `skill://${id}/SKILL.md`});
        expect(skill.error?.code, id).to.equal(-32_602);
      }
    } finally {
      await restricted.stop();
    }
  });

  it('advertises one concise read-only tool with title and an object-root output schema', async () => {
    const {tools} = (await client.call('tools/list')) as {
      tools: {
        name: string;
        title: string;
        description: string;
        inputSchema: {properties: Record<string, {description: string}>};
        outputSchema: {type: string};
        annotations: {readOnlyHint: boolean; openWorldHint: boolean};
      }[];
    };
    expect(tools.map((tool) => tool.name)).to.deep.equal(['skills_read']);
    expect(tools[0].title).to.equal('Read B2C Skills');
    expect(tools[0].annotations).to.include({readOnlyHint: true, openWorldHint: false});
    expect(tools[0].outputSchema.type).to.equal('object');
    expect(Buffer.byteLength(tools[0].description)).to.be.at.most(240);
    for (const property of Object.values(tools[0].inputSchema.properties))
      expect(Buffer.byteLength(property.description)).to.be.at.most(80);
  });

  it('recovers a missing section over stdio without reading the whole file', async () => {
    const uri = 'skill://b2c-cli/b2c-job/references/EXPORT.md';
    const failed = await call({uri, section: 'export-data-units'});
    expect(failed.isError).to.equal(true);
    const error = failed.structuredContent.error!;
    expect(error.code).to.equal('SECTION_NOT_FOUND');
    expect(error.sections!.map(({id}) => id)).to.include('available-data-units');
    const retry = await call({uri, section: 'available-data-units'});
    expect(retry.isError).not.to.equal(true);
    const result = retry.structuredContent.result as GuidanceRead;
    expect(result.content).to.include('campaigns_and_promotions');
    expect(result.content).not.to.include('Compact Results');
  });

  it('paginates the complete catalog without docs-topic restrictions or duplicate entries', async () => {
    const ids: string[] = [];
    let offset: number | undefined = 0;
    let total = 0;
    while (offset !== undefined) {
      const response = await call({offset});
      expect(response.isError).not.to.equal(true);
      expect(Buffer.byteLength(JSON.stringify(response))).to.be.lessThan(16 * 1024);
      expect(JSON.parse(response.content[0].text)).to.deep.equal(response.structuredContent);
      const page = response.structuredContent.result as GuidancePage;
      total = page.total;
      ids.push(...page.entries.map((entry) => entry.id));
      offset = page.nextOffset;
    }
    expect(ids.length).to.equal(total);
    expect(new Set(ids).size).to.equal(total);
    expect(new Set(ids.map((id) => id.split('/')[0]))).to.deep.equal(
      new Set(['b2c', 'b2c-cli', 'b2c-ops', 'cap-dev', 'mcp', 'storefront-next']),
    );
    expect(ids).to.include('mcp/b2c-mcp-server');
  });

  it('reads published MCP skills identically through resources and tools', async () => {
    for (const id of [
      'mcp/b2c-mcp-server',
      'mcp/b2c-mcp-cip',
      'mcp/b2c-mcp-logs',
      'mcp/b2c-mcp-debugger',
      'mcp/b2c-mcp-config',
      'mcp/b2c-mcp-scapi',
      'b2c-cli/b2c-code',
      'b2c-ops/b2c-production-triage',
      'b2c-ops/b2c-order-failure-triage',
    ]) {
      const response = await call({id});
      const initial = response.structuredContent.result as GuidanceRead;
      expect(initial.uri).to.equal(`skill://${id}/SKILL.md`);
      const native = (await client.call('resources/read', {uri: initial.uri})) as {contents: {text: string}[]};
      expect(response.isError).not.to.equal(true);
      expect(JSON.parse(response.content[0].text)).to.deep.equal(response.structuredContent);
      expect(initial.content).to.equal(native.contents[0].text);
      expect(initial.totalLength).to.equal(initial.content.length);
      const page = (await call({id, maxLength: 100})).structuredContent.result as GuidanceRead;
      expect(page).to.include({totalLength: initial.content.length, offset: 0, nextOffset: 100, truncated: true});
      const rest = (await call({id, offset: page.nextOffset})).structuredContent.result as GuidanceRead;
      expect(page.content + rest.content).to.equal(initial.content);
      expect(rest).not.to.have.any.keys('truncated', 'nextOffset');
      expect(initial).not.to.have.any.keys('hash', 'complete', 'nextCursor');
      const section = initial.sections[0].id;
      const selected = await call({id, section});
      expect((selected.structuredContent.result as GuidanceRead).content).to.match(/^#/);
      if (initial.references.length > 0) {
        const ref = await call({id, file: initial.references[0]});
        const refRead = ref.structuredContent.result as GuidanceRead;
        const resource = (await client.call('resources/read', {uri: refRead.uri})) as {contents: {text: string}[]};
        expect(resource.contents[0].text).to.equal(refRead.content);
      }
    }
    const templates = (await client.call('resources/templates/list')) as {resourceTemplates: {uriTemplate: string}[]};
    expect(templates.resourceTemplates[0].uriTemplate).to.equal('skill://{+path}');
  });

  it('returns structured errors without success-schema rejection and rejects resource traversal', async () => {
    const response = await call({id: 'mcp/unknown'});
    expect(response.isError).to.equal(true);
    expect(response.structuredContent.error?.code).to.equal('NOT_FOUND');
    // Escapes from the skills directory toward package files, raw and percent-encoded.
    for (const uri of [
      'skill://mcp/b2c-mcp-server/../../../../package.json',
      'skill://mcp/b2c-mcp-server/%2e%2e/%2e%2e/%2e%2e/%2e%2e/package.json',
      'skill://mcp/b2c-mcp-server/..%2F..%2F..%2F..%2Fpackage.json',
      'skill://mcp/b2c-mcp-server/references/../../../../../../../../etc/hosts',
    ]) {
      const result = await client.request(`traversal-${uri}`, 'resources/read', {uri});
      expect(result.error, uri).to.exist;
    }
    const conflicting = await call({id: 'mcp/b2c-mcp-server', query: 'deploy'});
    expect(conflicting.structuredContent.error?.code).to.equal('INVALID_REQUEST');
  });

  it('advertises an index and featured skills while the index discovers every skill URI', async () => {
    const listed = (await client.call('resources/list')) as {
      resources: {name: string; uri: string; description: string}[];
    };
    expect(listed.resources.map((resource) => resource.name).sort()).to.deep.equal([
      'b2c-mcp-cip',
      'b2c-mcp-claude-artifacts',
      'b2c-mcp-config',
      'b2c-mcp-debugger',
      'b2c-mcp-logs',
      'b2c-mcp-scapi',
      'b2c-mcp-server',
      'b2c-mcp-site-import',
      'b2c-setup',
      'skill-index',
    ]);
    for (const resource of listed.resources) {
      expect(resource.uri).to.equal(
        resource.name === 'skill-index'
          ? 'skill://index'
          : resource.name === 'b2c-setup'
            ? 'skill://b2c-cli/b2c-setup/SKILL.md'
            : `skill://mcp/${resource.name}/SKILL.md`,
      );
      expect(resource.description.length).to.be.within(1, 1024);
    }
    expect(Buffer.byteLength(JSON.stringify(listed))).to.be.lessThan(3700);
    const index = (await client.call('resources/read', {uri: 'skill://index'})) as {contents: {text: string}[]};
    expect(Buffer.byteLength(index.contents[0].text)).to.be.lessThan(24 * 1024);
    const links = [...index.contents[0].text.matchAll(/\[([^\]]+)\]\((skill:\/\/[^)]+)\)/g)];
    const directory = (await call({})).structuredContent.result as GuidancePage;
    expect(links.length).to.equal(directory.total);
    expect(new Set(links.map(([, id]) => id)).size).to.equal(directory.total);
    expect(index.contents[0].text).not.to.include('mcp/pwa-kit');
    for (const [, id, uri] of links) {
      const response = await call({uri});
      expect(response.isError).not.to.equal(true);
      const read = response.structuredContent.result as GuidanceRead;
      expect(read.id).to.equal(id);
      expect(read.uri).to.equal(uri);
      const native = (await client.call('resources/read', {uri})) as {contents: {text: string}[]};
      expect(native.contents[0].text.startsWith(read.content)).to.equal(true);
    }
  });

  it('serves the skills extension with digests matching resource bytes', async () => {
    const capabilities = client.initializeResult?.capabilities as {extensions?: Record<string, unknown>};
    expect(capabilities.extensions).to.have.property('io.modelcontextprotocol/skills');
    const {skills} = (await client.call('skills/list')) as {
      skills: {uri: string; frontmatter: {name: string}; resources: {uri: string; digest: string; size: number}[]}[];
    };
    expect(skills.map((skill) => skill.frontmatter.name).sort()).to.deep.equal([
      'b2c-mcp-cip',
      'b2c-mcp-claude-artifacts',
      'b2c-mcp-config',
      'b2c-mcp-debugger',
      'b2c-mcp-logs',
      'b2c-mcp-scapi',
      'b2c-mcp-server',
      'b2c-mcp-site-import',
      'b2c-setup',
    ]);
    for (const skill of skills) {
      const collection = skill.frontmatter.name === 'b2c-setup' ? 'b2c-cli' : 'mcp';
      expect(skill.uri).to.equal(`skill://${collection}/${skill.frontmatter.name}/SKILL.md`);
      expect(skill.resources.map((resource) => resource.uri)).to.include(skill.uri);
      for (const resource of skill.resources) {
        const {contents} = (await client.call('resources/read', {uri: resource.uri})) as {contents: {text: string}[]};
        const bytes = Buffer.from(contents[0].text, 'utf8');
        expect(resource.size, resource.uri).to.equal(bytes.length);
        expect(resource.digest, resource.uri).to.equal(`sha256:${createHash('sha256').update(bytes).digest('hex')}`);
      }
    }
    const unlisted = (await client.call('skills/get', {uri: 'skill://b2c-cli/b2c-config/SKILL.md'})) as {
      skill: {uri: string; frontmatter: {name: string}};
    };
    expect(unlisted.skill).to.include({uri: 'skill://b2c-cli/b2c-config/SKILL.md'});
    expect(unlisted.skill.frontmatter.name).to.equal('b2c-config');
    for (const [method, params] of [
      ['skills/get', {uri: 'skill://mcp/b2c-mcp-missing/SKILL.md'}],
      ['skills/get', {uri: 'skill://mcp/b2c-mcp-scapi/references/jobs.md'}],
      ['skills/get', {uri: 'skill://index'}],
      ['skills/list', {cursor: 'next'}],
    ] as const) {
      const response = await client.request(`${method}:${JSON.stringify(params)}`, method, params);
      expect(response.error?.code, JSON.stringify(params)).to.equal(-32_602);
    }
  });

  it('browses skill directories down to files that resources/read serves', async () => {
    const capabilities = client.initializeResult?.capabilities as {extensions?: Record<string, unknown>};
    expect(capabilities.extensions?.['io.modelcontextprotocol/skills']).to.deep.equal({directoryRead: true});
    type Listing = {resources: {uri: string; name: string; mimeType: string; size?: number}[]};
    const list = async (uri: string) => (await client.call('resources/directory/read', {uri})) as Listing;
    const collections = (await list('skill://')).resources;
    expect(collections.map((entry) => entry.uri)).to.include.members(['skill://b2c-cli', 'skill://mcp']);
    expect(collections.every((entry) => entry.mimeType === 'inode/directory')).to.equal(true);
    expect((await list('skill://mcp')).resources.map((entry) => entry.uri)).to.include('skill://mcp/b2c-mcp-scapi');
    const skill = (await list('skill://mcp/b2c-mcp-scapi')).resources;
    expect(skill.map((entry) => entry.uri)).to.include.members([
      'skill://mcp/b2c-mcp-scapi/SKILL.md',
      'skill://mcp/b2c-mcp-scapi/references',
    ]);
    const references = (await list('skill://mcp/b2c-mcp-scapi/references')).resources;
    expect(references.length).to.be.greaterThan(0);
    for (const file of references) {
      expect(file.mimeType).to.equal('text/markdown');
      const {contents} = (await client.call('resources/read', {uri: file.uri})) as {contents: {text: string}[]};
      expect(Buffer.byteLength(contents[0].text), file.uri).to.equal(file.size);
    }
    const asFile = await client.request('read-dir', 'resources/read', {uri: 'skill://mcp/b2c-mcp-scapi/references'});
    expect(asFile.error?.message).to.include('resources/directory/read');
    for (const [uri, params] of [
      ['skill://mcp/b2c-mcp-scapi/SKILL.md', {}],
      ['skill://mcp/b2c-mcp-missing', {}],
      ['skill://mcp', {cursor: 'next'}],
    ] as const) {
      const response = await client.request(`dir:${uri}`, 'resources/directory/read', {uri, ...params});
      expect(response.error?.code, uri).to.equal(-32_602);
    }
  });

  it('finds deploy workflows with a lean default search', async () => {
    const response = await call({query: 'deploy cartridges'});
    const page = response.structuredContent.result as GuidancePage;
    expect(page.kind).to.equal('search');
    expect(page.entries.length).to.be.at.most(5);
    expect(page.entries.map((entry) => entry.id)).to.include('b2c-cli/b2c-code');
  });
});
