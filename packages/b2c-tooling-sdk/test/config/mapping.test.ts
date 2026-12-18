/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import {
  getDwJsonSafetyWarnings,
  kebabToCamelCase,
  mapDwJsonToNormalizedConfig,
  mapNormalizedConfigToDwJson,
  mergeConfigsWithProtection,
  normalizeConfigKeys,
  normalizeOriginUrl,
  resolveLibraryEntries,
  CONFIG_KEY_ALIASES,
} from '../../src/config/mapping.js';
import {listConfigKeys} from '../../src/config/config-write.js';

describe('config/mapping', () => {
  describe('kebabToCamelCase', () => {
    it('converts kebab-case to camelCase', () => {
      expect(kebabToCamelCase('code-version')).to.equal('codeVersion');
      expect(kebabToCamelCase('client-id')).to.equal('clientId');
      expect(kebabToCamelCase('sandbox-api-host')).to.equal('sandboxApiHost');
      expect(kebabToCamelCase('account-manager-host')).to.equal('accountManagerHost');
    });

    it('passes through already-camelCase strings unchanged', () => {
      expect(kebabToCamelCase('hostname')).to.equal('hostname');
      expect(kebabToCamelCase('shortCode')).to.equal('shortCode');
      expect(kebabToCamelCase('mrtProject')).to.equal('mrtProject');
    });

    it('handles multi-segment kebab-case', () => {
      expect(kebabToCamelCase('certificate-passphrase')).to.equal('certificatePassphrase');
      expect(kebabToCamelCase('webdav-hostname')).to.equal('webdavHostname');
    });
  });

  describe('resolveLibraryEntries', () => {
    it('returns empty array for undefined', () => {
      expect(resolveLibraryEntries(undefined)).to.deep.equal([]);
    });

    it('treats bare strings as shared libraries', () => {
      expect(resolveLibraryEntries(['RefArch', 'OtherLib'])).to.deep.equal([
        {id: 'RefArch', siteLibrary: false},
        {id: 'OtherLib', siteLibrary: false},
      ]);
    });

    it('passes through object entries and defaults siteLibrary to false', () => {
      expect(resolveLibraryEntries([{id: 'shared'}, {id: 'private', siteLibrary: true}])).to.deep.equal([
        {id: 'shared', siteLibrary: false},
        {id: 'private', siteLibrary: true},
      ]);
    });

    it('supports mixed string and object entries in the same array', () => {
      expect(resolveLibraryEntries(['RefArch', {id: 'homepage', siteLibrary: true}])).to.deep.equal([
        {id: 'RefArch', siteLibrary: false},
        {id: 'homepage', siteLibrary: true},
      ]);
    });
  });

  describe('CONFIG_KEY_ALIASES', () => {
    it('maps server to hostname', () => {
      expect(CONFIG_KEY_ALIASES['server']).to.equal('hostname');
    });

    it('maps scapi-shortcode to shortCode', () => {
      expect(CONFIG_KEY_ALIASES['scapi-shortcode']).to.equal('shortCode');
    });

    it('maps WebDAV aliases to webdavHostname', () => {
      expect(CONFIG_KEY_ALIASES['webdav-server']).to.equal('webdavHostname');
      expect(CONFIG_KEY_ALIASES['secure-server']).to.equal('webdavHostname');
      expect(CONFIG_KEY_ALIASES['secureHostname']).to.equal('webdavHostname');
    });

    it('maps legacy TLS/cert aliases', () => {
      expect(CONFIG_KEY_ALIASES['passphrase']).to.equal('certificatePassphrase');
      expect(CONFIG_KEY_ALIASES['selfsigned']).to.equal('selfSigned');
    });

    it('maps cloudOrigin to mrtOrigin', () => {
      expect(CONFIG_KEY_ALIASES['cloudOrigin']).to.equal('mrtOrigin');
    });

    it('maps oauth-scopes to oauthScopes', () => {
      expect(CONFIG_KEY_ALIASES['oauth-scopes']).to.equal('oauthScopes');
    });

    it('maps api-backend and mrt-backend to their camelCase fields', () => {
      expect(CONFIG_KEY_ALIASES['api-backend']).to.equal('apiBackend');
      expect(CONFIG_KEY_ALIASES['mrt-backend']).to.equal('mrtBackend');
    });
  });

  describe('normalizeConfigKeys', () => {
    it('converts kebab-case keys to camelCase', () => {
      const result = normalizeConfigKeys({
        'client-id': 'abc',
        'code-version': 'v1',
        'tenant-id': 'org_123',
      });
      expect(result).to.deep.equal({
        clientId: 'abc',
        codeVersion: 'v1',
        tenantId: 'org_123',
      });
    });

    it('passes through camelCase keys unchanged', () => {
      const result = normalizeConfigKeys({
        hostname: 'test.com',
        shortCode: 'abc',
        mrtProject: 'proj',
      });
      expect(result).to.deep.equal({
        hostname: 'test.com',
        shortCode: 'abc',
        mrtProject: 'proj',
      });
    });

    it('resolves legacy aliases', () => {
      const result = normalizeConfigKeys({
        server: 'test.com',
        passphrase: 'secret',
        selfsigned: true,
        cloudOrigin: 'https://cloud.example.com',
        'scapi-shortcode': 'abc',
      });
      expect(result).to.deep.equal({
        hostname: 'test.com',
        certificatePassphrase: 'secret',
        selfSigned: true,
        mrtOrigin: 'https://cloud.example.com',
        shortCode: 'abc',
      });
    });

    it('first value wins when multiple keys resolve to the same canonical name', () => {
      // Both 'server' (alias) and 'hostname' (canonical) resolve to 'hostname'
      // In JSON object literal order, 'server' comes first
      const result = normalizeConfigKeys({
        server: 'first.com',
        hostname: 'second.com',
      });
      expect(result.hostname).to.equal('first.com');
    });

    it('skips undefined values', () => {
      const result = normalizeConfigKeys({
        hostname: 'test.com',
        'client-id': undefined,
      });
      expect(result).to.deep.equal({hostname: 'test.com'});
      expect('clientId' in result).to.be.false;
    });

    it('handles mixed kebab-case and camelCase input', () => {
      const result = normalizeConfigKeys({
        hostname: 'test.com',
        'client-id': 'abc',
        clientSecret: 'xyz',
        'code-version': 'v1',
        mrtProject: 'proj',
      });
      expect(result).to.deep.equal({
        hostname: 'test.com',
        clientId: 'abc',
        clientSecret: 'xyz',
        codeVersion: 'v1',
        mrtProject: 'proj',
      });
    });

    it('handles empty object', () => {
      expect(normalizeConfigKeys({})).to.deep.equal({});
    });

    it('normalizes cloudOrigin bare hostname to full URL via alias', () => {
      const result = normalizeConfigKeys({
        cloudOrigin: 'cloud-staging.mobify.com',
      });
      // normalizeConfigKeys only does key aliasing, not value normalization
      expect(result.mrtOrigin).to.equal('cloud-staging.mobify.com');
    });
  });

  describe('normalizeOriginUrl', () => {
    it('returns undefined for undefined input', () => {
      expect(normalizeOriginUrl(undefined)).to.be.undefined;
    });

    it('returns undefined for empty string', () => {
      expect(normalizeOriginUrl('')).to.be.undefined;
    });

    it('adds https:// to bare hostname', () => {
      expect(normalizeOriginUrl('cloud.mobify.com')).to.equal('https://cloud.mobify.com');
    });

    it('preserves existing https:// prefix', () => {
      expect(normalizeOriginUrl('https://cloud.mobify.com')).to.equal('https://cloud.mobify.com');
    });

    it('preserves existing http:// prefix', () => {
      expect(normalizeOriginUrl('http://localhost:3000')).to.equal('http://localhost:3000');
    });

    it('strips trailing slashes', () => {
      expect(normalizeOriginUrl('https://cloud.mobify.com/')).to.equal('https://cloud.mobify.com');
      expect(normalizeOriginUrl('cloud.mobify.com/')).to.equal('https://cloud.mobify.com');
    });
  });

  describe('mapDwJsonToNormalizedConfig - clientAuthMethod', () => {
    it('passes clientAuthMethod through and back to dw.json', () => {
      const result = mapDwJsonToNormalizedConfig({clientAuthMethod: 'body'});
      expect(result.clientAuthMethod).to.equal('body');
      expect(mapNormalizedConfigToDwJson(result).clientAuthMethod).to.equal('body');
    });

    it('keeps an override clientAuthMethod when merging', () => {
      const {config} = mergeConfigsWithProtection({clientAuthMethod: 'body'}, {clientAuthMethod: 'basic'});
      expect(config.clientAuthMethod).to.equal('body');
    });
  });

  describe('mapDwJsonToNormalizedConfig - scapiBaseUrl', () => {
    it('maps the dw.json scapi-base-url key through and back', () => {
      const result = mapDwJsonToNormalizedConfig(normalizeConfigKeys({'scapi-base-url': 'https://localhost:25010'}));
      expect(result.scapiBaseUrl).to.equal('https://localhost:25010');
      expect(mapNormalizedConfigToDwJson(result).scapiBaseUrl).to.equal('https://localhost:25010');
    });

    it('keeps an override scapiBaseUrl when merging', () => {
      const {config} = mergeConfigsWithProtection(
        {scapiBaseUrl: 'https://localhost:25010'},
        {scapiBaseUrl: 'https://other:1'},
      );
      expect(config.scapiBaseUrl).to.equal('https://localhost:25010');
    });
  });

  describe('mapDwJsonToNormalizedConfig - userAuth shorthand', () => {
    it('collapses userAuth=true to authMethods=["user"]', () => {
      const result = mapDwJsonToNormalizedConfig({userAuth: true});
      expect(result.authMethods).to.deep.equal(['user']);
    });

    it('passes through authMethods when userAuth is unset', () => {
      const result = mapDwJsonToNormalizedConfig({authMethods: ['client-credentials', 'jwt']});
      expect(result.authMethods).to.deep.equal(['client-credentials', 'jwt']);
    });

    it('does not set authMethods when userAuth=false (no opinion)', () => {
      const result = mapDwJsonToNormalizedConfig({userAuth: false});
      expect(result.authMethods).to.equal(undefined);
    });

    it('throws when both userAuth and authMethods are set', () => {
      expect(() => mapDwJsonToNormalizedConfig({userAuth: true, authMethods: ['user']})).to.throw(/mutually exclusive/);
    });
  });

  describe('mrtBackend mapping', () => {
    for (const value of ['auto', 'legacy', 'scapi'] as const) {
      it(`maps dw.json mrtBackend=${value} through to normalized config`, () => {
        const result = mapDwJsonToNormalizedConfig({mrtBackend: value});
        expect(result.mrtBackend).to.equal(value);
      });

      it(`round-trips mrtBackend=${value} back to dw.json`, () => {
        const result = mapNormalizedConfigToDwJson({mrtBackend: value});
        expect(result.mrtBackend).to.equal(value);
      });
    }

    it('omits mrtBackend from dw.json when unset', () => {
      const result = mapNormalizedConfigToDwJson({mrtProject: 'proj'});
      expect(result.mrtBackend).to.be.undefined;
      expect('mrtBackend' in result).to.be.false;
    });

    it('lets an override mrtBackend win over the base value in merge', () => {
      const {config} = mergeConfigsWithProtection({mrtBackend: 'scapi'}, {mrtBackend: 'legacy'});
      expect(config.mrtBackend).to.equal('scapi');
    });

    it('keeps every dw.json field from the base config through merge', () => {
      const base = Object.fromEntries(listConfigKeys().map(({field}) => [field, `base-${field}`]));
      const {config} = mergeConfigsWithProtection({}, base);
      for (const {field} of listConfigKeys()) expect(config[field], field).to.equal(`base-${field}`);
    });

    it('falls back to the base mrtBackend when no override is given', () => {
      const {config} = mergeConfigsWithProtection({}, {mrtBackend: 'legacy'});
      expect(config.mrtBackend).to.equal('legacy');
    });

    it('keeps mrtBackend and apiBackend independent through merge', () => {
      const {config} = mergeConfigsWithProtection({mrtBackend: 'scapi'}, {apiBackend: 'ocapi', mrtBackend: 'legacy'});
      expect(config.mrtBackend).to.equal('scapi');
      expect(config.apiBackend).to.equal('ocapi');
    });
  });

  // Additional normalizeConfigKeys tests (continued from the block above)
  describe('normalizeConfigKeys (values)', () => {
    it('preserves non-string values', () => {
      const result = normalizeConfigKeys({
        'oauth-scopes': ['mail', 'roles'],
        'self-signed': true,
        'auth-methods': ['client-credentials', 'implicit'],
      });
      expect(result.oauthScopes).to.deep.equal(['mail', 'roles']);
      expect(result.selfSigned).to.equal(true);
      expect(result.authMethods).to.deep.equal(['client-credentials', 'implicit']);
    });
  });
  describe('mergeConfigsWithProtection - mismatch warning origins', () => {
    it('keeps the generic wording when no origins are given', () => {
      const {warnings} = mergeConfigsWithProtection({clientId: 'new'}, {clientId: 'old', clientSecret: 'secret'});

      expect(warnings).to.have.length(1);
      expect(warnings[0].message).to.equal(
        'Client ID "new" from override differs from "old" in config file. Ignoring the clientSecret from config file.',
      );
    });

    it('names both sides of a client ID mismatch', () => {
      const {config, warnings} = mergeConfigsWithProtection(
        {clientId: 'new'},
        {clientId: 'old', clientSecret: 'secret'},
        {
          baseOrigins: {
            clientId: 'password-store (pass:b2c-cli/_default)',
            clientSecret: 'password-store (pass:b2c-cli/_default)',
          },
          overrideOrigins: {clientId: '.env (SFCC_OAUTH_CLIENT_ID)'},
        },
      );

      expect(config.clientSecret).to.be.undefined;
      expect(warnings[0].code).to.equal('CLIENT_ID_MISMATCH');
      expect(warnings[0].message).to.equal(
        'Client ID "new" from .env (SFCC_OAUTH_CLIENT_ID) differs from "old" in password-store (pass:b2c-cli/_default). ' +
          'Ignoring the clientSecret from password-store (pass:b2c-cli/_default).',
      );
      expect(warnings[0].details).to.include({
        providedFrom: '.env (SFCC_OAUTH_CLIENT_ID)',
        configFrom: 'password-store (pass:b2c-cli/_default)',
      });
    });

    it('names both sides of SLAS client ID and hostname mismatches', () => {
      const slas = mergeConfigsWithProtection(
        {slasClientId: 'new'},
        {slasClientId: 'old', slasClientSecret: 'secret'},
        {
          baseOrigins: {slasClientId: 'dw-json', slasClientSecret: 'dw-json'},
          overrideOrigins: {slasClientId: '--slas'},
        },
      );
      expect(slas.warnings[0].message).to.include('from --slas differs from "old" in dw-json');

      const host = mergeConfigsWithProtection(
        {hostname: 'a.example.com'},
        {hostname: 'b.example.com'},
        {baseOrigins: {hostname: 'dw-json (/p/dw.json)'}, overrideOrigins: {hostname: '--server'}},
      );
      expect(host.warnings[0].message).to.equal(
        'Server "a.example.com" from --server differs from "b.example.com" in dw-json (/p/dw.json). ' +
          'Ignoring values from dw-json (/p/dw.json).',
      );
    });
  });

  describe('safety rules', () => {
    const rules = [
      {method: 'DELETE', api: 'product/**', action: 'allow'},
      {operationId: 'updateProduct', action: 'confirm'},
      {readOnlySearch: true, action: 'allow'},
      {path: '**', action: 'block'},
    ];

    it('round-trips code-mode matchers through dw.json without widening a rule', () => {
      const normalized = mapDwJsonToNormalizedConfig({safety: {level: 'READ_ONLY', rules}});
      expect(normalized.safety?.rules).to.deep.equal(rules);
      expect(mapNormalizedConfigToDwJson(normalized).safety?.rules).to.deep.equal(rules);
    });

    it('drops rules with a mistyped matcher instead of matching more', () => {
      const normalized = mapDwJsonToNormalizedConfig({
        safety: {
          rules: [
            {readOnlySearch: 'true', action: 'allow'},
            {api: 42, method: 'DELETE', action: 'allow'},
            {method: 'GET', action: 'nope'},
            {method: 'GET', action: 'allow'},
          ] as never,
        },
      });
      expect(normalized.safety?.rules).to.deep.equal([{method: 'GET', action: 'allow'}]);
    });

    it('reports an unrecognized level and each invalid rule', () => {
      const warnings = getDwJsonSafetyWarnings(
        {
          level: 'read only',
          rules: [{method: 'GET', action: 'allow'}, {readOnlySearch: 'true', action: 'allow'} as never],
        },
        '/project/dw.json',
      );
      expect(warnings.map((w) => w.details?.field)).to.deep.equal(['safety.level', 'safety.rules[1]']);
      expect(warnings[0].message).to.equal(
        'Safety level "read only" in /project/dw.json is not valid and was ignored. Use NONE, NO_DELETE, NO_UPDATE, or READ_ONLY.',
      );
      expect(warnings[1].message).to.include('Safety rule 2 in /project/dw.json');
    });

    it('reports a confirm value that is not a boolean and drops it', () => {
      const safety = {confirm: 'true' as never};
      expect(getDwJsonSafetyWarnings(safety).map((w) => w.details?.field)).to.deep.equal(['safety.confirm']);
      expect(mapDwJsonToNormalizedConfig({safety}).safety).to.equal(undefined);
    });

    it('reports nothing for valid or absent safety settings', () => {
      expect(getDwJsonSafetyWarnings(undefined)).to.deep.equal([]);
      expect(getDwJsonSafetyWarnings({level: 'no-delete', rules: [{method: 'GET', action: 'allow'}]})).to.deep.equal(
        [],
      );
    });
  });
});
