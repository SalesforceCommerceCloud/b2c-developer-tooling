/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Bounded local evaluation of Business Manager's Java full-value validation patterns.
 *
 * The portable grammar is intentionally explicit. It covers ASCII literals,
 * ordinary and noncapturing groups, alternation, ordinary and lazy quantifiers,
 * simple classes, Java's ASCII predefined classes, quoting, and global i/s flags
 * on ASCII values. Other constructs and non-ASCII inputs stay unassessed rather
 * than guessing Business Manager's behavior.
 *
 * The reference implementation of this check translated the pattern to Python's
 * `re` syntax. To accept exactly the same subset and give the same answers, the
 * translation here produces that same intermediate text first, and a small
 * parser that follows Python's `re` rules then turns it into an equivalent
 * JavaScript regular expression. Evaluation runs in a worker thread that is
 * terminated when it exceeds its time budget, so a catastrophic pattern cannot
 * block the caller.
 *
 * @internal
 */
import {Worker} from 'node:worker_threads';

import {codePointLength} from './compat.js';

/** One result per pattern and value pair: whether the value matches in full, or `null` with the reason it is unknown. */
export interface PatternAnswer {
  matched: boolean | null;
  reason: string;
}

/** Input and time budgets. */
export interface PatternLimits {
  maxPairs: number;
  maxPattern: number;
  maxValue: number;
  maxInputBytes: number;
  batchSize: number;
  /** Time allowed for one batch, in milliseconds. */
  batchTimeoutMs: number;
  /** Time allowed for all batches of one call, in milliseconds. */
  totalTimeoutMs: number;
}

/** The default budgets, which match the reference implementation. */
export const DEFAULT_PATTERN_LIMITS: Readonly<PatternLimits> = {
  maxPairs: 20_000,
  maxPattern: 8192,
  maxValue: 131_072,
  maxInputBytes: 4 * 1024 * 1024,
  batchSize: 1000,
  batchTimeoutMs: 2000,
  totalTimeoutMs: 15_000,
};

/** One translated pattern and value. A null source means the translation failed, which the worker reports as unsupported. */
export interface BatchJob {
  slot: number;
  source: string | null;
  flags: string;
  value: string;
}

export type BatchStatus = 'MATCH' | 'NO_MATCH' | 'UNSUPPORTED';

/** What a batch run reports: a status per finished slot, and why unfinished slots are unknown. */
export interface BatchOutcome {
  statuses: Map<number, BatchStatus>;
  reason: string;
}

/** Evaluates one batch with a time limit. Replaceable so tests can observe or fail the evaluation. */
export type BatchRunner = (jobs: BatchJob[], timeoutMs: number) => Promise<BatchOutcome>;

/** Optional replacements for the budgets and the batch evaluator. */
export interface PatternOptions {
  limits?: Partial<PatternLimits>;
  runBatch?: BatchRunner;
}

/** Reason for a pattern outside the supported subset. */
export const UNSUPPORTED_PATTERN =
  'This exported pattern is outside the pattern syntax this review supports. ' +
  'Review the attribute validation pattern in Business Manager; ' +
  'the tool has not established a value mismatch.';

const NOT_COMPLETED = 'Pattern evaluation was not completed.';
const TIME_LIMIT = 'Local pattern evaluation exceeded its time limit. No data correction is established.';
const BATCH_FAILED = 'The local pattern engine could not complete this batch. No data correction is established.';
const NOT_STARTED = 'The local pattern engine could not be started. Check the tool download and runtime installation.';
const CANNOT_EVALUATE = 'The local pattern engine could not evaluate this pattern safely.';

/** The deepest group nesting the reference regular expression compiler accepted before it ran out of recursion. */
const MAX_GROUP_DEPTH = 495;

const ASCII_ONLY = /^[\x00-\x7f]*$/;
const FLAG_PREFIX = /^\(\?([is]+)\)/;
const QUANTIFIER = /^\{([0-9]{1,6})(?:,([0-9]{0,6}))?\}/;
const HEX = /^[0-9a-fA-F]+$/;
/** A UTF-16 surrogate without its pair, which has no UTF-8 encoding. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const ALNUM = /^[A-Za-z0-9]$/;
const DIGIT = /^[0-9]$/;
/** Characters that Python's `re.escape` escapes. */
const ESCAPED_BY_PYTHON = '()[]{}?*+-|^$\\.&~# \t\n\r\v\f';
const NON_BOUNDARY = String.raw`(?:(?<=\w)(?=\w)|(?<!\w)(?!\w))`;
const NO_LINE_TERMINATOR = String.raw`[^\n\r\x85\u2028\u2029]`;

