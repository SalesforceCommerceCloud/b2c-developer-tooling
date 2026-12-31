/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Reads Business Manager XML exports (files, directories and site export
 * archives) without network access and without extracting archives to disk.
 *
 * Every input is streamed through one shared decompressed-byte budget, hashed,
 * and rejected if it declares a DTD or entities. A file that fails to parse is
 * reported and contributes nothing to the dataset.
 *
 * @internal
 */

import {createHash, type Hash} from 'node:crypto';
import type {Stats} from 'node:fs';
import {lstat, open, readdir, readFile as readFileContent, stat} from 'node:fs/promises';
import nodePath from 'node:path';
import {isDeepStrictEqual, TextDecoder} from 'node:util';
import {Readable, pipeline} from 'node:stream';
import {createGunzip} from 'node:zlib';
import JSZip from 'jszip';
import sax from 'sax';
import {compareStrings, repr, sorted, unique} from './utils.js';
import {
  createCatalog,
  createInventory,
  createParsingResult,
  createPricebook,
  createProduct,
  createSite,
  type AttributeGroup,
  type Catalog,
  type DatasetParsingResult,
  type Inventory,
  type InventoryRecord,
  type Pricebook,
  type PricebookEntry,
  type Product,
  type SearchDefinition,
  type Site,
  type VariationAttributeDefinition,
} from './model.js';

const LANG = '{http://www.w3.org/XML/1998/namespace}lang';
const NIL = '{http://www.w3.org/2001/XMLSchema-instance}nil';

/** A problem with an input's content or shape (not with reading it). */
export class InputValueError extends Error {
  override name = 'InputValueError';
}

/** The XML is not well-formed. */
export class XmlParseError extends Error {
  override name = 'XmlParseError';
}

// ---------------------------------------------------------------------------
// A minimal element tree, built incrementally while parsing.
// ---------------------------------------------------------------------------

/**
 * One XML element. Namespaced tags and attribute names use the `{uri}local`
 * form; text before the first child is `text`, text after the element (inside
 * its parent) is `tail`.
 */
export interface XmlElement {
  tag: string;
  attrib: Record<string, string>;
  children: XmlElement[];
  text: string;
  tail: string;
}

type XmlEvent = ['end' | 'start', XmlElement];

function local(tag: string): string {
  const index = tag.lastIndexOf('}');
  return index >= 0 ? tag.slice(index + 1) : tag;
}

function get(element: XmlElement, key: string, fallback = ''): string {
  return element.attrib[key] ?? fallback;
}

/** The element and all of its descendants, in document order. */
function* iterElements(element: XmlElement): Generator<XmlElement> {
  const pending = [element];
  while (pending.length > 0) {
    const node = pending.pop()!;
    yield node;
    for (let index = node.children.length - 1; index >= 0; index--) pending.push(node.children[index]);
  }
}

function collectText(element: XmlElement, parts: string[]): void {
  parts.push(element.text);
  for (const child of element.children) {
    collectText(child, parts);
    parts.push(child.tail);
  }
}

/** All text inside the element, stripped. */
function text(element: XmlElement): string {
  const parts: string[] = [];
  collectText(element, parts);
  return parts.join('').trim();
}

function clear(element: XmlElement): void {
  element.attrib = Object.create(null);
  element.children = [];
  element.text = '';
  element.tail = '';
}

/** Sets an own property, including keys such as `__proto__` taken from XML names. */
function setOwn(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {value, writable: true, enumerable: true, configurable: true});
}

function normalizeLocale(value: string): string {
  const result = value.trim().replaceAll('_', '-').toLowerCase();
  return result === '' || result === 'default' || result === 'x-default' ? 'default' : result;
}

function lang(element: XmlElement): string {
  return normalizeLocale(element.attrib[LANG] ?? element.attrib['xml:lang'] ?? '');
}

/** Text of the first direct child with the tag. */
function child(element: XmlElement, tag: string): string {
  const match = element.children.find((node) => local(node.tag) === tag);
  return match ? text(match) : '';
}

/** Path components, as a POSIX path normalizes them. */
function posixParts(value: string): string[] {
  const parts = value.split('/').filter((part) => part && part !== '.');
  return value.startsWith('/') ? ['/', ...parts] : parts;
}

// ---------------------------------------------------------------------------
// Byte sources and the shared budget.
// ---------------------------------------------------------------------------

/** Reads up to `size` bytes; fewer only at the end of the data, and an empty buffer after it. */
interface ByteReader {
  read(size: number): Promise<Buffer>;
}

interface ClosableByteReader extends ByteReader {
  close(): Promise<void>;
}

function byteReader(chunks: AsyncIterable<Buffer>): ClosableByteReader {
  const iterator = chunks[Symbol.asyncIterator]();
  let buffered: Buffer = Buffer.alloc(0);
  let done = false;
  return {
    async read(size: number): Promise<Buffer> {
      const parts = buffered.length > 0 ? [buffered] : [];
      let length = buffered.length;
      while (length < size && !done) {
        const next = await iterator.next();
        if (next.done) {
          done = true;
        } else if (next.value.length > 0) {
          parts.push(next.value);
          length += next.value.length;
        }
      }
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      buffered = all.subarray(size);
      return all.subarray(0, size);
    },
    async close(): Promise<void> {
      done = true;
      await iterator.return?.();
    },
  };
}

interface Budget {
  read: number;
  limit: number;
}

const DTD_MARKERS = [Buffer.from('<!DOCTYPE'), Buffer.from('<!ENTITY')];

/** ASCII-uppercased bytes with NULs removed, for the DTD scan. */
function scanBytes(data: Buffer): Buffer {
  const result = Buffer.allocUnsafe(data.length);
  let length = 0;
  for (const byte of data) {
    if (byte === 0) continue;
    result[length++] = byte >= 0x61 && byte <= 0x7a ? byte - 0x20 : byte;
  }
  return result.subarray(0, length);
}

/** One shared decompressed-byte budget, a hash of the bytes read, and DTD rejection. */
class LimitedReader implements ByteReader {
  bytesRead = 0;

  private readonly budget: Budget;
  private readonly digest: Hash = createHash('sha256');
  private hex = '';
  private readonly raw: ByteReader;
  private tail: Buffer = Buffer.alloc(0);

  constructor(raw: ByteReader, budget: Budget) {
    this.raw = raw;
    this.budget = budget;
  }

  /** The SHA-256 of the bytes accepted so far. Call once, when reading is finished. */
  hexdigest(): string {
    this.hex ||= this.digest.digest('hex');
    return this.hex;
  }

  async read(size: number): Promise<Buffer> {
    // Bounded reads only, so no caller can force an unbounded decompression first.
    const data = await this.raw.read(Math.min(size >= 0 ? size : 65_536, 65_536));
    if (data.length === 0) return data;
    this.bytesRead += data.length;
    this.budget.read += data.length;
    if (this.budget.read > this.budget.limit) throw new InputValueError('The decompressed XML byte limit was exceeded');
    this.digest.update(data);
    // UTF-16 and UTF-32 put NUL bytes between ASCII declaration characters.
    // Dropping NULs for this scan only catches those declarations too.
    const scan = Buffer.concat([this.tail, scanBytes(data)]);
    if (DTD_MARKERS.some((marker) => scan.includes(marker))) {
      throw new InputValueError('DTD and entity declarations are not supported');
    }
    this.tail = Buffer.from(scan.subarray(-32));
    return data;
  }
}

// ---------------------------------------------------------------------------
// Streaming XML parsing.
// ---------------------------------------------------------------------------

