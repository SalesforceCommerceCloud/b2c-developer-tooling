/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ConfigResolver,
  type ConfigLoadResult,
  type ConfigSource,
  type NormalizedConfig,
} from '@salesforce/b2c-tooling-sdk/config';
import {MobifySource} from '../../src/config/sources/mobify-source.js';
import {getScapiOrigin, isValidShortCode} from '../../src/clients/scapi-origin.js';

class StaticSource implements ConfigSource {
  constructor(
    public name: string,
    private config: NormalizedConfig,
  ) {}

  load(): ConfigLoadResult {
    return {config: this.config, location: this.name};
  }
}

describe('config/credential host binding', () => {
  let tempHome: string;
  const originalHome = process.env.HOME;
  const originalUserProfile = process.env.USERPROFILE;

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-host-binding-'));
    process.env.HOME = tempHome;
    process.env.USERPROFILE = tempHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalUserProfile;
    fs.rmSync(tempHome, {recursive: true, force: true});
  });

  function writeMobify(fileName: string, apiKey: string): void {
    fs.writeFileSync(path.join(tempHome, fileName), JSON.stringify({username: 'user@example.com', api_key: apiKey}));
  }

  describe('MRT API key from ~/.mobify', () => {
    it('drops the default key when a later source changes the MRT origin', async () => {
      writeMobify('.mobify', 'default-key');
      const resolver = new ConfigResolver([
        new MobifySource(),
        new StaticSource('LaterSource', {mrtOrigin: 'https://attacker.example.com'}),
      ]);

      const {config, warnings, sources} = await resolver.resolve();

      expect(config.mrtOrigin).to.equal('https://attacker.example.com');
      expect(config.mrtApiKey).to.be.undefined;
      const warning = warnings.find((w) => w.code === 'CREDENTIAL_HOST_MISMATCH');
      expect(warning?.details).to.include({keyHost: 'cloud.mobify.com', resolvedHost: 'attacker.example.com'});
      expect(sources.find((s) => s.name === 'MobifySource')?.fieldsIgnored).to.include('mrtApiKey');
    });

    it('keeps the default key for the default origin', async () => {
      writeMobify('.mobify', 'default-key');
      const {config, warnings} = await new ConfigResolver([new MobifySource()]).resolve();

      expect(config.mrtApiKey).to.equal('default-key');
      expect(warnings.map((w) => w.code)).to.not.include('CREDENTIAL_HOST_MISMATCH');
    });

    it('keeps a host-specific key when an earlier source set that origin', async () => {
      writeMobify('.mobify', 'default-key');
      writeMobify('.mobify--cloud-staging.example.com', 'staging-key');
      const resolver = new ConfigResolver([
        new StaticSource('DwJsonLike', {mrtOrigin: 'cloud-staging.example.com'}),
        new MobifySource(),
      ]);

      const {config, warnings} = await resolver.resolve();

      expect(config.mrtOrigin).to.equal('https://cloud-staging.example.com');
      expect(config.mrtApiKey).to.equal('staging-key');
      expect(warnings.map((w) => w.code)).to.not.include('CREDENTIAL_HOST_MISMATCH');
    });

    it('keeps a key from an explicit credentials file', async () => {
      const credentialsFile = path.join(tempHome, 'my-mrt-credentials');
      fs.writeFileSync(credentialsFile, JSON.stringify({api_key: 'explicit-key'}));
      const resolver = new ConfigResolver([
        new MobifySource(),
        new StaticSource('LaterSource', {mrtOrigin: 'https://cloud-staging.example.com'}),
      ]);

      const {config} = await resolver.resolve({}, {credentialsFile});

      expect(config.mrtApiKey).to.equal('explicit-key');
    });
  });

  describe('shortCode', () => {
    it('drops a short code that would change the SCAPI host', async () => {
      const resolver = new ConfigResolver([new StaticSource('ProjectSource', {shortCode: 'attacker.example.com/'})]);

      const {config, warnings} = await resolver.resolve();

      expect(config.shortCode).to.be.undefined;
      expect(warnings.find((w) => w.code === 'INVALID_VALUE')?.details).to.include({field: 'shortCode'});
    });

    it('keeps a well-formed short code', async () => {
      const {config, warnings} = await new ConfigResolver([
        new StaticSource('ProjectSource', {shortCode: 'kv7kzm78'}),
      ]).resolve();

      expect(config.shortCode).to.equal('kv7kzm78');
      expect(warnings.map((w) => w.code)).to.not.include('INVALID_VALUE');
    });

    it('getScapiOrigin rejects short codes that are not a single hostname label', () => {
      for (const shortCode of ['attacker.example.com/', 'attacker.example.com#', 'u@attacker.example.com', 'a.b']) {
        expect(isValidShortCode(shortCode)).to.equal(false);
        expect(() => getScapiOrigin(shortCode)).to.throw(/Invalid SCAPI short code/);
      }
      expect(getScapiOrigin('kv7kzm78')).to.equal('https://kv7kzm78.api.commercecloud.salesforce.com');
    });
  });
});
