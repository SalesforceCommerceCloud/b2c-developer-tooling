/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Read a discovery questionnaire from a Word (.docx), HTML, or Markdown file into sections
 * and rows, keeping the formatting that shows which option was picked (bold, highlight,
 * strikethrough). Preparer notes are dropped while reading. Storefront usernames and passwords are
 * kept, because the form asks for them; API keys, client secrets, and tokens, which it does not
 * ask for, are masked so no caller ever sees them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import sax from 'sax';
import {normalize} from './text.js';
import type {
  QuestionnaireDocument,
  QuestionnaireLine,
  QuestionnaireRow,
  QuestionnaireSection,
  QuestionnaireSpan,
} from './types.js';

/** Text written in place of an API key, client secret, or token. */
export const REDACTED = '<provided, redacted>';

/** Error reading a questionnaire file. */
export class QuestionnaireReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuestionnaireReadError';
  }
}

type Cell = QuestionnaireLine[];
type Block =
  | {level: number; text: string; type: 'heading'}
  | {rows: Cell[][]; type: 'table'}
  | {text: string; type: 'para'};

interface RunFormat {
  bold: boolean;
  fill?: string;
  /** Set when the fill came from a highlight, which wins over shading. */
  highlight?: boolean;
  strike: boolean;
}

const SPACES = /[ \t\u00A0]+/g;

/** Spans are recorded before whitespace is collapsed; re-map their offsets. */
function collapseSpans(spans: QuestionnaireSpan[], raw: string): QuestionnaireSpan[] {
  const map: number[] = [];
  let j = 0;
  for (let i = 0; i < raw.length; i++) {
    map.push(j);
    const isSpace = /[ \t\u00A0]/.test(raw[i]);
    const nextIsSpace = i + 1 < raw.length && /[ \t\u00A0]/.test(raw[i + 1]);
    if (!(isSpace && nextIsSpace)) j++;
  }
  map.push(j);
  return spans.map((s) => ({...s, from: map[s.from], to: map[s.to]})).filter((s) => s.to > s.from);
}

/** Builds one line from formatted text pieces. */
class LineBuilder {
  private spans: QuestionnaireSpan[] = [];
  private text = '';

  add(text: string, format: RunFormat): void {
    if (!text) return;
    const from = this.text.length;
    this.text += text;
    this.spans.push({from, to: this.text.length, bold: format.bold, fill: format.fill, strike: format.strike});
  }

  done(): QuestionnaireLine {
    const line = {text: this.text.replaceAll(SPACES, ' '), spans: collapseSpans(this.spans, this.text)};
    this.text = '';
    this.spans = [];
    return line;
  }

  isEmpty(): boolean {
    return this.text.length === 0;
  }
}

/** Symbol-font characters Word uses for checkboxes. */
const SYMBOL_CHARS: Record<string, string> = {
  F0A8: '☐',
  F06F: '☐',
  F0FE: '☑',
  F0FD: '☒',
  F078: '☒',
  F0FC: '✓',
  '2610': '☐',
  '2611': '☑',
  '2612': '☒',
};

function isOn(attrs: Record<string, string>): boolean {
  const v = attrs['w:val'];
  return v === undefined || !['0', 'false', 'off', 'none'].includes(v.toLowerCase());
}

/** Remove empty lines at the start and end of a cell. */
function trimCell(cell: Cell): Cell {
  let a = 0;
  let b = cell.length;
  while (a < b && !cell[a].text.trim()) a++;
  while (b > a && !cell[b - 1].text.trim()) b--;
  return cell.slice(a, b);
}

