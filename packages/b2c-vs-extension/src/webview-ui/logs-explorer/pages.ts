/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import type {ExplorerResults} from './protocol.js';

/**
 * Appends the next page to the results shown, skipping entries already shown.
 * Totals and flags come from the page, which the host keeps cumulative.
 */
export function appendPage(current: ExplorerResults, page: ExplorerResults): ExplorerResults {
  const seen = new Set(current.rows.map((r) => r.key));
  return {...page, rows: [...current.rows, ...page.rows.filter((r) => !seen.has(r.key))]};
}
