/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Tolerant text helpers for reading questionnaire answers: normalizing text, splitting an
 * answer cell into per-question segments, reading checkboxes, labels, and placeholders.
 */
import type {QuestionnaireLine, QuestionnaireSpan} from './types.js';

/** Lowercase, straight quotes, single spaces, no surrounding punctuation. */
export function normalize(text: string): string {
  return text
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/[“”]/g, '"')
    .replaceAll(/[–—]/g, '-')
    .replaceAll(' ', ' ')
    .toLowerCase()
    .replaceAll(/\s+/g, ' ')
    .replace(/^[\s.,;:\-/]+/, '')
    .replace(/[\s.,;:\-/]+$/, '')
    .trim();
}

/** Escape text for use inside a regular expression, matching any run of whitespace for spaces. */
export function escapeRegExp(text: string): string {
  return text
    .trim()
    .replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
    .replaceAll(/\s+/g, String.raw`\s+`);
}

/** Join the text of several lines with newlines. */
export function linesText(lines: QuestionnaireLine[]): string {
  return lines.map((l) => l.text).join('\n');
}

/** A single-line plain-text segment. */
export function plainLines(text: string): QuestionnaireLine[] {
  return text.split('\n').map((t) => ({text: t, spans: []}));
}

/** Take characters [from, to) of the joined text of `lines`, keeping line breaks and formatting. */
export function sliceLines(lines: QuestionnaireLine[], from: number, to: number): QuestionnaireLine[] {
  const out: QuestionnaireLine[] = [];
  let offset = 0;
  for (const line of lines) {
    const start = offset;
    const end = offset + line.text.length;
    offset = end + 1;
    if (end < from || start >= to) continue;
    const a = Math.max(from, start) - start;
    const b = Math.min(to, end) - start;
    const spans: QuestionnaireSpan[] = [];
    for (const s of line.spans) {
      const sf = Math.max(s.from, a);
      const st = Math.min(s.to, b);
      if (st > sf) spans.push({...s, from: sf - a, to: st - a});
    }
    out.push({text: line.text.slice(a, b), spans});
  }
  return out;
}

/** Find the first match of any of `patterns` in `text`. */
function firstMatch(text: string, patterns: RegExp[]): undefined | {end: number; start: number} {
  let best: undefined | {end: number; start: number};
  for (const pattern of patterns) {
    const re = new RegExp(pattern.source, pattern.flags.includes('i') ? 'im' : 'm');
    const m = text.match(re);
    if (m?.index === undefined) continue;
    // Start at the line start when only a lead-in such as "If yes, " comes before the match.
    const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
    const start = /^\s*if\s[^,\n]{1,25},?\s*$/i.test(text.slice(lineStart, m.index)) ? lineStart : m.index;
    if (!best || start < best.start) best = {start, end: m.index + m[0].length};
  }
  return best;
}

/**
 * Split an answer cell into one segment per field, using each field's anchors (the
 * question text that starts its part of the cell). A segment runs from the end of the
 * field's anchor to the start of the next field's anchor. Fields whose anchor isn't
 * found get the text before the first anchor, or the whole cell when no anchor is found.
 */
export function segmentCell(
  lines: QuestionnaireLine[],
  anchors: Array<{id: string; patterns: RegExp[]}>,
): Map<string, {anchored: boolean; lines: QuestionnaireLine[]}> {
  const text = linesText(lines);
  const found: Array<{end: number; id: string; start: number}> = [];
  for (const a of anchors) {
    if (a.patterns.length === 0) continue;
    const m = firstMatch(text, a.patterns);
    if (m) found.push({id: a.id, ...m});
  }
  found.sort((x, y) => x.start - y.start);
  // Drop anchors that start inside an earlier anchor.
  const kept: typeof found = [];
  for (const f of found) {
    const prev = kept.at(-1);
    if (prev && f.start < prev.end) continue;
    kept.push(f);
  }
  const result = new Map<string, {anchored: boolean; lines: QuestionnaireLine[]}>();
  kept.forEach((f, i) => {
    const next = kept[i + 1];
    result.set(f.id, {anchored: true, lines: sliceLines(lines, f.end, next ? next.start : text.length)});
  });
  for (const a of anchors) {
    if (result.has(a.id)) continue;
    const end = kept.length > 0 ? kept[0].start : text.length;
    result.set(a.id, {anchored: false, lines: sliceLines(lines, 0, end)});
  }
  return result;
}

/** Template and preparer text that is never part of an answer. */
const BOILERPLATE: RegExp[] = [
  /^[ \t]*\*[ \t]*(note|important)\b.*$/gim,
  /^[ \t]*(very )?important( note)?:.*$/gim,
  /\(check all that apply\)/gi,
  /note:\s*if no, please contact your salesforce account team\.?/gi,
  /note:\s*customers should evaluate each sdr[^\n]*/gi,
  /_{2,}/g,
];

