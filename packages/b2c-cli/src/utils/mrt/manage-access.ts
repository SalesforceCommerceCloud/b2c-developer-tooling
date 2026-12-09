/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {
  StorefrontEnvironment,
  StorefrontManageAccess,
  UiManagedAt,
} from '@salesforce/b2c-tooling-sdk/operations/mrt';

/**
 * Manage-access state using the CLI's user-facing keys.
 */
export interface ManageAccessState {
  ui: UiManagedAt;
  scapi: boolean | null;
  'legacy-mrt-api': boolean | null;
}

/**
 * JSON result of `mrt project manage-access get`.
 */
export interface ManageAccessGetResult extends ManageAccessState {
  project: string;
  environments: StorefrontEnvironment[];
  instances: string[];
}

const UI_EXPLANATIONS: Record<UiManagedAt, string> = {
  mrt: 'Managed in Runtime Admin. BM Dev Workspace is read-only for this storefront.',
  b2c: 'Managed in Business Manager. Runtime Admin is read-only for this storefront.',
};

const SCAPI_EXPLANATIONS = {
  true: 'SCAPI MRT Admin API available for this storefront.',
  false: 'SCAPI MRT Admin API not available for this storefront.',
};

const LEGACY_EXPLANATIONS = {
  true: 'Direct MRT API read/writes allowed.',
  false: 'Direct MRT API read/writes blocked.',
};

const UNKNOWN_EXPLANATION = 'Not reported by the server.';

const NO_WRITE_PATH_WARNING =
  '[!] No write path anywhere: SCAPI and direct MRT API access are both off for this storefront.';

/**
 * Maps SDK manage-access fields to the CLI's user-facing keys.
 */
