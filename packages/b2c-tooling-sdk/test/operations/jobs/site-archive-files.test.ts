/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import JSZip from 'jszip';
import {WebDavClient} from '../../../src/clients/webdav.js';
import {createOcapiClient} from '../../../src/clients/ocapi.js';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';
import type {B2CInstance} from '../../../src/instance/index.js';
import {
  checkSiteArchiveFiles,
  importSiteArchiveFiles,
  importSiteArchivePath,
  SiteArchiveFilesError,
} from '../../../src/operations/jobs/site-archive-files.js';

const TEST_HOST = 'test.demandware.net';
const WEBDAV_BASE = `https://${TEST_HOST}/on/demandware.servlet/webdav/Sites`;
const OCAPI_BASE = `https://${TEST_HOST}/s/-/dw/data/v25_6`;
const WAIT = {pollIntervalSeconds: 1, sleep: () => Promise.resolve()};

const PROMOTIONS = `<?xml version="1.0" encoding="UTF-8"?>
<promotions xmlns="http://www.demandware.com/xml/impex/promotion/2008-01-31">
  <promotion promotion-id="spring-10-off">
    <product-promotion-rule>
      <discounted-products>
        <included-products>
          <condition-group>
            <product-id-condition operator="is equal"><product-id>p1</product-id></product-id-condition>
          </condition-group>
        </included-products>
      </discounted-products>
      <simple-discount><percentage>10</percentage></simple-discount>
    </product-promotion-rule>
  </promotion>
</promotions>`;
const INVALID = `<?xml version="1.0"?>
<promotions xmlns="http://www.demandware.com/xml/impex/promotion/2008-01-31"><promotion promotion-id="x"><bogus/></promotion></promotions>`;

