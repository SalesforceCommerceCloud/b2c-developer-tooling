/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import path from 'node:path';
import fs from 'node:fs';
import {Args, Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  affectedExtent,
  findingRows,
  partialAssessmentSummary,
  readReport,
  type ReadinessReport,
  type ReportCheck,
} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';
import {t, withDocs} from '../../../i18n/index.js';
import {diagnosticLines, plural, reviewFailure, safe} from '../../../utils/agentic-search-readiness.js';

const STATUS_LABELS: Record<string, string> = {
  failed: 'failed',
  review: 'to review',
  passed: 'passed',
  partial: 'partially assessed',
  not_applicable: 'not applicable',
  not_assessed: 'not assessed',
};

/** Missing inputs that name a product or value in quotes: these items stopped the check. */
const NAMED_ITEM = /'[^']+'/;

const MISSING_INPUT_LIMIT = 10;

export default class AgenticSearchReadinessShow extends BaseCommand<typeof AgenticSearchReadinessShow> {
  static args = {
    report: Args.string({
      description: 'Report directory written by "agentic-search readiness check", or its results.json file',
      required: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.agenticSearch.readiness.show.description',
      '[BETA] Summarize an agentic search readiness report in the terminal, or show the details of one check',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-readiness-show',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> ./exports/reports/20260115-120000-1a2b3c',
    '<%= config.bin %> <%= command.id %> ./readiness-report --check missing_image_url',
    '<%= config.bin %> <%= command.id %> ./readiness-report --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    check: Flags.string({
      description: 'Show the details of this check (error code, for example missing_image_url)',
    }),
  };

  protected operations = {readReport};

  async run(): Promise<ReadinessReport | ReportCheck> {
    const location = this.args.report;
    let report: ReadinessReport;
    try {
      report = await this.operations.readReport(location);
    } catch (error) {
      throw reviewFailure(safe((error as Error).message));
    }
    const directory =
      fs.existsSync(location) && fs.statSync(location).isDirectory() ? location : path.dirname(location);
    if (this.flags.check) {
      const errorCode = this.flags.check.toLowerCase();
      const check = report.checks.find((item) => item.error_code === errorCode);
      if (!check) throw reviewFailure(`The report has no check with error code ${safe(this.flags.check)}.`);
      if (!this.jsonEnabled()) this.printCheck(report, check, directory);
      return check;
    }
    if (!this.jsonEnabled()) this.printOverview(report, directory);
    return report;
  }

  private printCheck(report: ReadinessReport, check: ReportCheck, directory: string): void {
    const row = findingRows(report).find((item) => item.error_code === check.error_code);
    const scope = check.affected_scope;
    ux.stdout(`${safe(check.error_code)}: ${safe(check.title)}`);
    ux.stdout(`Status: ${STATUS_LABELS[check.status] ?? safe(check.status)} · ${safe(check.priority)}`);
    if (check.customer_advice.importance) ux.stdout(`Importance: ${safe(check.customer_advice.importance)}`);
    ux.stdout(`\n${safe(check.description)}`);
    if (check.customer_advice.potential_impact) ux.stdout(`\nImpact: ${safe(check.customer_advice.potential_impact)}`);
    if (row) {
      const [affected, note] = affectedExtent(row);
      ux.stdout(`\nAffected: ${safe(affected)}`);
      if (note) ux.stdout(safe(note));
      const lists: Array<[string, string[]]> = [
        ['Catalogs', scope.catalog_ids],
        ['Sites', scope.site_ids],
        ['Locales', scope.locales],
        ['Attributes', scope.affected_attribute_ids],
      ];
      for (const [label, values] of lists) {
        if (values.length === 0) continue;
        const more = values.length > 20 ? `, and ${values.length - 20} more` : '';
        ux.stdout(
          `${label}: ${values
            .slice(0, 20)
            .map((value) => safe(value))
            .join(', ')}${more}`,
        );
      }
      if (row.examples.length > 0) {
        ux.stdout('Examples:');
        for (const example of row.examples) ux.stdout(`  - ${safe(example)}`);
        if (row.more_examples) ux.stdout('  More examples exist; see the affected items file below.');
      }
      ux.stdout(`\nWhat to do: ${safe(row.recommendation)}`);
      for (const [index, step] of row.steps.entries()) ux.stdout(`  ${index + 1}. ${safe(step)}`);
    } else if (check.recommendation) {
      ux.stdout(`\nWhat to do: ${safe(check.recommendation)}`);
    }

    const missing = check.missing_inputs;
    if (missing.length > 0) {
      ux.stdout(check.status === 'not_assessed' ? '\nWhy it was not assessed:' : '\nNot verified:');
      for (const input of missing.slice(0, MISSING_INPUT_LIMIT)) ux.stdout(`  - ${safe(input)}`);
      if (missing.length > MISSING_INPUT_LIMIT) {
        ux.stdout(`  ...and ${plural(missing.length - MISSING_INPUT_LIMIT, 'more missing input')}`);
      }
      const named = missing.filter((input) => NAMED_ITEM.test(input)).length;
      if (named > 0) {
        ux.stdout(`${named} of ${plural(missing.length, 'missing input')} name specific items that stopped the check.`);
      }
    }
    if (scope.scope_notes.length > 0) {
      ux.stdout('\nScope notes:');
      for (const note of scope.scope_notes.slice(0, MISSING_INPUT_LIMIT)) ux.stdout(`  - ${safe(note)}`);
    }
    if (check.affected_identifiers_available && report.affected_entities_file) {
      const file = path.join(directory, path.basename(report.affected_entities_file));
      ux.stdout(`\nEvery affected item (rows with error_code ${safe(check.error_code)}): ${file}`);
    }
  }

