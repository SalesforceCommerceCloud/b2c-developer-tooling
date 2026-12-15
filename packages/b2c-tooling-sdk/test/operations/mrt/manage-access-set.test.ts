/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import {DEFAULT_MRT_ORIGIN} from '../../../src/clients/mrt.js';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';
import {MrtManageAccessError, setStorefrontManageAccess} from '../../../src/operations/mrt/manage-access.js';

const PROJECT_URL = `${DEFAULT_MRT_ORIGIN}/api/projects/:projectSlug/`;

describe('operations/mrt/manage-access setStorefrontManageAccess', () => {
  const server = setupServer();

  before(() => {
    server.listen({onUnhandledRequest: 'error'});
  });

  afterEach(() => {
    server.resetHandlers();
  });

  after(() => {
    server.close();
  });

  it('sends all supplied fields in a single PATCH', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.patch(PROJECT_URL, async ({request, params}) => {
        expect(params.projectSlug).to.equal('sf');
        bodies.push(await request.json());
        return HttpResponse.json({slug: 'sf'});
      }),
    );

    await setStorefrontManageAccess(
      {projectSlug: 'sf', uiManagedAt: 'b2c', scapiEnabled: false, mrtApiEnabled: false},
      new MockAuthStrategy(),
    );

    expect(bodies).to.deep.equal([{ui_managed_at: 'b2c', is_scapi_enabled: false, is_mrt_api_enabled: false}]);
  });

  it('omits fields that were not supplied', async () => {
    let body: unknown;
    server.use(
      http.patch(PROJECT_URL, async ({request}) => {
        body = await request.json();
        return HttpResponse.json({slug: 'sf'});
      }),
    );

    await setStorefrontManageAccess({projectSlug: 'sf', mrtApiEnabled: true}, new MockAuthStrategy());

    expect(body).to.deep.equal({is_mrt_api_enabled: true});
  });

  it('throws without calling the API when no changes are supplied', async () => {
    try {
      await setStorefrontManageAccess({projectSlug: 'sf'}, new MockAuthStrategy());
      expect.fail('should have thrown');
    } catch (error) {
      expect((error as Error).message).to.include('No manage-access changes');
    }
  });

  it('surfaces the API error message', async () => {
    server.use(http.patch(PROJECT_URL, () => HttpResponse.json({message: 'Permission denied'}, {status: 403})));

    try {
      await setStorefrontManageAccess({projectSlug: 'sf', scapiEnabled: false}, new MockAuthStrategy());
      expect.fail('should have thrown');
    } catch (error) {
      expect((error as Error).message).to.equal('Failed to update manage-access for sf: Permission denied');
    }
  });

  async function rejection(body: unknown, status: number): Promise<MrtManageAccessError> {
    server.use(http.patch(PROJECT_URL, () => HttpResponse.json(body as object, {status})));
    try {
      await setStorefrontManageAccess({projectSlug: 'sf', uiManagedAt: 'b2c'}, new MockAuthStrategy());
    } catch (error) {
      expect(error).to.be.instanceOf(MrtManageAccessError);
      return error as MrtManageAccessError;
    }
    return expect.fail('should have thrown');
  }

  it('reads `detail` and keeps the HTTP status', async () => {
    const error = await rejection({detail: 'Only project admins may set ui_managed_at.'}, 403);

    expect(error.status).to.equal(403);
    expect(error.reason).to.equal('Only project admins may set ui_managed_at.');
    expect(error.message).to.equal('Failed to update manage-access for sf: Only project admins may set ui_managed_at.');
    expect(error.projectSlug).to.equal('sf');
  });

  it('reads `non_field_errors` validation bodies', async () => {
    const error = await rejection(
      {
        non_field_errors: [
          'is_mrt_api_enabled and is_scapi_enabled cannot both be false: doing so would block all API write paths for this project.',
        ],
      },
      400,
    );

    expect(error.status).to.equal(400);
    expect(error.reason).to.equal(
      'is_mrt_api_enabled and is_scapi_enabled cannot both be false: doing so would block all API write paths for this project.',
    );
  });

  it('names the field for per-field validation errors', async () => {
    const error = await rejection({ui_managed_at: ['"x" is not a valid choice.']}, 400);

    expect(error.reason).to.equal('ui_managed_at: "x" is not a valid choice.');
  });

  it('replaces an HTML error page with the HTTP status', async () => {
    server.use(
      http.patch(
        PROJECT_URL,
        () =>
          new HttpResponse('<html><body><h1>502 Bad Gateway</h1></body></html>', {
            status: 502,
            statusText: 'Bad Gateway',
            headers: {'Content-Type': 'text/html'},
          }),
      ),
    );

    try {
      await setStorefrontManageAccess({projectSlug: 'sf', uiManagedAt: 'b2c'}, new MockAuthStrategy());
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).to.be.instanceOf(MrtManageAccessError);
      expect((error as MrtManageAccessError).status).to.equal(502);
      expect((error as MrtManageAccessError).reason).to.equal('HTTP 502 Bad Gateway');
    }
  });

  for (const [label, init] of [
    ['a 4xx', {status: 403, statusText: 'Forbidden'}],
    ['a 5xx', {status: 504, statusText: 'Gateway Timeout'}],
  ] as const) {
    it(`throws on ${label} with an empty body instead of reporting success`, async () => {
      server.use(http.patch(PROJECT_URL, () => new HttpResponse(null, {...init, headers: {'Content-Length': '0'}})));

      try {
        await setStorefrontManageAccess({projectSlug: 'sf', uiManagedAt: 'b2c'}, new MockAuthStrategy());
        expect.fail('should have thrown');
      } catch (error) {
        expect(error).to.be.instanceOf(MrtManageAccessError);
        expect((error as MrtManageAccessError).status).to.equal(init.status);
        expect((error as MrtManageAccessError).reason).to.equal(`HTTP ${init.status} ${init.statusText}`);
      }
    });
  }

  it('falls back to the JSON body when no message can be extracted', async () => {
    const error = await rejection({code: 42}, 500);

    expect(error.reason).to.equal('{"code":42}');
  });
});