export function toManageAccessState(access: StorefrontManageAccess): ManageAccessState {
  return {
    ui: access.uiManagedAt,
    scapi: access.scapiEnabled,
    'legacy-mrt-api': access.mrtApiEnabled,
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function explainBoolean(value: boolean | null, explanations: {true: string; false: string}): [string, string] {
  if (value === null) return ['unknown', UNKNOWN_EXPLANATION];
  return [String(value), explanations[`${value}`]];
}

/**
 * Formats manage-access state as human-readable text.
 */
export function formatManageAccess(result: ManageAccessGetResult): string {
  const state: ManageAccessState = {ui: result.ui, scapi: result.scapi, 'legacy-mrt-api': result['legacy-mrt-api']};

  const rows: [string, string][] = [
    [`ui: ${state.ui}`, UI_EXPLANATIONS[state.ui]],
    ...[
      ['scapi', explainBoolean(state.scapi, SCAPI_EXPLANATIONS)] as const,
      ['legacy-mrt-api', explainBoolean(state['legacy-mrt-api'], LEGACY_EXPLANATIONS)] as const,
    ].map(([key, [value, explanation]]): [string, string] => [`${key}: ${value}`, explanation]),
  ];
  const labelWidth = Math.max(...rows.map(([label]) => label.length));

  const lines = [
    `Storefront: ${result.project}`,
    `Resolved across ${plural(result.instances.length, 'instance')} / ${plural(result.environments.length, 'environment')}`,
    '',
    JSON.stringify(state, null, 2),
    '',
    ...rows.map(([label, explanation]) => `${label.padEnd(labelWidth)} -> ${explanation}`),
  ];

  if (state.scapi === false && state['legacy-mrt-api'] === false) {
    lines.push('', NO_WRITE_PATH_WARNING);
  }

  if (result.environments.length > 0) {
    lines.push('', ...formatEnvironments(result.environments));
  }

  return lines.join('\n');
}

/**
 * Formats the "Environments:" block listing each environment and its B2C instance.
 */
export function formatEnvironments(environments: StorefrontEnvironment[]): string[] {
  if (environments.length === 0) return [];
  const slugWidth = Math.max(...environments.map((e) => e.slug.length));
  return [
    'Environments:',
    ...environments.map((e) => `  ${e.slug.padEnd(slugWidth)}  ${e.instanceId ?? '(no B2C instance connected)'}`),
  ];
}

/**
 * Formats the "Resolving instances..." summary line.
 */
export function formatResolvedSummary(
  project: string,
  environments: StorefrontEnvironment[],
  instances: string[],
): string {
  return `Resolving instances for "${project}"... found ${plural(environments.length, 'environment')} across ${plural(instances.length, 'instance')}.`;
}

/**
 * Manage-access values requested by `manage-access set`. Omitted keys are not requested.
 */
export type ManageAccessChanges = Partial<{
  ui: UiManagedAt;
  scapi: boolean;
  'legacy-mrt-api': boolean;
}>;

/**
 * A requested manage-access key with its current and requested values.
 */
export interface ManageAccessPlanEntry {
  key: keyof ManageAccessState;
  from: boolean | null | UiManagedAt;
  to: boolean | null | UiManagedAt;
  changed: boolean;
}

const PLAN_KEYS: (keyof ManageAccessState)[] = ['ui', 'scapi', 'legacy-mrt-api'];

/**
 * Compares requested values with the current state. Every key is returned;
 * keys that were not requested keep their current value and are unchanged.
 */
export function planManageAccessChanges(
  current: ManageAccessState,
  requested: ManageAccessChanges,
): ManageAccessPlanEntry[] {
  return PLAN_KEYS.flatMap((key) => {
    const from = current[key];
    const to = requested[key] ?? from;
    return [{key, from, to, changed: from !== to}];
  });
}

const UI_VALUES: ReadonlySet<unknown> = new Set<UiManagedAt>(['b2c', 'mrt']);

/**
 * Parses the `--body` / `--file` JSON payload of `manage-access set`, for example
 * `{"ui":"b2c","scapi":true,"legacy-mrt-api":false}`.
 *
 * Every key is optional, but at least one is required. `ui` must be `"mrt"` or
 * `"b2c"`; `scapi` and `legacy-mrt-api` must be JSON booleans.
 *
 * @param raw - JSON string from `--body` or the `--file` contents
 * @param source - Name of the input, used in error messages (for example `--file ./access.json`)
 * @returns The requested changes
 * @throws Error with a user-facing message when the payload is invalid
 */
export function parseManageAccessBody(raw: string, source = '--body'): ManageAccessChanges {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid ${source}: not valid JSON (${(error as Error).message}).`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid ${source}: expected a JSON object, for example {"ui":"b2c","scapi":true}.`);
  }

  const body = parsed as Record<string, unknown>;
  const unknownKeys = Object.keys(body).filter((key) => !(PLAN_KEYS as string[]).includes(key));
  if (unknownKeys.length > 0) {
    throw new Error(
      `Invalid ${source}: unknown key(s) ${unknownKeys.map((k) => `"${k}"`).join(', ')}. Allowed keys: ${PLAN_KEYS.join(', ')}.`,
    );
  }

  const changes: ManageAccessChanges = {};
  if (body.ui !== undefined) {
    if (!UI_VALUES.has(body.ui)) {
      throw new Error(`Invalid ${source}: "ui" must be "mrt" or "b2c" (got ${JSON.stringify(body.ui)}).`);
    }
    changes.ui = body.ui as UiManagedAt;
  }
  for (const key of ['scapi', 'legacy-mrt-api'] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw new TypeError(`Invalid ${source}: "${key}" must be true or false (got ${JSON.stringify(value)}).`);
    }
    changes[key] = value;
  }

  if (Object.keys(changes).length === 0) {
    throw new Error(`Invalid ${source}: provide at least one of ${PLAN_KEYS.join(', ')}.`);
  }

  return changes;
}

/**
 * JSON result of `mrt project manage-access set`.
 */
export interface ManageAccessSetResult extends ManageAccessState {
  project: string;
  /** Whether a change was sent to the API. False when nothing changed or the user declined. */
  applied: boolean;
  /** Every key with its previous and requested value; `changed` marks keys that were (or would be) written. */
  changes: ManageAccessPlanEntry[];
  environments: StorefrontEnvironment[];
  instances: string[];
}

/**
 * Docs links shown in manage-access warnings.
 */
const DOCS_LINKS = {
  bmRoles: 'https://help.salesforce.com/s/articleView?id=cc.b2c_creating_roles.htm',
  scapiClient: 'https://developer.salesforce.com/docs/commerce/commerce-api/guide/authorization-for-admin-apis.html',
  scapiMigration: 'https://sfdc.co/mrt-scapi',
  mrtApiDeprecation:
    'https://developer.salesforce.com/docs/commerce/pwa-kit-managed-runtime/references/about-pwa-kit-managed-runtime/feature-retirement.html',
};