/** Parse word/document.xml into blocks. */
function docxBlocks(xml: string, links: Map<string, string>): Block[] {
  const parser = sax.parser(true, {trim: false, normalize: false});
  const blocks: Block[] = [];
  const stack: string[] = [];
  let tableDepth = 0;
  let rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell: Cell = [];
  const line = new LineBuilder();
  let paraStyle = '';
  let run: RunFormat = {bold: false, strike: false};
  let inRunProps = false;
  let inDeleted = 0;
  let inText = false;
  let link: string | undefined;
  let linkText = '';

  const endLine = () => {
    const l = line.done();
    if (tableDepth > 0) {
      cell.push(l);
    } else if (l.text.trim()) {
      const m = paraStyle.replaceAll(/[^a-z0-9]/gi, '').match(/^(heading|title)(\d)?/i);
      blocks.push(
        m
          ? {type: 'heading', level: m[1].toLowerCase() === 'title' ? 1 : Number(m[2] ?? 1), text: l.text.trim()}
          : {type: 'para', text: l.text},
      );
    }
  };

  parser.onopentag = (node) => {
    const name = node.name;
    const attrs = node.attributes as Record<string, string>;
    stack.push(name);
    switch (name) {
      case 'w:br':
      case 'w:cr': {
        if (!inDeleted) endLine();
        break;
      }
      case 'w:b': {
        if (inRunProps) run.bold = isOn(attrs);
        break;
      }
      case 'w:del':
      case 'w:moveFrom': {
        inDeleted++;
        break;
      }
      case 'w:dstrike':
      case 'w:strike': {
        if (inRunProps) run.strike = isOn(attrs);
        break;
      }
      case 'w:highlight': {
        const val = (attrs['w:val'] ?? '').toLowerCase();
        if (inRunProps && val && val !== 'none') {
          run.fill = val;
          run.highlight = true;
        }
        break;
      }
      case 'w:hyperlink': {
        const id = attrs['r:id'];
        link = id ? links.get(id) : undefined;
        linkText = '';
        break;
      }
      case 'w:p': {
        paraStyle = '';
        break;
      }
      case 'w:pStyle': {
        paraStyle = attrs['w:val'] ?? '';
        break;
      }
      case 'w:r': {
        run = {bold: false, strike: false};
        break;
      }
      case 'w:rPr': {
        inRunProps = stack.at(-2) === 'w:r';
        break;
      }
      case 'w:shd': {
        const fill = (attrs['w:fill'] ?? '').toLowerCase();
        if (inRunProps && fill && fill !== 'auto' && !run.highlight) run.fill = fill;
        break;
      }
      case 'w:sym': {
        const ch = SYMBOL_CHARS[(attrs['w:char'] ?? '').toUpperCase()];
        if (ch && !inDeleted) line.add(ch, run);
        break;
      }
      case 'w:t': {
        inText = true;
        break;
      }
      case 'w:tab': {
        if (!inRunProps && !inDeleted) line.add(' ', run);
        break;
      }
      case 'w:tbl': {
        if (tableDepth === 0) rows = [];
        tableDepth++;
        break;
      }
      case 'w:tc': {
        if (tableDepth === 1) cell = [];
        break;
      }
      case 'w:tr': {
        if (tableDepth === 1) row = [];
        break;
      }
    }
  };

  parser.ontext = (text) => {
    if (inText && !inDeleted) {
      line.add(text, run);
      if (link) linkText += text;
    }
  };

  parser.onclosetag = (name) => {
    stack.pop();
    switch (name) {
      case 'w:del':
      case 'w:moveFrom': {
        inDeleted--;
        break;
      }
      case 'w:hyperlink': {
        if (link && !linkText.includes(link)) line.add(` (${link})`, {bold: false, strike: false});
        link = undefined;
        break;
      }
      case 'w:p': {
        endLine();
        break;
      }
      case 'w:rPr': {
        inRunProps = false;
        break;
      }
      case 'w:t': {
        inText = false;
        break;
      }
      case 'w:tbl': {
        tableDepth--;
        if (tableDepth === 0) blocks.push({type: 'table', rows});
        break;
      }
      case 'w:tc': {
        if (tableDepth === 1) row.push(trimCell(cell));
        break;
      }
      case 'w:tr': {
        if (tableDepth === 1) rows.push(row);
        break;
      }
    }
  };

  parser.write(xml).close();
  return blocks;
}

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0'};