/**
 * The template's prompt text. A line that holds only one of these is never an answer, whichever
 * question it sits under, so they are removed even when a cell's questions can't be told apart.
 */
const TEMPLATE_PROMPTS = [
  'Account name',
  'Name / email',
  'Partner name',
  'Contact name / email',
  'Month, year',
  'List all applicable',
  'List specific deployment protocols, security compliance, and organizational approval gates',
  'Vendor name',
  'Language / locale',
  'Enter total # of items',
  'Provide details',
  'Provide function & logic details',
  'Provide use and logic details',
  'Provide environment-specific image URL mappings',
  'Provide a summary of count and type (i.e. category, product, url, content)',
  'List rule attributes',
  'List rule and attributes',
  'List configuration',
];

const PROMPT_LINE_RE = new RegExp(
  String.raw`^[ \t]*(?:${TEMPLATE_PROMPTS.map((p) => escapeRegExp(p)).join('|')})[ \t]*[.:]?[ \t]*$`,
  'gim',
);

/** Remove template text and the given placeholders from an answer. */
export function stripTemplateText(text: string, placeholders: Array<RegExp | string> = []): string {
  let out = text;
  for (const re of BOILERPLATE) out = out.replace(re, ' ');
  out = out.replace(PROMPT_LINE_RE, ' ');
  // Longest first, so a longer placeholder isn't broken up by a shorter one inside it.
  const patterns = placeholders
    .map((p) =>
      typeof p === 'string'
        ? {len: p.length, re: new RegExp(escapeRegExp(p) + String.raw`[.:]?`, 'gi')}
        : {len: 1000, re: new RegExp(p.source, p.multiline ? 'gim' : 'gi')},
    )
    .sort((a, b) => b.len - a.len);
  for (const {re} of patterns) out = out.replace(re, ' ');
  return out;
}

/** Collapse whitespace and trim connector words and punctuation left between removed parts. */
export function tidy(text: string): string {
  let out = text.replaceAll(/[ \t ]+/g, ' ').replaceAll(/\s*\n\s*/g, '\n');
  // One optional run of spaces around each connector, so the match cannot backtrack.
  out = out.replaceAll(/^[ \t]*(?:(?:or|and|[/,;.:-])[ \t]*)+$/gim, '');
  out = out.replaceAll(/\n{2,}/g, '\n');
  return out.replace(/^[\s.,;:/\-]+|[\s,;:/\-]+$/g, '').trim();
}

/** True when the text has real content once punctuation and connector words are removed. */
export function hasContent(text: string): boolean {
  return normalize(text.replaceAll(/\b(or|and)\b/gi, ' ').replaceAll(/[^\p{L}\p{N}]+/gu, ' ')).length > 0;
}

/** Answers that look filled in but are still open. */
const PENDING =
  /\[(open|tbd|tbc)\]|\b(tbd|tbc)\b|\bpending\b|\bin progress\b|\bto be (provided|confirmed|determined|shared|decided)\b|\bwill (be )?(provide|confirm|share|send)[a-z]*|\bexpects? to\b|\bshould be ready\b|\bnot sure\b|\bunknown\b|\bnot yet (known|decided|confirmed)\b|\?\?|\bchecking with\b|\bwaiting (for|on)\b/i;

/** Returns the pending phrase if the answer is still open. */
export function pendingPhrase(text: string): string | undefined {
  return PENDING.exec(text)?.[0];
}

/** Answers that mean "nothing to report". */
export function isNone(text: string): boolean {
  const n = normalize(text);
  return /^(none|no|n\/a|na|not applicable|not used|nothing|no custom( logic)?|none (configured|used|planned)|we don't have any|we do not have any)\b/.test(
    n,
  );
}

export const EMAIL_RE = /[^\s@<>()[\]:;,]+@[^\s@<>()[\]:;,]+\.[a-z]{2,}/gi;
export const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const HOST_RE = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>"')\]]*)?/gi;

/** URLs and bare host names in the text, with trailing punctuation removed. */
export function findUrls(text: string): string[] {
  const urls = [...text.matchAll(URL_RE)].map((m) => m[0]);
  const withoutUrls = text.replace(URL_RE, ' ').replace(EMAIL_RE, ' ');
  const hosts = [...withoutUrls.matchAll(HOST_RE)]
    .map((m) => m[0])
    .filter((h) => /[a-z]/i.test(h.split('.').at(-1) ?? ''));
  return [...urls, ...hosts].map((u) => u.replace(/[.,;:]+$/, ''));
}

export function findEmails(text: string): string[] {
  return [...text.matchAll(EMAIL_RE)].map((m) => m[0]);
}

