/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Offline, action-focused HTML and CSV reports for native Business Manager exports.
 *
 * The files are written byte for byte as the reference implementation writes
 * them, so reports from both can be compared directly.
 *
 * @internal
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import {CHECK_DEFINITIONS} from './check-definitions.js';
import {sorted, type Comparable} from './utils.js';
import type {ReviewScope} from './engine.js';
import {GROUPS, prioritySortKey} from './priorities.js';

/** The largest total size of the report files, in bytes. */
export const MAX_REPORT_BYTES = 32_000_000;
const EXAMPLE_LIMIT = 10;
const TEXT_LIMIT = 4000;

/** The counts of one check, as written to the report. */
export interface ReportScopeInput {
  unit?: string;
  affected_count?: null | number;
  assessed_count?: null | number;
  occurrence_count?: number;
  excluded_count?: null | number;
  percentage?: null | number;
  basis?: string;
  catalog_ids?: string[];
  site_ids?: string[];
  locales?: string[];
  affected_attribute_ids?: string[];
  scope_notes?: string[];
}

/** The parts of a serialized check that the report reads. */
export interface ReportCheckInput {
  error_code?: string;
  title?: string;
  group?: string;
  status?: string;
  description?: string;
  priority: 'BLOCKING' | 'WARNING';
  findings?: Array<{examples?: string[]; count?: number}>;
  missing_inputs?: string[];
  affected_scope?: null | ReportScopeInput;
  customer_advice: {action_kind: string; importance?: null | string; potential_impact: string};
}

/** One affected identifier for the separate CSV. */
export interface AffectedRowInput {
  priority?: string;
  title?: string;
  error_code?: string;
  product_id?: string;
  catalog_id?: string;
  site_id?: string;
  attribute_id?: string;
  locale?: string;
  unit?: string;
  entity_id?: string;
  source?: string;
}

/** The parts of the review result that the report reads. */
export interface ReportInput {
  tool_version?: string;
  source_commit?: null | string;
  generated_at?: string;
  site_id?: null | string;
  checks?: ReportCheckInput[];
  input_warnings?: Array<{code?: string; detail?: string; action?: string; next_step?: string}>;
  affected_entities_file?: null | string;
  affected_entities_omitted_checks?: Array<{title: string}>;
  _affected_entities?: AffectedRowInput[];
  review_scope?: Partial<ReviewScope>;
  assessment_complete?: boolean;
}

/** One action per failed or reviewed check, as the report lists it. */
export interface FindingRow {
  error_code: string;
  title: string;
  group: string;
  priority: 'BLOCKING' | 'WARNING';
  steps: string[];
  description: string;
  recommendation: string;
  advice: ReportCheckInput['customer_advice'];
  affected_scope: ReportScopeInput;
  coverage_notes: string[];
  examples: string[];
  more_examples: boolean;
  affected_count: number;
  anchor: string;
}

/** Converts a string to readable text, truncated to `limit` characters. If truncated, ellipsis are added. */
function text(value: unknown, limit = TEXT_LIMIT): string {
  const result = String(value ?? '');
  if ([...result].length <= limit) return result;
  return Array.from(result).slice(0, limit).join('') + '…';
}

/** Escapes text for HTML, including both quote characters. */
export function htmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');
}

/** Escapes any value for HTML after bounding its length. */
export function escapeHtml(value: unknown): string {
  return htmlEscape(text(value));
}

