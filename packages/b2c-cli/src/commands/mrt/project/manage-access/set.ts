/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Flags, ux} from '@oclif/core';
import {MrtCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  getStorefrontManageAccess,
  MrtManageAccessError,
  setStorefrontManageAccess,
  type UiManagedAt,
} from '@salesforce/b2c-tooling-sdk/operations/mrt';
import {isInteractive} from '@salesforce/b2c-tooling-sdk/ux';
import {t, withDocs} from '../../../../i18n/index.js';
import {confirm} from '../../../../prompts.js';
import {
  formatEnvironments,
  formatManageAccessApplied,
  formatManageAccessPlan,
  formatManageAccessRejected,
  formatNoWritePathError,
  formatResolvedSummary,
  hasNoWritePath,
  parseManageAccessBody,
  planManageAccessChanges,
  toManageAccessState,
  type ManageAccessChanges,
  type ManageAccessSetResult,
  type ManageAccessState,
} from '../../../../utils/mrt/manage-access.js';

const BOOLEAN_OPTIONS = ['true', 'false'] as const;

function parseBoolean(value: string | undefined): boolean | undefined {
  return value === undefined ? undefined : value === 'true';
}

/**
 * Change which surface manages an MRT project's storefront and its API access.
 */
export default class MrtProjectManageAccessSet extends MrtCommand<typeof MrtProjectManageAccessSet> {
  static aliases = ['mrt:storefront:manage-access:set'];

  static description = withDocs(
    t(
      'commands.mrt.project.manage-access.set.description',
      'Change where a storefront is managed (Runtime Admin or Business Manager) and whether SCAPI and direct MRT API access are enabled',
    ),
    '/cli/mrt.html#b2c-mrt-project-manage-access-set',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> -p my-storefront --ui b2c',
    '<%= config.bin %> <%= command.id %> -p my-storefront --ui b2c --scapi true --legacy-mrt-api false',
    '<%= config.bin %> <%= command.id %> -p my-storefront --legacy-mrt-api true --yes',
    `<%= config.bin %> <%= command.id %> -p my-storefront --body '{"ui":"b2c","scapi":true,"legacy-mrt-api":false}'`,
    '<%= config.bin %> <%= command.id %> -p my-storefront --file manage-access.json',
    '<%= config.bin %> <%= command.id %> -p my-storefront --scapi true --yes --json',
  ];

  static flags = {
    ...MrtCommand.baseFlags,
    ui: Flags.string({
      description: 'Surface that manages the storefront: mrt (Runtime Admin) or b2c (Business Manager)',
      options: ['mrt', 'b2c'],
    }),
    scapi: Flags.string({
      description: 'Enable (true) or disable (false) the SCAPI MRT Admin API for the storefront',
      options: [...BOOLEAN_OPTIONS],
    }),
    'legacy-mrt-api': Flags.string({
      description: 'Allow (true) or block (false) direct MRT API read/writes for the storefront',
      options: [...BOOLEAN_OPTIONS],
    }),
    body: Flags.string({
      description:
        'JSON object with the values to set, instead of --ui/--scapi/--legacy-mrt-api (e.g. \'{"ui":"b2c","scapi":true,"legacy-mrt-api":false}\')',
    }),
    file: Flags.string({
      char: 'f',
      description:
        'Path to a JSON file with the values to set, in the same format as --body, instead of --ui/--scapi/--legacy-mrt-api',
    }),
    yes: Flags.boolean({
      char: 'y',
      description: t('commands.mrt.project.manage-access.set.yesFlag', 'Skip confirmation prompt'),
      default: false,
    }),
  };

  protected operations = {
    confirm,
    getStorefrontManageAccess,
    setStorefrontManageAccess,
    /** Whether a confirmation prompt can be answered: TTY on stdin and stdout, and not driven by an agent. */
    isInteractive: (): boolean => isInteractive() && Boolean(process.stdout.isTTY),
    readFile: (path: string): string => readFileSync(path, 'utf8'),
  };

