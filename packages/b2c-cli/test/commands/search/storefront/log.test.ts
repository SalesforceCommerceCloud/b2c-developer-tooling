/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expect} from 'chai';
import sinon from 'sinon';
import {ux} from '@oclif/core';
import {
  SEARCH_LOG_WEBDAV_CAVEAT,
  type SearchLog,
  type SearchLogReadResult,
  type ServerLogMark,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import SearchStorefrontLogMark from '../../../../src/commands/search/storefront/log/mark.js';
import SearchStorefrontLogParse from '../../../../src/commands/search/storefront/log/parse.js';
import SearchStorefrontLogPick from '../../../../src/commands/search/storefront/log/pick.js';
import SearchStorefrontLogRead from '../../../../src/commands/search/storefront/log/read.js';
import {searchLogReport} from '../../../../src/utils/search/search-log.js';
import {
  createIsolatedConfigHooks,
  createTestCommand,
  expectError,
  stubJsonEnabled,
} from '../../../helpers/test-setup.js';

const HOST = 'test.demandware.net';
const MB = 2 ** 20;
const CAVEAT = `NOTE: ${SEARCH_LOG_WEBDAV_CAVEAT}`;

const MARK: ServerLogMark = {
  markedAt: '2026-01-01T10:00:00.000Z',
  server: HOST,
  files: [{name: 'internal/server-blade1-20260101.log', size: 100}],
};

function log(files: SearchLog['source']['files'], searches: Array<'api' | 'storefront'> = []): SearchLog {
  return {
    schemaVersion: 1,
    kind: 'search-log',
    window: {},
    searches: searches.map((source, i) => ({
      time: '',
      source,
      pipeline: 'Search-Show',
      request: i,
      query: 'q',
      mode: 'SEMANTIC',
      calls: [],
    })),
    events: [],
    source: {server: HOST, seconds: 3, files},
  };
}

describe('search storefront log', () => {
  const hooks = createIsolatedConfigHooks();
  let tmp: string;
  let cwd: string;
  let stdout: sinon.SinonStub;
  const webdav = {};
  const LOGIN = {hostname: HOST, username: 'bm-user', password: 'access-key'};

  beforeEach(async () => {
    await hooks.beforeEach();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-search-log-'));
    cwd = process.cwd();
    process.chdir(tmp);
    stdout = sinon.stub(ux, 'stdout');
  });

  afterEach(() => {
    sinon.restore();
    process.chdir(cwd);
    fs.rmSync(tmp, {recursive: true, force: true});
    hooks.afterEach();
  });

  async function instanceCommand(Command: any, flags: Record<string, unknown>, values: object = LOGIN) {
    const cmd: any = await createTestCommand(Command, hooks.getConfig(), flags);
    sinon.stub(cmd, 'resolvedConfig').get(() => ({values, hasB2CInstanceConfig: () => true}));
    sinon.stub(cmd, 'instance').get(() => ({webdav}));
    return cmd;
  }

  const printed = () => stdout.getCalls().map((c) => String(c.args[0]));

  it('mark writes the sizes, prints the count and the caveat of the WebDAV read', async () => {
    const cmd = await instanceCommand(SearchStorefrontLogMark, {output: 'mark.json'});
    const calls: unknown[][] = [];
    cmd.operations = {
      async markServerLogs(...args: unknown[]) {
        calls.push(args);
        return MARK;
      },
    };
    const result = await cmd.run();
    expect(calls).to.deep.equal([[webdav, HOST]]);
    expect(result).to.deep.equal(MARK);
    expect(JSON.parse(fs.readFileSync('mark.json', 'utf8'))).to.deep.equal(MARK);
    expect(printed()).to.deep.equal(['Marked 1 server log files.', CAVEAT]);
  });

  it('mark and read need the WebDAV access key', async () => {
    const mark = await instanceCommand(SearchStorefrontLogMark, {output: 'mark.json'}, {hostname: HOST});
    await expectError(() => mark.run(), 'set SFCC_USERNAME and SFCC_PASSWORD');
    fs.writeFileSync('mark.json', JSON.stringify(MARK));
    const read = await instanceCommand(
      SearchStorefrontLogRead,
      {mark: 'mark.json', output: 'log.json'},
      {hostname: HOST, username: 'bm-user'},
    );
    await expectError(() => read.run(), 'WebDAV access key');
  });

  it('mark reports a refused login', async () => {
    const cmd = await instanceCommand(SearchStorefrontLogMark, {output: 'mark.json'});
    cmd.operations = {
      async markServerLogs() {
        throw new Error('WebDAV login failed (HTTP 401): check the username and access key.');
      },
    };
    await expectError(() => cmd.run(), 'WebDAV login failed (HTTP 401)');
    expect(fs.existsSync('mark.json')).to.equal(false);
  });

  it('read passes the marks and limits, writes the log and the next mark, and prints the summary', async () => {
    fs.writeFileSync('mark.json', JSON.stringify(MARK));
    fs.writeFileSync('end.json', JSON.stringify({...MARK, markedAt: 'end'}));
    const cmd = await instanceCommand(SearchStorefrontLogRead, {
      mark: 'mark.json',
      until: 'end.json',
      'next-mark': 'next.json',
      output: 'log.json',
      'max-mb': 10,
      'max-seconds': 30,
    });
    const calls: unknown[][] = [];
    const read: SearchLogReadResult = {
      ...log(
        [{name: 'internal/server-blade1-20260101.log', from: 100, size: 3 * MB, bytes: 3 * MB}],
        ['storefront', 'storefront', 'api'],
      ),
      nextMark: {...MARK, markedAt: 'next'},
    };
    cmd.operations = {
      async readSearchLogSinceMark(...args: unknown[]) {
        calls.push(args);
        return read;
      },
    };
    const result = await cmd.run();
    expect(calls[0]).to.deep.equal([
      webdav,
      MARK,
      HOST,
      {maxBytes: 10 * MB, maxSeconds: 30, until: {...MARK, markedAt: 'end'}},
    ]);
    const written = JSON.parse(fs.readFileSync('log.json', 'utf8'));
    expect(written).not.to.have.property('nextMark');
    expect(written.searches).to.have.length(3);
    expect(JSON.parse(fs.readFileSync('next.json', 'utf8')).markedAt).to.equal('next');
    expect(result).to.deep.include({
      output: 'log.json',
      searches: 3,
      storefront: 2,
      api: 1,
      nextMark: 'next.json',
      warnings: [SEARCH_LOG_WEBDAV_CAVEAT],
    });
    expect(result).not.to.have.property('via');
    expect(printed()).to.deep.equal(['Read 3 MB from 1 files in 3 s: 3 searches (2 storefront, 1 API).', CAVEAT]);
  });

  it('read warns on a capped file', async () => {
    fs.writeFileSync('mark.json', JSON.stringify(MARK));
    const cmd = await instanceCommand(SearchStorefrontLogRead, {mark: 'mark.json', output: 'log.json', 'max-mb': 1});
    cmd.operations = {
      readSearchLogSinceMark: async () => ({
        ...log([{name: 'a', size: 3 * MB, bytes: MB, capped: true}], ['storefront']),
        nextMark: MARK,
      }),
    };
    await cmd.run();
    expect(printed()[1]).to.equal('WARN: a: read the first 1 MB of 3 MB (--max-mb); later searches are missing.');
  });

  it('read uses the default limits and rejects a missing mark file', async () => {
    fs.writeFileSync('mark.json', JSON.stringify(MARK));
    const cmd = await instanceCommand(SearchStorefrontLogRead, {mark: 'mark.json', output: 'log.json'});
    const calls: any[][] = [];
    cmd.operations = {
      async readSearchLogSinceMark(...args: unknown[]) {
        calls.push(args);
        return {...log([]), nextMark: MARK};
      },
    };
    stubJsonEnabled(cmd, true);
    await cmd.run();
    expect(calls[0][3]).to.deep.equal({maxBytes: 2048 * MB, maxSeconds: 600, until: undefined});
    expect(stdout.called).to.equal(false);
    expect(fs.existsSync('next.json')).to.equal(false);

    const missing = await instanceCommand(SearchStorefrontLogRead, {mark: 'none.json', output: 'log.json'});
    await expectError(() => missing.run(), 'Could not read none.json');
  });

  it('parse reads the files on disk', async () => {
    fs.writeFileSync('server.log', '');
    const cmd: any = await createTestCommand(SearchStorefrontLogParse, hooks.getConfig(), {
      file: ['server.log'],
      output: 'log.json',
    });
    cmd.operations = {
      async parseSearchLogFiles(paths: string[]) {
        expect(paths).to.deep.equal(['server.log']);
        return log([{name: 'server.log'}], ['storefront']);
      },
    };
    const result = await cmd.run();
    expect(result).to.deep.include({output: 'log.json', searches: 1, storefront: 1, api: 0});
    expect(printed()).to.deep.equal(['Read 1 files: 1 searches (1 storefront, 0 API).']);
    const missing: any = await createTestCommand(SearchStorefrontLogParse, hooks.getConfig(), {
      file: ['none.log'],
      output: 'log.json',
    });
    await expectError(() => missing.run(), 'none.log does not exist.');
  });

  it('pick writes the searches to log and the rest, and prints why each was picked', async () => {
    fs.writeFileSync('queries.txt', 'dress\ndres\nlong red dress\n# note\nqqqq\njacket\nsocks\n');
    fs.writeFileSync(
      'last.json',
      JSON.stringify({
        results: [
          {query: 'jacket', error: 'timeout'},
          {query: 'socks', redirected: '/c'},
        ],
      }),
    );
    const cmd: any = await createTestCommand(SearchStorefrontLogPick, hooks.getConfig(), {
      'queries-file': 'queries.txt',
      'sort-query': ['long red dress'],
      'last-capture': 'last.json',
      output: 'logged.txt',
      'rest-output': 'rest.txt',
    });
    const result = await cmd.run();
    expect(result.picks.map((p: {query: string}) => p.query)).to.deep.equal([
      'long red dress',
      'dress',
      'dres',
      'qqqq',
      'jacket',
    ]);
    expect(fs.readFileSync('logged.txt', 'utf8')).to.equal('long red dress\ndress\ndres\nqqqq\njacket\n');
    expect(fs.readFileSync('rest.txt', 'utf8')).to.equal('socks\n');
    expect(printed()).to.deep.equal([
      'Searches to load while debug logging is on (5 of 6, so the log stays small):\n' +
        '    long red dress  (sort search)\n    dress  (product type)\n    dres  (misspelling)\n' +
        '    qqqq  (nonsense control)\n    jacket  (failed last run)',
      'Load the other 1 after "b2c search storefront log read" (rest.txt).',
    ]);

    const unknown: any = await createTestCommand(SearchStorefrontLogPick, hooks.getConfig(), {
      'queries-file': 'queries.txt',
      query: ['boots'],
      output: 'logged.txt',
    });
    await expectError(() => unknown.run(), 'not in the query list: boots');
  });

  describe('searchLogReport', () => {
    it('warns about files that stopped, skipped parts or were capped, and a large log', () => {
      const lines = searchLogReport(
        log(
          [
            {name: 'a', size: 600 * MB, bytes: 2 * MB, error: 'stopped after 600 s (--max-seconds); x'},
            {name: 'b', size: 10 * MB, bytes: 6 * MB, skippedParts: 1, skippedBytes: 4 * MB, partError: 'HTTP 503'},
            {name: 'c', size: 20 * MB, bytes: 10 * MB, capped: true},
          ],
          ['storefront'],
        ),
        {mode: 'read', maxMb: 10},
      );
      expect(lines).to.deep.equal([
        'Read 18 MB from 3 files in 3 s: 1 searches (1 storefront, 0 API).',
        'WARN: a: read 2 MB of 600 MB, then stopped after 600 s (--max-seconds); x',
        'WARN: b: 1 parts (4 MB) failed 3 times and were skipped (HTTP 503); searches in them are missing.',
        'WARN: c: read the first 10 MB of 20 MB (--max-mb); later searches are missing.',
        CAVEAT,
        'NOTE: 630 MB were written to the server log during the searches. Debug logging in Business Manager\n' +
          '  covers every system logger, not only search, so log fewer searches (--log-query) for a faster read.',
      ]);
    });

    it('warns when no search line was found', () => {
      expect(searchLogReport(log([{name: 'a', size: 1, bytes: 1}]), {mode: 'read'}).at(-1)).to.equal(
        'WARN: no search lines found. Debug logging must be on for the server log while the searches run.',
      );
      expect(searchLogReport(log([{name: 'a', size: 1, bytes: 0, error: 'x'}]), {mode: 'read'}).at(-1)).to.equal(
        'WARN: no search lines found in the part that was read; the read did not finish (see above).',
      );
    });
  });
});
