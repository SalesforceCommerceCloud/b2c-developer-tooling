/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {expect} from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {crc32} from 'node:zlib';
import {
  BadZipFileError,
  ZipArchive,
  ZipEofError,
  ZipNotSupportedError,
  isDirectory,
  isSymbolicLink,
  reprBytes,
  type ZipEntry,
} from '../../../src/operations/agentic-search-readiness/zip-reader.js';
import {buildZip, type TestZipMember, type TestZipOptions} from './zip-test-helper.js';

describe('operations/agentic-search-readiness/zip-reader', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-readiness-'));
  });

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true});
  });

  async function open(members: TestZipMember[], options?: TestZipOptions): Promise<ZipArchive> {
    const target = path.join(root, 'test.zip');
    fs.writeFileSync(target, buildZip(members, options));
    return ZipArchive.open(target);
  }

  async function read(archive: ZipArchive, entry: ZipEntry): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of await archive.openEntry(entry)) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  }

  async function failure(action: () => Promise<unknown>): Promise<Error> {
    try {
      await action();
    } catch (error) {
      return error as Error;
    }
    throw new Error('Expected a failure');
  }

  describe('members', () => {
    it('reads stored and deflated members', async () => {
      const text = 'x'.repeat(100_000);
      const archive = await open([
        {name: 'stored.txt', data: 'plain text', method: 0},
        {name: 'deflated.txt', data: text, method: 8},
        {name: 'empty.txt', data: '', method: 8},
      ]);
      try {
        expect(archive.entries.map((entry) => entry.filename)).to.deep.equal([
          'stored.txt',
          'deflated.txt',
          'empty.txt',
        ]);
        expect(await read(archive, archive.entries[0])).to.equal('plain text');
        expect(await read(archive, archive.entries[1])).to.equal(text);
        expect(await read(archive, archive.entries[2])).to.equal('');
      } finally {
        await archive.close();
      }
    });

    it('finds the end record behind an archive comment', async () => {
      const archive = await open([{name: 'a.txt', data: 'hello'}], {comment: 'a comment'});
      try {
        expect(await read(archive, archive.entries[0])).to.equal('hello');
      } finally {
        await archive.close();
      }
    });

    it('reads members of an archive with data prepended', async () => {
      const archive = await open(
        [
          {name: 'a.txt', data: 'first'},
          {name: 'b.txt', data: 'second'},
        ],
        {prefix: Buffer.from('#!/bin/sh\nself-extractor stub\n')},
      );
      try {
        expect(await read(archive, archive.entries[0])).to.equal('first');
        expect(await read(archive, archive.entries[1])).to.equal('second');
      } finally {
        await archive.close();
      }
    });

    it('reports a directory entry by its trailing slash', async () => {
      const archive = await open([
        {name: 'folder/', data: '', method: 0},
        {name: 'folder/a.txt', data: 'a'},
      ]);
      try {
        expect(archive.entries.map(isDirectory)).to.deep.equal([true, false]);
      } finally {
        await archive.close();
      }
    });

    it('cuts a member name at the first NUL', async () => {
      const archive = await open([{name: Buffer.from('safe.txt\u0000../evil.txt'), data: 'x'}]);
      try {
        expect(archive.entries[0].filename).to.equal('safe.txt');
        expect(archive.entries[0].origFilename).to.equal('safe.txt\u0000../evil.txt');
      } finally {
        await archive.close();
      }
    });
  });

  describe('member names', () => {
    it('decodes names without the UTF-8 flag as code page 437', async () => {
      // 0x82 is "e with acute" and 0xE1 is "sharp s" in code page 437.
      const archive = await open([{name: Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x78, 0x6d, 0x6c]), data: 'x'}]);
      try {
        expect(archive.entries[0].filename).to.equal('café.xml');
        expect(await read(archive, archive.entries[0])).to.equal('x');
      } finally {
        await archive.close();
      }
    });

    it('decodes names with the UTF-8 flag as UTF-8', async () => {
      const archive = await open([{name: 'café.xml', flags: 0x800, data: 'x'}]);
      try {
        expect(archive.entries[0].filename).to.equal('café.xml');
      } finally {
        await archive.close();
      }
    });

    it('reads UTF-8 bytes as code page 437 characters without the UTF-8 flag', async () => {
      const bytes = Buffer.from('café.xml');
      const plain = await open([{name: bytes, data: 'x'}]);
      try {
        // The two UTF-8 bytes of the accent (0xC3 0xA9) are read as two code page 437 characters.
        expect(plain.entries[0].filename).to.equal('caf├⌐.xml');
      } finally {
        await plain.close();
      }
    });

    it('rejects a UTF-8 flagged name that is not valid UTF-8', async () => {
      const error = await failure(() => open([{name: Buffer.from([0x61, 0xff, 0x2e]), flags: 0x800, data: 'x'}]));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal("The member name b'a\\xff.' is not valid UTF-8");
    });

    it('rejects a local header name that differs from the directory name', async () => {
      const archive = await open([{name: 'a.xml', localName: 'b.xml', data: 'x'}]);
      try {
        const error = await failure(() => archive.openEntry(archive.entries[0]));
        expect(error).to.be.instanceOf(BadZipFileError);
        expect(error.message).to.equal("File name in directory 'a.xml' and header b'b.xml' differ.");
      } finally {
        await archive.close();
      }
    });

    it('formats member name bytes like a Python bytes literal', () => {
      expect(reprBytes(Buffer.from('a.xml'))).to.equal("b'a.xml'");
      expect(reprBytes(Buffer.from("it's"))).to.equal('b"it\'s"');
      expect(reprBytes(Buffer.from([0x61, 0x09, 0x0a, 0x0d, 0x5c, 0xff, 0x00]))).to.equal(
        "b'a\\t\\n\\r\\\\\\xff\\x00'",
      );
    });
  });

  describe('symbolic links', () => {
    it('detects a Unix symbolic link in the external attributes', async () => {
      const archive = await open([
        {name: 'link', data: 'target', versionMadeBy: 3 << 8, externalAttr: 0o120_777 << 16},
        {name: 'file', data: 'x', versionMadeBy: 3 << 8, externalAttr: 0o100_644 << 16},
        {name: 'plain', data: 'x'},
      ]);
      try {
        expect(archive.entries.map(isSymbolicLink)).to.deep.equal([true, false, false]);
      } finally {
        await archive.close();
      }
    });
  });

  describe('damaged members', () => {
    it('reports a bad CRC as the final read of the member', async () => {
      const archive = await open([{name: 'a.xml', data: '<catalog/>', crc: 0x1234_5678}]);
      try {
        const error = await failure(() => read(archive, archive.entries[0]));
        expect(error).to.be.instanceOf(BadZipFileError);
        expect(error.message).to.equal("Bad CRC-32 for file 'a.xml'");
      } finally {
        await archive.close();
      }
    });

    it('reports a bad CRC for a stored member', async () => {
      const archive = await open([{name: 'a.xml', data: '<catalog/>', method: 0, crc: crc32('other')}]);
      try {
        const error = await failure(() => read(archive, archive.entries[0]));
        expect(error.message).to.equal("Bad CRC-32 for file 'a.xml'");
      } finally {
        await archive.close();
      }
    });

    it('rejects an encrypted member', async () => {
      const archive = await open([{name: 'a.xml', data: 'secret', flags: 0x1}]);
      try {
        const error = await failure(() => archive.openEntry(archive.entries[0]));
        expect(error).to.be.instanceOf(ZipNotSupportedError);
        expect(error.message).to.equal("File 'a.xml' is encrypted, password required for extraction");
      } finally {
        await archive.close();
      }
    });

    it('rejects strong encryption and patched data', async () => {
      const archive = await open([
        {name: 'strong.xml', data: 'x', flags: 0x41},
        {name: 'patched.xml', data: 'x', flags: 0x20},
      ]);
      try {
        const strong = await failure(() => archive.openEntry(archive.entries[0]));
        expect(strong).to.be.instanceOf(ZipNotSupportedError);
        expect(strong.message).to.equal('strong encryption (flag bit 6)');
        const patched = await failure(() => archive.openEntry(archive.entries[1]));
        expect(patched).to.be.instanceOf(ZipNotSupportedError);
        expect(patched.message).to.equal('compressed patched data (flag bit 5)');
      } finally {
        await archive.close();
      }
    });

    it('rejects unsupported compression methods', async () => {
      // Methods 12 (bzip2) and 14 (LZMA) are valid ZIP methods that this reader does not implement.
      for (const method of [1, 9, 12, 14, 93, 99]) {
        const archive = await open([{name: 'a.xml', data: 'x', method}]);
        try {
          const error = await failure(() => archive.openEntry(archive.entries[0]));
          expect(error, `method ${method}`).to.be.instanceOf(ZipNotSupportedError);
          expect(error.message, `method ${method}`).to.equal('That compression method is not supported');
        } finally {
          await archive.close();
        }
      }
    });

    it('rejects overlapping entries as a possible zip bomb', async () => {
      // The first entry claims more compressed bytes than fit before the next entry starts.
      const archive = await open([
        {name: 'a.xml', data: 'first', compressSize: 1000},
        {name: 'b.xml', data: 'second'},
      ]);
      try {
        const error = await failure(() => archive.openEntry(archive.entries[0]));
        expect(error).to.be.instanceOf(BadZipFileError);
        expect(error.message).to.equal("Overlapped entries: 'a.xml' (possible zip bomb)");
        expect(await read(archive, archive.entries[1])).to.equal('second');
      } finally {
        await archive.close();
      }
    });

    it('rejects two entries that point at the same local header', async () => {
      const archive = await open([
        {name: 'a.xml', data: 'first'},
        {name: 'a.xml', data: 'second', headerOffset: 0},
      ]);
      try {
        const error = await failure(() => read(archive, archive.entries[1]));
        expect(error).to.be.instanceOf(BadZipFileError);
      } finally {
        await archive.close();
      }
    });

    it('reports compressed data that ends before the recorded size', async () => {
      // The directory promises far more bytes than the archive holds, so reading reaches the end of the file.
      const archive = await open([{name: 'a.xml', data: 'abc', method: 0, compressSize: 100_000, fileSize: 100_000}]);
      try {
        const entry = {...archive.entries[0], endOffset: 1_000_000};
        const error = await failure(() => read(archive, entry));
        expect(error).to.be.instanceOf(ZipEofError);
        expect(error.message).to.equal('Compressed file ended before the end-of-stream marker was reached');
      } finally {
        await archive.close();
      }
    });

    it('rejects a truncated local header', async () => {
      const archive = await open([{name: 'a.xml', data: 'x'}]);
      try {
        const error = await failure(() => archive.openEntry({...archive.entries[0], headerOffset: 1_000_000}));
        expect(error).to.be.instanceOf(BadZipFileError);
        expect(error.message).to.equal('Truncated file header');
      } finally {
        await archive.close();
      }
    });

    it('rejects a bad local header signature', async () => {
      const archive = await open([
        {name: 'a.xml', data: 'x'},
        {name: 'b.xml', data: 'y'},
      ]);
      try {
        // Point the first entry into the middle of the second member's header.
        const error = await failure(() =>
          archive.openEntry({...archive.entries[0], headerOffset: archive.entries[1].headerOffset + 4}),
        );
        expect(error).to.be.instanceOf(BadZipFileError);
        expect(error.message).to.equal('Bad magic number for file header');
      } finally {
        await archive.close();
      }
    });
  });

  describe('damaged archives', () => {
    it('rejects data that is not a ZIP file', async () => {
      const target = path.join(root, 'bad.zip');
      fs.writeFileSync(target, 'this is not a zip archive at all');
      const error = await failure(() => ZipArchive.open(target));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal('File is not a zip file');
    });

    it('rejects a file shorter than an end record', async () => {
      const target = path.join(root, 'short.zip');
      fs.writeFileSync(target, 'PK');
      const error = await failure(() => ZipArchive.open(target));
      expect(error.message).to.equal('File is not a zip file');
    });

    it('rejects a bad central directory signature', async () => {
      const error = await failure(() => open([{name: 'a.xml', data: 'x'}], {directoryMagic: Buffer.from('NOPE')}));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal('Bad magic number for central directory');
    });

    it('rejects a truncated central directory', async () => {
      const error = await failure(() => open([{name: 'a.xml', data: 'x'}], {appendToDirectory: Buffer.alloc(20)}));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal('Truncated central directory');
    });

    it('rejects a central directory offset before the start of the file', async () => {
      const bytes = buildZip([{name: 'a.xml', data: 'x'}]);
      // A central directory size larger than the file puts its computed start before the first byte.
      bytes.writeUInt32LE(bytes.length * 2, bytes.length - 22 + 12);
      bytes.writeUInt32LE(0, bytes.length - 22 + 16);
      const target = path.join(root, 'offset.zip');
      fs.writeFileSync(target, bytes);
      const error = await failure(() => ZipArchive.open(target));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal('Bad offset for central directory');
    });

    it('rejects a member that needs a newer ZIP version than the reader knows', async () => {
      const error = await failure(() => open([{name: 'a.xml', data: 'x', versionNeeded: 64}]));
      expect(error).to.be.instanceOf(ZipNotSupportedError);
      expect(error.message).to.equal('zip file version 6.4');
    });

    it('rejects a corrupt extra field', async () => {
      const extra = Buffer.from([0x01, 0x00, 0x20, 0x00, 0x00]);
      const error = await failure(() => open([{name: 'a.xml', data: 'x', centralExtra: extra}]));
      expect(error).to.be.instanceOf(BadZipFileError);
      expect(error.message).to.equal('Corrupt extra field 0001 (size=32)');
    });

    it('uses a Unicode path extra field whose CRC matches the stored name', async () => {
      const stored = Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x78, 0x6d, 0x6c]);
      const unicode = Buffer.from('café.xml');
      const field = Buffer.alloc(4 + 5 + unicode.length);
      field.writeUInt16LE(0x7075, 0);
      field.writeUInt16LE(5 + unicode.length, 2);
      field.writeUInt8(1, 4);
      field.writeUInt32LE(crc32(stored), 5);
      unicode.copy(field, 9);
      const archive = await open([{name: stored, data: 'x', centralExtra: field}]);
      try {
        expect(archive.entries[0].filename).to.equal('café.xml');
        expect(archive.entries[0].origFilename).to.equal('café.xml');
      } finally {
        await archive.close();
      }
    });
  });
});