/** The first count in the text, such as "9,800", "12k", or "about 1.2 million". */
export function parseCount(text: string): number | undefined {
  const m = /(\d[\d,.\s]*\d|\d)\s*(k|thousand|m|mm|million)?\b/i.exec(text.replaceAll(/\b(19|20)\d\d\b(?=-\d\d)/g, ''));
  if (!m) return undefined;
  const raw = m[1].replaceAll(/[\s,]/g, '');
  let value = Number(/^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replaceAll('.', '') : raw);
  if (Number.isNaN(value)) return undefined;
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'k' || unit === 'thousand') value *= 1000;
  if (unit === 'm' || unit === 'mm' || unit === 'million') value *= 1_000_000;
  return Math.round(value);
}

/** Checkbox marker state. */
export type MarkerState = 'checked' | 'unchecked' | 'unclear';

const MARKER_RE = /\[\s*([^\]\s]{0,3})\s*\]|[☐☑☒■□✅✓✔]/g;

function markerState(marker: string): MarkerState | undefined {
  if (marker.startsWith('[')) {
    const inner = marker.slice(1, -1).trim().toLowerCase();
    if (inner === '') return 'unchecked';
    if (['x', '✓', '✔', '*', '•', '+', '×', 'v', 'y', 'yes', '✅'].includes(inner)) return 'checked';
    if (['-', '?', '✗', '✘', 'o'].includes(inner)) return 'unclear';
    return undefined; // Not a checkbox, for example a reference like [1] or [OPEN].
  }
  if (marker === '☐' || marker === '□') return 'unchecked';
  return 'checked';
}

/** One checkbox option found in a segment. */
export interface ParsedOption {
  state: MarkerState;
  /** Text after the marker, up to the next marker or the end of the line. */
  text: string;
  bold: boolean;
  fill?: string;
  strike: boolean;
}

/** Formatting shared by every non-space character in [from, to) of a line, or undefined when mixed. */
export function rangeFormat(
  line: QuestionnaireLine,
  from: number,
  to: number,
): {bold: boolean; fill?: string; strike: boolean} {
  let bold = true;
  let strike = true;
  let fill: string | undefined;
  let fillSet = false;
  let any = false;
  for (let i = from; i < to; i++) {
    if (/\s/.test(line.text[i] ?? ' ')) continue;
    any = true;
    const span = line.spans.find((s) => s.from <= i && i < s.to);
    bold &&= Boolean(span?.bold);
    strike &&= Boolean(span?.strike);
    const f = span?.fill;
    if (!fillSet) {
      fill = f;
      fillSet = true;
    } else if (fill !== f) {
      fill = 'mixed';
    }
  }
  return any ? {bold, fill, strike} : {bold: false, strike: false};
}

/** Find checkbox options and the remaining free text in a segment. */
export function parseOptions(lines: QuestionnaireLine[]): {freeText: string; options: ParsedOption[]} {
  const options: ParsedOption[] = [];
  const free: string[] = [];
  for (const line of lines) {
    const markers = [...line.text.matchAll(MARKER_RE)]
      .map((m) => ({index: m.index, length: m[0].length, state: markerState(m[0])}))
      .filter((m): m is {index: number; length: number; state: MarkerState} => m.state !== undefined);
    if (markers.length === 0) {
      free.push(line.text);
      continue;
    }
    free.push(line.text.slice(0, markers[0].index));
    markers.forEach((m, i) => {
      const from = m.index + m.length;
      const to = i + 1 < markers.length ? markers[i + 1].index : line.text.length;
      options.push({state: m.state, text: line.text.slice(from, to), ...rangeFormat(line, from, to)});
    });
  }
  return {options, freeText: free.join('\n')};
}

/**
 * Values that follow labels such as "Realm ID:". A value runs from the end of its label to the
 * start of the next label. `leading` is the text before the first label.
 */
export function extractLabels(
  text: string,
  labels: Array<{key: string; match: RegExp}>,
): {leading: string; values: Array<{key: string; value: string}>} {
  const hits: Array<{end: number; key: string; start: number}> = [];
  for (const label of labels) {
    const re = new RegExp(label.match.source, 'gi');
    for (const m of text.matchAll(re)) hits.push({key: label.key, start: m.index, end: m.index + m[0].length});
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: typeof hits = [];
  for (const h of hits) {
    const prev = kept.at(-1);
    if (prev && h.start < prev.end) continue;
    kept.push(h);
  }
  const values = kept.map((h, i) => ({
    key: h.key,
    value: cleanValue(text.slice(h.end, i + 1 < kept.length ? kept[i + 1].start : text.length)),
  }));
  return {leading: cleanValue(kept.length > 0 ? text.slice(0, kept[0].start) : text), values};
}

/** Trim a label value: whitespace, a leading colon, and trailing sentence punctuation. */
export function cleanValue(value: string): string {
  return value
    .replaceAll(/\s+/g, ' ')
    .replace(/^[\s:=\-–]+/, '')
    .replace(/[\s.,;]+$/, '')
    .trim();
}