function escapeLiteral(text: string): string {
  let result = '';
  for (const ch of text) result += ESCAPED_BY_PYTHON.includes(ch) ? `\\${ch}` : ch;
  return result;
}

/** A pattern translated to the reference's regular expression syntax. */
interface Intermediate {
  text: string;
  ignoreCase: boolean;
}

/**
 * Translates only a documented intersection of Java and the reference syntax.
 * Returns null for anything outside it.
 */
function translateToIntermediate(patternText: string, value: string): Intermediate | null {
  if (!ASCII_ONLY.test(patternText) || !ASCII_ONLY.test(value)) return null;
  let pattern = patternText;
  let ignoreCase = false;
  let dotAll = false;
  const prefix = pattern.match(FLAG_PREFIX);
  if (prefix) {
    ignoreCase = prefix[1].includes('i');
    dotAll = prefix[1].includes('s');
    pattern = pattern.slice(prefix[0].length);
  }
  const output: string[] = [];
  let position = 0;
  let inClass = false;
  let classItems = 0;
  while (position < pattern.length) {
    const ch = pattern[position];
    if (ch === '\\') {
      if (position + 1 === pattern.length) return null;
      const escaped = pattern[position + 1];
      if (escaped === 'Q') {
        const found = pattern.indexOf('\\E', position + 2);
        const end = found < 0 ? pattern.length : found;
        output.push(escapeLiteral(pattern.slice(position + 2, end)));
        if (inClass) classItems += end - position - 2;
        position = end + (end < pattern.length ? 2 : 0);
        continue;
      }
      if ('dDsSwWtnrfa'.includes(escaped) || '\\.^$|?*+()[]{}-/'.includes(escaped)) {
        output.push(`\\${escaped}`);
      } else if (escaped === 'B' && !inClass) {
        // Spell out the ASCII non-boundary so that it also holds on the empty string.
        output.push(NON_BOUNDARY);
      } else if ((escaped === 'b' || escaped === 'A') && !inClass) {
        output.push(`\\${escaped}`);
      } else if (escaped === 'z' && !inClass) {
        output.push(String.raw`\Z`);
      } else if (escaped === 'e') {
        output.push(String.raw`\x1b`);
      } else if (escaped === 'x' || escaped === 'u') {
        const count = escaped === 'x' ? 2 : 4;
        const code = pattern.slice(position + 2, position + 2 + count);
        if (code.length !== count || !HEX.test(code)) return null;
        output.push(`\\${escaped}${code}`);
        position += count;
      } else {
        return null;
      }
      position += 2;
      if (inClass) classItems += 1;
      continue;
    }
    if (inClass) {
      if (ch === '[' || pattern.startsWith('&&', position)) return null;
      output.push(ch);
      if (ch === ']' && classItems) inClass = false;
      else if (ch !== '^' || classItems) classItems += 1;
      position += 1;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      classItems = 0;
    } else if (ch === '.' && !dotAll) {
      output.push(NO_LINE_TERMINATOR);
      position += 1;
      continue;
    } else if (pattern.startsWith('(?', position) && !pattern.startsWith('(?:', position)) {
      return null;
    } else if ('*+?'.includes(ch) && position + 1 < pattern.length && pattern[position + 1] === '+') {
      return null; // Possessive quantifiers need a native Java engine.
    } else if (ch === '{') {
      const quantifier = pattern.slice(position).match(QUANTIFIER);
      if (!quantifier || Number(quantifier[1]) > 100_000 || (quantifier[2] && Number(quantifier[2]) > 100_000)) {
        return null;
      }
      const end = position + quantifier[0].length;
      if (end < pattern.length && pattern[end] === '+') return null;
      output.push(quantifier[0]);
      position = end;
      continue;
    } else if (ch === '}') {
      return null;
    } else if ((ch === '^' && position !== 0) || (ch === '$' && position !== pattern.length - 1)) {
      return null;
    }
    output.push(ch);
    position += 1;
  }
  if (inClass) return null;
  // A plain dot was replaced by an explicit class above, so a dot left in the text always means dot-all.
  return {text: output.join(''), ignoreCase};
}

