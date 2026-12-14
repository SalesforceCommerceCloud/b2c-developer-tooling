/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Deterministic review priorities, separate from check outcomes.
 *
 * Priorities describe what to investigate first. They never certify training
 * readiness, predict revenue loss, or turn an unknown requirement into a defect.
 *
 * @internal
 */
import type {Comparable} from './compat.js';

export const IMPORTANCE_ORDER: ReadonlyMap<string, number> = new Map([
  ['High', 0],
  ['Medium', 1],
  ['Low', 2],
]);

/** Report groups, in display order, with their headings. */
export const GROUPS: ReadonlyArray<readonly [string, string]> = [
  ['exports', 'Check the exports first'],
  ['product_setup', 'Review product setup'],
  ['product_information', 'Improve product information'],
  ['search_and_selling', 'Review search and selling settings'],
];

/** The fields of a report row that decide its position. */
export interface PriorityRow {
  advice: {importance?: null | string};
  affected_scope?: null | {affected_count?: null | number; unit?: string};
  error_code: string;
  group: string;
}

/**
 * Sort key for report rows. Breadth only orders comparable observations within
 * the same group and priority; it never promotes an optional review into a blocker.
 */
export function prioritySortKey(row: PriorityRow): Comparable[] {
  const scope = row.affected_scope ?? {};
  const group = GROUPS.findIndex(([key]) => key === row.group);
  if (group < 0) throw new Error(`Unknown report group: ${row.group}`);
  return [
    IMPORTANCE_ORDER.get(row.advice.importance ?? '') ?? 3,
    group,
    scope.unit ?? 'occurrences',
    -(scope.affected_count || 0),
    row.error_code,
  ];
}