const PARSE_READ_SIZE = 16 * 1024;
/** Characters outside the XML 1.0 `Char` production. */
const INVALID_CHARACTER = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const ENCODING_DECLARATION = /^<\?xml[^>]*?\sencoding\s*=\s*["']([A-Za-z][\w.-]*)["']/;
const LATIN1_LABELS = new Set([
  '8859',
  'cp819',
  'ibm819',
  'iso-8859-1',
  'iso8859-1',
  'iso_8859-1',
  'l1',
  'latin-1',
  'latin1',
]);
const ASCII_LABELS = new Set(['646', 'ascii', 'us-ascii']);
const INVALID_TOKEN = 'not well-formed (invalid token)';
/**
 * Bytes (as hex pairs) that these code pages leave undefined. WHATWG decoders
 * map them to C1 control characters; XML parsers reject them.
 */
const UNDEFINED_BYTES: Record<string, string> = {
  'windows-874': '81828384868788898a8b8c8d8e8f9098999a9b9c9d9e9f',
  'windows-1250': '8183889098',
  'windows-1251': '98',
  'windows-1252': '818d8f909d',
  'windows-1253': '81888a8c8d8e8f90989a9c9d9e9f',
  'windows-1254': '818d8e8f909d9e',
  'windows-1255': '818a8c8d8e8f909a9c9d9e9fca',
  'windows-1257': '8183888a8c90989a9c9f',
  'windows-1258': '818a8d8e8f909a9d9e',
};

type DecodeMode = 'ascii' | 'latin1' | 'other' | 'utf-8' | 'utf-16be' | 'utf-16le';

/** Bytes at the end of `data` that may start a character not yet complete. */
function incompleteTail(data: Buffer, mode: DecodeMode): number {
  if (mode === 'utf-8') {
    for (let back = 1; back <= Math.min(4, data.length); back++) {
      const byte = data[data.length - back];
      if (byte < 0x80) return 0;
      if (byte >= 0xc0) {
        const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2;
        return length > back ? back : 0;
      }
    }
    return 0;
  }
  let tail = data.length % 2;
  const end = data.length - tail;
  if (end >= 2) {
    const unit = mode === 'utf-16le' ? data.readUInt16LE(end - 2) : data.readUInt16BE(end - 2);
    if (unit >= 0xd8_00 && unit <= 0xdb_ff) tail += 2;
  }
  return tail;
}

/**
 * Decodes the document by its byte order mark or XML declaration (UTF-8 by
 * default). Text before an invalid byte is still returned, so the parser sees
 * everything up to the error.
 */
class XmlTextDecoder {
  private decoder: null | TextDecoder = null;
  private encoding = 'utf-8';
  private mode: DecodeMode = 'utf-8';
  private pending: Buffer = Buffer.alloc(0);
  private started = false;
  private undefinedBytes: null | Set<number> = null;
  private unknown = false;

  /** The decoded text, and the reason the bytes after it cannot be decoded (or ''). */
  decode(data: Buffer, final: boolean): {error: string; text: string} {
    let bytes = this.pending.length > 0 ? Buffer.concat([this.pending, data]) : data;
    this.pending = Buffer.alloc(0);
    if (!this.started) {
      if (bytes.length < 4 && !final) {
        this.pending = bytes;
        return {text: '', error: ''};
      }
      this.started = true;
      bytes = this.start(bytes);
    }
    if (this.unknown) return {text: '', error: 'unknown encoding'};
    if (this.mode === 'latin1' || this.mode === 'ascii') {
      const invalid = this.mode === 'ascii' ? bytes.findIndex((byte) => byte >= 0x80) : -1;
      if (invalid < 0) return {text: bytes.toString('latin1'), error: ''};
      return {text: bytes.subarray(0, invalid).toString('latin1'), error: INVALID_TOKEN};
    }
    if (this.mode === 'other') {
      const undefinedAt = this.undefinedBytes ? bytes.findIndex((byte) => this.undefinedBytes!.has(byte)) : -1;
      try {
        if (undefinedAt >= 0) return {text: this.decoder!.decode(bytes.subarray(0, undefinedAt)), error: INVALID_TOKEN};
        return {text: this.decoder!.decode(bytes, {stream: !final}), error: ''};
      } catch {
        return {text: '', error: INVALID_TOKEN};
      }
    }
    const keep = final ? 0 : incompleteTail(bytes, this.mode);
    const complete = bytes.subarray(0, bytes.length - keep);
    this.pending = Buffer.from(bytes.subarray(bytes.length - keep));
    try {
      return {text: this.decoder!.decode(complete), error: ''};
    } catch {
      return {text: this.validPrefix(complete), error: INVALID_TOKEN};
    }
  }

  /** The decoded text before the first invalid byte. */
  private validPrefix(bytes: Buffer): string {
    const attempt = (length: number): null | string => {
      try {
        return new TextDecoder(this.encoding, {fatal: true, ignoreBOM: true}).decode(bytes.subarray(0, length), {
          stream: true,
        });
      } catch {
        return null;
      }
    };
    let low = 0;
    let high = bytes.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (attempt(middle) === null) high = middle - 1;
      else low = middle;
    }
    return attempt(low) ?? '';
  }

  /** Chooses the encoding and returns the bytes after any byte order mark. */
  private start(data: Buffer): Buffer {
    let label = 'utf-8';
    let skip = 0;
    if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
      skip = 3;
    } else if (data[0] === 0xff && data[1] === 0xfe) {
      label = 'utf-16le';
      skip = 2;
    } else if (data[0] === 0xfe && data[1] === 0xff) {
      label = 'utf-16be';
      skip = 2;
    } else if (data[0] === 0x3c && data[1] === 0x00 && data[2] === 0x3f && data[3] === 0x00) {
      label = 'utf-16le';
    } else if (data[0] === 0x00 && data[1] === 0x3c && data[2] === 0x00 && data[3] === 0x3f) {
      label = 'utf-16be';
    } else {
      const declared = data.subarray(0, 512).toString('latin1').match(ENCODING_DECLARATION)?.[1].toLowerCase();
      if (declared && (LATIN1_LABELS.has(declared) || ASCII_LABELS.has(declared))) {
        // WHATWG decoders treat these labels as windows-1252; XML means the real character sets.
        this.mode = ASCII_LABELS.has(declared) ? 'ascii' : 'latin1';
        return data;
      }
      if (declared && declared !== 'utf-16') label = declared;
    }
    try {
      this.decoder = new TextDecoder(label, {fatal: true, ignoreBOM: true});
    } catch {
      this.unknown = true;
      return data;
    }
    this.encoding = this.decoder.encoding;
    const undefinedBytes = UNDEFINED_BYTES[this.encoding];
    if (undefinedBytes) this.undefinedBytes = new Set(Buffer.from(undefinedBytes, 'hex'));
    this.mode =
      this.encoding === 'utf-8' || this.encoding === 'utf-16le' || this.encoding === 'utf-16be'
        ? this.encoding
        : 'other';
    return data.subarray(skip);
  }
}

/** Only the five predefined XML entities are recognized (the typings omit this option). */
const SAX_OPTIONS: sax.SAXOptions & {strictEntities: boolean} = {xmlns: true, position: true, strictEntities: true};

function saxMessage(error: Error, parser: sax.SAXParser): string {
  const message = error.message.split('\n')[0].replace(/\.$/, '');
  return `${message}: line ${parser.line + 1}, column ${parser.column}`;
}

