/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Read-only review of downloaded Business Manager exports.
 *
 * @internal
 */
import {runActivationChecks} from './activation-checks.js';
import {runAttributeChecks} from './attribute-checks.js';
import {runCatalogChecks} from './catalog-checks.js';
import {repr, sortedStrings} from './compat.js';
import {runInventoryChecks, runPricebookChecks} from './inventory-checks.js';
import type {
  AffectedEntity,
  CheckResult,
  CheckResultJson,
  Dataset,
  DatasetParsingResult,
  InputDiagnostic,
  SourceRecord,
} from './model.js';
import {runSearchConfigChecks} from './search-config-checks.js';
import {analyzeSourceScope, type SourceScopeAnalysis} from './source-scope.js';
import {runVariationChecks} from './variation-checks.js';

/** The version of the review rules. Reports record it so results can be compared across releases. */
export const RULES_VERSION = '1.2.0';

/**
 * These observations use explicit values within each source catalog. They do
 * not require choosing a storefront, combining product graphs or inferring
 * customer intent. Other catalog checks keep the bundle-scope guard.
 */
const SOURCE_INTRINSIC_CATALOG_CHECKS: ReadonlySet<string> = new Set([
  'missing_id',
  'invalid_id_format',
  'id_duplicate',
  'id_whitespace',
  'id_emoji',
  'id_control_char',
  'id_non_ascii',
  'flag_online_invalid_bool',
  'flag_searchable_invalid_bool',
  'link_self_reference',
  'link_duplicate_reference',
  'category_duplicate',
  'image_path_invalid',
  'image_missing_extension',
]);

/** Input diagnostics that prevent analysis. They are not product-data findings. */
export class InputError extends Error {
  readonly errors: InputDiagnostic[];

  constructor(errors: InputDiagnostic[]) {
    super(errors.map((error) => `[${error.code || 'input_error'}] ${error.source}: ${error.detail}`).join('\n'));
    this.name = 'InputError';
    this.errors = [...errors];
  }
}

/** One check in the report, with whether its affected identifiers were exported. */
export interface ReportCheck extends CheckResultJson {
  affected_identifiers_available: boolean;
}

/** One affected identifier, for the local CSV download. */
export interface AffectedEntityRow {
  priority: string;
  title: string;
  error_code: string;
  unit: string;
  entity_id: string;
  product_id: string;
  catalog_id: string;
  site_id: string;
  attribute_id: string;
  locale: string;
  source: string;
}

/** What completing the baseline review requires, and what is still open. */
export interface ReviewScope {
  name: string;
  required_check_ids: string[];
  incomplete_check_ids: string[];
  scope_gaps: string[];
  optional_unassessed_count: number;
}

/** The review result, in the key order of the written `results.json`. */
export interface ReadinessResult {
  schema_version: 2;
  tool_version: string;
  generated_at: string;
  site_id: null | string;
  input_format: string;
  input_warnings: InputDiagnostic[];
  sources: SourceRecord[];
  counts: Record<string, number>;
  checks: ReportCheck[];
  affected_entities_file: null | string;
  affected_entities_omitted_checks: Array<{error_code: string; title: string}>;
  /** Written to the CSV file named by `affected_entities_file`, never to `results.json`. */
  _affected_entities: AffectedEntityRow[];
  review_scope: ReviewScope;
  assessment_complete: boolean;
  all_registered_checks_assessed: boolean;
  measurements: {
    source_scope: SourceScopeAnalysis;
    catalogs: number;
    product_definitions: number;
    inventory_lists: number;
    pricebooks: number;
  };
  limitations: string[];
}

export interface ScopeOptions {
  /** The Business Manager site to review, or '' when the exports name only one. */
  siteId: string;
  /** Catalogs to review; empty selects every supplied catalog. */
  catalogIds: string[];
}

export interface AnalyzeOptions extends ScopeOptions {
  /** The assessment time used for activation windows and the report timestamp. */
  startedAt: Date;
}

/**
 * Defines completion for the baseline supplied-source review. Missing optional
 * business intent and platform-specific semantics stay visible as coverage
 * limits without making a completed review endless. A finding can be blocking
 * even when the review itself completed.
 */
