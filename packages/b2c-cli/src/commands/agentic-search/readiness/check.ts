/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import path from 'node:path';
import {Args, Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
  reviewExports,
  type ReadinessReport,
} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';
import {t, withDocs} from '../../../i18n/index.js';
import {plural, reviewFailure, reviewFailureMessage, safe} from '../../../utils/agentic-search-readiness.js';

/** JSON output: where the report was written, and the contents of its `results.json`. */
interface AgenticSearchReadinessCheckResponse {
  reportDirectory: string;
  report: ReadinessReport;
}

export default class AgenticSearchReadinessCheck extends BaseCommand<typeof AgenticSearchReadinessCheck> {
  static args = {
    paths: Args.string({
      description: 'Exported XML, XML.gz or site archive (ZIP) files, or directories of them',
      multiple: true,
      required: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.agenticSearch.readiness.check.description',
      '[BETA] Review downloaded Business Manager exports for Agentic Commerce Search and write a report',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-readiness-check',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> ./exports',
    '<%= config.bin %> <%= command.id %> ./exports --site-id RefArch',
    '<%= config.bin %> <%= command.id %> site-export.zip master-catalog.xml.gz --catalog-id apparel-m-catalog',
    '<%= config.bin %> <%= command.id %> ./exports --site-id RefArch --output ./readiness-report --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    'site-id': Flags.string({
      char: 's',
      description:
        'Site to review. When the exports hold more than one site and none is selected, the checks that need a site are not assessed',
    }),
    'catalog-id': Flags.string({
      char: 'c',
      description: 'Catalog to review (can be specified multiple times; default: every supplied catalog)',
      multiple: true,
    }),
    output: Flags.string({
      char: 'o',
      description: 'New directory for the report (default: reports/<time>-<random> next to the first path)',
    }),
    'max-bytes': Flags.integer({
      description: 'Largest total of decompressed XML to read, in bytes',
      default: DEFAULT_MAX_BYTES,
      min: 1,
    }),
    'max-files': Flags.integer({
      description: 'Most XML files to read, including archive members',
      default: DEFAULT_MAX_FILES,
      min: 1,
    }),
  };

  protected operations = {reviewExports};

  async run(): Promise<AgenticSearchReadinessCheckResponse> {
    const {flags} = this;
    let outcome;
    try {
      outcome = await this.operations.reviewExports(this.args.paths, {
        siteId: flags['site-id'],
        catalogIds: flags['catalog-id'],
        output: flags.output,
        maxBytes: flags['max-bytes'],
        maxFiles: flags['max-files'],
      });
    } catch (error) {
      throw reviewFailure(reviewFailureMessage(error));
    }
    const {report, reportDirectory} = outcome;
    const flagged = report.checks.filter((check) => check.status === 'failed' || check.status === 'review').length;
    // Like a linter: exit 1 when anything needs attention, in both output modes.
    if (flagged > 0) process.exitCode = 1;
    const response = {reportDirectory, report};
    if (this.jsonEnabled()) return response;

    const scope = report.review_scope;
    if (report.assessment_complete) {
      ux.stdout(`Export review completed with ${plural(flagged, 'flagged check')}.`);
    } else {
      ux.stdout(
        `Export review is incomplete; ${plural(flagged, 'flagged check')} ${flagged === 1 ? 'remains' : 'remain'} visible in the report.`,
      );
      const incomplete = scope.incomplete_check_ids.length;
      if (incomplete > 0) {
        ux.stdout(
          `${plural(incomplete, 'check')} in this review ${incomplete === 1 ? 'needs' : 'need'} more information.`,
        );
      }
      for (const gap of scope.scope_gaps) ux.stdout(`Next step: ${safe(gap)}`);
    }
    const optional = scope.optional_unassessed_count;
    if (optional > 0) {
      ux.stdout(
        `${plural(optional, 'additional check')} ${optional === 1 ? 'was' : 'were'} not assessed; see the report’s coverage limitations.`,
      );
    }
    ux.stdout(`Open this file in your browser:\n${path.join(reportDirectory, 'results.html')}`);
    ux.stdout(
      `For a summary in this terminal, run: ${this.config.bin} agentic-search readiness show ${reportDirectory}`,
    );
    ux.stdout(
      '\nNext steps\n' +
        '1. Review each action and its examples.\n' +
        '2. Correct confirmed issues in Business Manager.\n' +
        '3. Export fresh files and run the review again.\n' +
        '4. Share unresolved findings with your Salesforce contact.\n',
    );
    ux.stdout('No findings is not a launch approval. Review checks needing more information too.');
    return response;
  }
}