/** The pseudo-attributes of an XML declaration, in the required order. */
const XML_DECLARATION_BODY =
  /^version\s*=\s*(?:"[\w.:-]*"|'[\w.:-]*')(?:\s+encoding\s*=\s*(?:"[A-Za-z][\w.-]*"|'[A-Za-z][\w.-]*'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*$/;

/**
 * Yields start and end events with a partially built tree, reading 16 KiB at
 * a time. Events before a well-formedness error are yielded before the error
 * is thrown, and nothing is interpreted after it.
 *
 * The underlying parser is stricter than most, but differs from a validating
 * XML 1.0 parser in a few ways: literal tabs and newlines in attribute values
 * (including those written as character references) become spaces, and "]]>"
 * in text or "<" in an attribute value is accepted. Code pages decode with the
 * WHATWG tables. Error messages describe
 * the problem in the parser's own words.
 */
async function* iterparse(reader: ByteReader): AsyncGenerator<XmlEvent> {
  const parser = sax.parser(true, SAX_OPTIONS);
  const queue: Array<Error | XmlEvent> = [];
  const stack: XmlElement[] = [];
  let failed = false;
  let rootSeen = false;
  let rootClosed = false;
  let last: null | XmlElement = null;
  let attributeNames = new Set<string>();
  const at = (): string => `line ${parser.line + 1}, column ${parser.column}`;
  const fail = (message: string): void => {
    if (failed) return;
    failed = true;
    queue.push(new XmlParseError(message));
  };
  const checkCharacters = (value: string): void => {
    if (INVALID_CHARACTER.test(value)) fail(`reference to invalid character number: ${at()}`);
  };
  parser.onerror = (error) => {
    fail(saxMessage(error, parser));
  };
  parser.onopentagstart = () => {
    attributeNames = new Set();
  };
  parser.onprocessinginstruction = ({name, body}) => {
    if (name.toLowerCase() !== 'xml') return;
    // Only the document's first characters may be an XML declaration.
    if (name !== 'xml') fail(`${INVALID_TOKEN}: ${at()}`);
    else if (parser.startTagPosition !== 1) fail(`XML or text declaration not at start of entity: ${at()}`);
    else if (!XML_DECLARATION_BODY.test(body)) fail(`XML declaration not well-formed: ${at()}`);
  };
  parser.onattribute = (attribute) => {
    if (attributeNames.has(attribute.name)) fail(`duplicate attribute: ${at()}`);
    attributeNames.add(attribute.name);
    checkCharacters(attribute.value);
  };
  parser.onopentag = (node) => {
    if (failed) return;
    if (rootClosed) {
      fail(`junk after document element: ${at()}`);
      return;
    }
    const tag = node as sax.QualifiedTag;
    const attrib: Record<string, string> = Object.create(null);
    for (const attribute of Object.values(tag.attributes)) {
      if (attribute.name === 'xmlns' || attribute.prefix === 'xmlns') continue;
      const value = attribute.value.replaceAll(/[\t\n]/g, ' ');
      attrib[attribute.uri ? `{${attribute.uri}}${attribute.local}` : attribute.name] = value;
    }
    const element: XmlElement = {
      tag: tag.uri ? `{${tag.uri}}${tag.local}` : tag.local || tag.name,
      attrib,
      children: [],
      text: '',
      tail: '',
    };
    if (stack.length > 0) stack.at(-1)!.children.push(element);
    rootSeen = true;
    stack.push(element);
    last = null;
    queue.push(['start', element]);
  };
  parser.onclosetag = () => {
    if (failed) return;
    const element = stack.pop()!;
    last = element;
    if (stack.length === 0) rootClosed = true;
    queue.push(['end', element]);
  };
  const onText = (value: string): void => {
    if (failed) return;
    checkCharacters(value);
    if (failed || stack.length === 0) return;
    if (last) last.tail += value;
    else stack.at(-1)!.text += value;
  };
  parser.ontext = onText;
  parser.oncdata = onText;

  let pendingReturn = false;
  const feed = (value: string, final: boolean): void => {
    if (failed) return;
    let chunk = pendingReturn ? `\r${value}` : value;
    // Line ends are normalized before parsing; a final CR may start a CRLF.
    pendingReturn = !final && chunk.endsWith('\r');
    if (pendingReturn) chunk = chunk.slice(0, -1);
    chunk = chunk.replaceAll(/\r\n?/g, '\n');
    const invalid = chunk.search(INVALID_CHARACTER);
    const valid = invalid < 0 ? chunk : chunk.slice(0, invalid);
    if (valid) {
      try {
        parser.write(valid);
      } catch (error) {
        fail(saxMessage(error as Error, parser));
      }
    }
    if (invalid >= 0) fail(`${INVALID_TOKEN}: ${at()}`);
  };
  const decoder = new XmlTextDecoder();
  const decodeAndFeed = (data: Buffer, final: boolean): void => {
    if (failed) return;
    const {text: decoded, error} = decoder.decode(data, final);
    feed(decoded, final && !error);
    if (error) fail(`${error}: ${at()}`);
  };

  function* drain(): Generator<XmlEvent> {
    while (queue.length > 0) {
      const item = queue.shift()!;
      if (item instanceof Error) throw item;
      yield item;
    }
  }

  for (;;) {
    yield* drain();
    const data = await reader.read(PARSE_READ_SIZE);
    if (data.length === 0) break;
    decodeAndFeed(data, false);
  }
  decodeAndFeed(Buffer.alloc(0), true);
  if (!failed && !rootSeen) fail(`no element found: ${at()}`);
  if (!failed) {
    try {
      parser.close();
    } catch (error) {
      fail(saxMessage(error as Error, parser));
    }
  }
  yield* drain();
}

// ---------------------------------------------------------------------------
// Readers for each exported object.
// ---------------------------------------------------------------------------

type Provenance = {scope: string; site_id: string};

function siteIdOf(source: string, root: XmlElement): string {
  const explicit = get(root, 'site-id');
  if (explicit) return explicit;
  const parts = posixParts(source);
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'sites' && i + 1 < parts.length - 1) return parts[i + 1];
  }
  return '';
}

function configProvenance(source: string): Provenance {
  const parts = posixParts(source);
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'sites' && i + 1 < parts.length - 1) return {scope: 'site', site_id: parts[i + 1]};
  }
  return {scope: 'unknown', site_id: ''};
}

