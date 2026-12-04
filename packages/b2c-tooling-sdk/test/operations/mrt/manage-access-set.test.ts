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
import {setStorefrontManageAccess} from '../../../src/operations/mrt/manage-access.js';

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
});
