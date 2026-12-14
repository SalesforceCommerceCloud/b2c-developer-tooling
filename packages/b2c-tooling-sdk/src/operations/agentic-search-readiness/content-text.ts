/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Conservative text observations for exported description HTML, not a browser.
 *
 * @internal
 */
import {decodeHTML} from 'entities';
import {WS_CLASS, casefold, isSpace, splitWhitespace, strip} from './compat.js';

export const DESCRIPTION_FIELDS: ReadonlySet<string> = new Set(['long-description', 'short-description']);

const HIDDEN = new Set(['head', 'script', 'style', 'template']);
const BLOCK = new Set([
  'article',
  'blockquote',
  'br',
  'div',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const MEDIA = new Set(['audio', 'embed', 'iframe', 'img', 'source', 'video']);
const INVISIBLE = /[​⁠﻿]/g;
const PLACEHOLDERS = new Set([
  'description goes here',
  'insert description here',
  'lorem ipsum',
  'lorem ipsum dolor sit amet',
  'placeholder',
  'replace me',
  'tbd',
  'todo',
]);
const CONTROL_OR_FORMAT = /^[\p{Cc}\p{Cf}\p{Cs}]$/u;
const STYLE_WS = new RegExp(`[${WS_CLASS}]+`, 'gu');
const HIDDEN_STYLE = /(?:^|;)(?:display:none|visibility:hidden)(?:!important)?(?:;|$)/;
/** Elements whose content is raw text (not parsed for tags). */
const RAW_TEXT = new Set(['script', 'style']);
/** Elements whose content is text with character references, but no tags. */
const ESCAPABLE_RAW_TEXT = new Set(['textarea', 'title']);

export interface DescriptionContent {
  text: string;
  hasMedia: boolean;
}

type Attributes = Array<[string, null | string]>;

class DescriptionParser {
  hasMedia = false;
  readonly hidden: string[] = [];
  readonly parts: string[] = [];

  data(text: string): void {
    if (this.hidden.length === 0) this.parts.push(text);
  }

  endTag(tag: string): void {
    if (this.hidden.length > 0) {
      const index = this.hidden.lastIndexOf(tag);
      if (index >= 0) this.hidden.splice(index);
      return;
    }
    if (BLOCK.has(tag)) this.parts.push(' ');
  }

  startTag(tag: string, attrs: Attributes): void {
    if (this.hidden.length > 0) {
      if (!VOID.has(tag)) this.hidden.push(tag);
      return;
    }
    if (HIDDEN.has(tag)) {
      this.hidden.push(tag);
      return;
    }
    const values = new Map<string, null | string>();
    for (const [name, value] of attrs) values.set(name, value);
    const style = (values.get('style') ?? '').replace(STYLE_WS, '').toLowerCase();
    if (values.has('hidden') || HIDDEN_STYLE.test(style)) {
      if (!VOID.has(tag)) this.hidden.push(tag);
      return;
    }
    if (BLOCK.has(tag)) this.parts.push(' ');
    if (MEDIA.has(tag) && ['src', 'srcset'].some((key) => strip(values.get(key) ?? ''))) this.hasMedia = true;
    if (tag === 'object' && strip(values.get('data') ?? '')) this.hasMedia = true;
    if (tag === 'svg' || tag === 'canvas' || (style.includes('background') && style.includes('url('))) {
      this.hasMedia = true;
    }
  }
}

const TAG_NAME = /^[a-zA-Z][^\t\n\r\f />]*/;
const ATTRIBUTE =
  /[\t\n\r\f /]*(?:([^\t\n\r\f />][^\t\n\r\f /=>]*)(?:[\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?)?/y;

/** Reads a start tag at `start` (just after "<"). Returns null when the input ends inside the tag. */
function readStartTag(
  html: string,
  start: number,
): {attrs: Attributes; end: number; selfClosing: boolean; tag: string} | null {
  const name = TAG_NAME.exec(html.slice(start, start + 256)) ?? TAG_NAME.exec(html.slice(start));
  if (!name) return null;
  const tag = name[0].toLowerCase();
  let position = start + name[0].length;
  const attrs: Attributes = [];
  for (;;) {
    ATTRIBUTE.lastIndex = position;
    const match = ATTRIBUTE.exec(html);
    if (match && match[0].length > 0) {
      position = match.index + match[0].length;
      if (match[1] !== undefined) {
        let value: null | string = match[2] ?? null;
        if (value !== null) {
          if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
            value = value.length >= 2 ? value.slice(1, -1) : value;
          }
          value = decodeHTML(value);
        }
        attrs.push([match[1].toLowerCase(), value]);
        continue;
      }
    }
    break;
  }
  if (html[position] !== '>') {
    // Skip anything unexpected up to the closing ">".
    const close = html.indexOf('>', position);
    if (close < 0) return null;
    const selfClosing = html[close - 1] === '/';
    return {attrs, end: close + 1, selfClosing, tag};
  }
  return {attrs, end: position + 1, selfClosing: html[position - 1] === '/', tag};
}

function rawTextEnd(html: string, from: number, tag: string): {contentEnd: number; next: number} {
  const pattern = new RegExp(`</${tag}(?=[\\t\\n\\r\\f />])`, 'gi');
  pattern.lastIndex = from;
  const match = pattern.exec(html);
  if (!match) return {contentEnd: html.length, next: html.length};
  const close = html.indexOf('>', match.index);
  return {contentEnd: match.index, next: close < 0 ? html.length : close + 1};
}

function feed(parser: DescriptionParser, html: string): void {
  let position = 0;
  let text = '';
  const flush = (): void => {
    if (text) parser.data(decodeHTML(text));
    text = '';
  };
  while (position < html.length) {
    const lt = html.indexOf('<', position);
    if (lt < 0) {
      text += html.slice(position);
      break;
    }
    text += html.slice(position, lt);
    const next = html[lt + 1] ?? '';
    if (/[a-zA-Z]/.test(next)) {
      const tag = readStartTag(html, lt + 1);
      if (!tag) {
        position = html.length;
        break;
      }
      flush();
      parser.startTag(tag.tag, tag.attrs);
      if (tag.selfClosing) {
        parser.endTag(tag.tag);
        position = tag.end;
        continue;
      }
      position = tag.end;
      if (RAW_TEXT.has(tag.tag) || ESCAPABLE_RAW_TEXT.has(tag.tag)) {
        const raw = rawTextEnd(html, position, tag.tag);
        const content = html.slice(position, raw.contentEnd);
        if (content) parser.data(ESCAPABLE_RAW_TEXT.has(tag.tag) ? decodeHTML(content) : content);
        if (raw.contentEnd < html.length) parser.endTag(tag.tag);
        position = raw.next;
      }
      continue;
    }
    if (next === '/') {
      const close = html.indexOf('>', lt + 2);
      if (close < 0) {
        position = html.length;
        break;
      }
      flush();
      const name = TAG_NAME.exec(html.slice(lt + 2, close));
      if (name) parser.endTag(name[0].toLowerCase());
      position = close + 1;
      continue;
    }
    if (html.startsWith('<!--', lt)) {
      flush();
      const close = html.slice(lt + 4).search(/--!?>/);
      position = close < 0 ? html.length : lt + 4 + close + html.slice(lt + 4 + close).indexOf('>') + 1;
      continue;
    }
    if (next === '!' || next === '?') {
      flush();
      const close = html.indexOf('>', lt + 2);
      position = close < 0 ? html.length : close + 1;
      continue;
    }
    text += '<';
    position = lt + 1;
  }
  flush();
}

/**
 * Extracts description text and notes media that needs review, without
 * fetching it. Does not run CSS or scripts or establish what a browser shows.
 * Media references prevent an automatic missing-content claim; they are
 * reviewed separately. Joiners inside valid Unicode and emoji stay intact.
 */
export function descriptionContent(value: string): DescriptionContent {
  const parser = new DescriptionParser();
  feed(parser, value);
  let text = splitWhitespace(parser.parts.join('').replace(INVISIBLE, '')).join(' ');
  const visible = [...text].some((ch) => !isSpace(ch) && !CONTROL_OR_FORMAT.test(ch));
  if (!visible) text = '';
  return {text, hasMedia: parser.hasMedia};
}

/** Only description fields use HTML rules; other values stay literal. */
export function contentHasValue(field: string, value: string): boolean {
  if (!DESCRIPTION_FIELDS.has(field)) return Boolean(strip(value));
  const content = descriptionContent(value);
  return Boolean(content.text || content.hasMedia);
}

/** Exact, narrow review candidates, never a semantic quality verdict. */
export function isPlaceholder(text: string): boolean {
  return PLACEHOLDERS.has(
    splitWhitespace(casefold(text))
      .join(' ')
      .replace(/[.!?]+$/, ''),
  );
}
