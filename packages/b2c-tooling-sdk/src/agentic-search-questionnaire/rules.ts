/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Building blocks for field checks. Each returns an Evaluation: a status, what the form says,
 * and a reason. Anything a rule can't read with confidence comes back as `unsure` with the
 * reason, so a person or agent decides instead of the rule guessing.
 */
import {
  hasContent,
  isNone,
  linesText,
  normalize,
  parseOptions,
  pendingPhrase,
  rangeFormat,
  stripTemplateText,
  tidy,
  type ParsedOption,
} from './text.js';
import type {QuestionnaireFieldStatus, QuestionnaireLine} from './types.js';

/** The part of an answer cell that belongs to one field. */
export interface Segment {
  /** True when the field's question text was found, so the segment holds only this field's answer. */
  anchored: boolean;
  lines: QuestionnaireLine[];
  /**
   * True when the cell holds other questions too and this one's question text wasn't found,
   * so the segment may hold other questions' answers. Choices that aren't this question's are
   * then ignored instead of making the answer unclear.
   */
  shared?: boolean;
}

/** Result of one field check before applicability and decisions are applied. */
export interface Evaluation {
  status: Exclude<QuestionnaireFieldStatus, 'not-applicable'>;
  formSays: string;
  selected?: string[];
  reason?: string;
  toFill?: string;
  /** Extra values a check extracted, used by other checks and review rules. */
  data?: Record<string, number | string | string[] | undefined>;
  /** Answers to review: filled in, but needing a change or a plan. */
  reviews?: Array<{action: string; whomToAsk?: string}>;
  /** Answers that differ from the reference configuration. */
  followUps?: Array<{area: string; prepare: string}>;
}

/** One choice a question offers. */
export interface OptionDef {
  value: string;
  /** Matched against the option's label. */
  match: RegExp;
  /** For "Other" options: the label must be followed by a name. */
  other?: boolean;
}

export const YES_NO: OptionDef[] = [
  {value: 'yes', match: /^\s*yes\b/i},
  {value: 'no', match: /^\s*no\b/i},
];

/** Colors the template already uses on every option, so they don't mark a selection. */
const BASE_FILLS = new Set([undefined, '', 'auto', 'fff2cc', 'ffffff', 'white', 'none', 'mixed']);

function emphasized(o: ParsedOption): boolean {
  return o.bold || !BASE_FILLS.has(o.fill);
}

/** What a choice question's answer says. */
export interface ChoiceRead {
  selected: string[];
  /** How the selection was read: a ticked box, formatting, strikethrough, typed text, or one option left. */
  basis?: 'deletion' | 'formatting' | 'marker' | 'strike' | 'text';
  /** A reason the selection is unclear, when it is. */
  unclear?: string;
  /** The name given with an "Other" option. */
  otherName?: string;
  /** Text that isn't an option: details, notes, or free-form answers. */
  extra: string;
  /** Number of this question's options found in the segment. */
  found: number;
}

/** Remove the option label from the option text, leaving any details written after it. */
export function remainder(text: string, def: OptionDef): string {
  return text.replace(new RegExp(def.match.source, 'i'), ' ');
}

