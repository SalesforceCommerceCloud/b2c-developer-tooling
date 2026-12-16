/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {mkdir, mkdtemp, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect} from 'chai';
import sinon from 'sinon';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import {Services} from '../../src/services.js';
import {BACKGROUND_UPLOAD_BYTES, signsInSilently} from '../../src/tools/background.js';
import {
  createSiteArchiveImportTool,
  describeStage,
  SITE_IMPORT_SKILL_URI,
  SITE_IMPORT_WAIT_SECONDS,
} from '../../src/tools/impex/index.js';
import {createMockResolvedConfig} from '../test-helpers.js';
import type {ToolResult} from '../../src/utils/types.js';

const text = (result: ToolResult) => (result.content[0] as {text: string}).text;
const files = [{path: 'sites/RefArch/promotions.xml', content: '<promotions/>'}];

describe('site_archive_import', () => {
  const instance = {config: {hostname: 'my-sandbox.example.com'}} as unknown as B2CInstance;
  const services = new Services({b2cInstance: instance, resolvedConfig: createMockResolvedConfig()});

  it('requires the site import skill before running', async () => {
    const run = sinon.stub();
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    const result = await tool.handler({files});
    expect(result.isError).to.equal(true);
    expect(text(result)).to.include('SITE_IMPORT_SKILL_REQUIRED').and.include(SITE_IMPORT_SKILL_URI);
    expect(run.called).to.equal(false);
  });

  it('passes files, dry run and archive name to the SDK and returns its result', async () => {
    const run = sinon
      .stub()
      .resolves({outcome: 'validated', files: [{path: files[0].path, status: 'pass', errors: []}]});
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    const result = await tool.handler({files, skillRead: true, dryRun: true, archiveName: 'promo-rule'});
    expect(result.isError).to.not.equal(true);
    expect(JSON.parse(text(result))).to.include({outcome: 'validated'});
    expect(run.firstCall.args[0]).to.equal(instance);
    expect(run.firstCall.args[1]).to.deep.equal(files);
    expect(run.firstCall.args[2]).to.include({dryRun: true, archiveName: 'promo-rule'});
    expect(run.firstCall.args[2].waitOptions).to.include({timeoutSeconds: SITE_IMPORT_WAIT_SECONDS});
  });

  it('passes cancellation to the upload and the job wait', async () => {
    const run = sinon.stub().resolves({outcome: 'imported', files: []});
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    const controller = new AbortController();
    await tool.handler({files, skillRead: true}, {signal: controller.signal});
    expect(run.firstCall.args[2].signal).to.equal(controller.signal);
    expect(run.firstCall.args[2].waitOptions.signal).to.equal(controller.signal);
  });

  it('reports job polls as progress', async () => {
    const progress: string[] = [];
    const run = sinon.stub().callsFake(async (_instance, _files, options) => {
      options.waitOptions.onPoll({
        jobId: 'sfcc-site-archive-import',
        executionId: 'e1',
        elapsedSeconds: 6,
        status: 'RUNNING',
      });
      return {outcome: 'imported', files: []};
    });
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    await tool.handler({files, skillRead: true}, {reportProgress: (message) => progress.push(message)});
    expect(progress).to.deep.equal(['Import job RUNNING (6s)']);
  });

  it('continues as a task once the job is running, not when it already finished', async () => {
    const statuses = ['pending', 'finished'];
    for (const status of statuses) {
      const continueAsTask = sinon.stub();
      const run = sinon.stub().callsFake(async (_instance, _files, options) => {
        options.waitOptions.onPoll({jobId: 'sfcc-site-archive-import', executionId: 'e1', elapsedSeconds: 3, status});
        return {outcome: 'imported', files: []};
      });
      const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
      // eslint-disable-next-line no-await-in-loop
      await tool.handler({files, skillRead: true}, {continueAsTask});
      expect(continueAsTask.called, status).to.equal(status === 'pending');
    }
  });

  it('says the job keeps running when the wait times out', async () => {
    const run = sinon.stub().rejects(new Error('Timeout waiting for job sfcc-site-archive-import execution e1'));
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    const result = await tool.handler({files, skillRead: true});
    expect(result.isError).to.equal(true);
    expect(text(result)).to.include('execution e1').and.include('keeps running on the instance');
  });

  it('rejects archive names that are not a single path segment', async () => {
    const run = sinon.stub();
    const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
    const result = await tool.handler({files, skillRead: true, archiveName: '../x'});
    expect(result.isError).to.equal(true);
    expect(run.called).to.equal(false);
  });

  describe('upload progress and early background', () => {
    const silent = {
      ocapi: {method: 'client-credentials' as const, clientId: 'c'},
      scapi: {method: 'client-credentials' as const, clientId: 'c'},
      webdav: {method: 'basic' as const},
      sessions: [],
    };
    const browser = {
      ...silent,
      ocapi: {method: 'user' as const, clientId: 'b'},
      scapi: {method: 'user' as const, clientId: 'b'},
    };
    const session = (overrides: object) => ({
      clientId: 'b',
      builtInClient: false,
      flow: 'pkce' as const,
      accessTokenValid: true,
      canRefresh: false,
      usedFor: [],
      ...overrides,
    });

    afterEach(() => sinon.restore());

    it('signs in silently only when no path can prompt for a browser sign-in', () => {
      const now = Date.parse('2026-12-16T12:00:00Z');
      expect(signsInSilently(silent, undefined, now)).to.equal(true);
      expect(signsInSilently(browser, undefined, now)).to.equal(false);
      expect(
        signsInSilently({...browser, sessions: [session({canRefresh: true, accessTokenValid: false})]}, undefined, now),
      ).to.equal(true);
      const soon = session({accessTokenExpiresAt: '2026-12-16T12:05:00Z'});
      const later = session({accessTokenExpiresAt: '2026-12-16T13:00:00Z'});
      expect(signsInSilently({...browser, sessions: [soon]}, undefined, now)).to.equal(false);
      expect(signsInSilently({...browser, sessions: [later]}, undefined, now)).to.equal(true);
      expect(signsInSilently({...silent, webdav: {method: 'none'}}, undefined, now)).to.equal(false);
      // Only the request types a step still needs are checked.
      expect(signsInSilently(browser, ['webdav'], now)).to.equal(true);
    });

    it('describes each step, naming the part of a split import', () => {
      expect(describeStage({stage: 'validating', xmlFiles: 37})).to.equal('Validating 37 XML files');
      expect(
        describeStage({stage: 'uploading', filename: 'a.zip', bytes: 162 * 1024 * 1024, part: {index: 1, total: 2}}),
      ).to.equal('Part 1/2: Uploading a.zip (162.0 MiB)');
    });

    it('moves a large upload to the background when sign-in cannot prompt, and repeats its progress', async () => {
      sinon.stub(services, 'getInstanceAuth').returns(silent);
      const clock = sinon.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'Date']});
      const progress: string[] = [];
      const continueAsTask = sinon.stub();
      const run = sinon.stub().callsFake(async (_instance, _files, options) => {
        options.onStage({stage: 'uploading', filename: 'a.zip', bytes: BACKGROUND_UPLOAD_BYTES + 1});
        clock.tick(10_000);
        options.onStage({stage: 'starting', filename: 'a.zip'});
        clock.tick(10_000);
        return {outcome: 'imported', files: []};
      });
      try {
        const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
        await tool.handler(
          {files, skillRead: true},
          {continueAsTask, reportProgress: (message) => progress.push(message)},
        );
      } finally {
        clock.restore();
      }
      expect(continueAsTask.calledOnceWith('Uploading a.zip (10.0 MiB)')).to.equal(true);
      expect(progress).to.deep.equal([
        'Uploading a.zip (10.0 MiB)',
        'Uploading a.zip (10.0 MiB), 10s',
        'Starting the import job',
      ]);
    });

    it('keeps the call in the foreground for a small upload or when sign-in may prompt', async () => {
      for (const [auth, bytes] of [
        [silent, 1024],
        [browser, BACKGROUND_UPLOAD_BYTES + 1],
      ] as const) {
        sinon.restore();
        sinon.stub(services, 'getInstanceAuth').returns(auth);
        const continueAsTask = sinon.stub();
        const run = sinon.stub().callsFake(async (_instance, _files, options) => {
          options.onStage({stage: 'uploading', filename: 'a.zip', bytes});
          return {outcome: 'imported', files: []};
        });
        const tool = createSiteArchiveImportTool(() => services, {importSiteArchiveFiles: run});
        // eslint-disable-next-line no-await-in-loop
        await tool.handler({files, skillRead: true}, {continueAsTask});
        expect(continueAsTask.called, auth.ocapi.method).to.equal(false);
      }
    });
  });

  describe('sourcePath', () => {
    let root: string;
    let outside: string;
    let projectServices: Services;

    beforeEach(async () => {
      root = await realpath(await mkdtemp(join(tmpdir(), 'mcp-impex-')));
      outside = await realpath(await mkdtemp(join(tmpdir(), 'mcp-impex-outside-')));
      await mkdir(join(root, 'marketstreet', 'sites'), {recursive: true});
      await writeFile(join(outside, 'promotions.xml'), '<promotions/>');
      projectServices = new Services({
        b2cInstance: instance,
        resolvedConfig: createMockResolvedConfig({projectDirectory: root}),
      });
    });

    afterEach(async () => {
      await rm(root, {recursive: true, force: true});
      await rm(outside, {recursive: true, force: true});
    });

    it('imports a directory inside the project with the same wait and task handling', async () => {
      const continueAsTask = sinon.stub();
      const runPath = sinon.stub().callsFake(async (_instance, _source, options) => {
        options.waitOptions.onPoll({
          jobId: 'sfcc-site-archive-import',
          executionId: 'e1',
          elapsedSeconds: 3,
          status: 'running',
        });
        return {outcome: 'imported', files: [], summary: {files: 1, xmlFiles: 0, passed: 0, failed: 0, skipped: 0}};
      });
      const runFiles = sinon.stub();
      const tool = createSiteArchiveImportTool(() => projectServices, {
        importSiteArchiveFiles: runFiles,
        importSiteArchivePath: runPath,
      });
      const result = await tool.handler({sourcePath: 'marketstreet', skillRead: true, dryRun: true}, {continueAsTask});
      expect(result.isError).to.not.equal(true);
      expect(runFiles.called).to.equal(false);
      expect(runPath.firstCall.args[1]).to.equal(join(root, 'marketstreet'));
      expect(runPath.firstCall.args[2]).to.include({dryRun: true});
      expect(runPath.firstCall.args[2].waitOptions).to.include({timeoutSeconds: SITE_IMPORT_WAIT_SECONDS});
      expect(continueAsTask.calledOnce).to.equal(true);
    });

    it('refuses paths outside the project, including through a symlink', async () => {
      await symlink(outside, join(root, 'linked'));
      const runPath = sinon.stub();
      const tool = createSiteArchiveImportTool(() => projectServices, {importSiteArchivePath: runPath});
      for (const sourcePath of ['..', outside, 'linked']) {
        // eslint-disable-next-line no-await-in-loop
        const result = await tool.handler({sourcePath, skillRead: true});
        expect(result.isError, sourcePath).to.equal(true);
        expect(text(result), sourcePath).to.include('within the project directory');
      }
      expect(runPath.called).to.equal(false);
    });

    it('requires exactly one of files and sourcePath', async () => {
      const runFiles = sinon.stub();
      const runPath = sinon.stub();
      const tool = createSiteArchiveImportTool(() => projectServices, {
        importSiteArchiveFiles: runFiles,
        importSiteArchivePath: runPath,
      });
      for (const args of [{}, {files, sourcePath: 'marketstreet'}]) {
        // eslint-disable-next-line no-await-in-loop
        const result = await tool.handler({...args, skillRead: true});
        expect(result.isError).to.equal(true);
        expect(text(result)).to.include('exactly one of files, sourcePath');
      }
      expect(runFiles.called || runPath.called).to.equal(false);
    });
  });
});