function isTrue(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

function readProduct(element: XmlElement, catalog: Catalog, source: string): Product {
  const product = createProduct({productId: get(element, 'product-id'), source, catalogId: catalog.catalogId});
  const localized = (target: Map<string, string>, node: XmlElement, field: string): void => {
    const locale = lang(node);
    const value = text(node);
    if (target.has(locale) && target.get(locale) !== value) product.contentConflicts.push(`${field}:${locale}`);
    target.set(locale, value);
  };
  const classify = (categoryId: string, catalogId: string): void => {
    if (
      product.classificationCategoryId &&
      (product.classificationCategoryId !== categoryId || product.classificationCatalogId !== catalogId)
    ) {
      product.contentConflicts.push('classification-category');
    }
    product.classificationCategoryId = categoryId;
    product.classificationCatalogId = catalogId;
  };
  for (const node of element.children) {
    const tag = local(node.tag);
    if (tag === 'display-name') {
      localized(product.names, node, tag);
    } else if (tag === 'short-description') {
      localized(product.shortDescriptions, node, tag);
    } else if (tag === 'long-description') {
      localized(product.longDescriptions, node, tag);
    } else if (tag === 'online-flag' || tag === 'searchable-flag') {
      const target = tag === 'online-flag' ? product.online : product.searchable;
      const scope = get(node, 'site-id', 'default');
      target.set(scope, text(node));
      if (isTrue(node.attrib[NIL])) {
        product.clearedFields.add(`${tag === 'online-flag' ? 'online' : 'searchable'}:${scope}`);
      }
    } else if (tag === 'online-from' || tag === 'online-to') {
      const target = tag === 'online-from' ? product.onlineFrom : product.onlineTo;
      const scope = get(node, 'site-id', 'default');
      const value = text(node);
      if (target.has(scope) && target.get(scope) !== value) product.contentConflicts.push(`${tag}:${scope}`);
      target.set(scope, value);
      if (isTrue(node.attrib[NIL])) product.clearedFields.add(`${tag.replaceAll('-', '_')}:${scope}`);
    } else if (tag === 'product-type') {
      product.productType = text(node);
    } else if (tag === 'classification-category') {
      classify(text(node), get(node, 'catalog-id'));
    } else if (tag === 'category-links') {
      for (const link of node.children) {
        if (local(link.tag) === 'classification-link') classify(get(link, 'category-id'), get(link, 'catalog-id'));
      }
    } else if (tag === 'custom-attributes') {
      for (const attribute of node.children) {
        if (local(attribute.tag) !== 'custom-attribute') continue;
        let values = attribute.children.filter((value) => local(value.tag) === 'value').map((value) => text(value));
        if (values.length === 0) values = [text(attribute)];
        const field = get(attribute, 'attribute-id');
        const locale = lang(attribute);
        product.customAttributeRecords.push({
          attributeId: field,
          locale,
          siteId: get(attribute, 'site-id', 'default'),
          values: [...values],
        });
        let target = product.customAttributes.get(field);
        if (!target) {
          target = new Map();
          product.customAttributes.set(field, target);
        }
        if (target.has(locale)) {
          const priorValues = new Set(target.get(locale)!);
          const currentValues = new Set(values);
          if (priorValues.size !== currentValues.size || ![...priorValues].every((value) => currentValues.has(value))) {
            product.contentConflicts.push(`${field}:${locale}`);
          }
        }
        target.set(locale, values);
      }
    } else if (tag === 'variations') {
      for (const group of node.children) {
        const key = local(group.tag);
        if (key === 'variants') {
          for (const variant of group.children) {
            if (local(variant.tag) === 'variant') product.variants.push(get(variant, 'product-id'));
          }
        } else if (key === 'variation-groups') {
          for (const variant of group.children) {
            if (local(variant.tag) === 'variation-group') product.variationGroups.push(get(variant, 'product-id'));
          }
        } else if (key === 'attributes') {
          for (const definition of group.children) {
            const kind = local(definition.tag);
            if (kind === 'variation-attribute' || kind === 'shared-variation-attribute' || kind === 'attribute') {
              product.variationAttributes.push(variationDefinition(definition));
            }
          }
        }
      }
    } else if (tag === 'bundled-products') {
      for (const item of node.children) {
        if (local(item.tag) === 'bundled-product') product.bundledProducts.push(get(item, 'product-id'));
      }
    } else if (tag === 'set-products') {
      for (const item of node.children) {
        const kind = local(item.tag);
        if (kind === 'product' || kind === 'set-product') product.setProducts.push(get(item, 'product-id'));
      }
    } else if (tag === 'images') {
      for (const group of node.children) {
        if (local(group.tag) !== 'image-group') continue;
        for (const image of group.children) {
          if (local(image.tag) !== 'image') continue;
          product.images.push({
            path: get(image, 'path') || text(image),
            view_type: get(group, 'view-type'),
            locale: image.attrib[LANG] ? lang(image) : lang(group),
          });
        }
      }
    } else if (tag === 'primary-image-url' || tag === 'image-url') {
      product.images.push({path: text(node), view_type: 'primary', locale: lang(node)});
    }
  }
  return product;
}

function variationDefinition(element: XmlElement): VariationAttributeDefinition {
  const tag = local(element.tag);
  const legacy = tag === 'attribute';
  const nodes = [...iterElements(element)];
  const values = legacy
    ? nodes.filter((node) => local(node.tag) === 'value').map((node) => get(node, 'value-id'))
    : nodes.filter((node) => local(node.tag) === 'variation-attribute-value').map((node) => get(node, 'value'));
  return {
    attribute_id: get(element, 'attribute-id'),
    variation_attribute_id: get(element, 'variation-attribute-id', legacy ? get(element, 'attribute-id') : ''),
    values,
    shared: tag === 'shared-variation-attribute',
    legacy,
  };
}

function attributeGroup(element: XmlElement, source: string): AttributeGroup {
  return {
    groupId: get(element, 'group-id'),
    source,
    attributes: element.children
      .filter((node) => local(node.tag) === 'attribute')
      .map((node) => ({
        attributeId: get(node, 'attribute-id'),
        system: ['true', '1'].includes(get(node, 'system', 'false').toLowerCase()),
      })),
  };
}

/** A definition with its attributes and leaf values as snake_case keys; the first leaf value wins. */
function definition(
  element: XmlElement,
  source: string,
  categoryId = '',
  provenance: null | Provenance = null,
): SearchDefinition {
  const result: Record<string, unknown> = {
    kind: local(element.tag),
    source,
    category_id: categoryId,
    attributes: {...element.attrib},
  };
  for (const [key, value] of Object.entries(element.attrib)) setOwn(result, key.replaceAll('-', '_'), value);
  const names: Record<string, string> = {};
  let hasNames = false;
  for (const node of iterElements(element)) {
    if (node === element) continue;
    const tag = local(node.tag);
    if (tag === 'display-name') {
      setOwn(names, lang(node), text(node));
      hasNames = true;
    } else if (node.children.length === 0) {
      const key = tag.replaceAll('-', '_');
      if (!Object.hasOwn(result, key)) setOwn(result, key, text(node));
    }
  }
  if (hasNames) result.display_names = names;
  const valueDefinitions = element.children.find((node) => local(node.tag) === 'value-definitions');
  if (valueDefinitions) {
    result.value_definitions = valueDefinitions.children
      .filter((node) => local(node.tag) === 'value-definition')
      .map((node) => ({value: child(node, 'value'), default: get(node, 'default')}));
  }
  const nodes = [...iterElements(element)];
  result.attribute_paths = nodes.filter((node) => local(node.tag) === 'attribute-path').map((node) => text(node));
  result.directions = nodes
    .filter((node) => ['direction', 'sort-direction'].includes(local(node.tag)))
    .map((node) => text(node));
  const scope = provenance ?? configProvenance(source);
  result.scope = scope.scope;
  result.site_id = scope.site_id;
  const instructions = element.children.find((node) => local(node.tag) === 'sorting-attributes');
  if (instructions) {
    result.instructions = instructions.children.map((node) => ({
      kind: local(node.tag),
      attribute_path: child(node, 'attribute-path'),
      dynamic_attribute_id: get(node, 'dynamic-attribute-id'),
      attribute_context: get(node, 'attribute-context'),
    }));
  }
  if (local(element.tag) === 'dynamic-attribute') {
    result.weighted_attributes = element.children
      .filter((node) => local(node.tag) === 'weighted-attribute')
      .map((node) => ({
        attribute_path: child(node, 'attribute-path'),
        direction: child(node, 'direction'),
        default_value: child(node, 'default-value'),
      }));
  }
  return result as SearchDefinition;
}

const LIST_SEPARATOR = /[:,\s]+/u;

function setKey(values: string[]): string {
  return JSON.stringify([...new Set(values)].sort(compareStrings));
}

function readSite(element: XmlElement, source: string): Site {
  const site = createSite({siteId: siteIdOf(source, element), source});
  const catalogs: string[] = [];
  const inventories: string[] = [];
  const pricebookSets: string[][] = [];
  const localeSets: string[][] = [];
  const defaultLocales: string[] = [];
  const preferences = new Map<string, Set<string>>();
  // Standard settings must not be shadowed by similarly named custom
  // preferences. Different instance sections need an explicit scope when
  // their values disagree; document order is not precedence.
  const customNodes = new Set<XmlElement>();
  for (const node of iterElements(element)) {
    if (local(node.tag) === 'custom-preferences') for (const inner of iterElements(node)) customNodes.add(inner);
  }
  for (const node of iterElements(element)) {
    if (customNodes.has(node)) continue;
    const tag = local(node.tag);
    if (tag === 'site-catalog' || tag === 'storefront-catalog' || tag === 'catalog') {
      const value = get(node, 'catalog-id') || text(node);
      if (value) catalogs.push(value);
    } else if (tag === 'inventory-list' || tag === 'inventory-list-id') {
      const value = get(node, 'list-id') || text(node);
      if (value) inventories.push(value);
    } else if (['price-book', 'pricebook', 'price-book-id', 'pricebook-id'].includes(tag)) {
      const value =
        get(node, 'pricebook-id', get(node, 'price-book-id')) || (node.children.length === 0 ? text(node) : '');
      if (value && !site.pricebookIds.includes(value)) site.pricebookIds.push(value);
    } else if (tag === 'preference') {
      const key = get(node, 'preference-id');
      const values = node.children.filter((value) => local(value.tag) === 'value').map((value) => text(value));
      const value = values.length > 0 ? values.join(':') : text(node);
      if (key) {
        let known = preferences.get(key);
        if (!known) {
          known = new Set();
          preferences.set(key, known);
        }
        known.add(value);
      }
      if (key === 'SiteCatalog') {
        catalogs.push(value);
      } else if (key === 'SiteInventoryList') {
        inventories.push(value);
      } else if (key === 'SitePriceBooks') {
        pricebookSets.push([...new Set((values.length > 0 ? values : value.split(LIST_SEPARATOR)).filter(Boolean))]);
      } else if (key === 'SiteLocales') {
        localeSets.push([
          ...new Set(
            value
              .split(LIST_SEPARATOR)
              .filter(Boolean)
              .map((item) => normalizeLocale(item)),
          ),
        ]);
      } else if (key === 'DefaultLocale' || key === 'SiteDefaultLocale') {
        defaultLocales.push(value ? normalizeLocale(value) : '');
      }
    } else if (tag === 'default-locale' && text(node)) {
      defaultLocales.push(normalizeLocale(text(node)));
    }
  }
  const uniqueCatalogs = [...new Set(catalogs)];
  const uniqueInventories = [...new Set(inventories)];
  // An ambiguous assignment is deliberately not resolved by choosing a value.
  site.catalogId = uniqueCatalogs.length === 1 ? uniqueCatalogs[0] : '';
  site.inventoryListId = uniqueInventories.length === 1 ? uniqueInventories[0] : '';
  if (uniqueCatalogs.length > 1) site.unresolvedSettings.push('catalog_id');
  if (uniqueInventories.length > 1) site.unresolvedSettings.push('inventory_list_id');
  if (site.pricebookIds.length > 0) pricebookSets.push(site.pricebookIds);
  if (new Set(pricebookSets.map((values) => setKey(values))).size > 1) {
    site.pricebookIds = [];
    site.unresolvedSettings.push('pricebook_ids');
  } else if (pricebookSets.length > 0) {
    site.pricebookIds = pricebookSets[0];
  }
  if (new Set(localeSets.map((values) => setKey(values))).size > 1) site.unresolvedSettings.push('locales');
  else if (localeSets.length > 0) site.locales = localeSets[0];
  if (new Set(defaultLocales).size > 1) site.unresolvedSettings.push('default_locale');
  else if (defaultLocales.length > 0) site.defaultLocale = defaultLocales[0];
  site.preferences = new Map(
    [...preferences].filter(([, values]) => values.size === 1).map(([key, values]) => [key, [...values][0]]),
  );
  return site;
}

// ---------------------------------------------------------------------------
// One XML document.
// ---------------------------------------------------------------------------

const SORT_TAGS = new Set([
  'dynamic-attribute',
  'keyword-search-sorting-rule-assignment',
  'keyword-search-sorting-rule-campaign-assignment',
  'sorting-option',
  'sorting-rule',
  'sorting-rule-assignment',
  'sorting-rule-campaign-assignment',
]);
const ATTRIBUTE_DEFINITION_TAGS = new Set([
  'attribute-definition',
  'custom-attribute-definition',
  'searchable-attribute',
]);
const DATA_ROOTS = new Set(['catalog', 'inventory', 'inventory-list', 'pricebook', 'pricebooks']);
const SITE_ROOTS = new Set(['preferences', 'site']);
const SEARCH_ROOTS = new Set([
  'dynamic-attribute',
  'metadata',
  'search',
  'search-settings',
  'searchable-attributes',
  'sort',
  'sorting-rule',
  'sorting-rules',
]);
const SITE_LABELS: Record<string, string> = {
  catalog_id: 'storefront catalog',
  inventory_list_id: 'inventory list',
  locales: 'enabled languages and locales',
  default_locale: 'default language',
  pricebook_ids: 'assigned pricebooks',
};

function ancestorAttribute(stack: XmlElement[], tags: ReadonlySet<string>, key: string): string {
  for (let index = stack.length - 2; index >= 0; index--) {
    if (tags.has(local(stack[index].tag))) return get(stack[index], key);
  }
  return '';
}

const PRODUCT_TAG = new Set(['product']);
const CATEGORY_TAG = new Set(['category']);
const TYPE_TAGS = new Set(['custom-type', 'type-extension']);
const CATALOG_DEFINITION_PARENTS = new Set([
  'attribute-definitions',
  'custom-attribute-definitions',
  'metadata',
  'product-attribute-definitions',
]);

/**
 * Whether a finished element can be dropped from its parent to save memory:
 * nothing reads the children of these parents once they are processed.
 */
function droppable(rootTag: string, parent: XmlElement, root: XmlElement): boolean {
  if (parent === root)
    return !SITE_ROOTS.has(rootTag) && !SORT_TAGS.has(rootTag) && !ATTRIBUTE_DEFINITION_TAGS.has(rootTag);
  const tag = local(parent.tag);
  return (tag === 'records' || tag === 'price-tables') && DATA_ROOTS.has(rootTag) && rootTag !== 'catalog';
}

async function parse(
  reader: LimitedReader,
  source: string,
  provenance: null | Provenance = null,
): Promise<[DatasetParsingResult, string]> {
  const result = createParsingResult();
  const data = result.dataset;
  const stack: XmlElement[] = [];
  let rootTag = '';
  let root: null | XmlElement = null;
  let catalog: Catalog | null = null;
  let inventory: Inventory | null = null;
  let pricebook: null | Pricebook = null;
  let recognized = false;
  for await (const [event, element] of iterparse(reader)) {
    const tag = local(element.tag);
    if (event === 'start') {
      stack.push(element);
      if (root === null) {
        root = element;
        rootTag = tag;
        if (tag === 'catalog') {
          if ('site' in element.attrib || 'export-type' in element.attrib) {
            throw new InputValueError(
              'This is not a standard Business Manager catalog export. ' +
                'Export the original catalog from Business Manager and rerun; ' +
                'do not change product data based on this file.',
            );
          }
          if (!get(element, 'catalog-id').trim()) {
            throw new InputValueError(
              'This catalog is not a supported native Business Manager catalog export ' +
                'with a catalog-id. ' +
                'Export the original catalog from Business Manager and rerun; ' +
                'do not change product data based on this file.',
            );
          }
          catalog = createCatalog({catalogId: get(element, 'catalog-id'), source});
          data.catalogs.push(catalog);
          recognized = true;
        } else if (SITE_ROOTS.has(tag) || DATA_ROOTS.has(tag) || SEARCH_ROOTS.has(tag)) {
          recognized = true;
        }
        if (!recognized) {
          // Site archives include libraries, promotions and other files that
          // no check uses. Inspect the root, then read the rest for the shared
          // size budget and the hash, without interpreting it.
          while ((await reader.read(65_536)).length > 0) {
            // Drain.
          }
          result.inputWarnings.push({
            source,
            code: 'unsupported_xml',
            detail: `XML root ${repr(rootTag)} is not a supported input type; its body was not validated and no checks used its contents.`,
          });
          return [result, rootTag];
        }
      }
      if (catalog !== null && stack.length === 2 && tag === 'products') {
        throw new InputValueError(
          'This is not a standard Business Manager catalog export. ' +
            'In Business Manager, open Merchant Tools > Products and Catalogs > ' +
            'Import & Export and export the original catalog. ' +
            'Do not change product data based on this file.',
        );
      }
      if (tag === 'inventory-list' && (rootTag === 'inventory' || rootTag === 'inventory-list')) {
        inventory = createInventory({listId: get(element, 'list-id'), source});
        data.inventories.push(inventory);
      }
      if (tag === 'pricebook' && (rootTag === 'pricebooks' || rootTag === 'pricebook')) {
        pricebook = createPricebook({pricebookId: get(element, 'pricebook-id'), source});
        data.pricebooks.push(pricebook);
      }
      continue;
    }

    const parent = stack.length > 1 ? stack.at(-2)! : null;
    const parentTag = parent ? local(parent.tag) : '';
    if (catalog !== null) {
      if (tag === 'product' && parentTag === 'catalog') {
        catalog.products.push(readProduct(element, catalog, source));
        clear(element);
      } else if (tag === 'category-assignment') {
        const productId = get(element, 'product-id') || ancestorAttribute(stack, PRODUCT_TAG, 'product-id');
        catalog.assignments.push([productId, get(element, 'category-id')]);
      } else if (tag === 'category' && parentTag === 'catalog') {
        const categoryId = get(element, 'category-id');
        catalog.categoryIds.push(categoryId);
        const parentId = child(element, 'parent');
        if (catalog.categoryParents.has(categoryId) && catalog.categoryParents.get(categoryId) !== parentId) {
          throw new InputValueError(`Conflicting parent definitions for category ${categoryId}`);
        }
        catalog.categoryParents.set(categoryId, parentId);
        clear(element);
      } else if (tag === 'variation-attribute' && parentTag === 'catalog') {
        catalog.variationAttributes.push(variationDefinition(element));
        clear(element);
      } else if (
        (tag === 'attribute-definition' || tag === 'custom-attribute-definition') &&
        CATALOG_DEFINITION_PARENTS.has(parentTag)
      ) {
        const value = definition(element, source);
        const attributeId = get(element, 'attribute-id');
        if (attributeId) {
          const prior = catalog.attributeDefinitions.get(attributeId);
          const withoutSource = (item: SearchDefinition): Record<string, unknown> =>
            Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'source'));
          if (
            prior &&
            Object.keys(prior).length > 0 &&
            !isDeepStrictEqual(withoutSource(prior), withoutSource(value))
          ) {
            throw new InputValueError(`Conflicting attribute definitions for ${attributeId}`);
          }
          catalog.attributeDefinitions.set(attributeId, value);
        }
      } else if (tag === 'refinement-definition' || tag === 'refinement' || tag === 'blocked-refinement-definition') {
        catalog.refinements.push(definition(element, source, ancestorAttribute(stack, CATEGORY_TAG, 'category-id')));
      } else if (tag === 'refinement-definitions' && parentTag === 'category') {
        catalog.categoryRefinementsPresent.add(get(parent!, 'category-id'));
      } else if (tag === 'attribute-groups' && parentTag === 'category') {
        const categoryId = get(parent!, 'category-id');
        let groups = catalog.attributeGroups.get(categoryId);
        if (!groups) {
          groups = [];
          catalog.attributeGroups.set(categoryId, groups);
        }
        for (const node of element.children) {
          if (local(node.tag) === 'attribute-group') groups.push(attributeGroup(node, source));
        }
      } else if (tag === 'image-settings') {
        for (const node of iterElements(element)) {
          if (node !== element && node.children.length === 0) catalog.imageSettings.set(local(node.tag), text(node));
        }
        clear(element);
      }
    }

    if (inventory !== null) {
      if (tag === 'records' && parentTag === 'inventory-list') {
        inventory.recordsPresent = true;
      } else if (tag === 'header' && parentTag === 'inventory-list') {
        inventory.listId = get(element, 'list-id', inventory.listId);
        inventory.defaultInstock = child(element, 'default-instock');
        clear(element);
      } else if (tag === 'record' && (parentTag === 'records' || parentTag === 'inventory-list')) {
        const record = {product_id: get(element, 'product-id'), source} as InventoryRecord;
        for (const node of element.children) setOwn(record, local(node.tag).replaceAll('-', '_'), text(node));
        inventory.records.push(record);
        clear(element);
      } else if (tag === 'inventory-list') {
        if (inventory.recordsPresent && inventory.records.length === 0) {
          result.inputWarnings.push({
            source,
            code: 'inventory_records_empty',
            detail:
              `Inventory list ${repr(inventory.listId)} in ${source} contains a records section ` +
              'with no stock records. No records from this list were available for ' +
              'duplicate-record, product-identifier or quantity checks. This does not ' +
              'establish whether stock records exist in Business Manager.',
            action: 'Confirm whether the empty inventory export is intentional and complete for this review.',
          });
        }
        inventory = null;
        clear(element);
      }
    }

    if (pricebook !== null) {
      if (tag === 'header' && parentTag === 'pricebook') {
        pricebook.pricebookId = get(element, 'pricebook-id', pricebook.pricebookId);
        pricebook.currency = child(element, 'currency');
        pricebook.parentId = child(element, 'parent') || child(element, 'parent-pricebook');
        pricebook.online = child(element, 'online-flag');
        pricebook.onlineFrom = child(element, 'online-from');
        pricebook.onlineTo = child(element, 'online-to');
        clear(element);
      } else if (tag === 'price-table' && (parentTag === 'price-tables' || parentTag === 'pricebook')) {
        const base = {
          product_id: get(element, 'product-id'),
          source,
          online_from: child(element, 'online-from'),
          online_to: child(element, 'online-to'),
        };
        const prices = element.children.filter((node) => ['amount', 'percentage'].includes(local(node.tag)));
        if (prices.length > 0) {
          for (const price of prices) {
            const kind = local(price.tag);
            pricebook.entries.push({
              ...base,
              price_kind: kind,
              quantity: get(price, 'quantity'),
              [kind]: text(price),
            } as PricebookEntry);
          }
        } else {
          pricebook.entries.push({...base, price_kind: 'unknown', quantity: ''});
        }
        clear(element);
      } else if (tag === 'pricebook') {
        pricebook = null;
        clear(element);
      }
    }

    const sortDefinition =
      SORT_TAGS.has(tag) &&
      (element === root || parentTag === rootTag || (tag === 'sorting-option' && parentTag === 'sorting-options'));
    if (!DATA_ROOTS.has(rootTag) && (sortDefinition || ATTRIBUTE_DEFINITION_TAGS.has(tag))) {
      const value = definition(element, source, '', sortDefinition ? provenance : null);
      const objectType = ancestorAttribute(stack, TYPE_TAGS, 'type-id');
      value.object_type = objectType;
      value.system = parentTag === 'system-attribute-definitions';
      data.searchDefinitions.push(value);
      if (
        (tag === 'attribute-definition' || tag === 'custom-attribute-definition') &&
        objectType === 'Product' &&
        !value.system
      ) {
        data.productAttributeDefinitions.push(value);
      }
      if (!SITE_ROOTS.has(rootTag)) clear(element);
    }
    if (rootTag === 'metadata' && tag === 'attribute-group' && parentTag === 'group-definitions') {
      if (ancestorAttribute(stack, TYPE_TAGS, 'type-id') === 'Product') {
        data.productAttributeGroups.push(attributeGroup(element, source));
      }
      clear(element);
    }
    if (element === root && SITE_ROOTS.has(rootTag)) {
      const site = readSite(element, source);
      if (site.siteId) {
        data.sites.push(site);
        for (const key of site.unresolvedSettings) {
          result.inputWarnings.push({
            source,
            code: 'site_instance_scope_unknown',
            detail:
              `The exported ${SITE_LABELS[key]} differs between settings sections for site ${repr(site.siteId)}. ` +
              'Confirm the intended Business Manager instance (development, staging or production) ' +
              'and provide matching settings. This is not a customer data finding.',
          });
        }
      } else {
        result.inputWarnings.push({
          source,
          code: 'site_scope_unknown',
          detail: 'No site-id or standard sites/<site-id> path identifies these settings.',
        });
      }
    }
    stack.pop();
    if (parent && root && droppable(rootTag, parent, root) && parent.children.at(-1) === element) parent.children.pop();
  }
  if (!recognized) {
    result.inputWarnings.push({
      source,
      code: 'unsupported_xml',
      detail: `XML root ${repr(rootTag)} is not a supported input type; no checks used its contents.`,
    });
  }
  for (const item of data.catalogs) item.assignments = unique(item.assignments, (pair) => JSON.stringify(pair));
  if (rootTag === 'sort') {
    data.searchConfigSources.push({source, kind: 'sort', ...(provenance ?? configProvenance(source))});
  }
  return [result, rootTag];
}