// ---------------------------------------------------------------------------------------------------------------
// The intermediate text follows the reference regular expression syntax. Parsing it with that syntax's rules keeps
// the accepted subset identical, including its errors for repeated quantifiers, repeated assertions and bad ranges.
// ---------------------------------------------------------------------------------------------------------------

type ClassItem =
  | {kind: 'category'; name: string}
  | {kind: 'literal'; code: number}
  | {kind: 'range'; high: number; low: number};

type RegexNode =
  | {kind: 'any'}
  | {kind: 'assertion'; name: 'boundary' | 'end' | 'start'}
  | {kind: 'category'; name: string}
  | {kind: 'class'; items: ClassItem[]; negate: boolean}
  | {kind: 'group'; look: '' | '!' | '<!' | '<=' | '='; alternatives: RegexNode[][]}
  | {kind: 'literal'; code: number}
  | {kind: 'repeat'; item: RegexNode; lazy: boolean; max: null | number; min: number};

class RegexSyntaxError extends Error {}

const SIMPLE_ESCAPES = new Map<string, number>([
  ['a', 7],
  ['f', 12],
  ['n', 10],
  ['r', 13],
  ['t', 9],
  ['v', 11],
]);
const CATEGORY_ESCAPES = new Set(['d', 'D', 's', 'S', 'w', 'W']);

class IntermediateParser {
  private position = 0;
  private depth = 0;

  constructor(private readonly text: string) {}

  parse(): RegexNode[][] {
    const alternatives = this.parseAlternatives();
    if (this.position < this.text.length) throw new RegexSyntaxError('unbalanced parenthesis');
    return alternatives;
  }

  private parseAlternatives(): RegexNode[][] {
    const alternatives: RegexNode[][] = [this.parseSequence()];
    while (this.text[this.position] === '|') {
      this.position += 1;
      alternatives.push(this.parseSequence());
    }
    return alternatives;
  }

  private parseSequence(): RegexNode[] {
    const nodes: RegexNode[] = [];
    while (this.position < this.text.length) {
      const ch = this.text[this.position];
      if (ch === '|' || ch === ')') break;
      this.position += 1;
      if (ch === '\\') nodes.push(this.parseEscape());
      else if (ch === '[') nodes.push(this.parseClass());
      else if (ch === '*' || ch === '+' || ch === '?' || ch === '{') this.parseRepeat(ch, nodes);
      else if (ch === '.') nodes.push({kind: 'any'});
      else if (ch === '(') nodes.push(this.parseGroup());
      else if (ch === '^') nodes.push({kind: 'assertion', name: 'start'});
      else if (ch === '$') nodes.push({kind: 'assertion', name: 'end'});
      else nodes.push({kind: 'literal', code: ch.charCodeAt(0)});
    }
    return nodes;
  }

  private takeHex(count: number): number {
    const digits = this.text.slice(this.position, this.position + count);
    if (digits.length !== count || !HEX.test(digits)) throw new RegexSyntaxError('incomplete escape');
    this.position += count;
    return Number.parseInt(digits, 16);
  }

  private parseEscape(): RegexNode {
    if (this.position >= this.text.length) throw new RegexSyntaxError('bad escape (end of pattern)');
    const escaped = this.text[this.position];
    this.position += 1;
    if (escaped === 'A') return {kind: 'assertion', name: 'start'};
    if (escaped === 'Z') return {kind: 'assertion', name: 'end'};
    if (escaped === 'b') return {kind: 'assertion', name: 'boundary'};
    if (CATEGORY_ESCAPES.has(escaped)) return {kind: 'category', name: escaped};
    return {kind: 'literal', code: this.parseLiteralEscape(escaped)};
  }

  /** The code point of an escape that denotes one character. Other letters and digits are errors. */
  private parseLiteralEscape(escaped: string): number {
    const simple = SIMPLE_ESCAPES.get(escaped);
    if (simple !== undefined) return simple;
    if (escaped === 'x') return this.takeHex(2);
    if (escaped === 'u') return this.takeHex(4);
    if (ALNUM.test(escaped)) throw new RegexSyntaxError('bad escape');
    return escaped.charCodeAt(0);
  }

  private parseClassEscape(): ClassItem {
    if (this.position >= this.text.length) throw new RegexSyntaxError('bad escape (end of pattern)');
    const escaped = this.text[this.position];
    this.position += 1;
    if (CATEGORY_ESCAPES.has(escaped)) return {kind: 'category', name: escaped};
    if (escaped === 'b') return {kind: 'literal', code: 8};
    return {kind: 'literal', code: this.parseLiteralEscape(escaped)};
  }