  async run(): Promise<ManageAccessSetResult> {
    this.requireMrtCredentials();

    const {mrtProject: project, mrtOrigin: origin} = this.resolvedConfig.values;

    if (!project) {
      this.error(
        'MRT project is required. Provide --project/--storefront (-p/-s), set MRT_PROJECT, or set mrtProject in dw.json.',
      );
    }

    const requested = this.resolveRequestedChanges();

    const auth = this.getMrtAuth();
    const access = await this.operations.getStorefrontManageAccess({projectSlug: project, origin}, auth);
    const before = toManageAccessState(access);
    const plan = planManageAccessChanges(before, requested);
    const changedEntries = plan.filter((e) => e.changed);

    // Block before prompting: MRT rejects this state, and the error should name the full result.
    if (changedEntries.length > 0 && hasNoWritePath(plan)) {
      this.error(formatNoWritePathError(access.slug, plan));
    }

    const buildResult = (applied: boolean): ManageAccessSetResult => {
      const state = Object.fromEntries(
        plan.map((e) => [e.key, applied ? e.to : e.from]),
      ) as unknown as ManageAccessState;
      return {
        project: access.slug,
        applied,
        ...state,
        changes: plan,
        environments: access.environments,
        instances: access.instanceIds,
      };
    };

    // The plan and its warnings always print, even with --yes. Under --json they
    // are omitted; the result's `changes` carries the same before/after values.
    if (!this.jsonEnabled()) {
      const envLines = formatEnvironments(access.environments);
      ux.stdout(
        [
          formatResolvedSummary(access.slug, access.environments, access.instanceIds),
          ...(envLines.length > 0 ? ['', ...envLines] : []),
          '',
          ...formatManageAccessPlan(plan),
          '',
        ].join('\n'),
      );
    }

    if (changedEntries.length === 0) {
      return buildResult(false);
    }

    if (!this.flags.yes) {
      // Fail fast instead of waiting on a prompt nobody can answer.
      if (this.jsonEnabled()) {
        this.error(
          t(
            'commands.mrt.project.manage-access.set.jsonRequiresYes',
            'Confirmation is required to apply these changes. Re-run with --yes to apply them in --json (non-interactive) mode.',
          ),
        );
      }
      if (!this.operations.isInteractive()) {
        this.error(
          t(
            'commands.mrt.project.manage-access.set.nonInteractiveRequiresYes',
            'Confirmation is required to apply these changes, but no interactive terminal is available. Re-run with --yes to apply them without prompting.',
          ),
        );
      }

      const confirmed = await this.operations.confirm(
        t('commands.mrt.project.manage-access.set.confirm', 'Apply these changes?'),
      );
      if (!confirmed) {
        ux.stdout(t('commands.mrt.project.manage-access.set.cancelled', 'No changes applied.'));
        return buildResult(false);
      }
    }

    try {
      await this.operations.setStorefrontManageAccess(
        {
          projectSlug: project,
          origin,
          uiManagedAt: changedEntries.some((e) => e.key === 'ui') ? requested.ui : undefined,
          scapiEnabled: changedEntries.some((e) => e.key === 'scapi') ? requested.scapi : undefined,
          mrtApiEnabled: changedEntries.some((e) => e.key === 'legacy-mrt-api')
            ? requested['legacy-mrt-api']
            : undefined,
        },
        auth,
      );
    } catch (error) {
      if (error instanceof MrtManageAccessError) {
        this.error(formatManageAccessRejected(access.slug, error.status, error.reason));
      }
      throw error;
    }

    if (!this.jsonEnabled()) {
      ux.stdout(formatManageAccessApplied(access.slug, changedEntries, access.instanceIds));
    }

    return buildResult(true);
  }

  /**
   * Reads the requested values from exactly one of `--body`, `--file`, or the individual value flags.
   */
  private resolveRequestedChanges(): ManageAccessChanges {
    const {ui, scapi, 'legacy-mrt-api': legacyMrtApi, body, file} = this.flags;
    const hasValueFlags = ui !== undefined || scapi !== undefined || legacyMrtApi !== undefined;
    const sources = [body !== undefined, file !== undefined, hasValueFlags].filter(Boolean).length;

    if (sources > 1) {
      this.error(
        t(
          'commands.mrt.project.manage-access.set.inputsExclusive',
          'Use only one of --body, --file, or --ui/--scapi/--legacy-mrt-api.',
        ),
      );
    }

    if (body !== undefined) {
      try {
        return parseManageAccessBody(body);
      } catch (error) {
        this.error((error as Error).message);
      }
    }

    if (file !== undefined) {
      const path = resolve(file);
      let raw: string;
      try {
        raw = this.operations.readFile(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          this.error(t('commands.mrt.project.manage-access.set.fileNotFound', 'File not found: {{path}}', {path}));
        }
        this.error(
          t('commands.mrt.project.manage-access.set.fileReadFailed', 'Could not read {{path}}: {{message}}', {
            path,
            message: (error as Error).message,
          }),
        );
      }
      try {
        return parseManageAccessBody(raw, `--file ${file}`);
      } catch (error) {
        this.error((error as Error).message);
      }
    }

    const requested: ManageAccessChanges = {};
    if (ui !== undefined) requested.ui = ui as UiManagedAt;
    if (scapi !== undefined) requested.scapi = parseBoolean(scapi);
    if (legacyMrtApi !== undefined) requested['legacy-mrt-api'] = parseBoolean(legacyMrtApi);

    if (Object.keys(requested).length === 0) {
      this.error(
        t(
          'commands.mrt.project.manage-access.set.noChanges',
          'Nothing to change. Provide at least one of --ui, --scapi, or --legacy-mrt-api, or a JSON object with --body or --file.',
        ),
      );
    }

    return requested;
  }
}
