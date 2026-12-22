/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {resetLogger} from '@salesforce/b2c-tooling-sdk/logging';
import {
  AuthRequiredError,
  InMemoryAuthSessionBackend,
  PkceOAuthStrategy,
  authSessionMatchesHost,
  findAuthSession,
  resetAuthSessionStoreForTesting,
  setAuthSessionBackend,
  type AuthSession,
} from '@salesforce/b2c-tooling-sdk/auth';

const DEFAULT_HOST = 'account.demandware.com';
const OTHER_HOST = 'attacker.example.com';

function pkceSession(overrides: Partial<AuthSession> = {}): AuthSession {
  return {
    clientId: 'bound-client',
    flow: 'pkce',
    accessToken: 'stored-access-token',
    refreshToken: 'stored-refresh-token',
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    scopes: [],
    accountManagerHost: DEFAULT_HOST,
    ...overrides,
  };
}

async function expectNoSession(strategy: PkceOAuthStrategy): Promise<void> {
  try {
    await strategy.getTokenResponse();
    expect.fail('expected AuthRequiredError');
  } catch (error) {
    expect(error).to.be.instanceOf(AuthRequiredError);
    expect((error as AuthRequiredError).reason).to.equal('no-session');
  }
}

describe('auth/credential host binding', () => {
  const originalFetch = globalThis.fetch;
  let fetchedUrls: string[];

  beforeEach(() => {
    fetchedUrls = [];
    globalThis.fetch = async (input) => {
      fetchedUrls.push(String(input instanceof Request ? input.url : input));
      return new Response(
        JSON.stringify({access_token: 'refreshed-token', refresh_token: 'rt-2', expires_in: 1800, scope: ''}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAuthSessionStoreForTesting();
    resetLogger();
  });

  describe('authSessionMatchesHost', () => {
    it('matches the recorded host case-insensitively', () => {
      expect(authSessionMatchesHost(pkceSession(), 'Account.Demandware.com')).to.equal(true);
      expect(authSessionMatchesHost(pkceSession(), OTHER_HOST)).to.equal(false);
    });

    it('treats a session without a recorded host as issued by the default host', () => {
      const legacy = pkceSession({accountManagerHost: undefined});
      expect(authSessionMatchesHost(legacy, DEFAULT_HOST)).to.equal(true);
      expect(authSessionMatchesHost(legacy, OTHER_HOST)).to.equal(false);
    });
  });

  describe('findAuthSession', () => {
    it('hides a session issued by another host when a host is given', () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession());
      setAuthSessionBackend(backend);

      expect(findAuthSession('bound-client', DEFAULT_HOST)?.accessToken).to.equal('stored-access-token');
      expect(findAuthSession('bound-client', OTHER_HOST)).to.equal(null);
      // Without a host, the lookup is unchanged for existing callers.
      expect(findAuthSession('bound-client')?.accessToken).to.equal('stored-access-token');
    });
  });

  describe('PkceOAuthStrategy', () => {
    it('does not send a stored refresh token to a different Account Manager host', async () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession({expiresAt: new Date(Date.now() - 60_000).toISOString()}));

      await expectNoSession(
        new PkceOAuthStrategy({
          clientId: 'bound-client',
          accountManagerHost: OTHER_HOST,
          interactive: false,
          sessionBackend: backend,
        }),
      );
      expect(fetchedUrls).to.deep.equal([]);
    });

    it('refreshes a stored session against the host that issued it', async () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession({expiresAt: new Date(Date.now() - 60_000).toISOString()}));

      const token = await new PkceOAuthStrategy({
        clientId: 'bound-client',
        accountManagerHost: DEFAULT_HOST,
        interactive: false,
        sessionBackend: backend,
      }).getTokenResponse();

      expect(token.accessToken).to.equal('refreshed-token');
      expect(fetchedUrls.map((url) => new URL(url).host)).to.deep.equal([DEFAULT_HOST]);
    });

    it('does not reuse a session from the process-wide store for a different host', async () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession());
      setAuthSessionBackend(backend);

      await expectNoSession(
        new PkceOAuthStrategy({clientId: 'bound-client', accountManagerHost: OTHER_HOST, interactive: false}),
      );
      expect(fetchedUrls).to.deep.equal([]);
    });

    it('does not share a cached access token between hosts for the same client', async () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession({clientId: 'cached-client'}));
      setAuthSessionBackend(backend);

      const issuing = new PkceOAuthStrategy({
        clientId: 'cached-client',
        accountManagerHost: DEFAULT_HOST,
        interactive: false,
      });
      expect((await issuing.getTokenResponse()).accessToken).to.equal('stored-access-token');

      await expectNoSession(
        new PkceOAuthStrategy({clientId: 'cached-client', accountManagerHost: OTHER_HOST, interactive: false}),
      );
    });

    it('reuses a session saved before hosts were recorded on the default host', async () => {
      const backend = new InMemoryAuthSessionBackend();
      backend.save(pkceSession({clientId: 'legacy-client', accountManagerHost: undefined}));

      const token = await new PkceOAuthStrategy({
        clientId: 'legacy-client',
        interactive: false,
        sessionBackend: backend,
      }).getTokenResponse();
      expect(token.accessToken).to.equal('stored-access-token');
    });
  });
});