/** Read which options of a choice question are selected. */
export function readChoice(
  seg: Segment,
  defs: OptionDef[],
  opts: {multi?: boolean; placeholders?: Array<RegExp | string>} = {},
): ChoiceRead {
  const parsed = parseOptions(seg.lines);
  const {options} = parsed;
  let {freeText} = parsed;
  if (!options.some((o) => defs.some((d) => d.match.test(o.text)))) {
    // No checkboxes: when two or more lines each start with one of this question's options, read
    // them as options, so a choice shown by highlight, bold, strikethrough, or deletion counts.
    const optionLines = seg.lines.filter((l) => defs.some((d) => d.match.test(l.text)));
    if (optionLines.length > 1) {
      for (const l of optionLines)
        options.push({state: 'unchecked', text: l.text, ...rangeFormat(l, 0, l.text.length)});
      freeText = seg.lines
        .filter((l) => !optionLines.includes(l))
        .map((l) => l.text)
        .join('\n');
    }
  }
  const ours: Array<{def: OptionDef; o: ParsedOption}> = [];
  // In a shared segment, text outside this question's options may answer another question.
  const extras: string[] = [seg.shared ? '' : freeText];
  const unknownChecked: string[] = [];
  for (const o of options) {
    const def = defs.find((d) => d.match.test(o.text));
    if (def) {
      ours.push({o, def});
      extras.push(def.other ? '' : remainder(o.text, def));
    } else if (!seg.shared) {
      extras.push(o.text);
      if (o.state === 'checked' && hasContent(o.text)) unknownChecked.push(tidy(o.text));
    }
  }
  const extra = tidy(stripTemplateText(extras.join('\n'), opts.placeholders));
  // Typed answers are still read from a shared segment's text, but the rest of it isn't kept as details.
  const typedText = seg.shared ? tidy(stripTemplateText(`${extra}\n${freeText}`, opts.placeholders)) : extra;
  const result: ChoiceRead = {selected: [], extra, found: ours.length};

  const pick = (items: typeof ours, basis: ChoiceRead['basis']) => {
    result.selected = [...new Set(items.map((i) => i.def.value))];
    result.basis = basis;
    const other = items.find((i) => i.def.other);
    if (other) {
      result.otherName = tidy(remainder(other.o.text, other.def).replaceAll(/please specify|specify|_+|:/gi, ' '));
    }
  };

  if (ours.some((i) => i.o.state === 'unclear')) {
    result.unclear = 'A checkbox is marked with a symbol that could mean either ticked or not ticked.';
    return result;
  }
  const live = ours.filter((i) => !i.o.strike);
  const checked = live.filter((i) => i.o.state === 'checked');
  if (checked.length > 0) {
    pick(checked, 'marker');
  } else if (live.length > 0) {
    const marked = live.filter((i) => emphasized(i.o));
    const struck = ours.length - live.length;
    if (marked.length > 0 && marked.length < live.length) {
      pick(marked, 'formatting');
    } else if (struck > 0 && live.length === 1) {
      pick(live, 'strike');
    } else if (new Set(live.map((i) => `${i.o.bold}|${i.o.fill}`)).size > 1) {
      result.unclear = 'The options are formatted differently, but none is ticked, bold, or highlighted.';
    } else if (
      live.length === 1 &&
      unknownChecked.length === 0 &&
      defs.filter((d) => !d.other).length > 1 &&
      seg.anchored
    ) {
      pick(live, 'deletion');
    }
  }
  if (result.selected.length === 0 && !result.unclear && typedText) {
    // Typed answers, such as "Yes" or "SFRA", with no checkbox.
    const n = normalize(typedText);
    const typed = defs.filter(
      (d) => !d.other && new RegExp(d.match.source.replace(/^\^\\s\*/, String.raw`\b`), 'i').test(n),
    );
    const isYesNo = defs === YES_NO || defs.every((d) => d.value === 'yes' || d.value === 'no');
    if (isYesNo) {
      const word = n.match(/^(yes|no)\b/)?.[1];
      if (word) result.selected = [word];
    } else if (typed.length > 0) {
      result.selected = typed.map((d) => d.value);
    }
    if (result.selected.length > 0) result.basis = 'text';
  }
  if (result.selected.length === 0 && !result.unclear && unknownChecked.length > 0) {
    result.unclear = `The ticked option "${unknownChecked[0]}" isn't one of this question's choices.`;
  }
  return result;
}

/** Text of a segment with checkbox options left out. */
export function segmentText(seg: Segment, placeholders: Array<RegExp | string> = []): string {
  return tidy(stripTemplateText(linesText(seg.lines), placeholders));
}

/** What the form says for a choice: the selected options and any details, for the report. */
export function describeChoice(read: ChoiceRead, labels: Record<string, string>): string {
  const parts: string[] = [];
  if (read.selected.length > 0)
    parts.push(
      read.selected
        .map((v) => (v === 'other' && read.otherName ? `Other: ${read.otherName}` : (labels[v] ?? v)))
        .join(', '),
    );
  if (read.extra) parts.push(read.extra.replaceAll('\n', ' '));
  return parts.join('. ');
}