  private parseClass(): RegexNode {
    const negate = this.text[this.position] === '^';
    if (negate) this.position += 1;
    const items: ClassItem[] = [];
    for (;;) {
      if (this.position >= this.text.length) throw new RegexSyntaxError('unterminated character set');
      const ch = this.text[this.position];
      this.position += 1;
      if (ch === ']' && items.length > 0) break;
      const first: ClassItem = ch === '\\' ? this.parseClassEscape() : {kind: 'literal', code: ch.charCodeAt(0)};
      if (this.text[this.position] !== '-') {
        items.push(first);
        continue;
      }
      this.position += 1; // The dash is a range operator unless it ends the set.
      if (this.position >= this.text.length) throw new RegexSyntaxError('unterminated character set');
      const that = this.text[this.position];
      this.position += 1;
      if (that === ']') {
        items.push(first, {kind: 'literal', code: 45});
        break;
      }
      const second: ClassItem = that === '\\' ? this.parseClassEscape() : {kind: 'literal', code: that.charCodeAt(0)};
      if (first.kind !== 'literal' || second.kind !== 'literal') throw new RegexSyntaxError('bad character range');
      if (second.code < first.code) throw new RegexSyntaxError('bad character range');
      items.push({kind: 'range', low: first.code, high: second.code});
    }
    return {kind: 'class', items, negate};
  }

  private parseRepeat(ch: string, nodes: RegexNode[]): void {
    let min = 0;
    let max: null | number = null;
    if (ch === '?') max = 1;
    else if (ch === '+') min = 1;
    else if (ch === '{') {
      if (this.text[this.position] === '}') {
        nodes.push({kind: 'literal', code: 123});
        return;
      }
      const start = this.position;
      let low = '';
      let high = '';
      while (DIGIT.test(this.text[this.position] ?? '')) low += this.text[this.position++];
      if (this.text[this.position] === ',') {
        this.position += 1;
        while (DIGIT.test(this.text[this.position] ?? '')) high += this.text[this.position++];
      } else {
        high = low;
      }
      if (this.text[this.position] !== '}') {
        nodes.push({kind: 'literal', code: 123});
        this.position = start;
        return;
      }
      this.position += 1;
      if (low) min = Number(low);
      if (high) {
        max = Number(high);
        if (max < min) throw new RegexSyntaxError('min repeat greater than max repeat');
      }
    }
    const item = nodes.at(-1);
    if (!item || item.kind === 'assertion') throw new RegexSyntaxError('nothing to repeat');
    if (item.kind === 'repeat') throw new RegexSyntaxError('multiple repeat');
    let lazy = false;
    if (this.text[this.position] === '?') {
      lazy = true;
      this.position += 1;
    } else if (this.text[this.position] === '+') {
      // Deviation: a possessive quantifier can only appear here through an empty quotation
      // between two quantifier characters. JavaScript has no equivalent, so it stays unsupported.
      throw new RegexSyntaxError('possessive repeat');
    }
    nodes[nodes.length - 1] = {kind: 'repeat', item, min, max, lazy};
  }

  private parseGroup(): RegexNode {
    let look: '' | '!' | '<!' | '<=' | '=' = '';
    if (this.text[this.position] === '?') {
      this.position += 1;
      const kind = this.text[this.position];
      this.position += 1;
      if (kind === ':') look = '';
      else if (kind === '=' || kind === '!') look = kind;
      else if (kind === '<' && (this.text[this.position] === '=' || this.text[this.position] === '!')) {
        look = this.text[this.position] === '=' ? '<=' : '<!';
        this.position += 1;
      } else throw new RegexSyntaxError('unsupported group extension');
    }
    this.depth += 1;
    if (this.depth > MAX_GROUP_DEPTH) throw new RegexSyntaxError('too deeply nested');
    const alternatives = this.parseAlternatives();
    this.depth -= 1;
    if (this.text[this.position] !== ')') throw new RegexSyntaxError('missing ), unterminated subpattern');
    this.position += 1;
    return {kind: 'group', look, alternatives};
  }
}

/** Hex escapes keep every literal unambiguous inside classes, where bare JavaScript syntax differs. */
function emitCode(code: number): string {
  const ch = String.fromCharCode(code);
  if (ALNUM.test(ch)) return ch;
  return code <= 0xff ? `\\x${code.toString(16).padStart(2, '0')}` : `\\u${code.toString(16).padStart(4, '0')}`;
}

