/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {QUESTIONNAIRE_FIELDS, type CheckContext, type FieldDefinition} from './catalog.js';
import type {Evaluation, Segment} from './rules.js';
import {normalize, plainLines, segmentCell} from './text.js';
import type {
  QuestionnaireChatAnswer,
  QuestionnaireCheckResult,
  QuestionnaireDecisions,
  QuestionnaireDocument,
  QuestionnaireFieldResult,
  QuestionnaireFollowUp,
  QuestionnaireLine,
  QuestionnaireReviewItem,
} from './types.js';

/** Options for {@link checkQuestionnaire}. */
export interface CheckQuestionnaireOptions {
  /** Answers given in a chat. Each replaces the form's answer while the form still says what it said then. */
  answers?: QuestionnaireChatAnswer[];
  /** Decisions for fields the rules marked unsure, and extra review or follow-up items. */
  decisions?: QuestionnaireDecisions;
  /** The date to check against, for example for go-live dates in the past. Defaults to now. */
  today?: Date;
}

const OPEN_STATUSES = new Set(['incomplete', 'invalid', 'missing', 'unsure']);

function sameAnswer(a: string, b: string): boolean {
  const clean = (s: string) => {
    const n = normalize(s);
    return n === '(blank)' || n === '(blank' ? '' : n;
  };
  return clean(a) === clean(b);
}

function templateVersion(doc: QuestionnaireDocument): QuestionnaireCheckResult['templateVersion'] {
  if (doc.sections.length === 0) return 'unknown';
  const titles = doc.sections.map((s) => s.title).join('\n');
  const all = [
    titles,
    ...doc.sections.flatMap((s) => [
      ...s.notes,
      ...s.rows.flatMap((r) => [r.topic, r.whyItMatters, ...r.answer.map((l) => l.text)]),
    ]),
  ].join('\n');
  if (/shopper agent access|org details/i.test(titles) || /product slicing|sandbox expir/i.test(all)) return 'older';
  return 'current';
}

/** Split each row's answer cell into one segment per catalog field. */
function segmentsByField(doc: QuestionnaireDocument): {
  missingRefs: string[];
  segments: Map<string, Segment>;
  unmappedRefs: string[];
} {
  const byRef = new Map<string, FieldDefinition[]>();
  for (const f of QUESTIONNAIRE_FIELDS) byRef.set(f.ref, [...(byRef.get(f.ref) ?? []), f]);
  const rows = new Map<string, QuestionnaireLine[]>();
  const unmappedRefs: string[] = [];
  for (const section of doc.sections) {
    for (const row of section.rows) {
      if (!byRef.has(row.ref)) {
        if (!unmappedRefs.includes(row.ref)) unmappedRefs.push(row.ref);
        continue;
      }
      rows.set(row.ref, [...(rows.get(row.ref) ?? []), ...row.answer]);
    }
  }
  const segments = new Map<string, Segment>();
  const missingRefs: string[] = [];
  for (const [ref, fields] of byRef) {
    const lines = rows.get(ref);
    if (!lines) {
      missingRefs.push(ref);
      continue;
    }
    const parts = segmentCell(
      lines,
      fields.map((f) => ({id: f.id, patterns: f.anchors})),
    );
    for (const f of fields) {
      const part = parts.get(f.id) ?? {anchored: false, lines};
      segments.set(f.id, {...part, shared: fields.length > 1 && !part.anchored});
    }
  }
  return {segments, missingRefs, unmappedRefs};
}

/**
 * Check a questionnaire against the catalog of questions.
 *
 * Fields are checked in form order, so conditions such as "if third-party" see the final
 * answer of the field they depend on, after chat answers and decisions.
 */
