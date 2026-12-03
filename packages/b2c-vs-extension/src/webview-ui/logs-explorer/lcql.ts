/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// LCQL autocomplete: fields at the start of a term, uppercase operators between
// terms, and known values after `category:` or `thread:`. Nothing inside
// quoted phrases or regular expressions.
import type {LcqlSuggestion} from './protocol.js';

/** Suggestions to show and where the accepted text replaces from. */
export interface LcqlCompletion {
  from: number;
  items: LcqlSuggestion[];
}

const MAX_VALUE_SUGGESTIONS = 20;

/** Whether `text` ends inside an unterminated phrase or regular expression. */
export function inLiteral(text: string): boolean {
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || (ch === '/' && /(^|[\s(:])$/.test(text.slice(0, i)))) quote = ch;
  }
  return Boolean(quote);
}

/** Quotes a value when LCQL would not read it as one word. */
export function lcqlValue(value: string): string {
  return /^[\p{L}\p{N}_.\-*]+$/u.test(value) ? value : `"${value.replace(/["\\]/g, '\\$&')}"`;
}

/**
 * Completions at `caret`. `force` (Ctrl+Space) lists suggestions before
 * anything is typed. `values` maps a lowercase field name to known values.
 */
export function lcqlCompletions(
  value: string,
  caret: number,
  suggestions: LcqlSuggestion[],
  options: {force?: boolean; values?: Record<string, string[]>} = {},
): LcqlCompletion | undefined {
  const before = value.slice(0, caret);
  if (inLiteral(before)) return undefined;

  const fieldValue = /(?:^|[\s(])([A-Za-z_][A-Za-z0-9_]*):([^\s"()]*)$/.exec(before);
  if (fieldValue) {
    const known = options.values?.[fieldValue[1].toLowerCase()];
    if (!known?.length) return undefined;
    const typed = fieldValue[2].toLowerCase();
    if (!typed && !options.force && !/:$/.test(before)) return undefined;
    const items = known
      .filter((v) => v.toLowerCase().startsWith(typed) && v.toLowerCase() !== typed)
      .slice(0, MAX_VALUE_SUGGESTIONS)
      .map((v) => ({kind: 'value' as const, label: v, insert: `${lcqlValue(v)} `, detail: fieldValue[1]}));
    return items.length ? {from: caret - fieldValue[2].length, items} : undefined;
  }

  const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before);
  const prefix = word ? word[0] : '';
  const from = caret - prefix.length;
  const prev = before.slice(0, from);
  const after = value.slice(caret);
  // Part of a longer token, or a name already followed by ":".
  if (/^[A-Za-z0-9_]*:/.test(after) || !/(^|[\s(])$/.test(prev)) return undefined;
  if (!prefix && !options.force) return undefined;
  const afterTerm = prev.trim() !== '' && !/(\(|\b(AND|OR|NOT))\s*$/.test(prev);
  const lower = prefix.toLowerCase();
  const items = suggestions.filter(
    (s) =>
      s.kind !== 'value' &&
      (s.kind === 'field' || afterTerm || s.label === 'NOT') &&
      s.label.toLowerCase().startsWith(lower) &&
      !(s.kind === 'operator' && s.label === prefix),
  );
  return items.length ? {from, items} : undefined;
}

/** Distinct values of a row field, most frequent first. */
export function knownValues<T>(rows: T[], pick: (row: T) => string | undefined): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = pick(row);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}