function decodeEntities(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isNaN(code) ? m : String.fromCodePoint(code);
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function styleFormat(style: string): Partial<RunFormat> {
  const out: Partial<RunFormat> = {};
  // Read each "name: value" declaration on its own, so no pattern scans across the whole style.
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    if (name === 'font-weight') {
      if (/^(bold|[6-9]00)/.test(value)) out.bold = true;
      if (/^(normal|[1-4]00)/.test(value)) out.bold = false;
    } else if (name.startsWith('text-decoration')) {
      if (value.includes('line-through')) out.strike = true;
    } else if (name === 'background' || name === 'background-color') {
      const v = value.replace(/^#/, '');
      if (v && !['transparent', 'none', 'initial', 'inherit'].includes(v)) out.fill = v;
    }
  }
  return out;
}

/** The contents of each `<style>` element. */
function styleSheets(html: string): string[] {
  const lower = html.toLowerCase();
  const sheets: string[] = [];
  let pos = 0;
  for (;;) {
    const open = lower.indexOf('<style', pos);
    if (open < 0) break;
    const start = lower.indexOf('>', open);
    if (start < 0) break;
    const end = lower.indexOf('</style>', start);
    if (end < 0) break;
    sheets.push(html.slice(start + 1, end));
    pos = end + '</style>'.length;
  }
  return sheets;
}

/** The selector and declarations of each `selector { declarations }` rule in a style sheet. */
function cssRules(css: string): Array<[selector: string, body: string]> {
  const rules: Array<[string, string]> = [];
  let pos = 0;
  for (;;) {
    const open = css.indexOf('{', pos);
    if (open < 0) break;
    const close = css.indexOf('}', open);
    if (close < 0) break;
    const selector = css.slice(pos, open);
    rules.push([selector.slice(selector.lastIndexOf('}') + 1), css.slice(open + 1, close)]);
    pos = close + 1;
  }
  return rules;
}

/** HTML with its closed comments removed. An unclosed `<!--` is left as it is, so the rest of the file is still read. */
function withoutComments(html: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const open = html.indexOf('<!--', pos);
    if (open < 0) return out + html.slice(pos);
    out += html.slice(pos, open);
    const close = html.indexOf('-->', open + 4);
    if (close < 0) return out + html.slice(open);
    pos = close + 3;
  }
}

/** A Markdown heading line ("## Text ##"): its level and text, without the optional closing "#" run. */
function markdownHeading(line: string): undefined | {level: number; text: string} {
  let level = 0;
  while (level < line.length && line[level] === '#') level++;
  if (level < 1 || level > 6 || !/\s/.test(line[level] ?? '')) return undefined;
  let end = line.trimEnd().length;
  while (end > level && line[end - 1] === '#') end--;
  return {level, text: line.slice(level, end).trim()};
}

/** An HTML tag or a run of text between tags. */
type HtmlToken =
  | {attrs: string; close: string; tag: string; text?: undefined}
  | {attrs?: undefined; close?: undefined; tag?: undefined; text: string};

/** The start of a tag: `<`, an optional `/`, and the tag name. Sticky, so it matches only at `lastIndex`. */
const TAG_START = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)/y;

/**
 * Split HTML into tags and text, in one pass. A `<` that doesn't start a tag (no tag name, or no
 * closing `>`) is dropped, and the text after it starts a new run.
 */
function* htmlTokens(html: string): Generator<HtmlToken> {
  let pos = 0;
  // Once no ">" is left, no later "<" can start a tag, so stop searching for one.
  let noMoreTags = false;
  while (pos < html.length) {
    if (html[pos] !== '<') {
      const next = html.indexOf('<', pos);
      const end = next < 0 ? html.length : next;
      yield {text: html.slice(pos, end)};
      pos = end;
      continue;
    }
    TAG_START.lastIndex = pos;
    const tag = noMoreTags ? undefined : TAG_START.exec(html);
    if (tag) {
      const end = html.indexOf('>', pos + tag[0].length);
      if (end >= 0) {
        yield {close: tag[1], tag: tag[2], attrs: html.slice(pos + tag[0].length, end)};
        pos = end + 1;
        continue;
      }
      noMoreTags = true;
    }
    pos++;
  }
}