function emitClassItem(item: ClassItem): string {
  if (item.kind === 'category') return `\\${item.name}`;
  if (item.kind === 'literal') return emitCode(item.code);
  return `${emitCode(item.low)}-${emitCode(item.high)}`;
}

function emitAlternatives(alternatives: RegexNode[][]): string {
  return alternatives.map((nodes) => nodes.map(emitNode).join('')).join('|');
}

function emitNode(node: RegexNode): string {
  switch (node.kind) {
    case 'any':
      return '[^]';
    case 'assertion':
      return node.name === 'start' ? '^' : node.name === 'end' ? '$' : String.raw`\b`;
    case 'category':
      return `\\${node.name}`;
    case 'class':
      return `[${node.negate ? '^' : ''}${node.items.map(emitClassItem).join('')}]`;
    case 'group':
      return `(?${node.look || ':'}${emitAlternatives(node.alternatives)})`;
    case 'literal':
      return emitCode(node.code);
    case 'repeat': {
      let quantifier: string;
      if (node.min === 0 && node.max === null) quantifier = '*';
      else if (node.min === 1 && node.max === null) quantifier = '+';
      else if (node.min === 0 && node.max === 1) quantifier = '?';
      else quantifier = `{${node.min}${node.max === node.min ? '' : `,${node.max ?? ''}`}}`;
      return `${emitNode(node.item)}${quantifier}${node.lazy ? '?' : ''}`;
    }
  }
}

/** A JavaScript regular expression for a whole-value test. A null source means the translation was rejected. */
export interface PortablePattern {
  source: string | null;
  flags: string;
}

/**
 * Translates a pattern to a JavaScript regular expression with whole-value semantics.
 * Returns null when the pattern or value is outside the portable grammar, and a null
 * source when the pattern is portable text that the regular expression syntax rejects.
 */
export function translatePortable(pattern: string, value: string): PortablePattern | null {
  const intermediate = translateToIntermediate(pattern, value);
  if (!intermediate) return null;
  const flags = intermediate.ignoreCase ? 'i' : '';
  try {
    const alternatives = new IntermediateParser(intermediate.text).parse();
    return {source: `^(?:${emitAlternatives(alternatives)})$`, flags};
  } catch (error) {
    if (error instanceof RegexSyntaxError) return {source: null, flags};
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------------------------

const STATUS_BY_CODE: Array<BatchStatus | undefined> = [undefined, 'MATCH', 'NO_MATCH', 'UNSUPPORTED'];

/**
 * The worker's code. It only ever receives translated patterns as data, never as part of its source.
 * Each result is stored as soon as it is known, so a terminated worker still reports what it finished.
 */
export const WORKER_SOURCE = `
const {parentPort, workerData} = require('node:worker_threads');
const {jobs, status} = workerData;
const compiled = new Map();
for (const [slot, source, flags, value] of jobs) {
  let code = 3;
  try {
    if (source !== null) {
      const key = flags + ':' + source;
      let expression = compiled.get(key);
      if (!expression) {
        expression = new RegExp(source, flags);
        compiled.set(key, expression);
      }
      code = expression.test(value) ? 1 : 2;
    }
  } catch {
    code = 3;
  }
  Atomics.store(status, slot, code);
}
parentPort.postMessage('done');
`;

/** Runs a batch in a worker thread that is always terminated before this returns. */
export const runBatchInWorker: BatchRunner = async (jobs, timeoutMs) => {
  const status = new Int8Array(new SharedArrayBuffer(jobs.length));
  const payload = jobs.map((job, index) => [index, job.source, job.flags, job.value]);
  let reason = '';
  let worker: undefined | Worker;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {jobs: payload, status},
        resourceLimits: {maxOldGenerationSizeMb: 256},
      });
    } catch {
      return {statuses: new Map(), reason: NOT_STARTED};
    }
    const running = worker;
    const outcome = await new Promise<'done' | 'failed' | 'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), Math.max(10, timeoutMs));
      running.once('message', () => resolve('done'));
      running.once('error', () => resolve('failed'));
      running.once('exit', (code) => resolve(code === 0 ? 'done' : 'failed'));
    });
    if (outcome === 'timeout') reason = TIME_LIMIT;
    else if (outcome === 'failed') reason = BATCH_FAILED;
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) await worker.terminate();
  }
  const statuses = new Map<number, BatchStatus>();
  for (const [index, job] of jobs.entries()) {
    const result = STATUS_BY_CODE[Atomics.load(status, index)];
    if (result) statuses.set(job.slot, result);
  }
  return {statuses, reason};
};