// ---------------------------------------------------------------------------
// Combining documents.
// ---------------------------------------------------------------------------

const SITE_SETTINGS = [
  ['catalog_id', 'catalogId'],
  ['inventory_list_id', 'inventoryListId'],
  ['default_locale', 'defaultLocale'],
] as const;

function merge(result: DatasetParsingResult, parsed: DatasetParsingResult): void {
  const target = result.dataset;
  const part = parsed.dataset;
  target.catalogs.push(...part.catalogs);
  target.inventories.push(...part.inventories);
  target.pricebooks.push(...part.pricebooks);
  target.searchDefinitions.push(...part.searchDefinitions);
  target.productAttributeDefinitions.push(...part.productAttributeDefinitions);
  target.searchConfigSources.push(...part.searchConfigSources);
  target.productAttributeGroups.push(...part.productAttributeGroups);
  result.inputWarnings.push(...parsed.inputWarnings);
  for (const site of part.sites) {
    const existing = target.sites.find((item) => item.siteId === site.siteId);
    if (!existing) {
      target.sites.push(site);
      continue;
    }
    const unresolved = new Set([...existing.unresolvedSettings, ...site.unresolvedSettings]);
    for (const [key, property] of SITE_SETTINGS) {
      if (unresolved.has(key)) {
        existing[property] = '';
        continue;
      }
      const old = existing[property];
      const value = site[property];
      if (old && value && old !== value) {
        result.inputErrors.push({
          source: site.source,
          code: 'conflicting_site_settings',
          detail: `Site ${repr(site.siteId)} has conflicting ${key} values in supplied files.`,
        });
        existing[property] = '';
        unresolved.add(key);
      } else if (value) {
        existing[property] = value;
      }
    }
    if (unresolved.has('locales')) {
      existing.locales = [];
    } else if (site.locales.length > 0) {
      const existingLocales = new Set(existing.locales);
      const siteLocales = new Set(site.locales);
      if (
        existingLocales.size > 0 &&
        (existingLocales.size !== siteLocales.size || ![...existingLocales].every((locale) => siteLocales.has(locale)))
      ) {
        result.inputErrors.push({
          source: site.source,
          code: 'conflicting_site_settings',
          detail: `Site ${repr(site.siteId)} has conflicting enabled locales.`,
        });
        existing.locales = [];
        unresolved.add('locales');
      } else {
        existing.locales = site.locales;
      }
    }
    if (unresolved.has('pricebook_ids')) {
      existing.pricebookIds = [];
    } else if (site.pricebookIds.length > 0) {
      const existingPricebooks = new Set(existing.pricebookIds);
      const sitePricebooks = new Set(site.pricebookIds);
      if (
        existingPricebooks.size > 0 &&
        (existingPricebooks.size !== sitePricebooks.size ||
          ![...existingPricebooks].every((pricebook) => sitePricebooks.has(pricebook)))
      ) {
        result.inputErrors.push({
          source: site.source,
          code: 'conflicting_site_settings',
          detail: `Site ${repr(site.siteId)} has conflicting assigned pricebooks.`,
        });
        existing.pricebookIds = [];
        unresolved.add('pricebook_ids');
      } else {
        existing.pricebookIds = site.pricebookIds;
      }
    }
    existing.unresolvedSettings = [...unresolved].sort(compareStrings);
    for (const [key, value] of site.preferences) existing.preferences.set(key, value);
  }
}