/** Parse HTML (a browser, Google Docs, or word processor export) into blocks. */
function htmlBlocks(html: string): Block[] {
  const classes = new Map<string, Partial<RunFormat>>();
  for (const sheet of styleSheets(html)) {
    for (const [selector, body] of cssRules(sheet)) {
      if (!selector.trim()) continue;
      const format = styleFormat(body);
      if (Object.keys(format).length === 0) continue;
      for (const sel of selector.split(',')) {
        const cls = sel.trim().match(/\.([\w-]+)$/);
        if (cls) classes.set(cls[1], {...classes.get(cls[1]), ...format});
      }
    }
  }

  const blocks: Block[] = [];
  let tableDepth = 0;
  let rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell: Cell = [];
  const line = new LineBuilder();
  let heading = 0;
  const formats: Array<{format: Partial<RunFormat>; tag: string}> = [];
  let skip = 0;
  let link: string | undefined;
  let linkText = '';

  const current = (): RunFormat => {
    const f: RunFormat = {bold: false, strike: false};
    for (const {format} of formats) Object.assign(f, format);
    if (heading) f.bold = true;
    return f;
  };
  const endLine = () => {
    if (line.isEmpty()) return;
    const l = line.done();
    if (tableDepth > 0) cell.push(l);
    else if (l.text.trim())
      blocks.push(heading ? {type: 'heading', level: heading, text: l.text.trim()} : {type: 'para', text: l.text});
  };

  for (const {close, tag: rawTag, attrs, text} of htmlTokens(withoutComments(html))) {
    if (text !== undefined) {
      if (skip) continue;
      const decoded = decodeEntities(text.replaceAll(/\s+/g, ' '));
      line.add(decoded, current());
      if (link) linkText += decoded;
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (['head', 'noscript', 'script', 'style', 'title'].includes(tag)) {
      skip = Math.max(skip + (close ? -1 : 1), 0);
      continue;
    }
    if (skip) continue;
    if (close) {
      const i = formats.map((f) => f.tag).lastIndexOf(tag);
      if (i !== -1) formats.splice(i);
    } else {
      const format: Partial<RunFormat> = {};
      for (const cls of attrs.match(/class\s*=\s*["']([^"']*)["']/i)?.[1].split(/\s+/) ?? [])
        Object.assign(format, classes.get(cls));
      const style = attrs.match(/style\s*=\s*["']([^"']*)["']/i)?.[1];
      if (style) Object.assign(format, styleFormat(style));
      if (tag === 'b' || tag === 'strong') format.bold = true;
      if (tag === 's' || tag === 'strike' || tag === 'del') format.strike = true;
      if (tag === 'mark') format.fill ??= 'yellow';
      if (!['br', 'col', 'hr', 'img', 'input', 'link', 'meta'].includes(tag)) formats.push({tag, format});
    }
    switch (tag) {
      case 'a': {
        if (close) {
          if (link && !linkText.includes(link)) line.add(` (${link})`, {bold: false, strike: false});
          link = undefined;
        } else {
          const href = attrs.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
          link = href && /^https?:/i.test(href) ? decodeEntities(href) : undefined;
          linkText = '';
        }
        break;
      }
      case 'br': {
        if (line.isEmpty()) {
          if (tableDepth > 0) cell.push({text: '', spans: []});
        } else {
          endLine();
        }
        break;
      }
      case 'div':
      case 'li':
      case 'ol':
      case 'p':
      case 'ul': {
        endLine();
        break;
      }
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4': {
        endLine();
        heading = close ? 0 : Number(tag[1]);
        break;
      }
      case 'table': {
        endLine();
        if (close) {
          tableDepth--;
          if (tableDepth === 0) blocks.push({type: 'table', rows});
        } else {
          if (tableDepth === 0) rows = [];
          tableDepth++;
        }
        break;
      }
      case 'td':
      case 'th': {
        if (tableDepth === 1) {
          if (close) {
            endLine();
            row.push(trimCell(cell));
          } else {
            cell = [];
          }
        }
        break;
      }
      case 'tr': {
        if (tableDepth === 1) {
          if (close) rows.push(row);
          else row = [];
        }
        break;
      }
    }
  }
  endLine();
  return blocks;
}