interface PlanNote {
  marker: '[!]' | '[i]';
  lines: string[];
}

function displayValue(value: boolean | null | UiManagedAt): string {
  return value === null ? 'unknown' : String(value);
}

function planNotes(entry: ManageAccessPlanEntry): PlanNote[] {
  const {key, to, changed} = entry;

  if (key === 'ui') {
    if (!changed) return [];
    return to === 'b2c'
      ? [
          {
            marker: '[!]',
            lines: [
              'Runtime Admin becomes READ-ONLY for this storefront. BM users need a',
              'role with Storefront management permission to continue managing it.',
              'This command does not create BM roles for you.',
              `Docs: Creating BM roles -> ${DOCS_LINKS.bmRoles}`,
            ],
          },
        ]
      : [
          {
            marker: '[i]',
            lines: [
              'Runtime Admin becomes writable again. BM Dev Workspace becomes',
              'read-only for this storefront instead.',
            ],
          },
          {marker: '[!]', lines: ['This does NOT revert automation already migrated to SCAPI.']},
        ];
  }

  if (key === 'scapi') {
    if (!changed) return [];
    return to
      ? [
          {
            marker: '[i]',
            lines: [
              'SCAPI MRT Admin API becomes available. Requires an API client with',
              'storefront scope, or client requests will be blocked.',
              `Docs: Setting up a SCAPI API client -> ${DOCS_LINKS.scapiClient}`,
              "Run `b2c am clients create` if you haven't already.",
            ],
          },
        ]
      : [
          {
            marker: '[!]',
            lines: [
              'SCAPI MRT Admin API becomes unavailable for this storefront. SCAPI',
              'client requests for it will be blocked.',
            ],
          },
        ];
  }

  if (!changed) return [];
  if (to) {
    return [
      {
        marker: '[!]',
        lines: [
          'Direct MRT API access becomes allowed. This may show a',
          'deprecation warning depending on the current MRT API deprecation',
          'timeline.',
          `Docs: MRT API deprecation timeline -> ${DOCS_LINKS.mrtApiDeprecation}`,
        ],
      },
    ];
  }
  return [
    {
      marker: '[!]',
      lines: [
        'Direct MRT API access will be BLOCKED immediately for this storefront,',
        'across all environments/instances. Confirm CI/CD and scripts are',
        'fully migrated to SCAPI first.',
        'Some b2c CLI commands may stop working for this storefront.',
        `Docs: SCAPI migration guide -> ${DOCS_LINKS.scapiMigration}`,
      ],
    },
    {
      marker: '[i]',
      lines: [
        'You can undo this later with `b2c mrt project manage-access set`, or',
        'in Runtime Admin or Business Manager. Both can change these access',
        'settings regardless of the `ui` value.',
      ],
    },
  ];
}

/**
 * Formats the before/after block shown before confirming `manage-access set`.
 *
 * @param entries - Requested keys from {@link planManageAccessChanges}
 */
export function formatManageAccessPlan(entries: ManageAccessPlanEntry[]): string[] {
  const changed = entries.filter((e) => e.changed);
  const unchanged = entries.filter((e) => !e.changed);
  const lines: string[] = [
    changed.length > 0
      ? 'The following will change, across ALL environments/instances above:'
      : 'Nothing to change. The storefront already has the requested values:',
  ];

  for (const entry of changed) {
    lines.push('', `  ${entry.key}: ${displayValue(entry.from)} -> ${displayValue(entry.to)}`);
    for (const note of planNotes(entry)) {
      const [first, ...rest] = note.lines;
      lines.push(`    ${note.marker} ${first}`, ...rest.map((line) => `        ${line}`));
    }
  }

  if (unchanged.length > 0) {
    lines.push('', ...unchanged.map((entry) => `  ${entry.key}: ${displayValue(entry.to)} (unchanged)`));
  }

  return lines;
}

