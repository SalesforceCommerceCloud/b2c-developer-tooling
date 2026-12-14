/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/** Formatting applied to part of a line, by character offset. */
export interface QuestionnaireSpan {
  from: number;
  to: number;
  bold: boolean;
  /** Background or highlight color, lowercase hex or a Word highlight name. */
  fill?: string;
  strike: boolean;
}

/** One paragraph of an answer cell. */
export interface QuestionnaireLine {
  text: string;
  /** Formatting runs. Empty for plain-text sources. */
  spans: QuestionnaireSpan[];
}

/** One row of a section table: a question and its answer. */
export interface QuestionnaireRow {
  ref: string;
  topic: string;
  whyItMatters: string;
  answer: QuestionnaireLine[];
}

/** One section of the form: a heading, any notes above its table, and the table rows. */
export interface QuestionnaireSection {
  title: string;
  notes: string[];
  /** The table's header cells, for example Ref, Topic, Why It Matters, Answer / Comments. */
  header: string[];
  rows: QuestionnaireRow[];
}

/**
 * A questionnaire read from a .docx, .html, or Markdown file.
 *
 * API keys, client secrets, and tokens are already replaced with `<provided, redacted>`
 * (storefront usernames and passwords are kept, because the form asks for them), and preparer notes
 * (lines starting with TO DO or TO-DO) are removed.
 */
export interface QuestionnaireDocument {
  format: 'docx' | 'html' | 'markdown';
  title: string;
  /** Text outside the section tables, such as the introduction. */
  intro: string[];
  sections: QuestionnaireSection[];
  /** Refs whose answers had an API key, client secret, or token written in them. */
  secretRefs: string[];
}

/** Status of one field after the checks. `unsure` means a person or agent has to decide. */
export type QuestionnaireFieldStatus = 'complete' | 'incomplete' | 'invalid' | 'missing' | 'not-applicable' | 'unsure';

/** Result of checking one catalog field. */
export interface QuestionnaireFieldResult {
  ref: string;
  id: string;
  question: string;
  /** Key fields are required: the form is complete only when every Key field that applies is complete. */
  key: boolean;
  status: QuestionnaireFieldStatus;
  /** The answer as written in the form for this field, with placeholders and template text removed. */
  formSays: string;
  /** Selected options, for choice and yes/no questions. */
  selected?: string[];
  /** Why the field has this status, or what the rule couldn't decide. */
  reason?: string;
  /** What to fill in or fix. */
  toFill?: string;
  /** The question to ask when working through the field in a chat. */
  ask?: string;
  whyItMatters: string;
  whereToFind: string;
  whomToAsk: string;
  /** Where the value came from. */
  source: 'chat' | 'decision' | 'form';
  /** Set when an answer from the chat was ignored because the form changed since. */
  chatAnswerIgnored?: string;
}

/** An answer that is filled in but needs a change or a plan. */
export interface QuestionnaireReviewItem {
  ref: string;
  formSays: string;
  action: string;
  whomToAsk: string;
}

/** An answer that differs from the configuration Agentic Commerce Search is designed around. */
export interface QuestionnaireFollowUp {
  ref: string;
  area: string;
  formSays: string;
  prepare: string;
}

/** Counts shown at the top of the report. */
export interface QuestionnaireCounts {
  requiredToFill: number;
  otherToFill: number;
  unsure: number;
  toReview: number;
  followUps: number;
  complete: number;
  applicable: number;
}

/** Result of checking a questionnaire. */
export interface QuestionnaireCheckResult {
  /** `complete` when every Key field that applies is complete and none is unsure. */
  status: 'complete' | 'incomplete';
  templateVersion: 'current' | 'older' | 'unknown';
  title: string;
  checkedOn: string;
  fields: QuestionnaireFieldResult[];
  reviews: QuestionnaireReviewItem[];
  followUps: QuestionnaireFollowUp[];
  /** Refs whose answers had an API key, client secret, or token written in them. */
  secretRefs: string[];
  /** Refs found in the form that aren't in the catalog. Kept as additional information. */
  unmappedRefs: string[];
  /** Catalog refs that weren't found in the form. */
  missingRefs: string[];
  counts: QuestionnaireCounts;
}

/** An answer given in the chat, read from answers-from-chat.md. */
export interface QuestionnaireChatAnswer {
  date: string;
  ref: string;
  field: string;
  question: string;
  /** What the form said when the answer was given. The answer is used only while the form still says this. */
  formSaid: string;
  kind: 'added' | 'corrected' | 'open';
  answer: string;
  givenBy: string;
}

/**
 * Decisions an agent or person made after reading the check result: statuses for
 * fields the rules marked unsure, and review or follow-up items the rules can't detect.
 */
export interface QuestionnaireDecisions {
  fields?: Record<
    string,
    {
      status: Exclude<QuestionnaireFieldStatus, 'unsure'>;
      reason?: string;
      toFill?: string;
      /** Selected options, when the decision is about which option the form means. */
      selected?: string[];
    }
  >;
  reviews?: QuestionnaireReviewItem[];
  followUps?: QuestionnaireFollowUp[];
}