/** Turn inline Markdown into a formatted line: bold, strikethrough, and highlight. */
function markdownLine(text: string): QuestionnaireLine {
  const builder = new LineBuilder();
  const format: RunFormat = {bold: false, strike: false};
  const re = /(\*\*|__|~~|==)|\\([\\`*_{}[\]()#+\-.!|<>~=])|([^*_~=\\]+|[*_~=\\])/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) {
      if (m[1] === '**' || m[1] === '__') format.bold = !format.bold;
      else if (m[1] === '~~') format.strike = !format.strike;
      else format.fill = format.fill ? undefined : 'yellow';
    } else {
      builder.add(m[2] ?? m[3], {...format});
    }
  }
  return builder.done();
}

function splitRow(line: string): string[] {
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && body[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (body[i] === '|') {
      cells.push(cur);
      cur = '';
    } else {
      cur += body[i];
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/** Parse Markdown (including HTML tables that pandoc writes for complex cells) into blocks. */
function markdownBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.split(/\r?\n/);
  let table: Cell[][] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (/^<table\b/i.test(trimmed)) {
      table = undefined;
      let html = raw;
      while (!/<\/table>/i.test(html) && i + 1 < lines.length) html += '\n' + lines[++i];
      blocks.push(...htmlBlocks(html));
      continue;
    }
    if (trimmed.startsWith('|')) {
      if (/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test(trimmed)) continue;
      const cells = splitRow(trimmed).map((c) => c.split(/<br\s*\/?>/i).map((part) => markdownLine(part.trim())));
      if (!table) {
        table = [];
        blocks.push({type: 'table', rows: table});
      }
      table.push(cells.map((c) => trimCell(c)));
      continue;
    }
    table = undefined;
    const h = markdownHeading(trimmed);
    if (h) blocks.push({type: 'heading', level: h.level, text: markdownLine(h.text).text});
    else if (trimmed) blocks.push({type: 'para', text: markdownLine(trimmed).text});
  }
  return blocks;
}

const REF_RE = /^\d+(\.\d+)+$/;

function cellText(cell: Cell | undefined): string {
  return (cell ?? [])
    .map((l) => l.text.trim())
    .filter(Boolean)
    .join('\n');
}

function tableSection(rows: Cell[][]): Omit<QuestionnaireSection, 'notes' | 'title'> | undefined {
  const headerIndex = rows.findIndex((r) => normalize(cellText(r[0])) === 'ref');
  const header = headerIndex === -1 ? [] : rows[headerIndex].map((c) => cellText(c));
  const width = Math.max(...rows.map((r) => r.length));
  const col = (re: RegExp, fallback: number) => {
    const i = header.findIndex((h) => re.test(normalize(h)));
    return i === -1 ? fallback : i;
  };
  const refCol = col(/^ref/, 0);
  const topicCol = col(/^topic/, 1);
  const whyCol = col(/why/, 2);
  const answerCol = col(/answer|comment|customer action|response/, width - 1);
  const out: QuestionnaireRow[] = [];
  for (const r of rows) {
    const ref = cellText(r[refCol]).replaceAll(/\s+/g, '');
    if (!REF_RE.test(ref)) continue;
    out.push({
      ref,
      topic: cellText(r[topicCol]).replaceAll('\n', ' '),
      whyItMatters: cellText(r[whyCol]),
      answer: r[answerCol] ?? [],
    });
  }
  return out.length > 0 ? {header, rows: out} : undefined;
}

/** Build sections from blocks: each table with the heading and notes above it. */
function buildDocument(blocks: Block[], format: QuestionnaireDocument['format']): QuestionnaireDocument {
  const doc: QuestionnaireDocument = {format, title: '', intro: [], sections: [], secretRefs: []};
  let pendingTitle = '';
  let pendingNotes: string[] = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (!doc.title && block.level === 1) doc.title = block.text;
      else pendingTitle = block.text;
      continue;
    }
    if (block.type === 'para') {
      if (!doc.title) doc.title = block.text.trim();
      else if (doc.sections.length === 0 && !pendingTitle) doc.intro.push(block.text.trim());
      else pendingNotes.push(block.text.trim());
      continue;
    }
    const section = tableSection(block.rows);
    if (!section) continue;
    doc.sections.push({title: pendingTitle, notes: pendingNotes, ...section});
    pendingTitle = '';
    pendingNotes = [];
  }
  for (const section of doc.sections) {
    for (const row of section.rows) {
      row.answer = dropPreparerNotes(row.answer);
      if (maskSecrets(row.answer)) doc.secretRefs.push(row.ref);
    }
  }
  return doc;
}

/**
 * Drop lines that start with TO DO or TO-DO: notes for the team that prepares the form. When
 * the note ends with a colon, the lines under it (such as file names to send) go too, up to the
 * next empty line.
 */
export function dropPreparerNotes(lines: QuestionnaireLine[]): QuestionnaireLine[] {
  const out: QuestionnaireLine[] = [];
  let dropping = false;
  for (const line of lines) {
    const text = line.text.trim();
    if (/^to[\s-]?do\b/i.test(text)) {
      dropping = text.endsWith(':');
      continue;
    }
    if (dropping) {
      if (text) continue;
      dropping = false;
    }
    // A note written after an answer on the same line, as in Markdown table cells.
    const midLine = line.text.match(/[.;!?]\s+TO[\s-]?DO\b/);
    if (midLine?.index !== undefined) {
      const end = midLine.index + 1;
      out.push({
        text: line.text.slice(0, end),
        spans: line.spans.filter((s) => s.from < end).map((s) => ({...s, to: Math.min(s.to, end)})),
      });
      continue;
    }
    out.push(line);
  }
  return out;
}

const SECRET_LABEL = /\b((?:client[\s-]?)?secret|api[\s-]?key|access[\s-]?key|token)\b[^:\n]{0,30}:/gi;
const SAFE_SECRET_VALUE =
  /^(\(?if applicable\)?|shared separately|sent separately|provided separately|(will be )?(shared|sent|provided) (separately|securely|via|through|by|over|in)\b.*|via\b.*|through\b.*|n\/?a|none|not applicable|not required|not needed|no|tbd|to be shared.*|<provided, redacted>)$/i;
const LABEL_START = /[.;]\s+(?=\p{Lu})|\s+(?=\p{Lu}[\p{L}\d ()/-]{0,40}:)/u;

function isSafeSecretValue(value: string): boolean {
  return SAFE_SECRET_VALUE.test(value.trim().replace(/[.]+$/, ''));
}

/** Replace a written-out API key, client secret, or token with REDACTED. Storefront passwords are kept. Returns true when one was found. */
export function maskSecrets(lines: QuestionnaireLine[]): boolean {
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i].text;
    let changed = false;
    for (const m of [...text.matchAll(SECRET_LABEL)].reverse()) {
      const start = m.index + m[0].length;
      const rest = text.slice(start);
      const cut = rest.match(LABEL_START);
      const valueRaw = cut?.index === undefined ? rest : rest.slice(0, cut.index);
      const value = valueRaw.trim().replace(/[.,;]+$/, '');
      if (!value) {
        // The value may be on the next line, under the label.
        const next = lines[i + 1]?.text.trim();
        if (next && !next.includes(':') && !isSafeSecretValue(next) && !/^(provide|is the|if )/i.test(next)) {
          lines[i + 1] = {text: REDACTED, spans: []};
          found = true;
        }
        continue;
      }
      if (isSafeSecretValue(value)) continue;
      const leading = valueRaw.length - valueRaw.trimStart().length;
      text = text.slice(0, start) + valueRaw.slice(0, leading) + REDACTED + text.slice(start + leading + value.length);
      changed = true;
      found = true;
    }
    if (changed) lines[i] = {text, spans: []};
  }
  return found;
}

/** Read a questionnaire from a buffer, choosing the parser from the file extension. */
export async function parseQuestionnaire(content: Buffer, fileName: string): Promise<QuestionnaireDocument> {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.docx') {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(content);
    } catch {
      throw new QuestionnaireReadError(`${fileName} isn't a valid .docx file.`);
    }
    const xml = await zip.file('word/document.xml')?.async('string');
    if (!xml)
      throw new QuestionnaireReadError(`${fileName} has no word/document.xml. Export the form again as a .docx.`);
    const rels = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? '';
    const links = new Map<string, string>();
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/\bId="([^"]+)"/)?.[1];
      const target = m[0].match(/\bTarget="([^"]+)"/)?.[1];
      if (id && target && m[0].includes('TargetMode="External"')) links.set(id, decodeEntities(target));
    }
    return buildDocument(docxBlocks(xml, links), 'docx');
  }
  const text = content.toString('utf8');
  if (ext === '.html' || ext === '.htm') return buildDocument(htmlBlocks(text), 'html');
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') return buildDocument(markdownBlocks(text), 'markdown');
  throw new QuestionnaireReadError(`Unsupported file type "${ext}". Use a .docx, .html, or .md export of the form.`);
}

