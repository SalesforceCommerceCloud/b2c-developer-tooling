/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Builds ZIP archive bytes for tests. Node has no ZIP writer, and the tests need to produce damaged archives
 * (bad CRC, overlapping entries, mismatched names), so every header field can be overridden per member.
 */
import {crc32, deflateRawSync} from 'node:zlib';

export interface TestZipMember {
  /** Member name as written to both headers (a string is encoded as UTF-8). */
  name: Buffer | string;
  data?: Buffer | string;
  /** 0 stored, 8 deflated; other values are written as given (the data is stored as is). Default 8. */
  method?: number;
  /** General purpose flag bits. Default 0. */
  flags?: number;
  /** The Unix mode goes in the high 16 bits. Default 0. */
  externalAttr?: number;
  /** Version made by, high byte is the host system (3 is Unix). Default 20. */
  versionMadeBy?: number;
  versionNeeded?: number;
  /** Replaces the computed CRC-32 in both headers. */
  crc?: number;
  /** Replaces the name in the local header only. */
  localName?: Buffer | string;
  /** Replaces the local header flag bits only. */
  localFlags?: number;
  /** Replaces the compressed bytes (the recorded sizes follow them unless overridden). */
  compressed?: Buffer;
  /** Replaces the compressed size recorded in the central directory. */
  compressSize?: number;
  /** Replaces the uncompressed size recorded in the central directory. */
  fileSize?: number;
  /** Extra field bytes for the central directory entry. */
  centralExtra?: Buffer;
  /** Replaces the local header offset recorded in the central directory (before any prefix shift). */
  headerOffset?: number;
}

export interface TestZipOptions {
  /** Bytes written before the first member; offsets in the headers do not account for them. */
  prefix?: Buffer;
  /** Archive comment. */
  comment?: Buffer | string;
  /** Bytes appended to the central directory (and counted in its size), for example a partial entry header. */
  appendToDirectory?: Buffer;
  /** Replaces the first four bytes of the first central directory entry. */
  directoryMagic?: Buffer;
}

const toBuffer = (value: Buffer | string): Buffer => (typeof value === 'string' ? Buffer.from(value) : value);

/** Builds an archive with local headers, a central directory and an end record. */
export function buildZip(members: TestZipMember[], options: TestZipOptions = {}): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const member of members) {
    const name = toBuffer(member.name);
    const data = toBuffer(member.data ?? '');
    const method = member.method ?? 8;
    const flags = member.flags ?? 0;
    const compressed = member.compressed ?? (method === 8 ? deflateRawSync(data) : data);
    const crc = member.crc ?? crc32(data);
    const localName = member.localName === undefined ? name : toBuffer(member.localName);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(member.versionNeeded ?? 20, 4);
    local.writeUInt16LE(member.localFlags ?? flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    parts.push(local, localName, compressed);

    const extra = member.centralExtra ?? Buffer.alloc(0);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02_01_4b_50, 0);
    entry.writeUInt16LE(member.versionMadeBy ?? 20, 4);
    entry.writeUInt16LE(member.versionNeeded ?? 20, 6);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(member.compressSize ?? compressed.length, 20);
    entry.writeUInt32LE(member.fileSize ?? data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt16LE(extra.length, 30);
    entry.writeUInt32LE((member.externalAttr ?? 0) >>> 0, 38);
    entry.writeUInt32LE(member.headerOffset ?? offset, 42);
    central.push(entry, name, extra);
    offset += 30 + localName.length + compressed.length;
  }
  if (options.directoryMagic && central.length > 0) options.directoryMagic.copy(central[0], 0);
  const directory = Buffer.concat([...central, options.appendToDirectory ?? Buffer.alloc(0)]);
  const directoryOffset = offset;
  const comment = toBuffer(options.comment ?? '');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([options.prefix ?? Buffer.alloc(0), ...parts, directory, end, comment]);
}