/** The archive's XML members, in name order, after rejecting unsafe archives. */
function archiveMembers(entries: JSZip.JSZipObject[]): JSZip.JSZipObject[] {
  const result: JSZip.JSZipObject[] = [];
  for (const entry of entries) {
    const name = entry.unsafeOriginalName ?? entry.name;
    const parts = name.split('/');
    if (name.includes('\\') || name.startsWith('/') || parts.includes('..') || parts[0].includes(':')) {
      throw new InputValueError('Archive contains an unsafe member path');
    }
    const mode =
      typeof entry.unixPermissions === 'string' ? Number.parseInt(entry.unixPermissions, 8) : entry.unixPermissions;
    if (mode !== null && (mode & 0o170_000) === 0o120_000) {
      throw new InputValueError('Archive contains a symbolic-link member');
    }
    if (entry.dir) continue;
    // Finder adds AppleDouble files to otherwise valid exports. Their paths are
    // checked above, but resource forks are never read as XML.
    if (parts.includes('__MACOSX') || (posixParts(name).at(-1) ?? '').startsWith('._')) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith('.xml') || lower.endsWith('.xml.gz')) result.push(entry);
  }
  return sorted(result, (entry) => entry.name);
}

/** Adapts JSZip's legacy Node stream to an async iterable with input diagnostics. */
async function* archiveData(member: JSZip.JSZipObject): AsyncGenerator<Buffer> {
  const stream = new Readable().wrap(member.nodeStream('nodebuffer'));
  try {
    yield* stream;
  } catch (error) {
    throw new InputValueError((error as Error).message);
  } finally {
    stream.destroy();
  }
}

