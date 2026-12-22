/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {mkdtempSync, rmSync, readFileSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  runScapiCode,
  loadScapiSnippets,
  loadBuiltinScapiSnippets,
  saveScapiSnippet,
  createScapiRequest,
  loadScapiSchemas,
  type ScapiSnippet,
} from '@salesforce/b2c-tooling-sdk/scapi';

const snippet: ScapiSnippet = {
  name: 'user/inspect-product',
  description: 'Inspect a product.',
  effect: 'read',
  inputSchema: {type: 'object', required: ['id'], properties: {id: {type: 'string'}}, additionalProperties: false},
  code: `async (input) => scapi.request({method: 'GET', path: '/product/products/v1/organizations/' + organizationId + '/products/' + encodeURIComponent(input.id)})`,
};

async function rejects(run: () => Promise<unknown>, message: string) {
  let caught;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).to.be.instanceOf(Error);
  expect(String(caught)).to.include(message);
}

describe('SCAPI snippets', () => {
  it('reviews successful and failed runs in a stable window with continuation', async () => {
    const result = (await runScapiCode({
      input: {from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z', jobId: 'Import', limit: 1},
      code: `async (input) => codemode.run('builtin/job-execution-review', input)`,
      request: async (args) => {
        const request = args as {path: string; body: {query: unknown; limit: number}};
        expect(request.path).to.include('job-execution-search');
        expect(request.body.query).to.deep.equal({
          filteredQuery: {
            query: {termQuery: {fields: ['jobId'], operator: 'is', values: ['Import']}},
            filter: {rangeFilter: {field: 'startTime', from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z'}},
          },
        });
        expect(request.body.limit).to.equal(1);
        return {
          ok: true,
          data: {total: 2, hits: [{id: 'first', jobId: 'Import', status: 'OK', logFilePath: '/Sites/LOGS/run.log'}]},
        };
      },
    })) as {total: number; nextOffset: number; executions: object[]};
    expect(result).to.include({total: 2, nextOffset: 1});
    expect(result.executions[0]).to.include({status: 'OK', logFilePath: '/Sites/LOGS/run.log'});
  });

  it('projects a bounded step page for an exact execution', async () => {
    const result = (await runScapiCode({
      input: {jobId: 'Import A', executionId: '123', offset: 1, limit: 1},
      code: `async (input) => codemode.run('builtin/job-execution-inspect', input)`,
      request: async (args) => {
        expect((args as {path: string}).path).to.include('/jobs/Import%20A/executions/123');
        return {
          ok: true,
          data: {
            id: '123',
            logFilePath: 'Logs/jobs/a.log',
            stepExecutions: [
              {stepId: 'first'},
              {stepId: 'second', itemWriteCount: 4, executionScope: 'SiteA'},
              {stepId: 'third'},
            ],
          },
        };
      },
    })) as {steps: object[]};
    expect(result).to.include({totalSteps: 3, returned: 1, nextOffset: 2, logFilePath: 'Logs/jobs/a.log'});
    expect(result.steps).to.deep.equal([{stepId: 'second', itemWriteCount: 4, executionScope: 'SiteA'}]);
  });

  it('pages the order list to count statuses and samples only safe fields', async () => {
    const order = (orderNo: string, status: string) => ({
      orderNo,
      status,
      creationDate: '2026-09-01T12:00:00.000Z',
      paymentStatus: 'not_paid',
      exportStatus: 'not_exported',
      customerInfo: {email: 'shopper@example.com'},
      billingAddress: {address1: '1 Main St'},
      productItems: [{productId: 'shirt'}, {productId: 'shirt'}, {productId: 'hat'}],
    });
    const offsets: number[] = [];
    const result = (await runScapiCode({
      input: {from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z', sampleStatuses: ['failed'], sampleSize: 1},
      code: `async (input) => codemode.run('builtin/order-status-sample', input)`,
      request: async (args) => {
        const {query} = args as {query: {offset: number; limit: number; creationDateFrom: string}};
        expect(query.creationDateFrom).to.equal('2026-09-01T00:00:00Z');
        offsets.push(query.offset);
        // Recorded: a full page holds `limit` orders, and the response has no total.
        if (query.offset === 0) {
          return {
            ok: true,
            data: {data: Array.from({length: 200}, (_, i) => order(`A${i}`, i < 2 ? 'failed' : 'new'))},
          };
        }
        return {ok: true, data: {data: [order('B1', 'completed')]}};
      },
    })) as {complete: boolean; samples: object[]; scanned: number; statusCounts: Record<string, number>};
    expect(offsets).to.deep.equal([0, 200]);
    expect(result).to.include({scanned: 201, complete: true});
    expect(result.statusCounts).to.deep.equal({failed: 2, new: 198, completed: 1});
    expect(result.samples).to.deep.equal([
      {
        orderNo: 'A0',
        status: 'failed',
        creationDate: '2026-09-01T12:00:00.000Z',
        paymentStatus: 'not_paid',
        exportStatus: 'not_exported',
        productIds: ['shirt', 'hat'],
      },
    ]);
  });

  it('stops at maxOrders and returns where to continue', async () => {
    const result = (await runScapiCode({
      input: {from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z', maxOrders: 150},
      code: `async (input) => codemode.run('builtin/order-status-sample', input)`,
      request: async (args) => {
        const {query} = args as {query: {limit: number}};
        expect(query.limit).to.equal(150);
        return {ok: true, data: {data: Array.from({length: 150}, (_, i) => ({orderNo: String(i), status: 'new'}))}};
      },
    })) as {complete: boolean; nextOffset: number};
    expect(result).to.include({complete: false, nextOffset: 150});
  });

  it('identifies active versions outside the returned page and preserves activation timestamps', async () => {
    const result = (await runScapiCode({
      input: {limit: 1},
      code: `async (input) => codemode.run('builtin/code-version-inspect', input)`,
      request: async () => ({
        ok: true,
        data: {
          data: [
            {id: 'old', rollback: true, activationTime: '2026-09-01T00:00:00Z'},
            {id: 'current', active: true},
          ],
        },
      }),
    })) as {active: string[]; versions: object[]};
    expect(result).to.include({total: 2, nextOffset: 1});
    expect(result.active).to.deep.equal(['current']);
    expect(result.versions[0]).to.include({activationTime: '2026-09-01T00:00:00Z'});
  });

  it('keeps site cartridge order and distinguishes omitted paths from missing cartridges', async () => {
    for (const cartridges of ['custom:base', undefined]) {
      const result = (await runScapiCode({
        input: {siteId: 'SiteA', expectedCartridges: ['custom', 'missing']},
        code: `async (input) => codemode.run('builtin/site-cartridge-inspect', input)`,
        request: async () => ({ok: true, data: {id: 'SiteA', cartridges, siteCatalogId: 'storefront'}}),
      })) as {cartridges?: string[]; missing: string[] | null};
      expect(result.missing).to.deep.equal(cartridges ? ['missing'] : null);
      if (cartridges) expect(result.cartridges).to.deep.equal(['custom', 'base']);
    }
  });

  it('projects object type attributes from search with enum values and continuation', async () => {
    type Req = {method: string; path: string; body: {query: {boolQuery: {must: unknown[]}}}};
    const requests: Req[] = [];
    const result = (await runScapiCode({
      input: {objectType: 'Product', custom: true, ids: ['c_color'], limit: 1},
      code: `async (input) => codemode.run('builtin/object-type-attributes-inspect', input)`,
      request: async (req) => {
        requests.push(req as Req);
        return {
          ok: true,
          data: {
            total: 2,
            hits: [
              {
                id: 'color',
                effectiveId: 'c_color',
                valueType: 'enum_of_string',
                displayName: {default: 'Color'},
                valueDefinitions: [{value: 'red', displayValue: {default: 'Red'}}],
              },
            ],
          },
        };
      },
    })) as {attributes: object[]; nextOffset?: number};
    expect(requests[0].method).to.equal('POST');
    expect(requests[0].path).to.match(/\/system\/object-types\/Product\/attribute-definition-search$/);
    expect(requests[0].body.query.boolQuery.must).to.deep.equal([
      {termQuery: {fields: ['system'], operator: 'is', values: [false]}},
      {termQuery: {fields: ['id'], operator: 'one_of', values: ['color']}},
    ]);
    expect(result.attributes[0]).to.deep.equal({
      id: 'c_color',
      valueType: 'enum_of_string',
      displayName: 'Color',
      values: [{value: 'red', label: 'Red'}],
    });
    expect(result.nextOffset).to.equal(1);
  });

  it('creates, groups, and verifies a custom attribute without replacing existing ones', async () => {
    const calls: string[] = [];
    const result = (await runScapiCode({
      input: {objectType: 'Product', attributeId: 'c_fabric', valueType: 'string', groupId: 'materials'},
      code: `async (input) => codemode.run('builtin/attribute-create-and-group', input)`,
      request: async (options) => {
        const req = options as {method: string; path: string};
        calls.push(`${req.method} ${req.path.split('/object-types/')[1]}`);
        if (req.method === 'GET' && calls.length === 1) return {ok: false, status: 404, data: {}};
        if (req.method === 'GET' && req.path.endsWith('/attribute-groups/materials')) {
          return {ok: false, status: 404, data: {}};
        }
        if (req.method === 'GET') return {ok: true, data: {id: 'fabric', effectiveId: 'c_fabric', valueType: 'string'}};
        return {ok: true, status: req.method === 'PUT' ? 201 : 200, data: {}};
      },
    })) as {state: string; group?: object};
    expect(calls).to.deep.equal([
      'GET Product/attribute-definitions/fabric',
      'PUT Product/attribute-definitions/fabric',
      'GET Product/attribute-groups/materials',
      'PUT Product/attribute-groups/materials',
      'PUT Product/attribute-groups/materials/attribute-definitions/fabric',
      'GET Product/attribute-definitions/fabric',
    ]);
    expect(result).to.deep.include({state: 'verified', group: {id: 'materials', created: true}});

    const existing = await runScapiCode({
      input: {objectType: 'Product', attributeId: 'fabric', valueType: 'string'},
      code: `async (input) => codemode.run('builtin/attribute-create-and-group', input)`,
      request: async () => ({ok: true, data: {id: 'fabric'}}),
    });
    expect(existing).to.deep.equal({state: 'exists', id: 'c_fabric', changed: false});
  });

  it('preserves upstream errors from operational snippets', async () => {
    for (const [name, input] of [
      ['job-execution-review', {from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z'}],
      ['job-execution-inspect', {jobId: 'a', executionId: 'b'}],
      ['code-version-inspect', {}],
      ['site-cartridge-inspect', {siteId: 'a'}],
      ['object-type-attributes-inspect', {objectType: 'Product'}],
    ] as const) {
      const result = await runScapiCode({
        input,
        code: `async (input) => codemode.run('builtin/${name}', input)`,
        request: async () => ({ok: false, status: 403, data: {detail: 'Access denied'}}),
      });
      expect(result).to.deep.include({ok: false, status: 403, data: {detail: 'Access denied'}});
    }
  });

  it("merges one client's CORS origins, keeps other clients, and verifies the saved state", async () => {
    const calls: {method: string; body?: unknown}[] = [];
    let saved = {
      corsClientPreferences: [
        {clientId: 'shop', origins: ['https://a.example.com']},
        {clientId: 'other', origins: ['https://b.example.com']},
      ],
    };
    const result = (await runScapiCode({
      input: {siteId: 'SiteA', clientId: 'shop', add: ['https://c.example.com', 'https://a.example.com']},
      code: `async (input) => codemode.run('builtin/cors-preferences-update', input)`,
      request: async (options) => {
        const {method, body} = options as {method: string; body?: typeof saved};
        calls.push({method, body});
        if (method === 'PUT' && body) saved = body;
        return {ok: true, status: method === 'PUT' ? 201 : 200, data: saved};
      },
    })) as Record<string, unknown>;
    expect(calls.map((c) => c.method)).to.deep.equal(['GET', 'PUT', 'GET']);
    expect(calls[1].body).to.deep.equal({
      corsClientPreferences: [
        {clientId: 'shop', origins: ['https://a.example.com', 'https://c.example.com']},
        {clientId: 'other', origins: ['https://b.example.com']},
      ],
    });
    expect(result).to.deep.include({
      state: 'verified',
      added: ['https://c.example.com'],
      otherClients: 1,
      writeStatus: 201,
    });
  });

  it('skips unchanged CORS writes and clears the site when the last origin is removed', async () => {
    const methods: string[] = [];
    const only = {corsClientPreferences: [{clientId: 'shop', origins: ['https://a.example.com']}]};
    const unchanged = await runScapiCode({
      input: {siteId: 'SiteA', clientId: 'shop', add: ['https://a.example.com']},
      code: `async (input) => codemode.run('builtin/cors-preferences-update', input)`,
      request: async () => ({ok: true, status: 200, data: only}),
    });
    expect(unchanged).to.include({state: 'unchanged'});
    const removed = await runScapiCode({
      input: {siteId: 'SiteA', clientId: 'shop', remove: ['https://a.example.com']},
      code: `async (input) => codemode.run('builtin/cors-preferences-update', input)`,
      request: async (options) => {
        const {method} = options as {method: string};
        methods.push(method);
        return {ok: true, status: method === 'DELETE' ? 204 : 200, data: methods.length > 1 ? {} : only};
      },
    });
    expect(methods).to.deep.equal(['GET', 'DELETE', 'GET']);
    expect(removed).to.deep.include({state: 'verified', origins: [], otherClients: 0});
  });

  it('starts a rules evaluation, polls in_progress status, and pages matched products', async () => {
    const calls: {method: string; body?: unknown}[] = [];
    const statuses = ['success', 'in_progress', 'success'];
    const result = (await runScapiCode({
      input: {catalogId: 'cat', categoryId: 'sale', limit: 2},
      code: `async (input) => codemode.run('builtin/category-rules-run', input)`,
      request: async (options) => {
        const {method, body} = options as {method: string; body?: unknown};
        calls.push({method, body});
        if (method === 'POST') return {ok: true, status: 202};
        const jobStatus = statuses.shift();
        return {
          ok: true,
          status: 200,
          data: {type: 'evaluation', jobStatus, matchedCount: 3, productIds: ['p1', 'p2']},
        };
      },
    })) as Record<string, unknown>;
    expect(calls.map((c) => c.method)).to.deep.equal(['GET', 'POST', 'GET', 'GET']);
    expect(calls[1].body).to.deep.equal({evaluation: true});
    expect(result).to.deep.include({state: 'success', started: true, matchedCount: 3, nextOffset: 2});
    expect(result).to.not.have.property('continuation');
  });

  it('refuses to start rules while a run is in progress and returns a continuation when polls run out', async () => {
    const running = {ok: true, status: 200, data: {type: 'execution', jobStatus: 'inProgress'}};
    const refused = await runScapiCode({
      input: {catalogId: 'cat', categoryId: 'sale', execute: true},
      code: `async (input) => codemode.run('builtin/category-rules-run', input)`,
      request: async () => running,
    });
    expect(refused).to.include({state: 'already_running'});
    let polls = 0;
    const pending = await runScapiCode({
      input: {catalogId: 'cat', categoryId: 'sale', statusOnly: true, polls: 2},
      code: `async (input) => codemode.run('builtin/category-rules-run', input)`,
      request: async () => {
        polls++;
        return running;
      },
    });
    expect(polls).to.equal(2);
    expect(pending).to.deep.include({
      state: 'running',
      started: false,
      continuation: {catalogId: 'cat', categoryId: 'sale', statusOnly: true, polls: 2},
    });
  });

  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'b2c-snippets-'));
  });
  afterEach(() => rmSync(directory, {recursive: true, force: true}));

  it('persists only source and metadata, preserves namespaces, and refuses overwrites', () => {
    saveScapiSnippet(snippet, directory);
    const loaded = loadScapiSnippets(directory);
    expect(loaded.map((s) => s.name)).to.include.members(['builtin/create-product', snippet.name]);
    expect(loaded.find((s) => s.name === snippet.name)).to.include({code: snippet.code});
    expect(() => saveScapiSnippet(snippet, directory)).to.throw('SCAPI_SNIPPET_EXISTS');
    for (const name of ['builtin/inspect-product', 'user/../escape', 'user/x/y']) {
      expect(() => saveScapiSnippet({...snippet, name}, directory)).to.throw();
    }
    expect(readdirSync(directory)).to.deep.equal(['inspect-product.json']);
    expect(Object.keys(JSON.parse(readFileSync(join(directory, 'inspect-product.json'), 'utf8')))).to.have.members([
      'name',
      'description',
      'effect',
      'code',
      'inputSchema',
      'savedAt',
    ]);
  });

  it('discovers metadata without code and describes the exact saved source offline', async () => {
    saveScapiSnippet(snippet, directory);
    const result = await runScapiCode({
      snippets: loadScapiSnippets(directory),
      code: `async () => ({
      matches: await codemode.search('inspect product'), detail: await codemode.describe('user/inspect-product')})`,
    });
    const value = result as {matches: {results: object[]}; detail: ScapiSnippet};
    expect(value.matches.results).not.to.be.empty;
    for (const match of value.matches.results) expect(match).not.to.have.property('code');
    expect(value.detail.code).to.equal(snippet.code);
  });

  it('rejects invocation in discovery and names missing dependencies', async () => {
    await rejects(
      () => runScapiCode({code: `async () => codemode.run('builtin/failed-job-triage', {})`}),
      'Use scapi_execute',
    );
    await rejects(
      () => runScapiCode({request: async () => null, code: `async () => codemode.run('user/missing', {})`}),
      'SCAPI_SNIPPET_NOT_FOUND',
    );
  });

  it('validates required inputs, formats and page bounds before any request', async () => {
    let calls = 0;
    const invalid = [
      ['builtin/create-product', undefined],
      ['builtin/create-product', null],
      ['builtin/create-product', {}],
      ['builtin/create-product', {productId: 'a', catalogId: 'b', category: {catalogId: 'storefront'}}],
      ['builtin/create-product', {productId: 'a', catalogId: 'b', offline: 'false'}],
      ['builtin/create-product', {productId: 'a', catalogId: 'b', name: ''}],
      ['builtin/create-product', {productId: 'a', catalogId: 'b', unexpected: true}],
      ['builtin/campaign-promotions', {campaignId: 'a', limit: 13}],
      ['builtin/failed-job-triage', {from: 'bad', to: 'bad'}],
    ];
    for (const [name, input] of invalid) {
      await rejects(
        () =>
          runScapiCode({
            input,
            request: async () => {
              calls++;
            },
            code: `async (input) => codemode.run('${name}', input)`,
          }),
        'SCAPI_SNIPPET_INPUT',
      );
    }
    expect(calls).to.equal(0);
  });

  it('passes intermediate values between nested snippets using the current target', async () => {
    const paths: string[] = [];
    const result = await runScapiCode({
      organizationId: 'f_ecom_zzzz_001',
      snippets: [
        snippet,
        {
          ...snippet,
          name: 'user/compose',
          code: `async (input) => {
        const first = await codemode.run('user/inspect-product', input);
        return codemode.run('user/inspect-product', {id: first.data.relatedId});
      }`,
        },
      ],
      input: {id: 'first'},
      code: `async (input) => codemode.run('user/compose', input)`,
      request: async (options) => {
        paths.push((options as {path: string}).path);
        return {ok: true, status: 200, data: {relatedId: 'second'}};
      },
    });
    expect(result).to.have.property('ok', true);
    expect(paths).to.deep.equal(
      ['first', 'second'].map((id) => `/product/products/v1/organizations/f_ecom_zzzz_001/products/${id}`),
    );
  });

  it('shares the request budget across repeated named calls', async () => {
    let calls = 0;
    await rejects(
      () =>
        runScapiCode({
          snippets: [snippet],
          request: async () => {
            calls++;
            return {};
          },
          code: `async () => { for (let i = 0; i < 21; i++) await codemode.run('user/inspect-product', {id: String(i)}); }`,
        }),
      'SCAPI_CALL_LIMIT',
    );
    expect(calls).to.equal(20);
  });

  it('bounds recursive snippets and requires awaiting them', async () => {
    const snippets = [{...snippet, name: 'user/recurse', code: `async (input) => codemode.run('user/recurse', input)`}];
    await rejects(
      () =>
        runScapiCode({snippets, request: async () => null, code: `async () => codemode.run('user/recurse', {id:'a'})`}),
      'SCAPI_SNIPPET_LIMIT',
    );
    await rejects(
      () =>
        runScapiCode({
          snippets: [snippet],
          request: async () => null,
          code: `async () => { codemode.run('user/inspect-product', {id:'a'}); return 1; }`,
        }),
      'Await every',
    );
  });

  it('enforces safety before authentication inside a named snippet', async () => {
    let authCalls = 0;
    const request = createScapiRequest({
      shortCode: 'test',
      tenantId: 'test_001',
      documents: loadScapiSchemas(),
      safety: {level: 'READ_ONLY'},
      auth: () => {
        authCalls++;
        throw new Error('Must not authenticate');
      },
    });
    const startJob = {
      ...snippet,
      name: 'user/start-job',
      effect: 'write' as const,
      inputSchema: {type: 'object', properties: {}, additionalProperties: false},
      code: `async () => scapi.request({method: 'POST', path: '/operation/jobs/v1/organizations/' + organizationId + '/jobs/Import/executions', body: {}})`,
    };
    await rejects(
      () =>
        runScapiCode({
          request,
          snippets: [startJob],
          organizationId: 'f_ecom_test_001',
          input: {},
          code: `async (input) => codemode.run('user/start-job', input)`,
        }),
      'READ_ONLY',
    );
    expect(authCalls).to.equal(0);
  });

  it('cancels pending named requests through the enclosing execution signal', async () => {
    const controller = new AbortController();
    let aborted = false;
    await rejects(
      () =>
        runScapiCode({
          snippets: [snippet],
          signal: controller.signal,
          code: `async () => codemode.run('user/inspect-product', {id:'a'})`,
          request: async (_options, signal) =>
            new Promise((resolve) => {
              signal.addEventListener(
                'abort',
                () => {
                  aborted = true;
                  resolve(null);
                },
                {once: true},
              );
              controller.abort();
            }),
        }),
      'SCAPI_EXECUTION_CANCELLED',
    );
    expect(aborted).to.equal(true);
  });

  it('loads all built-in sources from the installed SDK data directory', () => {
    expect(loadBuiltinScapiSnippets()).to.have.length(12);
    for (const item of loadBuiltinScapiSnippets()) expect(item.code).to.include('async (input)');
  });

  it('describes the full built-in product program and its input schema', async () => {
    const expected = loadBuiltinScapiSnippets().find((item) => item.name === 'builtin/create-product');
    const result = await runScapiCode({code: "async () => codemode.describe('builtin/create-product')"});
    expect(result).to.deep.equal(expected);
    expect((result as ScapiSnippet).inputSchema.properties).to.have.keys(
      'productId',
      'catalogId',
      'name',
      'offline',
      'category',
    );
  });
});