  private printOverview(report: ReadinessReport, directory: string): void {
    const counts = Object.entries(STATUS_LABELS)
      .filter(([status]) => report.counts[status])
      .map(([status, label]) => `${report.counts[status]} ${label}`);
    ux.stdout(`Export review report (rules ${safe(report.tool_version)}, ${safe(report.generated_at)})`);
    ux.stdout(`Site: ${safe(report.site_id ?? 'not selected')}`);
    ux.stdout(`Review: ${report.assessment_complete ? 'complete' : 'incomplete'}`);
    ux.stdout(`All ${report.checks.length} checks assessed: ${report.all_registered_checks_assessed ? 'yes' : 'no'}`);
    ux.stdout(`Checks: ${counts.join(', ') || 'none'}`);
    const kinds = new Map<string, number>();
    for (const source of report.sources) kinds.set(source.kind, (kinds.get(source.kind) ?? 0) + 1);
    ux.stdout(`Files: ${[...kinds].map(([kind, count]) => `${count} ${safe(kind)}`).join(', ') || 'none'}`);

    if (report.review_scope.scope_gaps.length > 0) {
      ux.stdout('\nTo complete the review:');
      for (const gap of report.review_scope.scope_gaps) ux.stdout(`  - ${safe(gap)}`);
    }
    if (report.input_warnings.length > 0) {
      ux.stdout('\nWarnings:');
      for (const line of diagnosticLines(report.input_warnings)) ux.stdout(line);
    }

    const rows = findingRows(report);
    const missingInputs = new Map(report.checks.map((check) => [check.error_code, check.missing_inputs.length]));
    ux.stdout(`\nFlagged checks: ${rows.length > 0 ? rows.length : 'none'}`);
    for (const row of rows) {
      const gaps = missingInputs.get(row.error_code) ?? 0;
      const also = gaps > 0 ? ` [also ${plural(gaps, 'missing input')}; the rest was not verified]` : '';
      ux.stdout(
        `  ${row.priority.padEnd(8)} ${row.error_code.padEnd(37)} ${safe(row.title)} (${safe(affectedExtent(row)[0])})${also}`,
      );
    }

    const required = new Set(report.review_scope.required_check_ids);
    for (const [status, heading] of [
      ['partial', 'Partially assessed'],
      ['not_assessed', 'Not assessed'],
    ] as const) {
      const unassessed = report.checks
        .filter((check) => check.status === status)
        .sort((a, b) => Number(!required.has(a.error_code)) - Number(!required.has(b.error_code)));
      if (unassessed.length === 0) continue;
      ux.stdout(`\n${heading}: ${unassessed.length}`);
      for (const check of unassessed) {
        const markers: string[] = [];
        if (required.has(check.error_code)) markers.push('required for this review');
        const named = check.missing_inputs.filter((input) => NAMED_ITEM.test(input)).length;
        if (check.status === 'partial') {
          markers.push(safe(partialAssessmentSummary(check.affected_scope)));
        } else if (named > 0) {
          markers.push(`stopped by ${plural(named, 'named item')}; how much else was compared is not reported`);
        }
        const marker = markers.length > 0 ? ` [${markers.join('; ')}]` : '';
        ux.stdout(`  ${check.error_code.padEnd(37)} ${safe(check.title)}${marker}`);
        const [reason, ...others] = check.missing_inputs;
        if (reason) {
          const more = others.length > 0 ? ` (and ${others.length} more)` : '';
          ux.stdout(`      needs: ${safe(reason)}${more}`);
        }
      }
    }
    ux.stdout(
      `\nDetails of one check: ${this.config.bin} agentic-search readiness show ${directory} --check <error code>`,
    );
    ux.stdout(`Full report: ${path.join(directory, 'results.html')}`);
  }
}