describe('operations/jobs/site-archive-files', () => {
  const server = setupServer();
  let instance: B2CInstance;

  before(() => server.listen({onUnhandledRequest: 'error'}));
  beforeEach(() => {
    const auth = new MockAuthStrategy();
    instance = {
      config: {hostname: TEST_HOST},
      webdav: new WebDavClient(TEST_HOST, auth),
      ocapi: createOcapiClient(TEST_HOST, auth),
    } as unknown as B2CInstance;
  });
  afterEach(() => server.resetHandlers());
  after(() => server.close());

  function mockImport(exit: {code: string; message?: string} = {code: 'OK'}) {
    const uploads: Array<{path: string; body: Buffer}> = [];
    const deleted: string[] = [];
    const bodies: unknown[] = [];
    server.use(
      http.all(`${WEBDAV_BASE}/*`, async ({request}) => {
        const {pathname} = new URL(request.url);
        if (request.method === 'PUT') {
          uploads.push({path: pathname, body: Buffer.from(await request.arrayBuffer())});
          return new HttpResponse(null, {status: 201});
        }
        if (request.method === 'DELETE') {
          deleted.push(pathname);
          return new HttpResponse(null, {status: 204});
        }
        return new HttpResponse(null, {status: 404});
      }),
      http.post(`${OCAPI_BASE}/jobs/sfcc-site-archive-import/executions`, async ({request}) => {
        bodies.push(await request.json());
        return HttpResponse.json({id: 'exec-1', execution_status: 'running'});
      }),
      http.get(`${OCAPI_BASE}/jobs/sfcc-site-archive-import/executions/exec-1`, () =>
        HttpResponse.json({
          id: 'exec-1',
          execution_status: 'finished',
          exit_status: exit,
          log_file_path: '/Sites/LOGS/jobs/sfcc-site-archive-import/Job-exec-1.log',
          is_log_file_existing: true,
        }),
      ),
    );
    return {uploads, deleted, bodies};
  }

  it('validates, zips under the archive name, imports and removes the archive', async () => {
    const calls = mockImport();
    const result = await importSiteArchiveFiles(
      instance,
      [{path: 'sites/RefArch/promotions.xml', content: PROMOTIONS}],
      {archiveName: 'promo-rule', waitOptions: WAIT},
    );
    expect(result.outcome).to.equal('imported');
    expect(result.files).to.deep.equal([
      {path: 'sites/RefArch/promotions.xml', status: 'pass', schema: 'promotion', errors: []},
    ]);
    expect(result.execution).to.include({id: 'exec-1', status: 'finished', exitStatus: 'OK'});
    expect(calls.uploads).to.have.length(1);
    expect(calls.uploads[0].path).to.match(/\/Impex\/src\/instance\/promo-rule\.zip$/);
    const zip = await JSZip.loadAsync(calls.uploads[0].body);
    const entries = Object.values(zip.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name);
    expect(entries).to.deep.equal(['promo-rule/sites/RefArch/promotions.xml']);
    expect(await zip.file('promo-rule/sites/RefArch/promotions.xml')!.async('string')).to.equal(PROMOTIONS);
    expect(calls.bodies).to.deep.equal([{file_name: 'promo-rule.zip'}]);
    expect(calls.deleted).to.have.length(1);
  });

  it('stops waiting for the job when the signal aborts, without deleting the archive', async () => {
    const calls = mockImport();
    const controller = new AbortController();
    server.use(
      http.get(`${OCAPI_BASE}/jobs/sfcc-site-archive-import/executions/exec-1`, () =>
        HttpResponse.json({id: 'exec-1', execution_status: 'running'}),
      ),
    );
    const error = await importSiteArchiveFiles(
      instance,
      [{path: 'sites/RefArch/promotions.xml', content: PROMOTIONS}],
      {
        signal: controller.signal,
        waitOptions: {
          pollIntervalSeconds: 1,
          sleep: async () => {
            if (calls.bodies.length > 0) controller.abort(new Error('stopped by user'));
          },
        },
      },
    ).then(
      () => undefined,
      (error_: Error) => error_,
    );
    expect(error?.message).to.equal('stopped by user');
    expect(calls.uploads).to.have.length(1);
    expect(calls.deleted).to.have.length(0);
  });

  it('does nothing when the signal is already aborted', async () => {
    const calls = mockImport();
    const controller = new AbortController();
    controller.abort(new Error('already stopped'));
    const error = await importSiteArchiveFiles(
      instance,
      [{path: 'sites/RefArch/promotions.xml', content: PROMOTIONS}],
      {
        signal: controller.signal,
      },
    ).then(
      () => undefined,
      (error_: Error) => error_,
    );
    expect(error?.message).to.equal('already stopped');
    expect(calls.uploads).to.have.length(0);
  });

  it('uploads nothing when a file fails validation', async () => {
    const result = await importSiteArchiveFiles(instance, [{path: 'sites/RefArch/promotions.xml', content: INVALID}]);
    expect(result.outcome).to.equal('invalid');
    expect(result.files[0].status).to.equal('fail');
    expect(result.files[0].errors[0]).to.include({line: 2});
    expect(result.files[0].errors[0].message).to.include('bogus');
    expect(result.execution).to.equal(undefined);
  });

  it('validates only on a dry run, and skips files without a bundled schema', async () => {
    const result = await importSiteArchiveFiles(
      instance,
      [
        {path: 'sites/RefArch/promotions.xml', content: PROMOTIONS},
        {path: 'sites/RefArch/notes.txt', content: 'hello'},
      ],
      {dryRun: true},
    );
    expect(result.outcome).to.equal('validated');
    expect(result.files.map((file) => file.status)).to.deep.equal(['pass', 'skip']);
  });

  it('awaits beforeUpload for inline files only once they validate', async () => {
    mockImport();
    let calls = 0;
    const beforeUpload = async () => {
      calls++;
    };
    await importSiteArchiveFiles(instance, [{path: 'sites/RefArch/promotions.xml', content: INVALID}], {beforeUpload});
    expect(calls).to.equal(0);
    await importSiteArchiveFiles(instance, [{path: 'sites/RefArch/promotions.xml', content: PROMOTIONS}], {
      archiveName: 'promo',
      waitOptions: WAIT,
      beforeUpload,
    });
    expect(calls).to.equal(1);
  });

  it('reports a failed job with its log path instead of throwing', async () => {
    mockImport({code: 'ERROR', message: 'Import failed'});
    const result = await importSiteArchiveFiles(
      instance,
      [{path: 'sites/RefArch/promotions.xml', content: PROMOTIONS}],
      {archiveName: 'promo-rule', waitOptions: WAIT},
    );
    expect(result.outcome).to.equal('failed');
    expect(result.execution).to.include({exitStatus: 'ERROR', exitMessage: 'Import failed'});
    expect(result.execution?.logFilePath).to.include('Job-exec-1.log');
  });

  it('rejects unsafe or ambiguous paths and names before doing anything', async () => {
    for (const path of [
      'promotions.xml',
      '../sites/a.xml',
      'sites//a.xml',
      'sites/a b/x.xml',
      String.raw`sites\a.xml`,
    ]) {
      expect(() => checkSiteArchiveFiles([{path, content: '<a/>'}]), path).to.throw(SiteArchiveFilesError);
    }
    expect(() =>
      checkSiteArchiveFiles([
        {path: 'sites/A/x.xml', content: '<a/>'},
        {path: 'sites/a/X.xml', content: '<a/>'},
      ]),
    ).to.throw('Duplicate');
    expect(() => checkSiteArchiveFiles([])).to.throw(SiteArchiveFilesError);
    let error: unknown;
    try {
      await importSiteArchiveFiles(instance, [{path: 'sites/A/x.xml', content: '<a/>'}], {archiveName: '../x'});
    } catch (caught) {
      error = caught;
    }
    expect(error).to.be.instanceOf(SiteArchiveFilesError);
  });

  describe('importSiteArchivePath', () => {
    let dir: string;

    async function write(rel: string, content: Buffer | string) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), {recursive: true});
      await fs.writeFile(path.join(dir, rel), content);
    }

    async function entriesOf(body: Buffer) {
      const zip = await JSZip.loadAsync(body);
      return Object.values(zip.files)
        .filter((entry) => !entry.dir)
        .map((entry) => entry.name)
        .sort();
    }

    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'b2c-archive-'));
    });
    afterEach(async () => {
      await fs.rm(dir, {recursive: true, force: true});
    });

    it('validates every XML file in a directory, then imports it as one archive', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      await write('libraries/lib/static/logo.txt', 'not xml');
      const calls = mockImport();
      const result = await importSiteArchivePath(instance, dir, {archiveName: 'dataset', waitOptions: WAIT});
      expect(result.outcome).to.equal('imported');
      expect(result.summary).to.deep.equal({files: 2, xmlFiles: 1, passed: 1, failed: 0, skipped: 0});
      expect(result.files).to.deep.equal([]);
      expect(result.archiveName).to.equal('dataset');
      expect(result.parts).to.equal(undefined);
      expect(calls.uploads).to.have.length(1);
      expect(await entriesOf(calls.uploads[0].body)).to.deep.equal([
        'dataset/libraries/lib/static/logo.txt',
        'dataset/sites/RefArch/promotions.xml',
      ]);
    });

    it('reports each step before it begins', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      mockImport();
      const stages: unknown[] = [];
      await importSiteArchivePath(instance, dir, {
        archiveName: 'dataset',
        waitOptions: WAIT,
        onStage: (stage) => stages.push(stage),
      });
      expect(stages.map((stage) => (stage as {stage: string}).stage)).to.deep.equal([
        'validating',
        'archiving',
        'uploading',
        'starting',
      ]);
      expect(stages[0]).to.deep.equal({stage: 'validating', xmlFiles: 1});
      expect(stages[2]).to.include({stage: 'uploading', filename: 'dataset.zip'});
      expect((stages[2] as {bytes: number}).bytes).to.be.greaterThan(0);
    });

    it('awaits beforeUpload once validation passes, before building the archive', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      mockImport();
      const order: string[] = [];
      await importSiteArchivePath(instance, dir, {
        archiveName: 'dataset',
        waitOptions: WAIT,
        onStage: (stage) => order.push(stage.stage),
        async beforeUpload() {
          order.push('beforeUpload');
        },
      });
      expect(order.slice(0, 3)).to.deep.equal(['validating', 'beforeUpload', 'archiving']);

      let called = false;
      const beforeUpload = async () => {
        called = true;
      };
      await importSiteArchivePath(instance, dir, {dryRun: true, beforeUpload});
      await write('sites/Other/promotions.xml', INVALID);
      await importSiteArchivePath(instance, dir, {beforeUpload});
      expect(called, 'dry run or invalid').to.equal(false);
    });

    it('stops before uploading when beforeUpload rejects', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      const calls = mockImport();
      const error = await importSiteArchivePath(instance, dir, {
        beforeUpload: () => Promise.reject(new Error('Account Manager login declined.')),
      }).catch((error_: unknown) => error_);
      expect(error).to.have.property('message', 'Account Manager login declined.');
      expect(calls.uploads).to.have.length(0);
    });

    it('uploads nothing when an XML file fails, and lists only the files that did not pass', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      await write('sites/Other/promotions.xml', INVALID);
      const calls = mockImport();
      const result = await importSiteArchivePath(instance, dir);
      expect(result.outcome).to.equal('invalid');
      expect(result.summary).to.include({xmlFiles: 2, passed: 1, failed: 1});
      expect(result.files.map((file) => file.path)).to.deep.equal(['sites/Other/promotions.xml']);
      expect(calls.uploads).to.have.length(0);
    });

    it('validates a zip without uploading on a dry run', async () => {
      const zip = new JSZip();
      zip.file('export/sites/RefArch/promotions.xml', INVALID);
      const file = path.join(dir, 'export.zip');
      await fs.writeFile(file, await zip.generateAsync({type: 'nodebuffer'}));
      const result = await importSiteArchivePath(instance, file, {dryRun: true});
      expect(result.outcome).to.equal('invalid');
      expect(result.files[0].path).to.equal('export/sites/RefArch/promotions.xml');
    });

    it('imports a zip as is', async () => {
      const zip = new JSZip();
      zip.file('export/sites/RefArch/promotions.xml', PROMOTIONS);
      const file = path.join(dir, 'export.zip');
      await fs.writeFile(file, await zip.generateAsync({type: 'nodebuffer'}));
      const calls = mockImport();
      const result = await importSiteArchivePath(instance, file, {waitOptions: WAIT});
      expect(result.outcome).to.equal('imported');
      expect(result.archiveName).to.equal('export');
      expect(calls.bodies).to.deep.equal([{file_name: 'export.zip'}]);
    });

    it('splits a directory over the size limit into XML and asset parts', async () => {
      await write('sites/RefArch/promotions.xml', PROMOTIONS);
      await write('catalogs/c/static/default/image.jpg', Buffer.alloc(3000, 1));
      const calls = mockImport();
      const stages: Array<{stage: string; part?: unknown}> = [];
      const result = await importSiteArchivePath(instance, dir, {
        archiveName: 'big',
        maxBytes: 3500,
        waitOptions: WAIT,
        onStage: (stage) => stages.push(stage),
      });
      expect(result.outcome).to.equal('imported');
      expect(result.parts?.map((part) => part.archiveName)).to.deep.equal(['big-xml', 'big-assets-1']);
      expect(stages.filter((stage) => stage.stage === 'uploading').map((stage) => stage.part)).to.deep.equal([
        {index: 1, total: 2},
        {index: 2, total: 2},
      ]);
      expect(calls.uploads).to.have.length(2);
      expect(await entriesOf(calls.uploads[0].body)).to.deep.equal(['big-xml/sites/RefArch/promotions.xml']);
    });

    it('does not follow symlinks out of the directory', async () => {
      const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'b2c-outside-'));
      try {
        await fs.writeFile(path.join(outside, 'secret.xml'), INVALID);
        await write('sites/RefArch/promotions.xml', PROMOTIONS);
        await fs.symlink(path.join(outside, 'secret.xml'), path.join(dir, 'sites/RefArch/linked.xml'));
        const calls = mockImport();
        const result = await importSiteArchivePath(instance, dir, {archiveName: 'dataset', waitOptions: WAIT});
        expect(result.summary).to.include({files: 1, xmlFiles: 1});
        expect(await entriesOf(calls.uploads[0].body)).to.deep.equal(['dataset/sites/RefArch/promotions.xml']);
      } finally {
        await fs.rm(outside, {recursive: true, force: true});
      }
    });

    it('rejects a source that is not a directory or zip, an empty directory, and an oversized zip', async () => {
      await write('notes.txt', 'hello');
      const rejects = async (source: string, options = {}) =>
        importSiteArchivePath(instance, source, options).then(
          () => undefined,
          (error_: unknown) => error_,
        );
      expect(await rejects(path.join(dir, 'notes.txt'))).to.be.instanceOf(SiteArchiveFilesError);
      expect(await rejects(path.join(dir, 'missing'))).to.be.instanceOf(SiteArchiveFilesError);
      const empty = path.join(dir, 'empty');
      await fs.mkdir(empty);
      expect(await rejects(empty)).to.be.instanceOf(SiteArchiveFilesError);
      await fs.writeFile(path.join(dir, 'big.zip'), Buffer.alloc(100));
      expect(await rejects(path.join(dir, 'big.zip'), {maxBytes: 10})).to.be.instanceOf(SiteArchiveFilesError);
    });
  });
});
