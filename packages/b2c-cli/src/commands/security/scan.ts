/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {Args, Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  SECURITY_SEVERITIES,
  isAtLeastSeverity,
  scanSecurity,
  toSarif,
  type SecurityFinding,
  type SecurityScanResult,
  type SecuritySeverity,
} from '@salesforce/b2c-tooling-sdk/security';
import {t, withDocs} from '../../i18n/index.js';
import {loadBaseline, ruleFilterFlags, securityConfigFromDwJson} from '../../utils/security/index.js';
import {allCartridgesFlag, projectRoot} from '../../utils/project/index.js';

const SEVERITY_COLORS: Record<SecuritySeverity, string> = {
  critical: 'red',
  high: 'red',
  medium: 'yellow',
  low: 'cyan',
  info: 'dim',
};

/** JSON output of `b2c security scan`. */
export interface SecurityScanResponse extends SecurityScanResult {
  summary: {
    open: number;
    suppressed: number;
    baselined: number;
    /** Open findings inside SFRA and SiteGenesis reference cartridges. */
    reference: number;
    /** Open findings in cartridges that aren't on the cartridge path. */
    notOnPath: number;
    bySeverity: Record<SecuritySeverity, number>;
    baselineFile?: string;
    failed: boolean;
  };
}

export default class SecurityScan extends BaseCommand<typeof SecurityScan> {
  static args = {
    paths: Args.string({
      description: 'Files or directories to scan (defaults to the project directory)',
      multiple: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.security.scan.description',
      '[PREVIEW] Scan cartridge code for security problems such as open redirects, query injection, weak cryptography, and hardcoded credentials',
    ),
    '/cli/security.html#b2c-security-scan',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %>',
    '<%= config.bin %> <%= command.id %> cartridges/app_custom',
    '<%= config.bin %> <%= command.id %> --severity medium --fail-on high',
    '<%= config.bin %> <%= command.id %> --format sarif --output security.sarif',
    '<%= config.bin %> <%= command.id %> --rule open-redirect --rule object-query-injection',
    "<%= config.bin %> <%= command.id %> --exclude-rule pii-in-logs --ignore 'cartridges/bm_*'",
    '<%= config.bin %> <%= command.id %> --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    ...ruleFilterFlags,
    'all-cartridges': allCartridgesFlag,
    format: Flags.string({
      description: 'Report format: table (readable), json, or sarif (for GitHub code scanning)',
      options: ['table', 'json', 'sarif'],
      default: 'table',
    }),
    output: Flags.string({
      description: 'Write the json or sarif report to this file instead of standard output',
    }),
    severity: Flags.string({
      description: 'Only report findings at or above this severity',
      options: [...SECURITY_SEVERITIES],
    }),
    'fail-on': Flags.string({
      description: 'Exit with an error when open findings at or above this severity remain ("none" never fails)',
      options: [...SECURITY_SEVERITIES, 'none'],
      default: 'low',
    }),
    baseline: Flags.string({
      description: 'Baseline file of accepted findings (defaults to .b2c-security-baseline.json when present)',
    }),
    'exclude-reference-cartridges': Flags.boolean({
      description:
        'Leave out findings in SFRA and SiteGenesis reference cartridges (app_storefront_base, modules, app_storefront_controllers, ...)',
      default: false,
    }),
    'show-suppressed': Flags.boolean({
      description: 'Also list findings that are suppressed inline or in the baseline (table and SARIF)',
      default: false,
    }),
  };

  protected operations = {scanSecurity};

  async run(): Promise<SecurityScanResponse> {
    const {flags} = this;
    const root = projectRoot(this.resolvedConfig);

    let baselineInfo: ReturnType<typeof loadBaseline>;
    try {
      baselineInfo = loadBaseline(flags.baseline, root);
    } catch (error) {
      this.error((error as Error).message);
    }

    let result: SecurityScanResult;
    try {
      result = this.operations.scanSecurity({
        root,
        paths: this.args.paths ?? [],
        rules: flags.rule,
        excludeRules: flags['exclude-rule'],
        ignore: flags.ignore,
        config: securityConfigFromDwJson(this.resolvedConfig.values.security),
        minSeverity: flags.severity as SecuritySeverity | undefined,
        baseline: baselineInfo.baseline,
        cartridgePath: this.resolvedConfig.values.cartridges,
        includeAllCartridges: flags['all-cartridges'],
        siteId: this.resolvedConfig.values.siteId,
        excludeReferenceCartridges: flags['exclude-reference-cartridges'],
      });
    } catch (error) {
      this.error((error as Error).message);
    }

    const open = result.findings.filter((f) => !f.suppression && !f.baselined);
    const failOn = flags['fail-on'];
    const failed = failOn !== 'none' && open.some((f) => isAtLeastSeverity(f.severity, failOn as SecuritySeverity));
    const bySeverity = Object.fromEntries(
      SECURITY_SEVERITIES.map((s) => [s, open.filter((f) => f.severity === s).length]),
    ) as Record<SecuritySeverity, number>;
    const response: SecurityScanResponse = {
      ...result,
      summary: {
        open: open.length,
        suppressed: result.findings.filter((f) => f.suppression).length,
        baselined: result.findings.filter((f) => f.baselined && !f.suppression).length,
        reference: open.filter((f) => f.referenceCartridge).length,
        notOnPath: open.filter((f) => f.notOnPathCartridge).length,
        bySeverity,
        baselineFile: baselineInfo.file,
        failed,
      },
    };

    if (this.jsonEnabled() || flags.format !== 'table') {
      const report =
        flags.format === 'sarif' && !this.jsonEnabled()
          ? JSON.stringify(
              // GitHub code scanning ignores SARIF suppressions and opens every result as an alert, so
              // accepted findings stay out unless asked for, as in the table.
              toSarif(result.findings, result.rules, {
                toolVersion: this.config.version,
                includeSuppressed: flags['show-suppressed'] ?? false,
              }),
              null,
              2,
            )
          : JSON.stringify(response, null, 2);
      if (flags.output) {
        fs.writeFileSync(flags.output, report + '\n');
        if (!this.jsonEnabled())
          this.logToStderr(t('commands.security.scan.wrote', 'Wrote {{file}}', {file: flags.output}));
      } else if (!this.jsonEnabled()) {
        ux.stdout(report);
      }
      if (failed) process.exitCode = 1;
      return response;
    }

    this.printTable(result, flags['show-suppressed'] ? result.findings : open);
    this.printSummary(response);
    if (failed) {
      this.error(
        t('commands.security.scan.failed', 'Found open security findings at or above "{{severity}}" severity.', {
          severity: failOn,
        }),
        {exit: 1},
      );
    }
    return response;
  }

  private printSummary(response: SecurityScanResponse): void {
    const {summary, filesScanned, errors} = response;
    const counts = SECURITY_SEVERITIES.filter((s) => summary.bySeverity[s] > 0)
      .map((s) => `${summary.bySeverity[s]} ${s}`)
      .join(', ');
    ux.stdout('');
    ux.stdout(
      t(
        'commands.security.scan.summary',
        '{{open}} open finding(s){{counts}} in {{files}} file(s); {{suppressed}} suppressed, {{baselined}} baselined.',
        {
          open: summary.open,
          counts: counts ? ` (${counts})` : '',
          files: filesScanned,
          suppressed: summary.suppressed,
          baselined: summary.baselined,
        },
      ),
    );
    if (summary.reference > 0) {
      ux.stdout(
        t(
          'commands.security.scan.reference',
          '{{count}} of the open findings are in SFRA or SiteGenesis reference cartridges. They affect any storefront that deploys those cartridges; fix them with an overlay cartridge, or leave them out with --exclude-reference-cartridges.',
          {count: summary.reference},
        ),
      );
    }
    if (summary.notOnPath > 0) {
      ux.stdout(
        t(
          'commands.security.scan.notOnPath',
          '{{count}} of the open findings are in cartridges that are not on the cartridge path; the site does not run that code.',
          {count: summary.notOnPath},
        ),
      );
    }
    if (response.hiddenReferenceFindings > 0) {
      ux.stdout(
        t('commands.security.scan.referenceHidden', '{{count}} finding(s) in reference cartridges were left out.', {
          count: response.hiddenReferenceFindings,
        }),
      );
    }
    if (response.configFile) {
      ux.stdout(
        t('commands.security.scan.configUsed', 'Settings: {{file}}', {
          file: path.relative(process.cwd(), response.configFile),
        }),
      );
    }
    if (summary.baselineFile) {
      ux.stdout(
        t('commands.security.scan.baselineUsed', 'Baseline: {{file}}', {
          file: path.relative(process.cwd(), summary.baselineFile),
        }),
      );
    }
    if (errors.length > 0) {
      const count = (reason: string) => errors.filter((e) => e.reason === reason).length;
      const legacy = [
        count('type-annotations') > 0 ? `${count('type-annotations')} with type annotations` : '',
        count('e4x') > 0 ? `${count('e4x')} with E4X XML` : '',
      ].filter(Boolean);
      const other = errors.length - count('type-annotations') - count('e4x');
      if (legacy.length > 0) {
        ux.stdout(
          t(
            'commands.security.scan.legacySkipped',
            'Skipped {{count}} file(s) using legacy script syntax the scanner cannot read ({{kinds}}). Use --json to list them.',
            {count: errors.length - other, kinds: legacy.join(', ')},
          ),
        );
      }
      if (other > 0) {
        ux.stdout(
          t(
            'commands.security.scan.parseErrors',
            '{{count}} file(s) could not be parsed and were skipped. Use --json to list them.',
            {count: other},
          ),
        );
      }
    }
    if (filesScanned === 0) {
      this.warn(
        t(
          'commands.security.scan.noFiles',
          'No cartridge scripts found. Run this in a project that contains cartridges (folders with a .project file), or pass paths.',
        ),
      );
    }
  }

  private printTable(result: SecurityScanResult, findings: SecurityFinding[]): void {
    let currentFile: string | undefined;
    for (const f of findings) {
      if (f.location.file !== currentFile) {
        currentFile = f.location.file;
        ux.stdout('');
        ux.stdout(ux.colorize('bold', currentFile));
      }
      const where = `${f.location.startLine}:${f.location.startColumn}`.padEnd(8);
      const severity = ux.colorize(SEVERITY_COLORS[f.severity], f.severity.padEnd(8));
      const tags = [
        f.suppression ? 'suppressed' : undefined,
        f.baselined ? 'baselined' : undefined,
        f.referenceCartridge ? 'reference cartridge' : undefined,
        f.notOnPathCartridge ? 'not on cartridge path' : undefined,
      ].filter(Boolean);
      const tag = tags.length > 0 ? ` [${tags.join(', ')}]` : '';
      ux.stdout(`  ${where}${severity}${f.ruleId.padEnd(24)} ${f.message}${tag}`);
    }
    if (findings.length > 0 && result.rules.length > 0) {
      ux.stdout('');
      ux.stdout(
        t('commands.security.scan.docsHint', 'Rule details and fixes: b2c security rules, or {{url}}', {
          url: findings[0].docsUrl.split('#')[0],
        }),
      );
    }
  }
}
