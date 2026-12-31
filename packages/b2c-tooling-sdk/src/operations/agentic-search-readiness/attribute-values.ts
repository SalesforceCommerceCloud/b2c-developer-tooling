/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Site and locale selection for exported custom attribute values.
 *
 * @internal
 */
import {sorted} from './compat.js';
import type {ProductCustomAttribute} from './model.js';

/**
 * Selects the custom attribute records that apply to a site: for each locale,
 * the site's own records when any of them has a value, otherwise the "default"
 * records. `unknownSite` is true when no site is selected but some records are
 * site-specific.
 */
export function selectCustomAttributesBySite(
  records: ProductCustomAttribute[],
  siteId: string,
): {selected: ProductCustomAttribute[]; unknownSite: boolean} {
  const unknownSite = !siteId && records.some((record) => record.siteId !== 'default');
  const byLocale = new Map<string, ProductCustomAttribute[]>();
  for (const record of records) {
    if (record.siteId === 'default' || record.siteId === siteId) {
      if (!byLocale.has(record.locale)) byLocale.set(record.locale, []);
      byLocale.get(record.locale)!.push(record);
    }
  }
  const selected: ProductCustomAttribute[] = [];
  for (const localeRecords of byLocale.values()) {
    let siteRecords = localeRecords.filter((record) => siteId && record.siteId === siteId);
    // Site records with only empty or whitespace values do not override the default.
    if (!siteRecords.some((record) => record.values.some((value) => value.trim()))) siteRecords = [];
    selected.push(
      ...(siteRecords.length > 0 ? siteRecords : localeRecords.filter((record) => record.siteId === 'default')),
    );
  }
  return {selected, unknownSite};
}

/** True when records for the same locale carry different values. */
export function hasConflictingValues(records: ProductCustomAttribute[]): boolean {
  for (const locale of new Set(records.map((record) => record.locale))) {
    const choices = records.filter((record) => record.locale === locale);
    if (new Set(choices.map((record) => JSON.stringify(sorted(record.values)))).size > 1) return true;
  }
  return false;
}