/**
 * Read a questionnaire file (.docx, .html, or .md).
 *
 * @example
 * ```typescript
 * const doc = await readQuestionnaire('original.docx');
 * console.log(doc.sections.map((s) => s.title));
 * ```
 */
export async function readQuestionnaire(filePath: string): Promise<QuestionnaireDocument> {
  let content: Buffer;
  try {
    content = await fs.readFile(filePath);
  } catch (error) {
    throw new QuestionnaireReadError(`Can't read ${filePath}: ${(error as Error).message}`);
  }
  return parseQuestionnaire(content, filePath);
}

/** The form as plain Markdown: headings, notes, and one block per row. API keys, client secrets, and tokens stay masked. */
export function questionnaireToMarkdown(doc: QuestionnaireDocument): string {
  const out: string[] = [`# ${doc.title}`, ''];
  for (const p of doc.intro) out.push(p, '');
  for (const section of doc.sections) {
    out.push(`## ${section.title || 'Section'}`, '');
    for (const n of section.notes) out.push(`> ${n}`, '');
    for (const row of section.rows) {
      out.push(`### ${row.ref} ${row.topic}`, '');
      if (row.whyItMatters) out.push(`Why it matters: ${row.whyItMatters.replaceAll('\n', ' ')}`, '');
      const answer = row.answer.map((l) => l.text.trim()).filter(Boolean);
      out.push(...(answer.length > 0 ? answer.map((a) => `    ${a}`) : ['    (blank)']), '');
    }
  }
  return out.join('\n');
}