/** Formats a whole number with thousands separators. */
function grouped(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function plural(count: number, suffix = 's'): string {
  return count === 1 ? '' : suffix;
}

const PRIORITY_ORDER = {BLOCKING: 0, WARNING: 1};

function findingOrder(row: Omit<FindingRow, 'anchor'>): Comparable {
  return [PRIORITY_ORDER[row.priority], prioritySortKey(row)];
}

/** One action per failed or reviewed check; successful checks stay out. */
export function findingRows(result: ReportInput): FindingRow[] {
  const rows: Array<Omit<FindingRow, 'anchor'>> = [];
  for (const check of result.checks ?? []) {
    const definition = CHECK_DEFINITIONS.get(String(check.error_code ?? ''));
    if (definition === undefined) continue;
    if (check.status !== 'failed' && check.status !== 'review') continue;

    const findings = check.findings ?? [];
    const examples = [
      ...new Set(
        findings.flatMap((finding) => (finding.examples ?? []).filter(Boolean).map((example) => text(example, 800))),
      ),
    ];
    const count = findings.reduce((total, finding) => total + Math.max(0, Math.trunc(finding.count ?? 0)), 0);
    rows.push({
      error_code: definition.errorCode,
      title: String(check.title || 'Review this finding'),
      group: String(check.group ?? 'Review'),
      priority: check.priority,
      steps: [...definition.steps],
      description: String(check.description ?? ''),
      recommendation: definition.recommendation,
      advice: check.customer_advice,
      affected_scope: check.affected_scope || {},
      coverage_notes: [...new Set((check.missing_inputs ?? []).filter(Boolean))],
      examples: examples.slice(0, EXAMPLE_LIMIT),
      more_examples: examples.length > EXAMPLE_LIMIT || count > Math.min(examples.length, EXAMPLE_LIMIT),
      affected_count: count,
    });
  }
  return sorted(rows, (row) => findingOrder(row)).map((row, index) => ({
    ...row,
    anchor: `finding-${index}`,
  }));
}

function missingChecks(result: ReportInput): ReportCheckInput[] {
  const required = new Set(result.review_scope?.incomplete_check_ids ?? []);
  return (result.checks ?? []).filter(
    (check) =>
      check.status === 'not_assessed' ||
      check.status === 'partial' ||
      (required.has(check.error_code ?? '') && (check.missing_inputs ?? []).length > 0),
  );
}

function reviewStatus(result: ReportInput, rows: FindingRow[]): [string, string] {
  if (!result.checks?.length) {
    return [
      'Review Status: Incomplete',
      'No validation results are available. Supply the required BM exports and run the tool again.',
    ];
  }
  const count = rows.length;
  const missing = missingChecks(result).length;
  if (result.assessment_complete === false) {
    let findings = 'No issues were found in the checks completed so far.';
    if (count) {
      const parts: string[] = [];
      for (const [priority, label] of [
        ['BLOCKING', 'blocking finding'],
        ['WARNING', 'warning'],
      ] as const) {
        const total = rows.filter((row) => row.priority === priority).length;
        if (total) parts.push(`${total} ${label}${plural(total)} need${total === 1 ? 's' : ''} review.`);
      }
      findings = parts.join(' ');
    }
    const required = result.review_scope?.incomplete_check_ids ?? [];
    const gaps = result.review_scope?.scope_gaps ?? [];
    let remaining: string;
    if (required.length) {
      remaining = ` ${required.length} check${plural(required.length)} need${required.length === 1 ? 's' : ''} information.`;
    } else if (gaps.length) {
      remaining = ' ' + gaps[0];
    } else {
      remaining = ' The selected site or product scope is not yet fully confirmed.';
    }
    return ['Review Status: Incomplete', findings + remaining];
  }
  if (count) {
    let suffix = '';
    if (missing && result.assessment_complete === true) {
      suffix = ' Additional checks are outside the completed review; see the coverage limitations below.';
    } else if (missing) {
      suffix = ` Another ${missing} check${plural(missing)} need${missing === 1 ? 's' : ''} more information.`;
    }
    return [
      `${count} item${plural(count)} need${count === 1 ? 's' : ''} attention`,
      'Review the observations below and confirm the intended BM setup before making changes.' + suffix,
    ];
  }
  if (result.assessment_complete === true) {
    return [
      'Export review completed',
      'No findings were produced in the selected review.' +
        (missing ? ' Additional checks remain incomplete; see the coverage limitations below.' : '') +
        ' This does not certify overall Agentic Commerce Search readiness or model quality.',
    ];
  }
  if (missing) {
    return [
      'More information is needed',
      `No issues were found in the completed checks. ${missing} check${plural(missing)} could not be completed; see what information is still needed below.`,
    ];
  }
  if (result.input_warnings?.length) {
    return [
      'Export details need confirmation',
      'No issues were found in the completed checks. Review the export details below before interpreting the results for your site.',
    ];
  }
  return [
    'No issues found in completed checks',
    'Keep this report with your onboarding notes. The checks cover the supplied exports, not business-policy requirements; they do not certify overall Agentic Commerce Search readiness.',
  ];
}

function htmlList(values: string[]): string {
  return '<ul>' + values.map((value) => `<li>${escapeHtml(value)}</li>`).join('') + '</ul>';
}

const UNIT_LABELS: Record<string, string> = {
  products: 'products',
  product_families: 'product families',
  product_definitions: 'product definitions',
  source_product_definitions: 'product definitions',
  inventory_records: 'stock records',
  price_records: 'price entries',
  inventory_product_ids: 'stock-managed products',
  inventory_settings: 'stock settings',
  price_entries: 'price entries',
  price_product_ids: 'chain/product pairs',
  pricebooks: 'price books',
  attributes: 'attributes',
  category_assignments: 'category assignments',
  locales: 'locales',
  categories: 'categories',
  settings: 'settings',
  attribute_values: 'attribute values',
};

const SINGULAR_UNITS: Record<string, string> = {
  'product families': 'product family',
  categories: 'category',
  'price entries': 'price entry',
};

/** The assessed portion of a partial check, without implying complete coverage. */
export function partialAssessmentSummary(scope: ReportScopeInput): string {
  const assessed = scope.assessed_count ?? 0;
  const unit = UNIT_LABELS[scope.unit ?? ''] ?? 'entities';
  const label = assessed === 1 ? (SINGULAR_UNITS[unit] ?? unit) : unit;
  return `No issues found in ${grouped(assessed)} ${label}; however, other comparisons remain unverified.`;
}

/**
 * How much of the data a flagged check affects, as the report states it:
 * a title such as `12 of 340 products checked (3.53%)` and a note on
 * occurrences or an unknown population (empty when there is nothing to add).
 */
export function affectedExtent(row: FindingRow): [string, string] {
  const scope = row.affected_scope;
  const affected = scope.affected_count;
  const assessed = scope.assessed_count;
  const unit = scope.unit === undefined ? undefined : UNIT_LABELS[scope.unit];
  if (affected === undefined || affected === null || !unit) {
    const count = row.affected_count;
    return [
      `${grouped(count)} reported occurrence${plural(count)}`,
      'Product impact is not quantified for this check.',
    ];
  }
  const singular = SINGULAR_UNITS[unit] ?? unit.slice(0, -1);
  let title = `${grouped(affected)} ${affected === 1 ? singular : unit}`;
  if (assessed !== undefined && assessed !== null) {
    title = `${grouped(affected)} of ${grouped(assessed)} ${unit} checked`;
    if (scope.percentage !== undefined && scope.percentage !== null) title += ` (${percentageLabel(scope)})`;
  }
  let note = '';
  const occurrences = scope.occurrence_count ?? row.affected_count;
  if (occurrences !== affected) note += ` ${grouped(occurrences)} occurrences.`;
  if (assessed === undefined || assessed === null) note += ' The complete applicable population is unknown.';
  return [title, note.trim()];
}

/** The share of assessed entities that are affected, as shown to the reader. */
export function percentageLabel(scope: ReportScopeInput): string {
  const percentage = scope.percentage;
  if (percentage === undefined || percentage === null) return '';
  if (scope.affected_count && scope.assessed_count && (scope.affected_count * 100) / scope.assessed_count < 0.01) {
    return '<0.01%';
  }
  return percentage.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + '%';
}

function rowBody(row: FindingRow): string {
  const examples = row.examples;
  let sample = examples.length ? htmlList(examples) : '<p>No individual examples were available for this finding.</p>';
  if (row.more_examples) sample += '<p class=muted>More examples exist; up to 10 are shown here.</p>';
  const [extentTitle, extentNote] = affectedExtent(row);
  const counts = `<p><strong>${escapeHtml(extentTitle)}</strong><br><span class="muted">${escapeHtml(extentNote)}</span></p>`;
  const coverage = row.coverage_notes.length ? '<h4>What still needs checking</h4>' + htmlList(row.coverage_notes) : '';
  const scope = row.affected_scope;
  const context: string[] = [];
  for (const [key, label] of [
    ['catalog_ids', 'Catalogs'],
    ['site_ids', 'Sites'],
    ['locales', 'Locales'],
    ['affected_attribute_ids', 'Attributes'],
  ] as const) {
    const values = scope[key];
    if (values?.length) context.push(`${label}: ${values.join(', ')}`);
  }
  if (scope.basis) context.push(String(scope.basis));
  for (const note of scope.scope_notes ?? []) if (!row.coverage_notes.includes(note)) context.push(note);
  if (scope.excluded_count !== undefined && scope.excluded_count !== null) {
    context.push(`${grouped(scope.excluded_count)} source entities were outside this check’s assessed scope.`);
  }
  const scopeDetail = context.length ? '<h4>Scope of these counts</h4>' + htmlList(context) : '';
  const steps = [...new Set(row.steps)];
  return (
    '<div class="action-body"><div><h3>What to do in Business Manager</h3><ol>' +
    steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('') +
    '</ol>' +
    '<p>After correcting a confirmed issue, download fresh exports and run the tool again.</p></div>' +
    '<div><h3>What was observed</h3>' +
    htmlList([row.description]) +
    counts +
    '<h4>Examples</h4>' +
    sample +
    coverage +
    scopeDetail +
    `<p class="reference">Error code: <code>${escapeHtml(row.error_code)}</code></p>` +
    '</div><p class="support">If you cannot confirm or correct the cause in Business Manager, share this error code, the examples and this report with your Salesforce representative or Commerce Cloud engineer.</p></div>'
  );
}

const ACTION_LABELS: Record<string, string> = {
  verify_exports: 'Verify exports',
  review_in_bm: 'Review',
  check_in_bm: 'Check in Business Manager',
};

function* actionTable(rows: FindingRow[]): Generator<string> {
  if (!rows.length) return;
  yield '<div class="table-wrap"><table class="worklist"><thead><tr><th>Severity</th><th>Finding and next action</th><th>Affected scope</th><th>Potential impact</th></tr></thead><tbody>';
  for (const row of rows) {
    const badge = row.priority === 'BLOCKING' ? 'high' : 'medium';
    const actionLabel = ACTION_LABELS[row.advice.action_kind] ?? 'Review';
    const [extentTitle, extentNote] = affectedExtent(row);
    yield '<tr><td colspan="4"><details id="' +
      row.anchor +
      '"><summary><span class="action-row">' +
      `<span><span class="priority ${badge}">${escapeHtml(row.priority)}</span><small>${escapeHtml(actionLabel)}</small></span>` +
      `<span class="action-title">${escapeHtml(row.title)}<span class="next-step">${escapeHtml(row.recommendation)}</span><small>Expand for steps and examples</small></span>` +
      `<span class="extent">${escapeHtml(extentTitle)}<small>${escapeHtml(extentNote)}</small></span><span>${escapeHtml(row.advice.potential_impact)}</span></span></summary>` +
      rowBody(row) +
      '</details></td></tr>';
  }
  yield '</tbody></table></div>';
}

function missingSection(result: ReportInput): string {
  const missing = missingChecks(result);
  const gaps = result.review_scope?.scope_gaps ?? [];
  if (!missing.length && !gaps.length) return '';
  const inputKeys = new Map<string, number>();
  const item = (check: ReportCheckInput, groupable = false): string => {
    let inputs = [...new Set(check.missing_inputs ?? [])];
    if (!inputs.length) inputs = ['Confirm the complete exports and intended setup for the selected site.'];
    const partial =
      check.status === 'partial' ? `<p>${escapeHtml(partialAssessmentSummary(check.affected_scope ?? {}))}</p>` : '';
    return (
      `<div><strong>${escapeHtml(check.title === undefined ? 'Check not completed' : check.title)}</strong>` +
      `<p class="reference">Error code: <code>${escapeHtml(check.error_code ?? '')}</code></p>` +
      partial +
      (groupable
        ? '<ul>' +
          inputs
            .map((input) => {
              // Preserve exact identity even when the displayed input exceeds the report's text limit.
              if (!inputKeys.has(input)) inputKeys.set(input, inputKeys.size);
              return `<li data-missing-key="${inputKeys.get(input)}">${escapeHtml(input)}</li>`;
            })
            .join('') +
          '</ul>'
        : htmlList(inputs)) +
      '</div>'
    );
  };
  if (result.review_scope !== undefined) {
    const required = new Set(result.review_scope.incomplete_check_ids ?? []);
    const requiredRows = gaps.map((gap) => `<div>${escapeHtml(gap)}</div>`);
    requiredRows.push(...missing.filter((check) => required.has(check.error_code ?? '')).map((check) => item(check)));
    const optional = missing.filter((check) => !required.has(check.error_code ?? ''));
    const requiredHtml = requiredRows.length
      ? '<section class="missing"><h2>Information Needed</h2>' +
        '<p>This review needs the following information to complete. The missing information isn’t related to defects in the data.</p>' +
        '<details><summary>Show the information needed</summary><div class="missing-list">' +
        requiredRows.join('') +
        '</div></details></section>'
      : '';
    const optionalHtml = [
      {
        status: 'partial',
        summary: 'Checks partially assessed',
        description:
          "These checks assessed some of the data but wasn't able to assess all data due to the scope of this review or because needed information wasn't supplied.",
      },
      {
        status: 'not_assessed',
        summary: 'Checks not assessed',
        description:
          "These checks could not be fully assessed because they're beyond the scope of this review or because needed information wasn't supplied.",
      },
    ]
      .map(({status, summary, description}) => {
        const groupable = status === 'not_assessed';
        const rows = optional.filter((check) => check.status === status).map((check) => item(check, groupable));
        return rows.length
          ? '<section class="missing"><details>' +
              `<summary>${escapeHtml(summary)}</summary>` +
              `<p>${escapeHtml(description)}</p>` +
              (groupable
                ? '<p><a href="#unassessed-checks" id="missing-view-toggle" aria-controls="unassessed-checks" hidden>Group by missing information</a></p><div class="missing-list" id="unassessed-checks">'
                : '<div class="missing-list">') +
              rows.join('') +
              '</div></details></section>' +
              (groupable ? MISSING_VIEW_SCRIPT : '')
          : '';
      })
      .join('');
    return requiredHtml + optionalHtml;
  }
  const rows = missing.map((check) => item(check));
  return (
    '<section class="missing"><h2>What we could not check</h2>' +
    `<p>${missing.length} check${plural(missing.length)} need${missing.length === 1 ? 's' : ''} more information. This does not mean those checks passed or that the customer data is wrong.</p>` +
    '<details><summary>Show the information needed to complete these checks</summary><div class="missing-list">' +
    rows.join('') +
    '</div></details></section>'
  );
}

const MISSING_VIEW_SCRIPT = `<script>
(() => {
  const toggle = document.getElementById('missing-view-toggle');
  const list = document.getElementById('unassessed-checks');
  const checks = Array.from(list.children);
  let byMissing = false;
  toggle.hidden = false;
  toggle.onclick = (event) => {
    event.preventDefault();
    byMissing = !byMissing;
    if (byMissing) {
      const groups = new Map();
      for (const check of checks) {
        const title = check.children[0].textContent;
        const code = check.querySelectorAll('code')[0].textContent;
        for (const input of check.querySelectorAll('li')) {
          const key = input.dataset.missingKey;
          if (!groups.has(key)) groups.set(key, {text: input.textContent, titles: []});
          groups.get(key).titles.push({title, code});
        }
      }
      const rows = Array.from(groups.values()).sort((a, b) => b.titles.length - a.titles.length).map(({text, titles}) => {
        const row = document.createElement('div');
        const heading = document.createElement('strong');
        heading.textContent = text;
        const members = document.createElement('ul');
        for (const {title, code} of titles) {
          const member = document.createElement('li');
          member.textContent = title;
          const reference = document.createElement('span');
          reference.className = 'reference';
          reference.textContent = ' [' + code + ']';
          member.append(reference);
          members.append(member);
        }
        row.append(heading, members);
        return row;
      });
      list.replaceChildren(...rows);
    } else {
      list.replaceChildren(...checks);
    }
    toggle.textContent = byMissing ? 'Group by check' : 'Group by missing information';
  };
})();
</script>`;

function exportNotes(result: ReportInput): Array<[string, string]> {
  const notes: Array<[string, string]> = [];
  for (const warning of result.input_warnings ?? []) {
    const code = String(warning.code ?? '');
    let detail = text(warning.detail === undefined ? 'An export detail needs confirmation.' : warning.detail);
    let action: string;
    if (code === 'site_instance_scope_unknown') {
      detail = detail.split(' Confirm the intended Business Manager instance')[0].trim();
      action =
        'Confirm whether you are reviewing development, staging or production. Export matching settings from that Business Manager instance before interpreting the affected checks.';
    } else if (code === 'site_scope_unknown') {
      detail = 'The site could not be identified from the supplied site settings.';
      action =
        'In Business Manager, select the intended site and download a fresh single-site export so its settings can be matched.';
    } else if (code === 'site_membership_unconfirmed') {
      action =
        'Confirm which product families in the base catalog belong to the selected site. Include the matching storefront catalog and its product relationships before assessing the unconfirmed families.';
    } else if (code === 'unsupported_xml' || code === 'unsupported_file') {
      detail =
        'An additional file was not used by the checks. Its presence alone does not mean the customer data is wrong.';
      action =
        'Confirm whether that file is needed for this site. If needed, use the supported catalog, inventory, pricebook or site export from Business Manager.';
    } else {
      action =
        'Confirm this export detail before interpreting the related findings. Export fresh matching files if needed.';
    }
    action = text(warning.action || warning.next_step || action);
    if (!notes.some(([knownDetail, knownAction]) => knownDetail === detail && knownAction === action)) {
      notes.push([detail, action]);
    }
  }
  return notes;
}

function exportNotesSection(result: ReportInput): string {
  const notes = exportNotes(result);
  if (!notes.length) return '';
  return (
    '<section class="missing export-notes"><h2>Export details to confirm</h2><details><summary>Show export scope and file notes</summary><ul>' +
    notes
      .map(
        ([detail, action]) =>
          `<li><p>${escapeHtml(detail)}</p><p><strong>Next step:</strong> ${escapeHtml(action)}</p></li>`,
      )
      .join('') +
    '</ul></details></section>'
  );
}

function nextActions(rows: FindingRow[]): string {
  if (!rows.length) return '';
  const tasks = new Map<string, FindingRow[]>();
  for (const row of rows) {
    const kind = row.advice.action_kind;
    const key = JSON.stringify([kind, kind === 'verify_exports' ? row.recommendation : row.error_code]);
    const members = tasks.get(key);
    if (members) members.push(row);
    else tasks.set(key, [row]);
  }
  const items: string[] = [];
  let covered = 0;
  for (const members of [...tasks.values()].slice(0, 3)) {
    const row = members[0];
    covered += members.length;
    const title = members.length > 1 ? 'Verify the exports used for this review' : row.title;
    const related =
      members.length > 1
        ? '<p class="muted">Related findings: ' +
          members
            .slice(0, 3)
            .map((member) => `<a href="#${member.anchor}">${escapeHtml(member.title)}</a>`)
            .join('; ') +
          (members.length > 3 ? `; ${members.length - 3} more below` : '') +
          '</p>'
        : '';
    items.push(
      `<li><a href="#${row.anchor}">${escapeHtml(title)}</a>` +
        `<span class="task-priority">${escapeHtml(row.priority)}</span>` +
        `<p>${escapeHtml(row.recommendation)}</p>` +
        related +
        '</li>',
    );
  }
  const extra = rows.length - covered;
  const remaining =
    extra > 0 ? `<p class="muted">${extra} more finding${extra === 1 ? ' is' : 's are'} grouped below.</p>` : '';
  return (
    '<section class="start"><h2>Start with these actions</h2><ol>' + items.join('') + '</ol>' + remaining + '</section>'
  );
}

const STYLE = `
:root{color-scheme:light;--ink:#16324a;--muted:#526779;--line:#d3dfe8;--blue:#185a8e;--ground:#f2f6fa}
*{box-sizing:border-box}body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1400px;margin:auto;padding:32px}h1{font-size:32px;line-height:1.15;margin:8px 0 18px}h2{font-size:22px;line-height:1.25;margin:0 0 16px}h3{font-size:17px;margin:0 0 12px}h4{font-size:15px;margin:18px 0 8px}a{color:var(--blue);text-underline-offset:3px}
nav{display:flex;gap:20px;flex-wrap:wrap;margin-bottom:20px}.scope,.muted,.reference{color:var(--muted);font-size:13px}.status{padding:18px 22px;background:#fff;border-left:4px solid var(--blue);margin:24px 0 14px}.status h2{margin:0 0 8px}.status p{margin:0}.reading-note{font-size:14px;color:var(--muted)}
.start{padding:22px 26px;background:#e5f1fc;border:1px solid #b8d2e8;margin:26px 0 34px}.start ol{padding-left:24px;margin-bottom:0}.start li{padding:0 0 12px 8px}.start li:last-child{padding-bottom:0}.start a{font-weight:650}.start p{margin:5px 0 0}.task-priority{font-size:12px;margin-left:12px;color:#3a5268;white-space:nowrap}
.finding-group{margin:30px 0}.priority{display:inline-block;padding:4px 7px;border-radius:3px;font-size:12px;font-weight:650;border:1px solid}.priority.high{background:#fff0ef;color:#8f2e25;border-color:#d7a4a0}.priority.medium{background:#fff7e5;color:#795300;border-color:#d9c28d}.priority.low{background:#edf3f8;color:#355d7c;border-color:#b3c8d8}
.table-wrap{background:#fff;border:1px solid var(--line);border-radius:5px;overflow:hidden}.worklist{width:100%;border-collapse:collapse}.worklist th{text-align:left;background:#e7eff6;font-size:12px;padding:12px}.worklist th:first-child{width:12%}.worklist th:nth-child(2){width:38%}.worklist th:nth-child(3){width:22%}.worklist th:last-child{width:28%}.worklist td{padding:0;border-top:1px solid var(--line)}
.worklist summary{list-style:none;cursor:pointer;padding:17px 12px}.worklist summary::-webkit-details-marker{display:none}.action-row{display:grid;grid-template-columns:12fr 38fr 22fr 28fr;gap:14px;font-size:14px}.action-row small{display:block;font-size:12px;color:var(--muted);font-weight:400;margin-top:7px;overflow-wrap:anywhere}.action-title{font-weight:650}.next-step{display:block;font-weight:400;margin-top:9px}.extent{font-weight:600}
.action-body{display:grid;grid-template-columns:1fr 1fr;gap:22px;padding:22px;background:#f7fafc;border-top:1px solid var(--line)}.action-body ol,.action-body ul{padding-left:21px}.action-body li{margin:0 0 9px;overflow-wrap:anywhere}.action-body .support{grid-column:1/-1;border-left:3px solid #91aebe;padding-left:13px;font-size:13px;margin:0}
.missing{margin:24px 0;padding:18px 22px;background:#fff;border:1px solid var(--line)}.missing h2{margin-top:0}.missing summary,.priority-help summary{cursor:pointer;color:var(--blue)}.missing-list>div{margin:18px 0}.missing-list ul{margin-top:6px}.missing-list .reference{margin:0}.priority-help{margin:24px 0}.reference{font-size:11px}.reference code,code{overflow-wrap:anywhere}footer{border-top:1px solid var(--line);padding-top:15px;margin-top:26px;font-size:13px;color:var(--muted)}
a:focus-visible,summary:focus-visible{outline:3px solid #367abe;outline-offset:4px}details[open]>summary{background:#f8fbfe}
@media(max-width:850px){main{padding:16px}h1{font-size:27px}.worklist thead{display:none}.action-row{grid-template-columns:1fr}.action-row small{margin-top:4px}.action-body{grid-template-columns:1fr;padding:16px}.action-body .support{grid-column:auto}.status,.missing,.start{padding:16px}.task-priority{display:inline-block}.extent::before{content:"Affected scope: ";font-weight:600}}
@media print{@page{size:A4;margin:13mm}body{background:#fff;font-size:10pt}main{padding:0;max-width:none}nav,.priority-help{display:none}h1{font-size:22pt}.worklist summary{padding:10px;break-inside:avoid;break-after:avoid}.action-row{font-size:9pt;break-inside:avoid}.action-body{font-size:9pt;gap:14px;padding:12px;break-inside:auto}.table-wrap{overflow:visible}.priority{font-size:8pt}.worklist th{font-size:8pt;padding:8px}.worklist tr,.worklist td,.worklist details{break-inside:auto;page-break-inside:auto}h1,h2,h3,h4{break-after:avoid}.action-body p,.action-body li{orphans:2;widows:2}.start{break-inside:avoid}footer,.scope,.muted{font-size:8pt}a{color:inherit}.status{margin:15px 0;padding:12px}.start{margin:15px 0}details:not([open])>.action-body{display:none}}
`;

/** Renders the canonical results.html: the summary plus expandable evidence. */
export function renderHtml(result: ReportInput): string {
  return [...htmlChunks(result)].join('');
}

/** Generates the document in order, keeping each finding row in its own chunk. */
function* htmlChunks(result: ReportInput): Generator<string> {
  const rows = findingRows(result);
  const [title, message] = reviewStatus(result, rows);
  const site = result.site_id;
  const scope = site ? 'Site: ' + String(site) : 'Review of the supplied Business Manager exports';
  const page = 'Catalog Review';
  yield '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${page}</title><style>${STYLE}</style></head><body><main><header><p class="scope">${escapeHtml(scope)}</p>` +
    `<h1>${page}</h1><nav><a href="#findings">View findings and next steps</a>` +
    (result.affected_entities_file ? '<a href="affected-products.csv">Download affected items CSV</a>' : '') +
    '</nav><p class="reading-note">This review assesses only the exports you supplied. The review doesn’t measure model quality or live search performance, which require separate verification. The review doesn’t change files or Business Manager settings.</p>' +
    '<p class="reading-note">Counts reported in this review cover only the applicable source entities that each check assessed. Different checks can count products, product families, values or settings. Don’t add counts to get a total catalog percentage.</p>' +
    '<p class="reading-note">A successful completion of this review doesn’t mean that your launch is approved.</p></header>' +
    '<section class="status" aria-label="Review status">' +
    `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p></section>`;
  yield nextActions(rows);
  yield '<div id="findings">';
  for (const [priority, heading] of [
    ['BLOCKING', 'Blocking findings'],
    ['WARNING', 'Warnings to Review'],
  ] as const) {
    const members = rows.filter((row) => row.priority === priority);
    if (!members.length) continue;
    yield '<section class="finding-severity"><h2>' + heading + '</h2>';
    for (const [group, groupHeading] of GROUPS) {
      const inGroup = members.filter((row) => row.group === group);
      if (inGroup.length) {
        yield '<section class="finding-group"><h3>' + escapeHtml(groupHeading) + '</h3>';
        yield* actionTable(inGroup);
        yield '</section>';
      }
    }
    yield '</section>';
  }
  yield '</div>';
  const version = String(result.tool_version ?? 'unknown');
  const source = result.source_commit;
  const provenance = `Tool version ${escapeHtml(version)}` + (source ? ` · Source ${escapeHtml(source)}` : '');
  const generated = escapeHtml(result.generated_at ?? '');
  const omitted = result.affected_entities_omitted_checks ?? [];
  const identifierNote = omitted.length
    ? '<p class="reading-note">The CSV lists available affected identifiers. These findings have examples in the report but no complete identifier list: ' +
      omitted.map((check) => escapeHtml(check.title)).join('; ') +
      '.</p>'
    : '';
  yield identifierNote;
  yield missingSection(result);
  yield exportNotesSection(result);
  yield '<details class="priority-help"><summary>How severity and counts work</summary><p>The severity levels of warnings are assigned as follows:</p><p><strong>BLOCKING:</strong> A defect that prevents processing or reliable product matching and needs correction.</p><p><strong>WARNING:</strong> A compatibility risk or potentially intentional choice. Complete the suggested next steps before changing data.</p></details>' +
    '<details class="priority-help"><summary>Troubleshooting downloads</summary><nav><a href="checks.csv">Download findings CSV</a><a href="results.json">Download troubleshooting results</a></nav></details>' +
    '<footer><h2>What To Do Next</h2><p>After addressing the issues flagged by this review, export fresh Business Manager files and run the review again. Save a copy of this report, including the tool version indicated below, in case you need it later.</p>' +
    '<p>To save a PDF, open the action details you want to include, then use your browser’s Print → Save as PDF.</p>' +
    `<p>${provenance}` +
    (generated ? ` · Generated ${generated}` : '') +
    '</p></footer></main></body></html>\n';
}

/** The summary is the same single report. */
export function renderSummaryHtml(result: ReportInput): string {
  return renderHtml(result);
}

/** One CSV line, with quoting, ended by CRLF. */
function csvLine(fields: string[]): string {
  return (
    fields.map((field) => (/[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field)).join(',') + '\r\n'
  );
}

const CHECKS_CSV_HEADER = [
  'priority',
  'error_code',
  'title',
  'potential_impact',
  'what_to_do',
  'reported_occurrences',
  'examples',
  'more_examples',
  'importance',
  'action_type',
  'affected_count',
  'assessed_count',
  'count_unit',
  'percentage',
  'scope_basis',
];

/** Writes findings to a caller-owned handle and returns the bytes written. */
export async function writeChecksCsv(
  handle: fs.FileHandle,
  result: ReportInput,
  maxBytes = MAX_REPORT_BYTES,
): Promise<number> {
  let total = 0;
  let line = csvLine(CHECKS_CSV_HEADER);
  total += Buffer.byteLength(line, 'utf8');
  if (total > maxBytes) throw new Error('The report is too large. Review a smaller export scope and try again.');
  await handle.writeFile(line, 'utf8');
  for (const row of findingRows(result)) {
    const scope = row.affected_scope;
    line = csvLine(
      [
        row.priority,
        row.error_code,
        row.title,
        row.advice.potential_impact,
        [...new Set(row.steps)].join('\n'),
        row.affected_count,
        row.examples.join('\n'),
        row.more_examples ? 'Yes' : 'No',
        row.advice.importance,
        row.advice.action_kind,
        scope.affected_count,
        scope.assessed_count,
        scope.unit,
        percentageLabel(scope),
        scope.basis,
      ].map((value) => text(value, 20_000)),
    );
    total += Buffer.byteLength(line, 'utf8');
    if (total > maxBytes) throw new Error('The report is too large. Review a smaller export scope and try again.');
    await handle.writeFile(line, 'utf8');
  }
  return total;
}

const AFFECTED_FIELDS = [
  'priority',
  'title',
  'error_code',
  'product_id',
  'catalog_id',
  'site_id',
  'attribute_id',
  'locale',
  'unit',
  'entity_id',
  'source',
] as const;

/** A file this run created, identified so cleanup never removes someone else's file. */
interface OwnedFile {
  path: string;
  device: bigint;
  inode: bigint;
}

async function createFile(file: string): Promise<{handle: fs.FileHandle; owned: OwnedFile}> {
  // Exclusive creation: never replaces or follows an existing file or link.
  const handle = await fs.open(file, 'wx', 0o666);
  const identity = await handle.stat({bigint: true});
  return {handle, owned: {path: file, device: identity.dev, inode: identity.ino}};
}

const PRIORITY_RANK: Record<string, number> = {BLOCKING: 0, WARNING: 1};

/** Writes affected identifiers to a caller-owned handle and returns the bytes written. */
async function writeAffectedEntitiesCsv(
  handle: fs.FileHandle,
  result: ReportInput,
  maxBytes = MAX_REPORT_BYTES,
): Promise<number> {
  let total = 0;
  let line = csvLine([...AFFECTED_FIELDS]);
  total += Buffer.byteLength(line, 'utf8');
  if (total > maxBytes) throw new Error('The report is too large. Review a smaller export scope and try again.');
  await handle.writeFile(line, 'utf8');
  const ordered = sorted(result._affected_entities ?? [], (item) => [
    PRIORITY_RANK[item.priority ?? ''] ?? 2,
    String(item.title ?? ''),
    String(item.product_id ?? ''),
    String(item.attribute_id ?? ''),
    String(item.locale ?? ''),
  ]);
  for (const row of ordered) {
    line = csvLine(AFFECTED_FIELDS.map((field) => text(row[field] ?? '', 20_000)));
    total += Buffer.byteLength(line, 'utf8');
    if (total > maxBytes) throw new Error('The report is too large. Review a smaller export scope and try again.');
    await handle.writeFile(line, 'utf8');
  }
  return total;
}

/** Removes only the files this run created and still owns. */
async function removeOwned(output: string, owned: OwnedFile[]): Promise<void> {
  for (const file of [...owned].reverse()) {
    try {
      const identity = await fs.lstat(file.path, {bigint: true});
      if (identity.isFile() && identity.dev === file.device && identity.ino === file.inode) await fs.unlink(file.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  try {
    await fs.rmdir(output);
  } catch {
    // A directory that still holds someone else's file stays.
  }
}

/** Writes rendered text to a caller-owned handle and returns the bytes written. */
async function writeText(handle: fs.FileHandle, content: string, maxBytes: number): Promise<number> {
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > maxBytes) throw new Error('The report is too large. Review a smaller export scope and try again.');
  await handle.writeFile(content, 'utf8');
  return bytes;
}

/** Writes the HTML report incrementally, with one finding row per chunk. */
async function writeHtml(handle: fs.FileHandle, result: ReportInput, maxBytes: number): Promise<number> {
  let total = 0;
  for (const chunk of htmlChunks(result)) {
    total += await writeText(handle, chunk, maxBytes - total);
  }
  return total;
}

/** Writes public report data, excluding internal fields. */
async function writeJson(handle: fs.FileHandle, result: ReportInput, maxBytes: number): Promise<number> {
  const publicResult = Object.fromEntries(Object.entries(result).filter(([key]) => !key.startsWith('_')));
  return writeText(handle, JSON.stringify(publicResult, null, 2) + '\n', maxBytes);
}

/**
 * Creates a new report directory and returns its path. Never replaces inputs or
 * an earlier report.
 */
export async function writeReports(result: ReportInput, output: string): Promise<string> {
  const files: Array<[string, (handle: fs.FileHandle, result: ReportInput, maxBytes: number) => Promise<number>]> = [
    ['results.html', writeHtml],
    ['results.json', writeJson],
    ['checks.csv', writeChecksCsv],
  ];
  if (result._affected_entities !== undefined) {
    files.push(['affected-products.csv', writeAffectedEntitiesCsv]);
  }

  await fs.mkdir(path.dirname(output), {recursive: true});
  await fs.mkdir(output);
  const owned: OwnedFile[] = [];
  let usedBytes = 0;
  try {
    for (const [name, write] of files) {
      const created = await createFile(path.join(output, name));
      owned.push(created.owned);
      try {
        usedBytes += await write(created.handle, result, MAX_REPORT_BYTES - usedBytes);
      } finally {
        await created.handle.close();
      }
    }
  } catch (error) {
    await removeOwned(output, owned);
    throw error;
  }
  return output;
}