// ---------------------------------------------------------------------------
// Loading inputs.
// ---------------------------------------------------------------------------

const STRERROR: Record<string, string> = {
  EACCES: 'Permission denied',
  EIO: 'Input/output error',
  EISDIR: 'Is a directory',
  ELOOP: 'Too many levels of symbolic links',
  EMFILE: 'Too many open files',
  ENAMETOOLONG: 'File name too long',
  ENOENT: 'No such file or directory',
  ENOTDIR: 'Not a directory',
  EPERM: 'Operation not permitted',
};

/** A gzip input that is not gzip data. */
export class BadGzipFileError extends Error {
  override name = 'BadGzipFileError';
}

interface SystemError extends Error {
  code?: string;
  errno?: number;
  path?: string;
}

function isSystemError(error: unknown): error is SystemError {
  return error instanceof Error && typeof (error as SystemError).code === 'string';
}

function strerror(error: SystemError): string {
  if (error.code && STRERROR[error.code]) return STRERROR[error.code];
  const detail = error.message.match(/^[A-Z0-9_]+: ([^,]+)/)?.[1];
  return detail ? detail.charAt(0).toUpperCase() + detail.slice(1) : error.code || error.name;
}

/** A readable message for a read failure, naming the input by its label rather than its path. */
function readErrorMessage(error: SystemError, label: string): string {
  if (error.errno !== undefined && error.code && /^E[A-Z]+$/.test(error.code)) {
    const message = `[Errno ${Math.abs(error.errno)}] ${strerror(error)}`;
    return error.path === undefined ? message : `${message}: ${repr(label)}`;
  }
  if (error.code === 'Z_BUF_ERROR') return 'Compressed file ended before the end-of-stream marker was reached';
  return error.message;
}

/** Errors that describe an input rather than a defect in this module. */
function isInputError(error: unknown): error is Error {
  return (
    error instanceof XmlParseError ||
    error instanceof InputValueError ||
    error instanceof BadGzipFileError ||
    isSystemError(error)
  );
}

function errorMessage(error: Error, label: string): string {
  return isSystemError(error) ? readErrorMessage(error, label) : error.message;
}

/** Decompresses gzip data. An empty input is empty data; anything else must start with the gzip magic. */
async function* gunzip(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  const reader = byteReader(chunks);
  try {
    const magic = await reader.read(2);
    if (magic.length === 0) return;
    if (magic[0] !== 0x1f || magic[1] !== 0x8b) throw new BadGzipFileError('Not a gzipped file');
    const compressed = async function* (): AsyncGenerator<Buffer> {
      yield magic;
      for (;;) {
        const chunk = await reader.read(65_536);
        if (chunk.length === 0) return;
        yield chunk;
      }
    };
    yield* pipeline(Readable.from(compressed()), createGunzip(), () => {}) as AsyncIterable<Buffer>;
  } finally {
    await reader.close();
  }
}

async function isSymlink(target: string): Promise<boolean> {
  try {
    return (await lstat(target)).isSymbolicLink();
  } catch {
    return false;
  }
}

async function statOrNull(target: string): Promise<null | Stats> {
  try {
    return await stat(target);
  } catch {
    return null;
  }
}

const WINDOWS = nodePath.sep === '\\';

/** Removes trailing "/" and "\" characters, without a regular expression that backtracks on long runs. */
function trimTrailingSeparators(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === '/' || value[end - 1] === '\\')) end--;
  return value.slice(0, end);
}

/**
 * A path in the lexical form a file system path object holds: repeated
 * separators, "." components and trailing separators removed, ".." kept.
 */
function normalizeInputPath(value: string): string {
  if (WINDOWS) {
    const normalized = nodePath.normalize(value);
    return normalized.length > 3 ? trimTrailingSeparators(normalized) : normalized;
  }
  const joined = value
    .split('/')
    .filter((part) => part && part !== '.')
    .join('/');
  if (value.startsWith('/')) return `/${joined}`;
  return joined || '.';
}

/** The final path component, or '' for paths such as "." and "/". */
function pathName(value: string): string {
  const name = nodePath.basename(normalizeInputPath(value));
  return name === '.' || name === nodePath.sep ? '' : name;
}

function joinPath(directory: string, name: string): string {
  return directory.endsWith(nodePath.sep) ? `${directory}${name}` : `${directory}${nodePath.sep}${name}`;
}

/** The absolute form of a path, without resolving ".." or symbolic links. */
function absolutePath(value: string): string {
  if (nodePath.isAbsolute(value)) return value;
  return value === '.' ? process.cwd() : joinPath(process.cwd(), value);
}

/** The POSIX-style path of `target` below `top` ("." for `top` itself). */
function relativeLabel(top: string, target: string): string {
  if (target === top) return '.';
  const prefix = top.endsWith(nodePath.sep) ? top : `${top}${nodePath.sep}`;
  const relative = target.startsWith(prefix) ? target.slice(prefix.length) : nodePath.relative(top, target);
  return relative.split(nodePath.sep).join('/');
}

type WalkError = {error: SystemError; path: string};