function utf8Size(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * Returns one answer per pair; patterns are only evaluated in a worker thread.
 *
 * Duplicate pairs are evaluated once per call. Input, per-batch and total time
 * limits are independent of the number of rules in a customer download. Neither
 * errors nor reasons contain pattern or value contents.
 */
export async function validatePatterns(
  pairs: ReadonlyArray<readonly [string, string]>,
  options: PatternOptions = {},
): Promise<PatternAnswer[]> {
  const limits = {...DEFAULT_PATTERN_LIMITS, ...options.limits};
  const runBatch = options.runBatch ?? runBatchInWorker;
  const started = performance.now();
  const answers: PatternAnswer[] = pairs.map(() => ({matched: null, reason: NOT_COMPLETED}));
  const jobs = new Map<number, [string, string]>();
  const duplicates = new Map<string, number[]>();
  let inputBytes = 0;
  for (const [index, pair] of pairs.entries()) {
    if (
      index >= limits.maxPairs ||
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[0] !== 'string' ||
      typeof pair[1] !== 'string'
    ) {
      answers[index] = {
        matched: null,
        reason: 'The local pattern input limit was exceeded or an exported value is unsupported.',
      };
      continue;
    }
    const [pattern, value] = pair;
    if (codePointLength(pattern) > limits.maxPattern || codePointLength(value) > limits.maxValue) {
      answers[index] = {matched: null, reason: 'The exported pattern or value exceeds the local validation limit.'};
      continue;
    }
    const key = JSON.stringify([pattern, value]);
    const existing = duplicates.get(key);
    if (existing) {
      existing.push(index);
      continue;
    }
    if (LONE_SURROGATE.test(pattern) || LONE_SURROGATE.test(value)) {
      answers[index] = {matched: null, reason: 'The exported pattern or value has an unsupported text encoding.'};
      continue;
    }
    const size = utf8Size(pattern) + utf8Size(value);
    if (inputBytes + size > limits.maxInputBytes) {
      answers[index] = {matched: null, reason: 'The local pattern input byte limit was exceeded.'};
      continue;
    }
    inputBytes += size;
    duplicates.set(key, [index]);
    jobs.set(index, [pattern, value]);
  }

  const portable: Array<[number, BatchJob]> = [];
  const unsupported = new Set<number>();
  for (const [index, [pattern, value]] of jobs) {
    const translated = translatePortable(pattern, value);
    if (translated) portable.push([index, {slot: index, source: translated.source, flags: translated.flags, value}]);
    else unsupported.add(index);
  }

  for (let offset = 0; offset < portable.length; offset += limits.batchSize) {
    const remaining = limits.totalTimeoutMs - (performance.now() - started);
    const batch = portable.slice(offset, offset + limits.batchSize);
    if (remaining <= 0) {
      for (const [index] of batch) {
        answers[index] = {matched: null, reason: 'The total local pattern evaluation time limit was reached.'};
      }
      continue;
    }
    let outcome: BatchOutcome;
    try {
      outcome = await runBatch(
        batch.map(([, job]) => job),
        Math.min(limits.batchTimeoutMs, remaining),
      );
    } catch {
      // Deviation: a failing runner is reported like a worker that could not start, with no details leaked.
      outcome = {statuses: new Map(), reason: NOT_STARTED};
    }
    for (const [index] of batch) {
      const result = outcome.statuses.get(index);
      if (result === 'MATCH' || result === 'NO_MATCH') answers[index] = {matched: result === 'MATCH', reason: ''};
      else if (result === 'UNSUPPORTED') unsupported.add(index);
      else answers[index] = {matched: null, reason: outcome.reason || CANNOT_EVALUATE};
    }
  }
  for (const index of unsupported) answers[index] = {matched: null, reason: UNSUPPORTED_PATTERN};
  for (const indices of duplicates.values()) {
    for (const index of indices.slice(1)) answers[index] = answers[indices[0]];
  }
  return answers;
}

/** One pattern against one value. */
export async function validatePattern(
  pattern: string,
  value: string,
  options: PatternOptions = {},
): Promise<PatternAnswer> {
  return (await validatePatterns([[pattern, value]], options))[0];
}