/**
 * Formats the success message and "Next steps" shown after `manage-access set` applies changes.
 *
 * BM role steps are shown when `ui` moved to `b2c`; SCAPI client steps when `scapi` was enabled.
 *
 * @param project - Project slug
 * @param changed - Entries that were applied
 * @param instances - B2C instance IDs the storefront spans
 */
export function formatManageAccessApplied(
  project: string,
  changed: ManageAccessPlanEntry[],
  instances: string[],
): string {
  const movedToBm = changed.some((e) => e.key === 'ui' && e.to === 'b2c');
  const enabledScapi = changed.some((e) => e.key === 'scapi' && e.to === true);

  const steps: string[][] = [];
  if (movedToBm) {
    steps.push(
      [
        'Create a BM role with Storefront management permission in each instance:',
        ...(instances.length > 0 ? instances.map((id) => `- ${id}`) : ['(no B2C instances connected)']),
        'BM UI: Business Manager > Administration > Roles & Permissions',
        'CLI:   b2c bm roles create --help',
      ],
      ['Assign users to that role in each of the instances above.'],
    );
  }
  if (enabledScapi) {
    steps.push(
      ['Create a SCAPI API client for this storefront:', 'b2c am clients create --help'],
      ['Update CI/CD to use the new SCAPI client credentials.'],
    );
  }

  const lines = [`Storefront "${project}" permissions updated.`];

  if (steps.length > 0) {
    lines.push('', 'Next steps:');
    for (const [index, [first, ...rest]] of steps.entries()) {
      const prefix = `  ${index + 1}. `;
      lines.push(`${prefix}${first}`, ...rest.map((line) => `${' '.repeat(prefix.length)}${line}`));
    }
  }

  lines.push('', `Run \`b2c mrt project manage-access get -p ${project}\` anytime to check state.`);

  return lines.join('\n');
}

/**
 * Returns true when applying the plan would leave the storefront with no write path:
 * both `scapi` and `legacy-mrt-api` end up `false`. Unknown (`null`) values do not count.
 */
export function hasNoWritePath(entries: ManageAccessPlanEntry[]): boolean {
  const resulting = (key: 'legacy-mrt-api' | 'scapi') => entries.find((e) => e.key === key)?.to;
  return resulting('scapi') === false && resulting('legacy-mrt-api') === false;
}

/**
 * Formats the error shown when `manage-access set` is blocked because the result
 * would leave the storefront with no write path.
 *
 * @param project - Project slug
 * @param entries - Plan from {@link planManageAccessChanges}
 */
export function formatNoWritePathError(project: string, entries: ManageAccessPlanEntry[]): string {
  const describe = (key: 'legacy-mrt-api' | 'scapi') => {
    const entry = entries.find((e) => e.key === key);
    return entry && !entry.changed ? `${key}=false (already false)` : `${key}=false`;
  };
  return [
    `Cannot apply: the resulting state for storefront "${project}" would be ${describe('scapi')} and ${describe('legacy-mrt-api')}.`,
    'That leaves no write path to the storefront: neither the SCAPI MRT Admin API nor the direct MRT API could update it.',
    'Keep at least one of --scapi or --legacy-mrt-api set to true. No changes were applied.',
  ].join('\n');
}

/**
 * Formats the error shown when Managed Runtime returns an error for a `manage-access set` update.
 * The update is transactional, so a 4xx rejection states that nothing was applied. A 5xx
 * (for example a gateway timeout) may arrive after the update was committed, so the
 * message says the outcome is unknown and how to check it.
 *
 * @param project - Project slug
 * @param status - HTTP status of the rejected request
 * @param reason - Server-provided reason
 */
export function formatManageAccessRejected(project: string, status: number, reason: string): string {
  if (status === 403) {
    return [
      `Permission denied updating manage-access for storefront "${project}": ${reason}`,
      'Ask a user with the required role to make this change, or request that role for your account. No changes were applied.',
    ].join('\n');
  }
  if (status >= 500) {
    return [
      `Failed to update manage-access for storefront "${project}": ${reason}`,
      'MRT returned a server error, so the update may or may not have been applied.',
      `Run \`b2c mrt project manage-access get -p ${project}\` to check the current state before retrying.`,
    ].join('\n');
  }
  return [
    `Failed to update manage-access for storefront "${project}": ${reason}`,
    'The update is all-or-nothing, so no changes were applied.',
  ].join('\n');
}