export function checkQuestionnaire(
  doc: QuestionnaireDocument,
  options: CheckQuestionnaireOptions = {},
): QuestionnaireCheckResult {
  const today = options.today ?? new Date();
  const decisions = options.decisions ?? {};
  const {segments, missingRefs, unmappedRefs} = segmentsByField(doc);
  const final = new Map<
    string,
    {data?: Evaluation['data']; selected?: string[]; status: QuestionnaireFieldResult['status']}
  >();
  const ctx: CheckContext = {doc, today, get: (id) => final.get(id)};
  const fields: QuestionnaireFieldResult[] = [];
  const reviews: QuestionnaireReviewItem[] = [];
  const followUps: QuestionnaireFollowUp[] = [];

  for (const def of QUESTIONNAIRE_FIELDS) {
    const seg = segments.get(def.id);
    let evaluation: Evaluation;
    let source: QuestionnaireFieldResult['source'] = 'form';
    let chatAnswerIgnored: string | undefined;
    if (seg) {
      evaluation = def.evaluate(seg, ctx);
    } else {
      evaluation = {status: 'missing', formSays: '', reason: "This question isn't in the form.", toFill: def.toFill};
    }

    // The latest chat answer for this field, used while the form still says what it said then.
    const answer = (options.answers ?? [])
      .filter((a) => a.field === def.id || (a.field === '' && a.ref === def.ref))
      .at(-1);
    if (answer) {
      if (sameAnswer(evaluation.formSays, answer.formSaid)) {
        source = 'chat';
        if (answer.kind === 'open') {
          evaluation = {...evaluation, status: 'incomplete', reason: `Open: ${answer.answer}`, toFill: def.toFill};
        } else {
          const answered = def.evaluate({anchored: true, lines: plainLines(answer.answer)}, ctx);
          evaluation = {...answered, formSays: answered.formSays || answer.answer};
        }
      } else {
        chatAnswerIgnored = `The form changed since the chat answer on ${answer.date}, so the form's answer is used.`;
      }
    }

    const decision = decisions.fields?.[def.id];
    if (decision) {
      source = 'decision';
      evaluation = {
        ...evaluation,
        status: decision.status === 'not-applicable' ? evaluation.status : decision.status,
        reason: decision.reason ?? (decision.status === 'complete' ? undefined : evaluation.reason),
        toFill: decision.status === 'complete' ? undefined : (decision.toFill ?? evaluation.toFill),
        selected: decision.selected ?? evaluation.selected,
      };
    }

    let status: QuestionnaireFieldResult['status'] = evaluation.status;
    if (decision?.status === 'not-applicable') {
      status = 'not-applicable';
    } else if (def.appliesWhen) {
      const applies = def.appliesWhen(ctx, evaluation);
      if (applies === false || (applies === undefined && (def.whenUnknown ?? 'not-applicable') === 'not-applicable')) {
        status = 'not-applicable';
      }
    }

    // A question that doesn't apply, in a cell whose questions can't be told apart, has no answer of its own.
    if (status === 'not-applicable' && seg?.shared && source === 'form') evaluation = {...evaluation, formSays: ''};
    final.set(def.id, {status, selected: evaluation.selected, data: evaluation.data});
    const open = OPEN_STATUSES.has(status);
    fields.push({
      ref: def.ref,
      id: def.id,
      question: def.question,
      key: def.key,
      status,
      formSays: evaluation.formSays,
      ...(evaluation.selected?.length ? {selected: evaluation.selected} : {}),
      ...(open && evaluation.reason ? {reason: evaluation.reason} : {}),
      ...(open ? {toFill: evaluation.toFill ?? def.toFill} : {}),
      ask: def.ask,
      whyItMatters: def.whyItMatters,
      whereToFind: def.whereToFind,
      whomToAsk: def.whomToAsk,
      source,
      ...(chatAnswerIgnored ? {chatAnswerIgnored} : {}),
    });

    if (status === 'not-applicable') continue;
    for (const r of evaluation.reviews ?? []) {
      reviews.push({
        ref: def.ref,
        formSays: evaluation.formSays,
        action: r.action,
        whomToAsk: r.whomToAsk ?? def.whomToAsk,
      });
    }
    for (const f of evaluation.followUps ?? []) {
      followUps.push({ref: def.ref, area: f.area, formSays: evaluation.formSays, prepare: f.prepare});
    }
  }

  for (const ref of doc.secretRefs) {
    reviews.push({
      ref,
      formSays: '<provided, redacted>',
      action:
        "An API key, client secret, or token is written in the form. The form doesn't ask for one: remove it from the document.",
      whomToAsk: 'Whoever wrote it in',
    });
  }
  reviews.push(...(decisions.reviews ?? []));
  followUps.push(...(decisions.followUps ?? []));

  // Keep one copy of review items that say the same thing for the same ref.
  const seen = new Set<string>();
  const uniqueReviews = reviews.filter((r) => {
    const k = `${r.ref}|${r.action}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const applicable = fields.filter((f) => f.status !== 'not-applicable');
  const counts = {
    requiredToFill: applicable.filter((f) => f.key && f.status !== 'complete' && f.status !== 'unsure').length,
    otherToFill: applicable.filter((f) => !f.key && f.status !== 'complete' && f.status !== 'unsure').length,
    unsure: applicable.filter((f) => f.status === 'unsure').length,
    toReview: uniqueReviews.length,
    followUps: followUps.length,
    complete: applicable.filter((f) => f.status === 'complete').length,
    applicable: applicable.length,
  };

  return {
    status: applicable.some((f) => f.key && f.status !== 'complete') ? 'incomplete' : 'complete',
    templateVersion: templateVersion(doc),
    title: doc.title,
    checkedOn: today.toISOString().slice(0, 10),
    fields,
    reviews: uniqueReviews,
    followUps,
    secretRefs: doc.secretRefs,
    unmappedRefs,
    missingRefs,
    counts,
  };
}