function reviewScope(dataset: Dataset, checks: ReportCheck[], gaps: string[]): ReviewScope {
  const available = new Map(checks.map((check) => [check.error_code, check]));
  const required = new Set<string>();
  if (dataset.catalogs.length > 0) for (const id of SOURCE_INTRINSIC_CATALOG_CHECKS) required.add(id);
  if (dataset.inventories.length > 0) {
    for (const id of [
      'inventory_duplicate_records',
      'inventory_missing_id',
      'invalid_quantity_type',
      'inventory_availability_invalid_bool',
    ])
      required.add(id);
  }
  if (dataset.pricebooks.length > 0) {
    for (const id of [
      'price_record_invalid',
      'price_tier_qty_invalid',
      'price_currency_invalid',
      'price_duplicate_entry',
      'price_parent_cycle',
    ]) {
      required.add(id);
    }
  }
  // Only checks that are registered can be required.
  for (const id of required) if (!available.has(id)) required.delete(id);
  const incomplete = sortedStrings(
    [...required].filter((id) => {
      const check = available.get(id)!;
      return check.status === 'not_assessed' || check.status === 'partial' || check.missing_inputs.length > 0;
    }),
  );
  return {
    name: 'Business Manager export review',
    required_check_ids: sortedStrings(required),
    incomplete_check_ids: incomplete,
    scope_gaps: [...new Set(gaps)],
    optional_unassessed_count: checks.filter(
      (check) => (check.status === 'not_assessed' || check.status === 'partial') && !required.has(check.error_code),
    ).length,
  };
}

/** Rejects input errors and selects the supplied catalogs unless narrowed explicitly. */
export function prepareDataset(parsed: DatasetParsingResult, options: ScopeOptions): Dataset {
  const {siteId, catalogIds} = options;
  const data = parsed.dataset;
  const effectiveCatalogIds =
    catalogIds.length > 0 ? [...catalogIds] : data.catalogs.map((catalog) => catalog.catalogId);
  const selectedCatalogIds = new Set(effectiveCatalogIds);
  const supplied = new Set(data.catalogs.map((catalog) => catalog.catalogId));
  const absent = [...selectedCatalogIds].filter((id) => !supplied.has(id));
  const errors = [...parsed.inputErrors];
  if (
    errors.length === 0 &&
    data.catalogs.length === 0 &&
    data.sites.length === 0 &&
    data.inventories.length === 0 &&
    data.pricebooks.length === 0 &&
    data.searchDefinitions.length === 0
  ) {
    errors.push({
      source: 'downloaded exports',
      code: 'native_exports_missing',
      detail:
        'No supported Business Manager exports were found. In Business Manager, ' +
        "export the catalog, inventory lists, price books or selected site's " +
        'Site Import & Export archive, then rerun with those downloaded files.',
    });
  }
  if (absent.length > 0) {
    errors.push({
      source: 'assessment settings',
      code: 'catalog_scope_missing',
      detail: `Selected catalog IDs not supplied: ${sortedStrings(absent).join(', ')}`,
    });
  }
  if (siteId && data.sites.length > 0 && !data.sites.some((site) => site.siteId === siteId)) {
    errors.push({
      source: 'assessment settings',
      code: 'site_scope_missing',
      detail: 'The selected site is not represented in the supplied site settings.',
    });
  }
  if (errors.length > 0) throw new InputError(errors);
  return {
    ...data,
    selectedSiteId: siteId,
    selectedCatalogIds: effectiveCatalogIds,
    catalogs: data.catalogs.filter(
      (catalog) => effectiveCatalogIds.length === 0 || selectedCatalogIds.has(catalog.catalogId),
    ),
    sites: data.sites.filter((site) => !siteId || site.siteId === siteId),
  };
}

/** The ISO 8601 form of a UTC instant, with microseconds only when the time has a fraction. */
function isoformat(date: Date): string {
  const milliseconds = date.getUTCMilliseconds();
  const fraction = milliseconds ? `.${String(milliseconds * 1000).padStart(6, '0')}` : '';
  return `${date.toISOString().slice(0, 19)}${fraction}+00:00`;
}

function affectedEntityRow(check: ReportCheck, entity: AffectedEntity): AffectedEntityRow {
  return {
    priority: check.priority,
    title: check.title,
    error_code: check.error_code,
    unit: entity.unit,
    entity_id: entity.entityId,
    product_id: entity.productId,
    catalog_id: entity.catalogId,
    site_id: entity.siteId,
    attribute_id: entity.attributeId,
    locale: entity.locale,
    source: entity.source,
  };
}

