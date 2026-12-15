/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import sinon from 'sinon';
import type {B2CInstance} from '@salesforce/b2c-tooling-sdk';
import {Services} from '../../src/services.js';
import {
  createSiteArchiveImportTool,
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
    expect(run.firstCall.args[2].waitOptions).to.include({timeoutSeconds: SITE_IMPORT_WAIT_SECONDS, onPoll: undefined});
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
});