/** Top-down directory walk; the caller may remove names from `dirs` to skip them. */
async function* walk(
  top: string,
  onError: (failure: WalkError) => void,
): AsyncGenerator<{directory: string; dirs: string[]; files: string[]}> {
  const pending = [top];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    let entries;
    try {
      entries = await readdir(directory, {withFileTypes: true});
    } catch (error) {
      onError({error: error as SystemError, path: directory});
      continue;
    }
    const dirs: string[] = [];
    const files: string[] = [];
    for (const entry of entries) {
      // Like a directory entry check, this follows a symbolic link to see what it names.
      const isDir = entry.isSymbolicLink()
        ? Boolean((await statOrNull(joinPath(directory, entry.name)))?.isDirectory())
        : entry.isDirectory();
      (isDir ? dirs : files).push(entry.name);
    }
    yield {directory, dirs, files};
    for (const name of [...dirs].reverse()) {
      const next = joinPath(directory, name);
      if (!(await isSymlink(next))) pending.push(next);
    }
  }
}

export interface LoadInputsOptions {
  /** Total decompressed XML bytes allowed, including inputs that fail. */
  maxBytes?: number;
  /** XML files allowed, including archive members. */
  maxFiles?: number;
}

/**
 * Loads XML files, directories and site export archives. All effects stay in
 * memory. No partially parsed file is added to the returned dataset.
 */
export async function loadInputs(inputs: string[], options: LoadInputsOptions = {}): Promise<DatasetParsingResult> {
  const maxBytes = options.maxBytes ?? 2_000_000_000;
  const maxFiles = options.maxFiles ?? 1000;
  const data = createParsingResult();
  const budget: Budget = {read: 0, limit: maxBytes};
  let count = 0;
  let limitReached = false;
  const seenPaths = new Set<string>();

  const error = (source: string, detail: string, code = 'input_error'): void => {
    data.inputErrors.push({source, code, detail});
  };

  const parseStream = async (
    chunks: AsyncIterable<Buffer>,
    label: string,
    provenance: null | Provenance = null,
  ): Promise<void> => {
    count += 1;
    if (count > maxFiles) throw new InputValueError('The XML file-count limit was exceeded');
    const raw = byteReader(chunks);
    const reader = new LimitedReader(raw, budget);
    let parsed: [DatasetParsingResult, string];
    try {
      parsed = await parse(reader, label, provenance);
    } catch (caught) {
      if (!isInputError(caught)) throw caught;
      if (budget.read > budget.limit) limitReached = true;
      error(label, errorMessage(caught, label), 'invalid_xml');
      data.sources.push({
        source: label,
        kind: 'invalid',
        bytes: reader.bytesRead,
        sha256: reader.hexdigest(),
        valid: false,
      });
      return;
    } finally {
      await raw.close().catch(() => {});
    }
    const [part, kind] = parsed;
    merge(data, part);
    data.sources.push({source: label, kind, bytes: reader.bytesRead, sha256: reader.hexdigest(), valid: true});
  };

  const readArchive = async (filePath: string, label: string): Promise<void> => {
    const content = await readFileContent(filePath);
    let archive: JSZip;
    try {
      archive = await JSZip.loadAsync(content);
    } catch (caught) {
      throw new InputValueError((caught as Error).message);
    }
    const members = archiveMembers(Object.values(archive.files));
    if (count + members.length > maxFiles) throw new InputValueError('The XML file-count limit was exceeded');
    if (members.length === 0) error(label, 'The archive contains no supported XML files');
    const siteRoots = new Set<string>();
    for (const member of members) {
      const parts = posixParts(member.name);
      for (let i = 0; i < parts.length - 2; i++) {
        if (parts[i] === 'sites' && i <= 1) siteRoots.add(JSON.stringify(parts.slice(0, i)));
      }
    }
    for (const member of members) {
      if (limitReached) break;
      let chunks: AsyncIterable<Buffer> = archiveData(member);
      if (member.name.toLowerCase().endsWith('.gz')) chunks = gunzip(chunks);
      const parts = posixParts(member.name);
      const fileName = (parts.at(-1) ?? '').toLowerCase();
      const provenance =
        (fileName === 'sort.xml' || fileName === 'sort.xml.gz') && siteRoots.has(JSON.stringify(parts.slice(0, -1)))
          ? {scope: 'global', site_id: ''}
          : null;
      await parseStream(chunks, `${label}/${member.name}`, provenance);
    }
  };

  const readXmlFile = async (filePath: string, label: string, compressed: boolean): Promise<void> => {
    // Opening first reports a missing or unreadable file as an input error, not as invalid XML.
    const handle = await open(filePath, 'r');
    try {
      const stream = handle.createReadStream({highWaterMark: 65_536, autoClose: false});
      try {
        await parseStream(compressed ? gunzip(stream) : stream, label);
      } finally {
        stream.destroy();
      }
    } finally {
      await handle.close();
    }
  };

  const readFile = async (filePath: string, label: string): Promise<void> => {
    if (count >= maxFiles) {
      error(label, 'The XML file-count limit was exceeded');
      limitReached = true;
      return;
    }
    const resolved = absolutePath(filePath);
    if (await isSymlink(filePath)) {
      error(label, 'Symbolic-link inputs are not followed');
      return;
    }
    if (seenPaths.has(resolved)) {
      error(label, 'The same input path was supplied more than once');
      return;
    }
    seenPaths.add(resolved);
    const name = pathName(filePath).toLowerCase();
    try {
      if (name.endsWith('.zip')) {
        await readArchive(filePath, label);
      } else if (name.endsWith('.xml') || name.endsWith('.xml.gz')) {
        await readXmlFile(filePath, label, name.endsWith('.gz'));
      } else {
        data.inputWarnings.push({
          source: label,
          code: 'unsupported_file',
          detail: 'Only .xml, .xml.gz and .zip inputs are supported.',
        });
      }
    } catch (caught) {
      if (!isInputError(caught)) throw caught;
      error(label, errorMessage(caught, label));
    }
  };

  const readDirectory = async (top: string, label: string): Promise<void> => {
    let found = false;
    const unreadableDirectory = ({error: failure, path: failed}: WalkError): void => {
      const relative = relativeLabel(top, failed);
      const source = relative === '.' ? label : `${label}/${relative}`;
      error(source, `Cannot read this directory: ${strerror(failure)}`, 'unreadable_directory');
    };
    for await (const {directory, dirs, files} of walk(top, unreadableDirectory)) {
      if (limitReached) break;
      for (const name of [...dirs]) {
        const childPath = joinPath(directory, name);
        if (await isSymlink(childPath)) {
          error(`${label}/${relativeLabel(top, childPath)}`, 'Symbolic-link directories are not followed');
          dirs.splice(dirs.indexOf(name), 1);
        } else if (name === '__MACOSX') {
          dirs.splice(dirs.indexOf(name), 1);
        }
      }
      dirs.splice(0, dirs.length, ...[...dirs].sort(compareStrings));
      for (const name of [...files].sort(compareStrings)) {
        if (limitReached) break;
        if (name.startsWith('._')) continue;
        const lower = name.toLowerCase();
        if (lower.endsWith('.xml') || lower.endsWith('.xml.gz') || lower.endsWith('.zip')) {
          found = true;
          const childPath = joinPath(directory, name);
          await readFile(childPath, `${label}/${relativeLabel(top, childPath)}`);
        }
      }
    }
    if (!found) error(label, 'The directory contains no supported XML or site-export archives');
  };

  if (maxBytes <= 0 || maxFiles <= 0) {
    error('inputs', 'Input byte and file-count limits must be positive');
    return data;
  }
  if (inputs.length === 0) error('inputs', 'No input paths were supplied');
  for (const [offset, given] of inputs.entries()) {
    if (limitReached) break;
    const inputPath = normalizeInputPath(given);
    const label = `input-${offset + 1}/${pathName(given)}`;
    if (await isSymlink(inputPath)) {
      error(label, 'Symbolic-link inputs are not followed');
      continue;
    }
    const info = await statOrNull(inputPath);
    if (info?.isDirectory()) await readDirectory(inputPath, label);
    else if (info?.isFile()) await readFile(inputPath, label);
    else error(label, 'Input path does not exist or is not a regular file');
  }
  return data;
}
