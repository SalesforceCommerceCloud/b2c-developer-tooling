/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import sinon from 'sinon';
import {WebDavClient} from '../../../src/clients/webdav.js';
import {createOcapiClient} from '../../../src/clients/ocapi.js';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';
import {watchCartridges, type WatchResult} from '../../../src/operations/code/watch.js';

const TEST_HOST = 'test.demandware.net';
const WEBDAV_BASE = `https://${TEST_HOST}/on/demandware.servlet/webdav/Sites`;
const OCAPI_BASE = `https://${TEST_HOST}/s/-/dw/data/v25_6`;

describe('operations/code/watch', () => {
  const server = setupServer();
  let mockInstance: any;
  let tempDir: string;
  let watchResult: WatchResult | null = null;

  before(() => {
    server.listen({onUnhandledRequest: 'error'});
  });

  beforeEach(() => {
    // Create temp directory for test cartridges
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2c-sdk-watch-'));

    // Create a real instance with mocked HTTP
    const auth = new MockAuthStrategy();
    const webdav = new WebDavClient(TEST_HOST, auth);
    const ocapi = createOcapiClient(TEST_HOST, auth);

    mockInstance = {
      config: {
        codeVersion: 'v1',
        hostname: TEST_HOST,
      },
      webdav,
      ocapi,
    };

    watchResult = null;
  });

  afterEach(async () => {
    server.resetHandlers();

    // Stop any active watcher
    if (watchResult) {
      await watchResult.stop();
      watchResult = null;
    }

    // Clean up temp directory
    if (tempDir) {
      fs.rmSync(tempDir, {recursive: true, force: true});
    }
  });

  after(() => {
    server.close();
  });

  describe('watchCartridges', () => {
    it('should throw error when no cartridges found', async () => {
      // Empty directory - no cartridges
      try {
        await watchCartridges(mockInstance, tempDir);
        expect.fail('Should have thrown error');
      } catch (error: any) {
        expect(error.message).to.include('No cartridges found');
      }
    });

    it('should throw error when no code version specified and no active version', async () => {
      mockInstance.config.codeVersion = undefined;

      // Create a cartridge directory
      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');

      server.use(
        http.get(`${OCAPI_BASE}/code_versions`, () => {
          return HttpResponse.json({data: [{id: 'v1', active: false}]}); // No active version
        }),
      );

      try {
        await watchCartridges(mockInstance, tempDir);
        expect.fail('Should have thrown error');
      } catch (error: any) {
        expect(error.message).to.include('no active code version found');
      }
    });

    it('should use active code version when not specified', async () => {
      mockInstance.config.codeVersion = undefined;

      // Create a cartridge directory
      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');

      server.use(
        http.get(`${OCAPI_BASE}/code_versions`, () => {
          return HttpResponse.json({
            data: [
              {id: 'v2', active: true},
              {id: 'v1', active: false},
            ],
          });
        }),
      );

      watchResult = await watchCartridges(mockInstance, tempDir);

      expect(watchResult.codeVersion).to.equal('v2');
      expect(mockInstance.config.codeVersion).to.equal('v2');
    });

    it('should start watching cartridges', async () => {
      // Create a cartridge directory
      const cartridgeDir = path.join(tempDir, 'app_storefront');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');

      watchResult = await watchCartridges(mockInstance, tempDir);

      expect(watchResult.cartridges).to.have.lengthOf(1);
      expect(watchResult.cartridges[0].name).to.equal('app_storefront');
      expect(watchResult.codeVersion).to.equal('v1');
      expect(watchResult.watcher).to.exist;
      expect(watchResult.stop).to.be.a('function');
    });

    it('should apply include filter', async () => {
      // Create multiple cartridges
      const cart1 = path.join(tempDir, 'app_storefront');
      const cart2 = path.join(tempDir, 'app_core');

      fs.mkdirSync(cart1, {recursive: true});
      fs.mkdirSync(cart2, {recursive: true});
      fs.writeFileSync(path.join(cart1, '.project'), '<projectDescription/>');
      fs.writeFileSync(path.join(cart2, '.project'), '<projectDescription/>');

      watchResult = await watchCartridges(mockInstance, tempDir, {
        include: ['app_storefront'],
      });

      expect(watchResult.cartridges).to.have.lengthOf(1);
      expect(watchResult.cartridges[0].name).to.equal('app_storefront');
    });

    it('should apply exclude filter', async () => {
      // Create multiple cartridges
      const cart1 = path.join(tempDir, 'app_storefront');
      const cart2 = path.join(tempDir, 'app_core');

      fs.mkdirSync(cart1, {recursive: true});
      fs.mkdirSync(cart2, {recursive: true});
      fs.writeFileSync(path.join(cart1, '.project'), '<projectDescription/>');
      fs.writeFileSync(path.join(cart2, '.project'), '<projectDescription/>');

      watchResult = await watchCartridges(mockInstance, tempDir, {
        exclude: ['app_core'],
      });

      expect(watchResult.cartridges).to.have.lengthOf(1);
      expect(watchResult.cartridges[0].name).to.equal('app_storefront');
    });

    it('should watch and upload file changes', async function () {
      this.timeout(5000);

      // Create a cartridge directory with initial files
      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');
      fs.writeFileSync(path.join(cartridgeDir, 'initial.js'), '// initial');

      server.use(
        http.all(`${WEBDAV_BASE}/*`, async () => {
          return new HttpResponse(null, {
            status: 201, // All requests succeed
          });
        }),
      );

      const uploadPromise = new Promise<void>((resolve, reject) => {
        watchCartridges(mockInstance, tempDir, {
          debounceTime: 50, // Short debounce for testing
          onUpload: (files) => {
            try {
              expect(files.length).to.be.greaterThan(0);
              // Check if test.js is in the uploaded files (not initial.js)
              if (files.some((f) => f.includes('test.js'))) {
                resolve();
              }
            } catch (error) {
              reject(error);
            }
          },
          onError: (error) => {
            reject(error);
          },
        }).then((result) => {
          watchResult = result;
        });
      });

      // Wait for watcher to be ready
      await new Promise((resolve) => setTimeout(resolve, 50));

      fs.writeFileSync(path.join(cartridgeDir, 'test.js'), 'console.log("test");');

      await uploadPromise;
    });

    it('should watch and delete files', async function () {
      this.timeout(5000);

      // Create a cartridge directory with a file
      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');
      const testFile = path.join(cartridgeDir, 'test.js');
      fs.writeFileSync(testFile, 'console.log("test");');

      server.use(
        http.all(`${WEBDAV_BASE}/*`, () => {
          return new HttpResponse(null, {status: 204});
        }),
      );

      const deletePromise = new Promise<void>((resolve, reject) => {
        watchCartridges(mockInstance, tempDir, {
          debounceTime: 50, // Short debounce for testing
          onDelete: (files) => {
            try {
              expect(files).to.have.lengthOf(1);
              expect(files[0]).to.include('test.js');
              resolve();
            } catch (error) {
              reject(error);
            }
          },
          onError: (error) => {
            reject(error);
          },
        }).then((result) => {
          watchResult = result;
        });
      });

      // Wait for watcher to be ready
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Delete the file
      fs.unlinkSync(testFile);

      await deletePromise;
    });

    it('should handle upload errors', async function () {
      this.timeout(5000);

      // Create a cartridge directory
      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');

      server.use(
        http.all(`${WEBDAV_BASE}/*`, ({request}) => {
          if (request.method === 'PUT') {
            return new HttpResponse('Upload failed', {status: 500});
          }
          return new HttpResponse(null, {status: 204});
        }),
      );

      const errorPromise = new Promise<void>((resolve, reject) => {
        watchCartridges(mockInstance, tempDir, {
          debounceTime: 50,
          onError: (error) => {
            try {
              expect(error.message).to.include('PUT failed');
              resolve();
            } catch (err) {
              reject(err);
            }
          },
        }).then((result) => {
          watchResult = result;
        });
      });

      // Wait for watcher to be ready
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Trigger a file change
      fs.writeFileSync(path.join(cartridgeDir, 'test.js'), 'console.log("test");');

      await errorPromise;
    });

    it('should stop watching when stop() is called and ignore subsequent file changes', async function () {
      this.timeout(5000);

      const cartridgeDir = path.join(tempDir, 'app_test');
      fs.mkdirSync(cartridgeDir, {recursive: true});
      fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');

      // Track upload calls; if any happen after stop(), this test must fail.
      let uploadCount = 0;
      server.use(
        http.all(`${WEBDAV_BASE}/*`, ({request}) => {
          if (request.method === 'PUT') uploadCount++;
          return new HttpResponse(null, {status: 201});
        }),
      );

      let onUploadCount = 0;
      const result = await watchCartridges(mockInstance, tempDir, {
        debounceTime: 50,
        onUpload: () => {
          onUploadCount++;
        },
      });

      // Allow watcher to settle
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Stop the watcher
      await result.stop();

      // Capture counts at the time of stop
      const uploadCountBefore = uploadCount;
      const onUploadCountBefore = onUploadCount;

      // Trigger a file change AFTER stop — must not be picked up.
      fs.writeFileSync(path.join(cartridgeDir, 'after-stop.js'), 'console.log("ignored");');

      // Wait long enough that an active watcher would have fired (debounce + buffer).
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(uploadCount).to.equal(uploadCountBefore, 'no PUT uploads should occur after stop()');
      expect(onUploadCount).to.equal(onUploadCountBefore, 'onUpload callback should not fire after stop()');

      watchResult = null; // already stopped
    });

    describe('after a failed upload', () => {
      let clock: sinon.SinonFakeTimers;
      let cartridgeDir: string;
      let oldFile: string;
      let deleted: string[];
      let duringFailedUpload: () => Promise<void>;
      let onUpload: (files: string[]) => void;

      /** Makes a change and waits until the given file is uploaded. */
      const uploadAfter = (change: () => void, file: string) =>
        new Promise<void>((resolve) => {
          onUpload = (files) => {
            if (files.includes(file)) resolve();
          };
          change();
        });

      const renameOldFile = () => fs.renameSync(oldFile, path.join(cartridgeDir, 'new.js'));

      /** Batches run one at a time, so the earlier ones are complete once a later change is uploaded. */
      const finishEarlierBatches = () =>
        uploadAfter(() => fs.writeFileSync(path.join(cartridgeDir, 'later.js'), '// later'), 'app_test/later.js');

      beforeEach(async () => {
        cartridgeDir = path.join(tempDir, 'app_test');
        oldFile = path.join(cartridgeDir, 'old.js');
        fs.mkdirSync(cartridgeDir, {recursive: true});
        fs.writeFileSync(path.join(cartridgeDir, '.project'), '<projectDescription/>');
        fs.writeFileSync(oldFile, '// old');

        // Only the first upload fails
        let uploads = 0;
        deleted = [];
        duringFailedUpload = async () => {};
        server.use(
          http.put(`${WEBDAV_BASE}/*`, async () => {
            uploads++;
            if (uploads > 1) return new HttpResponse(null, {status: 201});
            await duringFailedUpload();
            return new HttpResponse(null, {status: 500});
          }),
          http.delete(`${WEBDAV_BASE}/*`, ({request}) => {
            deleted.push(path.posix.basename(request.url));
            return new HttpResponse(null, {status: 204});
          }),
          http.all(`${WEBDAV_BASE}/*`, () => new HttpResponse(null, {status: 201})),
        );

        // Time runs as usual, except that the wait before a retry is skipped
        clock = sinon.useFakeTimers({
          now: Date.now(),
          shouldAdvanceTime: true,
          toFake: ['setTimeout', 'clearTimeout', 'Date'],
        });
        watchResult = await watchCartridges(mockInstance, tempDir, {
          debounceTime: 200, // Deletions are reported 100ms late, so this keeps a rename in one batch
          onUpload: (files) => onUpload(files),
          onError: () => void clock.tickAsync(5000),
        });
        await new Promise<void>((resolve) => watchResult!.watcher.once('ready', resolve));
      });

      afterEach(() => {
        clock.restore();
      });

      it('should retry deletions from the same batch', async () => {
        await uploadAfter(renameOldFile, 'app_test/new.js');
        await finishEarlierBatches();

        expect(deleted).to.include('old.js');
      });

      it('should not delete a file that is back before the retry', async () => {
        duringFailedUpload = async () => {
          const seen = new Promise((resolve) => watchResult!.watcher.once('add', resolve));
          fs.writeFileSync(oldFile, '// back');
          await seen;
        };

        await uploadAfter(renameOldFile, 'app_test/old.js');
        await finishEarlierBatches();

        expect(deleted).to.not.include('old.js');
      });
    });
  });
});