/** Returns bounded findings from error-free, explicitly scoped parsed inputs. */
export async function analyze(parsed: DatasetParsingResult, options: AnalyzeOptions): Promise<ReadinessResult> {
  const {startedAt} = options;
  const data = prepareDataset(parsed, options);
  const selectedCatalogs = data.catalogs;
  const scopeMissing: string[] = [];
  if (new Set(data.catalogs.map((catalog) => catalog.catalogId)).size > 1 && data.selectedCatalogIds.length === 0) {
    scopeMissing.push('Export the site catalog and base catalogs from Business Manager.');
  }
  if (data.sites.length > 1 && !data.selectedSiteId) {
    scopeMissing.push('Select one site from the site-export archive');
  }
  const checks: CheckResult[] = [
    ...runCatalogChecks(data),
    ...runInventoryChecks(data),
    ...runPricebookChecks(data, {startedAt}),
    ...runVariationChecks(data),
    ...runActivationChecks(data, {startedAt}),
    ...(await runAttributeChecks(data)),
    ...runSearchConfigChecks(data),
  ];
  const ids = checks.map((check) => check.errorCode);
  if (ids.length !== new Set(ids).size) throw new Error('Error codes must be unique');
  // Full affected identifiers are an optional local CSV download. They stay
  // out of the bounded HTML examples and the JSON result.
  const exportedIdentifiers = new Map(
    checks
      .filter((check) => (check.status === 'failed' || check.status === 'review') && check.affectedEntities.length > 0)
      .map((check) => [check.errorCode, check.affectedEntities]),
  );
  const serializedChecks: ReportCheck[] = [];
  const affectedEntities: AffectedEntityRow[] = [];
  for (const check of checks) {
    const entities = exportedIdentifiers.get(check.errorCode) ?? [];
    const serialized: ReportCheck = {...check.toJson(), affected_identifiers_available: entities.length > 0};
    serializedChecks.push(serialized);
    for (const entity of entities) affectedEntities.push(affectedEntityRow(serialized, entity));
  }
  const counts: Record<string, number> = {};
  for (const check of serializedChecks) counts[check.status] = (counts[check.status] ?? 0) + 1;
  const sourceMeasurements = analyzeSourceScope(data);
  const unconfirmedCount = sourceMeasurements.unconfirmed_site_family_count ?? 0;
  const missingStorefront = sourceMeasurements.missing_storefront_catalog_id;
  const warnings = [...parsed.inputWarnings];
  if (missingStorefront) {
    warnings.push({
      source: "selected site's catalog assignment",
      code: 'site_catalog_export_missing',
      detail:
        `The selected site is assigned to storefront catalog ${repr(missingStorefront)}, ` +
        'but that catalog was not supplied. In Business Manager, export this catalog ' +
        'and its relevant additional base catalogs, then rerun. A base catalog ' +
        'alone cannot establish which products belong to this site.',
    });
  }
  if (unconfirmedCount) {
    const examples = sourceMeasurements.unconfirmed_site_family_examples.join(', ');
    warnings.push({
      source: 'selected site and catalogs',
      code: 'site_membership_unconfirmed',
      detail:
        `${unconfirmedCount} product families appear only in additional catalogs, ` +
        `without confirmed membership in this site's storefront (${examples}). ` +
        'Their site-specific content, image and category requirements were not assessed. ' +
        'Confirm the intended products and include their storefront definitions or assignments ' +
        'before deciding whether a Business Manager correction is needed.',
    });
  }
  const scopeGaps = [...scopeMissing];
  if (selectedCatalogs.length === 0 && data.inventories.length === 0 && data.pricebooks.length === 0) {
    scopeGaps.push('Supply catalog, inventory or price book data to complete a source-data review.');
  }
  if (missingStorefront) scopeGaps.push("Supply the selected site's assigned storefront catalog.");
  const scope = reviewScope(data, serializedChecks, scopeGaps);
  return {
    schema_version: 2,
    tool_version: RULES_VERSION,
    generated_at: isoformat(startedAt),
    site_id: data.selectedSiteId || (data.sites.length === 1 ? data.sites[0].siteId : null),
    input_format: 'Business Manager exports (XML)',
    input_warnings: warnings,
    sources: [...parsed.sources],
    counts,
    checks: serializedChecks,
    affected_entities_file: affectedEntities.length > 0 ? 'affected-products.csv' : null,
    affected_entities_omitted_checks: serializedChecks
      .filter(
        (check) =>
          (check.status === 'failed' || check.status === 'review') &&
          check.findings.length > 0 &&
          !check.affected_identifiers_available,
      )
      .map((check) => ({error_code: check.error_code, title: check.title})),
    _affected_entities: affectedEntities,
    review_scope: scope,
    assessment_complete: scope.incomplete_check_ids.length === 0 && scope.scope_gaps.length === 0,
    all_registered_checks_assessed: !serializedChecks.some(
      (check) => check.status === 'not_assessed' || check.status === 'partial',
    ),
    measurements: {
      source_scope: sourceMeasurements,
      catalogs: selectedCatalogs.length,
      product_definitions: selectedCatalogs.reduce((total, catalog) => total + catalog.products.length, 0),
      inventory_lists: data.inventories.length,
      pricebooks: data.pricebooks.length,
    },
    limitations: [
      'This report reviews downloaded source data; it does not determine whether a live site is ready to launch.',
      'Business-policy checks are not assessed by this source review; missing exports are not customer-data defects.',
      'Correcting these findings helps preparation; model quality and end-to-end enablement require their own assessment.',
    ],
  };
}
