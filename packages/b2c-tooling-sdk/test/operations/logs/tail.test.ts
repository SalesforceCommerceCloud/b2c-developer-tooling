/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import {expect} from 'chai';
import {http, HttpResponse} from 'msw';
import {setupServer} from 'msw/node';
import {WebDavClient} from '@salesforce/b2c-tooling-sdk/clients';
import {
  aggregateLogEntries,
  parseLogEntry,
  splitLines,
  tailLogs,
  getRecentLogs,
  type LogEntry,
  type LogFile,
} from '@salesforce/b2c-tooling-sdk/operations/logs';
import {MockAuthStrategy} from '../../helpers/mock-auth.js';

const TEST_HOST = 'test.demandware.net';
const BASE_URL = `https://${TEST_HOST}/on/demandware.servlet/webdav/Sites`;

/**
 * Generates a PROPFIND XML response for testing.
 */
function generatePropfindXml(entries: {name: string; size: number; date: Date}[]): string {
  const responses = entries.map(({name, size, date}) => {
    return `
    <D:response>
      <D:href>/on/demandware.servlet/webdav/Sites/Logs/${name}</D:href>
      <D:propstat>
        <D:prop>
          <D:displayname>${name}</D:displayname>
          <D:resourcetype></D:resourcetype>
          <D:getcontentlength>${size}</D:getcontentlength>
          <D:getlastmodified>${date.toUTCString()}</D:getlastmodified>
        </D:prop>
        <D:status>HTTP/1.1 200 OK</D:status>
      </D:propstat>
    </D:response>`;
  });

  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  ${responses.join('\n')}
</D:multistatus>`;
}

describe('operations/logs/tail', () => {
  describe('parseLogEntry (single-line)', () => {
    it('parses standard B2C log format', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] ERROR Some error message';
      const entry = parseLogEntry(line, 'error-blade1-20250125.log', line);

      expect(entry.file).to.equal('error-blade1-20250125.log');
      expect(entry.timestamp).to.equal('2025-01-25 10:30:45.123 GMT');
      expect(entry.level).to.equal('ERROR');
      // Message is the content portion (without timestamp/level prefix)
      expect(entry.message).to.equal('Some error message');
      expect(entry.raw).to.equal(line);
    });

    it('parses INFO level', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] INFO Application started';
      const entry = parseLogEntry(line, 'info.log', line);

      expect(entry.level).to.equal('INFO');
      expect(entry.message).to.include('Application started');
    });

    it('parses WARN level', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] WARN Deprecated feature used';
      const entry = parseLogEntry(line, 'warn.log', line);

      expect(entry.level).to.equal('WARN');
    });

    it('parses DEBUG level', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] DEBUG Variable value: 42';
      const entry = parseLogEntry(line, 'debug.log', line);

      expect(entry.level).to.equal('DEBUG');
    });

    it('parses FATAL level', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] FATAL Critical failure';
      const entry = parseLogEntry(line, 'fatal.log', line);

      expect(entry.level).to.equal('FATAL');
    });

    it('handles unparseable lines', () => {
      const line = 'This is just a plain message without proper format';
      const entry = parseLogEntry(line, 'error.log', line);

      expect(entry.file).to.equal('error.log');
      expect(entry.level).to.be.undefined;
      expect(entry.timestamp).to.be.undefined;
      expect(entry.message).to.equal(line);
      expect(entry.raw).to.equal(line);
    });

    it('applies path normalizer to message', () => {
      const line = '[2025-01-25 10:30:45.123 GMT] ERROR Error in (app_storefront/cartridge/controllers/Home.js:45)';
      const normalizer = (msg: string) => msg.replace(/app_storefront/g, 'normalized');
      const entry = parseLogEntry(line, 'error.log', line, normalizer);

      expect(entry.message).to.include('normalized');
    });
  });

  describe('parseLogEntry (multi-line)', () => {
    it('parses multi-line error entry', () => {
      const firstLine =
        '[2026-01-26 01:39:58.871 GMT] ERROR PipelineCallServlet|167249813|Sites-Site - Error executing pipeline: QLabs';
      const fullMessage = `${firstLine}
com.demandware.beehive.core.capi.pipeline.PipelineExecutionException: Pipeline not found
System Information
------------------
RequestID: YwHMOe7FdmlClTUK-0-00`;

      const entry = parseLogEntry(firstLine, 'error.log', fullMessage);

      expect(entry.file).to.equal('error.log');
      expect(entry.timestamp).to.equal('2026-01-26 01:39:58.871 GMT');
      expect(entry.level).to.equal('ERROR');
      // Message is the content portion without the [timestamp] LEVEL prefix
      expect(entry.message).to.include('PipelineCallServlet');
      expect(entry.message).to.include('Error executing pipeline');
      expect(entry.message).to.include('Pipeline not found');
      expect(entry.message).to.include('RequestID');
      // raw contains the full original content
      expect(entry.raw).to.equal(fullMessage);
    });

    it('parses customerror with stack trace', () => {
      const firstLine =
        "[2026-01-25 18:55:56.862 GMT] ERROR PipelineCallServlet|632088076 custom []  Error while executing script 'app_storefront_controllers/cartridge/controllers/Home.js'";
      const fullMessage = `${firstLine}
\tat app_storefront_controllers/cartridge/controllers/Home.js:9 (Show)`;

      const entry = parseLogEntry(firstLine, 'customerror.log', fullMessage);

      expect(entry.level).to.equal('ERROR');
      expect(entry.message).to.include('at app_storefront_controllers');
    });

    it('applies path normalizer to full message', () => {
      const firstLine = '[2025-01-25 10:30:45.123 GMT] ERROR Script error';
      const fullMessage = `${firstLine}
\tat app_storefront/cartridge/controllers/Home.js:9`;
      const normalizer = (msg: string) => msg.replace(/app_storefront/g, './cartridges/app_storefront');

      const entry = parseLogEntry(firstLine, 'error.log', fullMessage, normalizer);

      expect(entry.message).to.include('./cartridges/app_storefront');
    });
  });

  describe('aggregateLogEntries', () => {
    it('aggregates lines into multi-line entries', () => {
      const lines = [
        '[2026-01-25 10:00:00.000 GMT] ERROR First error',
        'Stack trace line 1',
        'Stack trace line 2',
        '[2026-01-25 10:00:01.000 GMT] ERROR Second error',
        'Another stack trace',
      ];

      const {entries, pending} = aggregateLogEntries(lines);

      expect(entries).to.have.length(1);
      expect(entries[0]).to.deep.equal([
        '[2026-01-25 10:00:00.000 GMT] ERROR First error',
        'Stack trace line 1',
        'Stack trace line 2',
      ]);
      expect(pending).to.deep.equal(['[2026-01-25 10:00:01.000 GMT] ERROR Second error', 'Another stack trace']);
    });

    it('handles pending lines from previous chunk', () => {
      const pendingLines = ['[2026-01-25 09:59:59.000 GMT] ERROR Previous entry', 'Previous continuation'];
      const lines = ['More previous', '[2026-01-25 10:00:00.000 GMT] ERROR New entry'];

      const {entries, pending} = aggregateLogEntries(lines, pendingLines);

      expect(entries).to.have.length(1);
      expect(entries[0]).to.have.length(3);
      expect(entries[0][0]).to.include('Previous entry');
      expect(entries[0][2]).to.equal('More previous');
      expect(pending).to.deep.equal(['[2026-01-25 10:00:00.000 GMT] ERROR New entry']);
    });

    it('handles empty input', () => {
      const {entries, pending} = aggregateLogEntries([]);

      expect(entries).to.be.empty;
      expect(pending).to.be.empty;
    });

    it('handles single entry without continuation', () => {
      const lines = ['[2026-01-25 10:00:00.000 GMT] ERROR Single line error'];

      const {entries, pending} = aggregateLogEntries(lines);

      expect(entries).to.be.empty;
      expect(pending).to.deep.equal(lines);
    });
  });

  describe('splitLines', () => {
    it('splits content by newlines', () => {
      const content = new TextEncoder().encode('line1\nline2\nline3\n');
      const decoder = new TextDecoder('utf-8');
      const lines = splitLines(content.buffer as ArrayBuffer, decoder);

      expect(lines).to.deep.equal(['line1', 'line2', 'line3']);
    });

    it('handles Windows line endings', () => {
      const content = new TextEncoder().encode('line1\r\nline2\r\n');
      const decoder = new TextDecoder('utf-8');
      const lines = splitLines(content.buffer as ArrayBuffer, decoder);

      expect(lines).to.deep.equal(['line1', 'line2']);
    });

    it('filters out empty lines', () => {
      const content = new TextEncoder().encode('line1\n\n\nline2\n');
      const decoder = new TextDecoder('utf-8');
      const lines = splitLines(content.buffer as ArrayBuffer, decoder);

      expect(lines).to.deep.equal(['line1', 'line2']);
    });

    it('handles incomplete last line in streaming mode', () => {
      const content = new TextEncoder().encode('line1\nincomplete');
      const decoder = new TextDecoder('utf-8');
      const lines = splitLines(content.buffer as ArrayBuffer, decoder, false);

      // In streaming mode, incomplete last line should be excluded
      expect(lines).to.deep.equal(['line1']);
    });
  });

  describe('tailLogs', () => {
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

    function createMockInstance(): {webdav: WebDavClient} {
      const mockAuth = new MockAuthStrategy();
      return {
        webdav: new WebDavClient(TEST_HOST, mockAuth),
      };
    }

    it('discovers files and stops on maxEntries', async () => {
      const now = new Date();
      // Multi-line log content with two complete entries
      const logContent = `[2025-01-25 10:30:45.123 GMT] ERROR Test error 1
Stack trace line 1
[2025-01-25 10:30:46.123 GMT] ERROR Test error 2
Stack trace line 2
`;

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          const url = new URL(request.url);

          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml([{name: 'error-blade1-20250125.log', size: logContent.length, date: now}]),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }

          if (request.method === 'GET' && url.pathname.includes('error-blade1')) {
            // Return partial content for Range requests
            const rangeHeader = request.headers.get('Range');
            if (rangeHeader) {
              return new HttpResponse(logContent, {
                status: 206,
                headers: {'Content-Type': 'text/plain'},
              });
            }
            return new HttpResponse(logContent, {
              status: 200,
              headers: {'Content-Type': 'text/plain'},
            });
          }

          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const entries: LogEntry[] = [];
      const discoveredFiles: LogFile[] = [];

      const result = await tailLogs(instance as never, {
        prefixes: ['error'],
        pollInterval: 10,
        lastEntries: 100, // Fetch up to 100 entries per file on startup
        maxEntries: 2,
        onEntry: (entry) => entries.push(entry),
        onFileDiscovered: (file) => discoveredFiles.push(file),
      });

      await result.done;

      expect(discoveredFiles).to.have.length(1);
      expect(discoveredFiles[0].name).to.equal('error-blade1-20250125.log');
      expect(entries).to.have.length(2);
      expect(entries[0].level).to.equal('ERROR');
      // Multi-line entries should include continuation lines
      expect(entries[0].message).to.include('Stack trace line 1');
    });

    it('rejects when the Logs directory cannot be listed', async () => {
      server.use(http.all(`${BASE_URL}/*`, () => new HttpResponse(null, {status: 401})));
      const instance = {...createMockInstance(), auth: {}, config: {hostname: TEST_HOST}};
      const discoveredFiles: LogFile[] = [];

      const error = await tailLogs(instance as never, {
        prefixes: ['error'],
        pollInterval: 10,
        onFileDiscovered: (file) => discoveredFiles.push(file),
      }).then(
        () => expect.fail('expected tailLogs to reject'),
        (error_: Error) => error_,
      );

      expect(error.message).to.include('Cannot list Logs: PROPFIND failed: 401');
      expect(discoveredFiles).to.have.length(0);
    });

    it('stop() terminates tailing', async () => {
      const now = new Date();

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          if (request.method === 'PROPFIND') {
            return new HttpResponse(generatePropfindXml([{name: 'error-blade1-20250125.log', size: 0, date: now}]), {
              status: 207,
              headers: {'Content-Type': 'application/xml'},
            });
          }
          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const result = await tailLogs(instance as never, {
        prefixes: ['error'],
        pollInterval: 10,
      });

      // Stop after a short delay
      setTimeout(() => result.stop(), 50);

      // Should complete without hanging
      await result.done;
    });

    it('calls onError when file read fails', async () => {
      const now = new Date();

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          const url = new URL(request.url);

          if (request.method === 'PROPFIND') {
            return new HttpResponse(generatePropfindXml([{name: 'error-blade1-20250125.log', size: 100, date: now}]), {
              status: 207,
              headers: {'Content-Type': 'application/xml'},
            });
          }

          if (request.method === 'GET' && url.pathname.includes('error-blade1')) {
            return new HttpResponse(null, {status: 500, statusText: 'Internal Server Error'});
          }

          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const errors: Error[] = [];

      const result = await tailLogs(instance as never, {
        prefixes: ['error'],
        pollInterval: 10,
        lastEntries: 100, // Fetch existing entries to trigger file read
        onError: (err) => errors.push(err),
      });

      // Let one poll cycle complete
      await new Promise((resolve) => setTimeout(resolve, 50));
      await result.stop();
      await result.done;

      expect(errors.length).to.be.greaterThan(0);
      expect(errors[0].message).to.include('500');
    });

    describe('files created while tailing', () => {
      const EXISTING = 'error-blade1-20250125.log';
      const CREATED = 'customerror-blade1-20250125.log';
      const existing = {[EXISTING]: log('old 1', 'old 2')};

      function log(...messages: string[]): string {
        return messages.map((message) => `[2025-01-25 10:30:45.123 GMT] ERROR ${message}\n`).join('');
      }

      /**
       * Tails a Logs directory that moves one step on each listing and returns the emitted messages.
       * A step maps file names to content; null is a listing that fails.
       */
      async function tailSteps(steps: (null | Record<string, string>)[], lastEntries?: number): Promise<string[]> {
        let files: Record<string, string> = {};
        let listings = 0;
        let finish: () => void;
        const finished = new Promise<void>((resolve) => {
          finish = resolve;
        });

        server.use(
          http.all(`${BASE_URL}/*`, ({request}) => {
            if (request.method === 'PROPFIND') {
              const step = steps[listings++];
              if (step === null) return new HttpResponse(null, {status: 500});
              // The listing after the last step: every step has been read by now
              if (step === undefined) finish();
              else files = step;
              const entries = Object.entries(files).map(([name, content]) => ({
                name,
                size: content.length,
                date: new Date(),
              }));
              return new HttpResponse(generatePropfindXml(entries), {
                status: 207,
                headers: {'Content-Type': 'application/xml'},
              });
            }

            const content = files[new URL(request.url).pathname.split('/').pop()!];
            const range = /^bytes=(\d+)-$/.exec(request.headers.get('Range') ?? '');
            return new HttpResponse(content.slice(Number(range?.[1] ?? 0)), {status: range ? 206 : 200});
          }),
        );

        const messages: string[] = [];
        const result = await tailLogs(createMockInstance() as never, {
          pollInterval: 10,
          lastEntries,
          onEntry: (entry) => messages.push(entry.message),
        });
        await finished;
        await result.stop();
        await result.done;
        return messages;
      }

      it('emits every entry when lastEntries is 0', async () => {
        const messages = await tailSteps(
          [
            existing,
            existing,
            {...existing, [CREATED]: log('new 1', 'new 2')},
            {...existing, [CREATED]: log('new 1', 'new 2', 'new 3')},
          ],
          0,
        );

        expect(messages).to.deep.equal(['new 1', 'new 2', 'new 3']);
      });

      it('limits only the files found at startup to lastEntries', async () => {
        const messages = await tailSteps(
          [existing, existing, {...existing, [CREATED]: log('new 1', 'new 2', 'new 3')}],
          1,
        );

        expect(messages).to.deep.equal(['old 2', 'new 1', 'new 2', 'new 3']);
      });

      it('does not replay existing files when the first poll fails to list them', async () => {
        const messages = await tailSteps([existing, null, existing, {...existing, [CREATED]: log('new 1')}], 0);

        expect(messages).to.deep.equal(['new 1']);
      });
    });
  });

  describe('getRecentLogs', () => {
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

    function createMockInstance(): {webdav: WebDavClient} {
      const mockAuth = new MockAuthStrategy();
      return {
        webdav: new WebDavClient(TEST_HOST, mockAuth),
      };
    }

    it('throws the abort reason instead of skipping files when cancelled', async () => {
      const controller = new AbortController();
      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml([{name: 'error-blade1-20250125.log', size: 10, date: new Date()}]),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }
          controller.abort(new Error('stopped by user'));
          return new HttpResponse('[2025-01-25 10:30:45.123 GMT] ERROR x\n', {status: 200});
        }),
      );

      const error = await getRecentLogs(createMockInstance() as never, {
        prefixes: ['error'],
        signal: controller.signal,
      }).then(
        () => undefined,
        (error_: Error) => error_,
      );
      expect(error?.message).to.equal('stopped by user');
    });

    it('returns recent log entries', async () => {
      const now = new Date();
      // Multi-line log content with two complete entries
      const logContent = `[2025-01-25 10:30:45.123 GMT] ERROR Test error 1
Continuation line 1
[2025-01-25 10:30:46.123 GMT] ERROR Test error 2
Continuation line 2
`;

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          const url = new URL(request.url);

          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml([{name: 'error-blade1-20250125.log', size: logContent.length, date: now}]),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }

          if (request.method === 'GET' && url.pathname.includes('error-blade1')) {
            return new HttpResponse(logContent, {
              status: 200,
              headers: {'Content-Type': 'text/plain'},
            });
          }

          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const entries = await getRecentLogs(instance as never, {
        prefixes: ['error'],
        maxEntries: 10,
      });

      expect(entries).to.have.length(2);
      expect(entries[0].level).to.equal('ERROR');
      // Results are reversed (most recent first), and messages include continuation lines
      expect(entries[0].message).to.include('Test error 2');
      expect(entries[0].message).to.include('Continuation line 2');
      expect(entries[1].message).to.include('Test error 1');
    });

    it('respects maxEntries limit', async () => {
      const now = new Date();
      const logContent = `[2025-01-25 10:30:45.123 GMT] ERROR Error 1
[2025-01-25 10:30:46.123 GMT] ERROR Error 2
[2025-01-25 10:30:47.123 GMT] ERROR Error 3
`;

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          const url = new URL(request.url);

          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml([{name: 'error-blade1-20250125.log', size: logContent.length, date: now}]),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }

          if (request.method === 'GET' && url.pathname.includes('error-blade1')) {
            return new HttpResponse(logContent, {
              status: 200,
              headers: {'Content-Type': 'text/plain'},
            });
          }

          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const entries = await getRecentLogs(instance as never, {
        prefixes: ['error'],
        maxEntries: 2,
      });

      expect(entries.map((entry) => entry.message)).to.deep.equal(['Error 3', 'Error 2']);
    });

    it('returns the newest entries across files, most recent first', async () => {
      const now = new Date();
      const files: Record<string, string> = {
        'error-blade1-20250125.log': `[2025-01-25 10:00:00.000 GMT] ERROR A1
[2025-01-25 10:30:00.000 GMT] ERROR A2
[2025-01-25 11:00:00.000 GMT] ERROR A3
`,
        'error-blade2-20250125.log': `[2025-01-25 10:45:00.000 GMT] ERROR B1
[2025-01-25 10:50:00.000 GMT] ERROR B2
`,
      };

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml(
                Object.entries(files).map(([name, content], index) => ({
                  name,
                  size: content.length,
                  date: new Date(now.getTime() - index * 1000),
                })),
              ),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }
          const name = new URL(request.url).pathname.split('/').pop()!;
          return files[name]
            ? new HttpResponse(files[name], {status: 200, headers: {'Content-Type': 'text/plain'}})
            : new HttpResponse(null, {status: 404});
        }),
      );

      const entries = await getRecentLogs(createMockInstance() as never, {prefixes: ['error'], maxEntries: 4});

      expect(entries.map((entry) => entry.message)).to.deep.equal(['A3', 'B2', 'B1', 'A2']);
    });

    it('applies path normalizer to entries', async () => {
      const now = new Date();
      const logContent = `[2025-01-25 10:30:45.123 GMT] ERROR Error in (app_storefront/cartridge/controllers/Home.js:45)
\tat app_storefront/cartridge/controllers/Home.js:45
`;

      server.use(
        http.all(`${BASE_URL}/*`, ({request}) => {
          const url = new URL(request.url);

          if (request.method === 'PROPFIND') {
            return new HttpResponse(
              generatePropfindXml([{name: 'error-blade1-20250125.log', size: logContent.length, date: now}]),
              {status: 207, headers: {'Content-Type': 'application/xml'}},
            );
          }

          if (request.method === 'GET' && url.pathname.includes('error-blade1')) {
            return new HttpResponse(logContent, {
              status: 200,
              headers: {'Content-Type': 'text/plain'},
            });
          }

          return new HttpResponse(null, {status: 404});
        }),
      );

      const instance = createMockInstance();
      const entries = await getRecentLogs(instance as never, {
        prefixes: ['error'],
        pathNormalizer: (msg) => msg.replace(/app_storefront/g, './cartridges/app_storefront'),
      });

      expect(entries).to.have.length(1);
      expect(entries[0].message).to.include('./cartridges/app_storefront');
    });
  });
});
