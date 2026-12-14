/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * A read-only ZIP archive reader that streams members without extracting them
 * to disk. It applies the structural checks the review depends on (central
 * directory, ZIP64 records, local headers, overlapping entries, encryption and
 * CRC-32), so a damaged or crafted site export is reported instead of read.
 *
 * Stored and deflated members are supported; other compression methods are
 * reported as unsupported.
 *
 * @internal
 */
import {open, type FileHandle} from 'node:fs/promises';
import {Readable, pipeline} from 'node:stream';
import {constants as zlibConstants, crc32, createInflateRaw} from 'node:zlib';
import {repr} from './compat.js';

/** A structural problem in the archive. */
export class BadZipFileError extends Error {
  override name = 'BadZipFileError';
}

/** An archive feature that this reader does not implement. */
export class ZipNotSupportedError extends Error {
  override name = 'ZipNotSupportedError';
}

/** A member's compressed data ended before its recorded size. */
export class ZipEofError extends Error {
  override name = 'ZipEofError';
}

/** One central directory entry. */
export interface ZipEntry {
  /** The member name used for lookups: decoded, cut at any NUL, and replaced by a valid Unicode path field. */
  filename: string;
  /** The member name exactly as decoded from the central directory. */
  origFilename: string;
  flagBits: number;
  compressType: number;
  crc: number;
  compressSize: number;
  fileSize: number;
  /** Offset of the local file header, adjusted for any data prepended to the archive. */
  headerOffset: number;
  externalAttr: number;
  extractVersion: number;
  /** Where the next entry (or the central directory) starts. */
  endOffset: number;
}

const END_RECORD = Buffer.from('PK\u0005\u0006', 'latin1');
const END_RECORD_SIGNATURE = 0x06_05_4b_50;
const END_RECORD_64_LOCATOR_SIGNATURE = 0x07_06_4b_50;
const END_RECORD_64_SIGNATURE = 0x06_06_4b_50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02_01_4b_50;
const FILE_HEADER_SIGNATURE = 0x04_03_4b_50;
const END_RECORD_SIZE = 22;
const END_RECORD_64_LOCATOR_SIZE = 20;
const END_RECORD_64_SIZE = 56;
const CENTRAL_DIRECTORY_SIZE = 46;
const FILE_HEADER_SIZE = 30;
const MAX_COMMENT = 65_535;
const MAX_EXTRACT_VERSION = 63;
const READ_SIZE = 65_536;

const FLAG_ENCRYPTED = 0x1;
const FLAG_COMPRESSED_PATCH = 0x20;
const FLAG_STRONG_ENCRYPTION = 0x40;
const FLAG_UTF8_NAME = 0x800;

const STORED = 0;
const DEFLATED = 8;

/** Code page 437, the historical ZIP file name encoding, for bytes 0x80-0xFF. */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅ' +
  'ÉæÆôöòûùÿÖÜ¢£¥₧ƒ' +
  'áíóúñÑªº¿⌐¬½¼¡«»' +
  '░▒▓│┤╡╢╖╕╣║╗╝╜╛┐' +
  '└┴┬├─┼╞╟╚╔╩╦╠═╬╧' +
  '╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀' +
  'αßΓπΣσµτΦΘΩδ∞φε∩' +
  '≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

function decodeCp437(bytes: Uint8Array): string {
  let result = '';
  for (const byte of bytes) result += byte < 0x80 ? String.fromCodePoint(byte) : CP437_HIGH[byte - 0x80];
  return result;
}

const UTF8 = new TextDecoder('utf-8', {fatal: true});

function decodeName(bytes: Uint8Array, flags: number): string {
  if (!(flags & FLAG_UTF8_NAME)) return decodeCp437(bytes);
  try {
    return UTF8.decode(bytes);
  } catch {
    throw new BadZipFileError(`The member name ${reprBytes(bytes)} is not valid UTF-8`);
  }
}

/** A member name as stored, for messages (the form `b'name'`). */
export function reprBytes(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString('latin1');
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let body = '';
  for (const byte of bytes) {
    if (byte === 0x5c) body += '\\\\';
    else if (byte === 0x09) body += '\\t';
    else if (byte === 0x0a) body += '\\n';
    else if (byte === 0x0d) body += '\\r';
    else if (byte === quote.codePointAt(0)) body += `\\${quote}`;
    else if (byte < 0x20 || byte >= 0x7f) body += `\\x${byte.toString(16).padStart(2, '0')}`;
    else body += String.fromCodePoint(byte);
  }
  return `b${quote}${body}${quote}`;
}

