/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import type {ReadinessReport, ReportCheck} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';

const CATALOG_NS = 'http://www.demandware.com/xml/impex/catalog/2006-10-31';
const INVENTORY_NS = 'http://www.demandware.com/xml/impex/inventory/2007-05-31';
const PRICEBOOK_NS = 'http://www.demandware.com/xml/impex/pricebook/2006-10-31';

/**
 * Writes a small export set: one site, its storefront catalog, inventory list
 * and price book. The price book's parent `base` is deliberately missing.
 */
export function writeExports(root: string): string {
  const files: Record<string, string> = {
    'sites/RefArch/site.xml':
      '<site><site-catalog>storefront</site-catalog><inventory-list>online</inventory-list>' +
      '<price-books><price-book>usd</price-book></price-books></site>',
    'catalogs/storefront.xml': `<?xml version="1.0" encoding="UTF-8"?>
<catalog xmlns="${CATALOG_NS}" catalog-id="storefront">
  <category category-id="hats"><display-name xml:lang="x-default">Hats</display-name></category>
  <product product-id="hat-1">
    <display-name xml:lang="x-default">Wool hat</display-name>
    <online-flag>true</online-flag><searchable-flag>true</searchable-flag>
  </product>
  <product product-id="hat-2 ">
    <display-name xml:lang="x-default">Cotton hat</display-name>
    <online-flag>true</online-flag><searchable-flag>true</searchable-flag>
  </product>
  <category-assignment product-id="hat-1" category-id="hats"/>
</catalog>
`,
    'inventory/online.xml': `<inventory xmlns="${INVENTORY_NS}"><inventory-list><header list-id="online"><default-instock>false</default-instock></header><records><record product-id="hat-1"><allocation>5</allocation></record></records></inventory-list></inventory>`,
    'pricebooks/usd.xml': `<pricebooks xmlns="${PRICEBOOK_NS}"><pricebook><header pricebook-id="usd"><currency>USD</currency><parent>base</parent><online-flag>true</online-flag></header><price-tables><price-table product-id="hat-1"><amount quantity="1">20.00</amount></price-table></price-tables></pricebook></pricebooks>`,
  };
  const directory = path.join(root, 'exports');
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, contents);
  }
  return directory;
}

/** A serialized check with neutral defaults. */
export function reportCheck(overrides: Partial<ReportCheck> & Pick<ReportCheck, 'validation_id'>): ReportCheck {
  return {
    status: 'passed',
    description: 'Checks something.',
    findings: [],
    missing_inputs: [],
    affected_scope: {
      unit: 'products',
      affected_count: null,
      assessed_count: null,
      occurrence_count: 0,
      excluded_count: null,
      percentage: null,
      basis: '',
      catalog_ids: [],
      site_ids: [],
      locales: [],
      attribute_ids: [],
      affected_attribute_ids: [],
      scope_notes: [],
    },
    title: overrides.validation_id,
    recommendation: 'Correct the data in Business Manager.',
    group: 'product_setup',
    customer_advice: {action_kind: 'correct_data', importance: null, potential_impact: ''},
    priority: 'WARNING',
    affected_identifiers_available: false,
    ...overrides,
  };
}

/** A report with two flagged checks (one blocking), one passed and one not assessed. */
export function sampleReport(overrides: Partial<ReadinessReport> = {}): ReadinessReport {
  const checks = [
    reportCheck({
      validation_id: 'SRC-ID-WHITESPACE',
      status: 'failed',
      title: 'Product IDs with surrounding spaces',
      findings: [{examples: ['hat-2 '], count: 1}],
      affected_scope: {
        ...reportCheck({validation_id: 'x'}).affected_scope,
        affected_count: 1,
        assessed_count: 2,
        occurrence_count: 1,
        percentage: 50,
      },
    }),
    reportCheck({
      validation_id: 'SRC-IMAGE-REQUIRED',
      status: 'review',
      priority: 'BLOCKING',
      group: 'product_information',
      title: 'Products without images',
      findings: [{examples: ['hat-1', 'hat-2 '], count: 2}],
    }),
    reportCheck({validation_id: 'SRC-ID-EMPTY'}),
    reportCheck({
      validation_id: 'SRC-ATTR-TYPE',
      status: 'not_assessed',
      title: 'Custom attribute value types',
      missing_inputs: ['Export the system object type extensions.'],
    }),
  ];
  const counts: Record<string, number> = {};
  for (const check of checks) counts[check.status] = (counts[check.status] ?? 0) + 1;
  return {
    schema_version: 1,
    tool_version: '1.2.0',
    generated_at: '2026-01-15T12:00:00+00:00',
    site_id: 'RefArch',
    input_format: 'Business Manager exports (XML)',
    input_warnings: [],
    sources: [
      {source: 'exports/catalogs/storefront.xml', kind: 'catalog', bytes: 100, sha256: 'a', valid: true},
      {source: 'exports/sites/RefArch/site.xml', kind: 'site', bytes: 50, sha256: 'b', valid: true},
    ],
    counts,
    checks,
    affected_entities_file: null,
    affected_entities_omitted_checks: [],
    review_scope: {
      name: 'Business Manager export review',
      required_check_ids: ['SRC-ID-EMPTY', 'SRC-ID-WHITESPACE'],
      incomplete_check_ids: [],
      scope_gaps: [],
      optional_unassessed_count: 1,
    },
    assessment_complete: true,
    all_registered_checks_assessed: false,
    measurements: {
      source_scope: {} as ReadinessReport['measurements']['source_scope'],
      catalogs: 1,
      product_definitions: 2,
      inventory_lists: 0,
      pricebooks: 0,
    },
    limitations: [],
    ...overrides,
  };
}
