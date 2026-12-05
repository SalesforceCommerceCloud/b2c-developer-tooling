/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  buildCyberduckProfile,
  CYBERDUCK_DEFAULT_ROOT,
  CyberduckProfileError,
} from '@salesforce/b2c-tooling-sdk/cyberduck';
import {DEFAULT_PUBLIC_CLIENT_ID} from '@salesforce/b2c-tooling-sdk';

const HOST = 'abcd-001.dx.commercecloud.salesforce.com';

/** Read the `<string>` value that follows `<key>key</key>` in the generated plist. */
function stringValue(content: string, key: string): string | undefined {
  return content.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];
}

function boolValue(content: string, key: string): boolean | undefined {
  const value = content.match(new RegExp(`<key>${key}</key>\\s*<(true|false)/>`))?.[1];
  return value === undefined ? undefined : value === 'true';
}

describe('cyberduck/profile', () => {
  it('signs in with the built-in client through PKCE by default', () => {
    const profile = buildCyberduckProfile({hostname: HOST});

    expect(profile).to.include({
      name: 'abcd-001',
      hostname: HOST,
      root: 'Impex',
      path: '/on/demandware.servlet/webdav/Sites/Impex',
      accountManagerHost: 'account.demandware.com',
      clientId: DEFAULT_PUBLIC_CLIENT_ID,
      builtInClient: true,
      redirectUri: 'http://localhost:8080',
      fileName: 'B2C Commerce (abcd-001).cyberduckprofile',
    });
    expect(profile.scopes).to.deep.equal(['mail', 'roles', 'tenantFilter', 'externalId', 'openid']);

    const {content} = profile;
    expect(stringValue(content, 'Protocol')).to.equal('davs');
    expect(stringValue(content, 'Description')).to.equal('B2C Commerce WebDAV (abcd-001, Account Manager)');
    expect(stringValue(content, 'Default Hostname')).to.equal(HOST);
    expect(stringValue(content, 'Default Path')).to.equal('/on/demandware.servlet/webdav/Sites/Impex');
    expect(stringValue(content, 'OAuth Authorization Url')).to.equal(
      'https://account.demandware.com/dwsso/oauth2/authorize',
    );
    expect(stringValue(content, 'OAuth Token Url')).to.equal(
      'https://account.demandware.com/dwsso/oauth2/access_token',
    );
    expect(stringValue(content, 'OAuth Client ID')).to.equal(DEFAULT_PUBLIC_CLIENT_ID);
    expect(stringValue(content, 'OAuth Redirect Url')).to.equal('http://localhost:8080');
    expect(boolValue(content, 'OAuth PKCE')).to.equal(true);
    expect(boolValue(content, 'Username Configurable')).to.equal(false);
    expect(boolValue(content, 'Password Configurable')).to.equal(false);
    expect(content).to.include('<string>tenantFilter</string>');
  });

  it('writes an empty client secret so Cyberduck does not ask for one', () => {
    const {content} = buildCyberduckProfile({hostname: HOST});

    expect(stringValue(content, 'OAuth Client Secret')).to.equal('');
  });

  it('uses a unique vendor per host so profiles for different instances coexist', () => {
    const a = buildCyberduckProfile({hostname: HOST});
    const b = buildCyberduckProfile({hostname: 'abcd-002.dx.commercecloud.salesforce.com'});

    expect(a.vendor).to.equal('b2c-commerce-abcd-001-dx-commercecloud-salesforce-com');
    expect(a.vendor).to.not.equal(b.vendor);
    expect(stringValue(a.content, 'Vendor')).to.equal(a.vendor);
  });

  it('uses the built-in client registered on another Account Manager host', () => {
    const profile = buildCyberduckProfile({hostname: HOST, accountManagerHost: 'account-pod5.demandware.net'});

    expect(profile.builtInClient).to.equal(true);
    expect(profile.clientId).to.not.equal(DEFAULT_PUBLIC_CLIENT_ID);
    expect(stringValue(profile.content, 'OAuth Token Url')).to.equal(
      'https://account-pod5.demandware.net/dwsso/oauth2/access_token',
    );
  });

  it('uses a provided public client, redirect URI, and scopes', () => {
    const profile = buildCyberduckProfile({
      hostname: HOST,
      clientId: 'my-public-client',
      redirectUri: 'http://localhost:9000/callback',
      scopes: ['openid', 'roles'],
    });

    expect(profile.builtInClient).to.equal(false);
    expect(stringValue(profile.content, 'OAuth Client ID')).to.equal('my-public-client');
    expect(stringValue(profile.content, 'OAuth Redirect Url')).to.equal('http://localhost:9000/callback');
    expect(profile.content).to.include('<string>openid</string>\n            <string>roles</string>\n        </array>');
  });

  it('requires a client ID on Account Manager hosts without a built-in client', () => {
    expect(() => buildCyberduckProfile({hostname: HOST, accountManagerHost: 'account.example.com'})).to.throw(
      CyberduckProfileError,
      /No built-in client/,
    );

    const profile = buildCyberduckProfile({
      hostname: HOST,
      accountManagerHost: 'account.example.com',
      clientId: 'my-public-client',
    });
    expect(profile.redirectUri).to.equal('http://localhost:8080');
  });

  it('escapes XML in names and keeps file names valid', () => {
    const profile = buildCyberduckProfile({hostname: HOST, name: 'a&b <test>/x'});

    expect(stringValue(profile.content, 'Default Nickname')).to.equal('a&amp;b &lt;test&gt;/x');
    expect(profile.fileName).to.equal('B2C Commerce (a&b -test--x).cyberduckprofile');
  });

  it('starts in the given WebDAV root', () => {
    expect(CYBERDUCK_DEFAULT_ROOT).to.equal('IMPEX');
    for (const root of ['cartridges', 'CARTRIDGES', 'Cartridges']) {
      const profile = buildCyberduckProfile({hostname: HOST, root});
      expect(profile.root).to.equal('Cartridges');
      expect(stringValue(profile.content, 'Default Path')).to.equal('/on/demandware.servlet/webdav/Sites/Cartridges');
    }
    expect(buildCyberduckProfile({hostname: HOST, root: 'securitylogs'}).path).to.equal(
      '/on/demandware.servlet/webdav/Sites/Securitylogs',
    );
  });

  it('rejects an unknown WebDAV root', () => {
    expect(() => buildCyberduckProfile({hostname: HOST, root: 'Sites'})).to.throw(
      CyberduckProfileError,
      /Invalid WebDAV root: Sites/,
    );
  });

  it('rejects an empty hostname', () => {
    expect(() => buildCyberduckProfile({hostname: ' '})).to.throw(CyberduckProfileError);
  });
});