/** Cuts a member name at the first NUL, as other ZIP tools do. */
function sanitizeFilename(name: string): string {
  const nul = name.indexOf('\u0000');
  return nul >= 0 ? name.slice(0, nul) : name;
}

function readUInt64(buffer: Buffer, offset: number): number {
  const value = buffer.readBigUInt64LE(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadZipFileError('The archive is too large to read');
  return Number(value);
}

async function readAt(handle: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const {bytesRead} = await handle.read(buffer, total, length - total, position + total);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  return buffer.subarray(0, total);
}

interface EndRecord {
  size: number;
  offset: number;
  /** Where the end record (or the ZIP64 end record) starts. */
  location: number;
}

function parseEndRecord(data: Buffer, location: number): EndRecord {
  return {
    size: data.readUInt32LE(12),
    offset: data.readUInt32LE(16),
    location,
  };
}

async function readEndRecord64(handle: FileHandle, endOffset: number, record: EndRecord): Promise<EndRecord> {
  let offset = endOffset - END_RECORD_64_LOCATOR_SIZE;
  // Too small to hold a ZIP64 end record.
  if (offset < 0) return record;
  const locator = await readAt(handle, offset, END_RECORD_64_LOCATOR_SIZE);
  if (locator.length !== END_RECORD_64_LOCATOR_SIZE) throw new BadZipFileError('Unknown I/O error');
  if (locator.readUInt32LE(0) !== END_RECORD_64_LOCATOR_SIGNATURE) return record;
  const diskNumber = locator.readUInt32LE(4);
  const relativeOffset = readUInt64(locator, 8);
  const disks = locator.readUInt32LE(16);
  if (diskNumber !== 0 || disks > 1) throw new BadZipFileError('zipfiles that span multiple disks are not supported');
  offset -= END_RECORD_64_SIZE;
  if (relativeOffset > offset) throw new BadZipFileError('Corrupt zip64 end of central directory locator');
  // First assume there is no data prepended to the archive.
  let extraSize = offset - relativeOffset;
  let data = await readAt(handle, relativeOffset, END_RECORD_64_SIZE);
  if (data.length !== END_RECORD_64_SIZE) throw new BadZipFileError('Unknown I/O error');
  if (data.readUInt32LE(0) !== END_RECORD_64_SIGNATURE && relativeOffset !== offset) {
    // The locator was found, so data may be prepended. Assume no ZIP64 extensible data.
    extraSize = 0;
    data = await readAt(handle, offset, END_RECORD_64_SIZE);
    if (data.length !== END_RECORD_64_SIZE) throw new BadZipFileError('Unknown I/O error');
  }
  if (data.readUInt32LE(0) !== END_RECORD_64_SIGNATURE) {
    throw new BadZipFileError('Zip64 end of central directory record not found');
  }
  const recordSize = readUInt64(data, 4);
  const directorySize = readUInt64(data, 40);
  const directoryOffset = readUInt64(data, 48);
  if (directoryOffset + directorySize !== relativeOffset || recordSize + 12 !== END_RECORD_64_SIZE + extraSize) {
    throw new BadZipFileError('Corrupt zip64 end of central directory record');
  }
  return {
    size: directorySize,
    offset: directoryOffset,
    location: offset - extraSize,
  };
}

async function readEndRecord(handle: FileHandle, fileSize: number): Promise<EndRecord | null> {
  if (fileSize < END_RECORD_SIZE) return null;
  // The common case: no archive comment.
  const data = await readAt(handle, fileSize - END_RECORD_SIZE, END_RECORD_SIZE);
  if (data.length === END_RECORD_SIZE && data.readUInt32LE(0) === END_RECORD_SIGNATURE && data.readUInt16LE(20) === 0) {
    const location = fileSize - END_RECORD_SIZE;
    return readEndRecord64(handle, location, parseEndRecord(data, location));
  }
  // Otherwise search the last 64 KiB for the end record before a comment.
  const commentStart = Math.max(fileSize - MAX_COMMENT - END_RECORD_SIZE, 0);
  const tail = await readAt(handle, commentStart, fileSize - commentStart);
  const start = tail.lastIndexOf(END_RECORD);
  if (start < 0) return null;
  const record = tail.subarray(start, start + END_RECORD_SIZE);
  if (record.length !== END_RECORD_SIZE) return null;
  return readEndRecord64(handle, commentStart + start, parseEndRecord(record, commentStart + start));
}

interface ExtraFields {
  compressSize: number;
  fileSize: number;
  filename: string;
  headerOffset: number;
}

/** Applies the ZIP64 (0x0001) and Unicode path (0x7075) extra fields. */
function decodeExtra(extra: Buffer, nameCrc: number, fields: ExtraFields): void {
  let position = 0;
  while (extra.length - position >= 4) {
    const type = extra.readUInt16LE(position);
    const length = extra.readUInt16LE(position + 2);
    if (position + length + 4 > extra.length) {
      throw new BadZipFileError(`Corrupt extra field ${type.toString(16).padStart(4, '0')} (size=${length})`);
    }
    const data = extra.subarray(position + 4, position + 4 + length);
    if (type === 0x00_01) {
      let cursor = 0;
      const next = (field: string): number => {
        if (data.length - cursor < 8) throw new BadZipFileError(`Corrupt zip64 extra field. ${field} not found.`);
        const value = readUInt64(data, cursor);
        cursor += 8;
        return value;
      };
      if (fields.fileSize === 0xff_ff_ff_ff) fields.fileSize = next('File size');
      if (fields.compressSize === 0xff_ff_ff_ff) fields.compressSize = next('Compress size');
      if (fields.headerOffset === 0xff_ff_ff_ff) fields.headerOffset = next('Header offset');
    } else if (type === 0x70_75) {
      if (data.length < 5) throw new BadZipFileError('Corrupt unicode path extra field (0x7075)');
      if (data.readUInt8(0) === 1 && data.readUInt32LE(1) === nameCrc) {
        let name: string;
        try {
          name = UTF8.decode(data.subarray(5));
        } catch {
          throw new BadZipFileError('Corrupt unicode path extra field (0x7075): invalid utf-8 bytes');
        }
        if (name) fields.filename = sanitizeFilename(name);
      }
    }
    position += length + 4;
  }
}

async function readEntries(handle: FileHandle): Promise<ZipEntry[]> {
  const {size: fileSize} = await handle.stat();
  const record = await readEndRecord(handle, fileSize);
  if (!record) throw new BadZipFileError('File is not a zip file');
  // Data prepended to the archive (for example a self-extractor) shifts every offset.
  const concat = record.location - record.size - record.offset;
  const startDirectory = record.offset + concat;
  if (startDirectory < 0) throw new BadZipFileError('Bad offset for central directory');
  const directory = await readAt(handle, startDirectory, record.size);
  const entries: ZipEntry[] = [];
  let position = 0;
  while (position < record.size) {
    const header = directory.subarray(position, position + CENTRAL_DIRECTORY_SIZE);
    if (header.length !== CENTRAL_DIRECTORY_SIZE) throw new BadZipFileError('Truncated central directory');
    if (header.readUInt32LE(0) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new BadZipFileError('Bad magic number for central directory');
    }
    const nameLength = header.readUInt16LE(28);
    const extraLength = header.readUInt16LE(30);
    const commentLength = header.readUInt16LE(32);
    const nameStart = position + CENTRAL_DIRECTORY_SIZE;
    const rawName = directory.subarray(nameStart, nameStart + nameLength);
    const extra = directory.subarray(nameStart + nameLength, nameStart + nameLength + extraLength);
    const flagBits = header.readUInt16LE(8);
    const origFilename = decodeName(rawName, flagBits);
    const extractVersion = header.readUInt8(6);
    if (extractVersion > MAX_EXTRACT_VERSION) {
      throw new ZipNotSupportedError(`zip file version ${(extractVersion / 10).toFixed(1)}`);
    }
    const fields: ExtraFields = {
      filename: sanitizeFilename(origFilename),
      compressSize: header.readUInt32LE(20),
      fileSize: header.readUInt32LE(24),
      headerOffset: header.readUInt32LE(42),
    };
    decodeExtra(extra, crc32(rawName), fields);
    entries.push({
      filename: fields.filename,
      origFilename,
      flagBits,
      compressType: header.readUInt16LE(10),
      crc: header.readUInt32LE(16),
      compressSize: fields.compressSize,
      fileSize: fields.fileSize,
      headerOffset: fields.headerOffset + concat,
      externalAttr: header.readUInt32LE(38),
      extractVersion,
      endOffset: 0,
    });
    position += CENTRAL_DIRECTORY_SIZE + nameLength + extraLength + commentLength;
  }
  // Each entry ends where the next one (by offset) or the central directory starts.
  let endOffset = startDirectory;
  for (const entry of [...entries].sort((a, b) => b.headerOffset - a.headerOffset)) {
    entry.endOffset = endOffset;
    endOffset = entry.headerOffset;
  }
  return entries;
}

/** An open archive. Close it when done. */
export class ZipArchive {
  readonly entries: ZipEntry[];

  private readonly handle: FileHandle;

  private constructor(handle: FileHandle, entries: ZipEntry[]) {
    this.handle = handle;
    this.entries = entries;
  }

  /** Opens an archive and reads its central directory. */
  static async open(path: string): Promise<ZipArchive> {
    const handle = await open(path, 'r');
    try {
      return new ZipArchive(handle, await readEntries(handle));
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.handle.close();
  }

  /**
   * Checks a member's local header and returns its decompressed bytes. The
   * CRC-32 is checked when the data ends, so a consumer sees the error as the
   * final read.
   */
  async openEntry(entry: ZipEntry): Promise<AsyncIterable<Buffer>> {
    const header = await readAt(this.handle, entry.headerOffset, FILE_HEADER_SIZE);
    if (header.length !== FILE_HEADER_SIZE) throw new BadZipFileError('Truncated file header');
    if (header.readUInt32LE(0) !== FILE_HEADER_SIGNATURE) throw new BadZipFileError('Bad magic number for file header');
    const nameLength = header.readUInt16LE(26);
    const extraLength = header.readUInt16LE(28);
    const rawName = await readAt(this.handle, entry.headerOffset + FILE_HEADER_SIZE, nameLength);
    if (entry.flagBits & FLAG_COMPRESSED_PATCH) {
      throw new ZipNotSupportedError('compressed patched data (flag bit 5)');
    }
    if (entry.flagBits & FLAG_STRONG_ENCRYPTION) throw new ZipNotSupportedError('strong encryption (flag bit 6)');
    if (decodeName(rawName, header.readUInt16LE(6)) !== entry.origFilename) {
      throw new BadZipFileError(
        `File name in directory ${repr(entry.origFilename)} and header ${reprBytes(rawName)} differ.`,
      );
    }
    const dataStart = entry.headerOffset + FILE_HEADER_SIZE + nameLength + extraLength;
    if (dataStart + entry.compressSize > entry.endOffset && entry.endOffset !== entry.headerOffset) {
      throw new BadZipFileError(`Overlapped entries: ${repr(entry.origFilename)} (possible zip bomb)`);
    }
    if (entry.flagBits & FLAG_ENCRYPTED) {
      throw new ZipNotSupportedError(`File ${repr(entry.filename)} is encrypted, password required for extraction`);
    }
    if (entry.compressType !== STORED && entry.compressType !== DEFLATED) {
      throw new ZipNotSupportedError('That compression method is not supported');
    }
    return this.memberData(entry, dataStart);
  }

  private async *compressedData(start: number, size: number): AsyncGenerator<Buffer> {
    let position = start;
    let left = size;
    while (left > 0) {
      const chunk = await readAt(this.handle, position, Math.min(left, READ_SIZE));
      if (chunk.length === 0) {
        throw new ZipEofError('Compressed file ended before the end-of-stream marker was reached');
      }
      position += chunk.length;
      left -= chunk.length;
      yield chunk;
    }
  }

  private async *memberData(entry: ZipEntry, dataStart: number): AsyncGenerator<Buffer> {
    const raw = this.compressedData(dataStart, entry.compressSize);
    let source: AsyncIterable<Buffer> = raw;
    if (entry.compressType === DEFLATED) {
      // A deflate stream that ends early is reported by the CRC check, not as a stream error.
      const inflater = createInflateRaw({finishFlush: zlibConstants.Z_SYNC_FLUSH});
      source = pipeline(Readable.from(raw), inflater, () => {});
    }
    // Output stops at the recorded size; the CRC covers what was delivered.
    let left = entry.fileSize;
    let crc = 0;
    for await (const chunk of source) {
      const data = chunk.length > left ? chunk.subarray(0, left) : chunk;
      left -= data.length;
      crc = crc32(data, crc);
      if (data.length > 0) yield data;
      if (left <= 0) break;
    }
    if (crc !== entry.crc) throw new BadZipFileError(`Bad CRC-32 for file ${repr(entry.filename)}`);
  }
}

/** True when the entry is a directory. */
export function isDirectory(entry: ZipEntry): boolean {
  return entry.filename.endsWith('/');
}

/** True when the entry records a symbolic link (Unix mode in the external attributes). */
export function isSymbolicLink(entry: ZipEntry): boolean {
  return ((entry.externalAttr >>> 16) & 0o170_000) === 0o120_000;
}
