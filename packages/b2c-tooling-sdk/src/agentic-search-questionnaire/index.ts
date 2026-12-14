/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Reading and checking the Agentic Commerce Search discovery questionnaire.
 *
 * Reads a filled-in questionnaire (.docx, .html, or Markdown), checks every question against the
 * current template (placeholder text, checkboxes, realm and site ID formats, and which questions
 * apply), and writes a shareable HTML report and a completed copy in HTML and Word formats.
 *
 * Checks are tolerant: an answer the rules can't read with confidence is reported as `unsure`
 * with a reason, so a person or agent decides and passes the decision back with
 * {@link QuestionnaireDecisions}.
 *
 * Storefront usernames and passwords are kept as written, because the form asks for them. API
 * keys, client secrets, and tokens, which it does not ask for, are replaced with
 * `<provided, redacted>` when the form is read and never appear in any output.
 *
 * @example
 * ```typescript
 * import {checkQuestionnaire, readQuestionnaire, renderReport} from '@salesforce/b2c-tooling-sdk/agentic-search-questionnaire';
 *
 * const doc = await readQuestionnaire('questionnaire.docx');
 * const result = checkQuestionnaire(doc);
 * const html = renderReport(result, {sourceName: 'questionnaire.docx'});
 * ```
 *
 * @beta
 * @module agentic-search-questionnaire
 */
export {
  readQuestionnaire,
  parseQuestionnaire,
  questionnaireToMarkdown,
  QuestionnaireReadError,
  REDACTED,
} from './reader.js';
export {checkQuestionnaire} from './check.js';
export type {CheckQuestionnaireOptions} from './check.js';
export {parseChatAnswers} from './answers.js';
export {renderReport, nextReportPath} from './report.js';
export type {RenderReportOptions} from './report.js';
export {buildCompletedCopy, renderCompletedHtml, buildCompletedDocx} from './completed.js';
export type {BuildCompletedCopyOptions, CompletedBlock, CompletedCopy} from './completed.js';
export type {
  QuestionnaireChatAnswer,
  QuestionnaireCheckResult,
  QuestionnaireCounts,
  QuestionnaireDecisions,
  QuestionnaireDocument,
  QuestionnaireFieldResult,
  QuestionnaireFieldStatus,
  QuestionnaireFollowUp,
  QuestionnaireLine,
  QuestionnaireReviewItem,
  QuestionnaireRow,
  QuestionnaireSection,
  QuestionnaireSpan,
} from './types.js';