/** Status for a choice question. */
export function choiceEvaluation(
  read: ChoiceRead,
  labels: Record<string, string>,
  opts: {multi?: boolean; toFill: string},
): Evaluation {
  const formSays = describeChoice(read, labels);
  const base = {formSays, selected: read.selected};
  if (read.unclear) return {...base, status: 'unsure', reason: read.unclear, toFill: opts.toFill};
  if (read.selected.length === 0) {
    if (read.extra && hasContent(read.extra)) {
      const pending = pendingPhrase(read.extra);
      if (pending) return {...base, status: 'incomplete', reason: `The answer says "${pending}".`, toFill: opts.toFill};
      return {
        ...base,
        status: 'unsure',
        reason: 'No option is ticked, but there is text in the answer. Read it to see which option it means.',
        toFill: opts.toFill,
      };
    }
    return {...base, status: 'missing', reason: 'No option is selected.', toFill: opts.toFill};
  }
  if (!opts.multi && read.selected.length > 1) {
    return {...base, status: 'invalid', reason: 'More than one option is selected. Pick one.', toFill: opts.toFill};
  }
  if (read.basis === 'deletion') {
    return {
      ...base,
      status: 'unsure',
      reason: `Only "${labels[read.selected[0]] ?? read.selected[0]}" is left; the other options were deleted, and its box isn't ticked. Check that it's the answer.`,
      toFill: opts.toFill,
    };
  }
  if (read.selected.includes('other') && !read.otherName) {
    return {
      ...base,
      status: 'incomplete',
      reason: '"Other" is selected, but no name is given.',
      toFill: 'Name the other option.',
    };
  }
  const pending = pendingPhrase(read.extra);
  if (pending) return {...base, status: 'incomplete', reason: `The answer says "${pending}".`, toFill: opts.toFill};
  return {...base, status: 'complete'};
}

/** A yes/no question, optionally needing details for one of the answers. */
export function yesNoEvaluation(
  seg: Segment,
  opts: {detailsWhen?: 'no' | 'yes'; placeholders?: Array<RegExp | string>; toFill: string; detailsToFill?: string},
): Evaluation {
  const read = readChoice(seg, YES_NO, {placeholders: opts.placeholders});
  const evaluation = choiceEvaluation(read, {yes: 'Yes', no: 'No'}, {toFill: opts.toFill});
  if (evaluation.status !== 'complete') return evaluation;
  const answer = read.selected[0];
  if (opts.detailsWhen && answer === opts.detailsWhen && !hasContent(read.extra)) {
    return {
      ...evaluation,
      status: 'incomplete',
      reason: `The answer is ${answer === 'yes' ? 'Yes' : 'No'}, but the details the form asks for are missing.`,
      toFill: opts.detailsToFill ?? 'Add the details the form asks for.',
    };
  }
  return {...evaluation, data: {details: read.extra}};
}

/** A free-text answer. `none` answers count as complete unless `allowNone` is false. */
export function textEvaluation(
  seg: Segment,
  opts: {allowNone?: boolean; placeholders?: Array<RegExp | string>; toFill: string},
): Evaluation {
  const text = segmentText(seg, opts.placeholders);
  if (!hasContent(text))
    return {
      status: 'missing',
      formSays: '',
      reason: 'Blank, or the placeholder text is unchanged.',
      toFill: opts.toFill,
    };
  const pending = pendingPhrase(text);
  if (pending)
    return {status: 'incomplete', formSays: text, reason: `The answer says "${pending}".`, toFill: opts.toFill};
  if (opts.allowNone === false && isNone(text))
    return {status: 'invalid', formSays: text, reason: 'This question needs a value, not "none".', toFill: opts.toFill};
  return {status: 'complete', formSays: text};
}

/** Combine several statuses: the worst wins. */
export function worst(statuses: Array<Evaluation['status']>): Evaluation['status'] {
  const order: Array<Evaluation['status']> = ['missing', 'invalid', 'incomplete', 'unsure', 'complete'];
  if (statuses.length === 0) return 'missing';
  if (statuses.every((s) => s === 'missing')) return 'missing';
  const nonMissing = statuses.filter((s) => s !== 'missing');
  if (nonMissing.length < statuses.length) return nonMissing.includes('invalid') ? 'invalid' : 'incomplete';
  for (const s of order) if (statuses.includes(s)) return s;
  return 'complete';
}
