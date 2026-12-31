/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Input and result contracts for the readiness checks.
 *
 * Naming: entity properties are camelCase. Records that are written to the
 * report as they are (images, inventory records, price entries, metadata
 * definitions, input diagnostics) keep the snake_case keys of the report.
 * Collections keyed by data values (locales, site IDs, attribute IDs, product
 * IDs) are Maps so that their insertion order is kept for numeric-looking keys.
 */

/**
 * A check's outcome over its comparison units (eg. products, variants, etc).
 *
 * - passed: all applicable units pass; no findings or gaps remain.
 * - failed: one or more units do not pass and fail the report; gaps may remain.
 * - review: one or more units do not pass and add a warning; gaps may remain.
 * - partial: one or more units pass, but gaps prevent verifying all units;
 *   requires at least one gap and no findings.
 * - not_assessed: gaps prevent verifying any unit; requires at least one gap
 *   and no findings.
 * - not_applicable: no applicable units exist; no findings or blocking gaps.
 *
 * Producers select failed/review for verified violations first, then partial
 * or not_assessed for remaining gaps, otherwise passed or not_applicable.
 * Reading an entity alone does not establish an assessed comparison.
 */
export type CheckStatus = 'failed' | 'not_applicable' | 'not_assessed' | 'partial' | 'passed' | 'review';

export interface ProductCustomAttribute {
  attributeId: string;
  locale: string;
  siteId: string;
  values: string[];
}

export interface ProductImage {
  path: string;
  view_type: string;
  locale: string;
}

/** A product or catalog variation attribute as exported. */
export interface VariationAttributeDefinition {
  attribute_id: string;
  variation_attribute_id: string;
  values: string[];
  shared: boolean;
  legacy: boolean;
}

export interface Product {
  productId: string;
  source: string;
  catalogId: string;
  names: Map<string, string>;
  shortDescriptions: Map<string, string>;
  longDescriptions: Map<string, string>;
  /** attribute ID to locale to values */
  customAttributes: Map<string, Map<string, string[]>>;
  images: ProductImage[];
  variants: string[];
  variationGroups: string[];
  bundledProducts: string[];
  setProducts: string[];
  /** site ID (or "default") to flag text */
  online: Map<string, string>;
  searchable: Map<string, string>;
  productType: string;
  /** Contradictory repeated fields, kept rather than silently using the last value. */
  contentConflicts: string[];
  onlineFrom: Map<string, string>;
  onlineTo: Map<string, string>;
  variationAttributes: VariationAttributeDefinition[];
  customAttributeRecords: ProductCustomAttribute[];
  clearedFields: Set<string>;
  classificationCategoryId: string;
  classificationCatalogId: string;
}

export interface XmlSource {
  path: string;
  inputFormat: 'bm_xml';
}

export interface AttributeReference {
  attributeId: string;
  system: boolean;
}

export interface AttributeGroup {
  groupId: string;
  source: string;
  attributes: AttributeReference[];
}

export interface SortInstruction {
  kind: string;
  attribute_path: string;
  dynamic_attribute_id: string;
  attribute_context: string;
}

export interface WeightedAttribute {
  attribute_path: string;
  direction: string;
  default_value: string;
}

/**
 * A native metadata, search or sorting definition: the element's own tag
 * (`kind`), its attributes (also copied as snake_case keys), its leaf child
 * values (snake_case keys), and where it came from.
 */
export interface SearchDefinition {
  [key: string]: unknown;
  kind: string;
  source: string;
  category_id: string;
  attributes: Record<string, string>;
  attribute_paths: string[];
  directions: string[];
  scope: string;
  site_id: string;
  display_names?: Record<string, string>;
  value_definitions?: Array<{default: string; value: string}>;
  instructions?: SortInstruction[];
  weighted_attributes?: WeightedAttribute[];
  object_type?: string;
  system?: boolean;
}

export interface Catalog {
  catalogId: string;
  source: XmlSource;
  products: Product[];
  categoryIds: string[];
  /** [product ID, category ID] */
  assignments: Array<[string, string]>;
  refinements: SearchDefinition[];
  imageSettings: Map<string, string>;
  categoryParents: Map<string, string>;
  attributeDefinitions: Map<string, SearchDefinition>;
  variationAttributes: VariationAttributeDefinition[];
  categoryRefinementsPresent: Set<string>;
  attributeGroups: Map<string, AttributeGroup[]>;
}

export interface Site {
  siteId: string;
  source: string;
  catalogId: string;
  inventoryListId: string;
  pricebookIds: string[];
  locales: string[];
  defaultLocale: string;
  preferences: Map<string, string>;
  unresolvedSettings: string[];
}

/** A stock record: `product_id`, `source`, and each child element as a snake_case key. */
export interface InventoryRecord {
  [key: string]: string;
  product_id: string;
  source: string;
}

export interface Inventory {
  listId: string;
  source: string;
  defaultInstock: string;
  records: InventoryRecord[];
  recordsPresent: boolean;
}

export interface PricebookEntry {
  [key: string]: string | undefined;
  product_id: string;
  source: string;
  online_from: string;
  online_to: string;
  price_kind: string;
  quantity: string;
  amount?: string;
  percentage?: string;
}

export interface Pricebook {
  pricebookId: string;
  source: string;
  currency: string;
  parentId: string;
  online: string;
  entries: PricebookEntry[];
  onlineFrom: string;
  onlineTo: string;
}

export interface SearchConfigSource {
  source: string;
  kind: string;
  scope: string;
  site_id: string;
}

/** Parsed, input-error-free entities in the explicitly selected check scope. */
export interface Dataset {
  catalogs: Catalog[];
  sites: Site[];
  inventories: Inventory[];
  pricebooks: Pricebook[];
  searchDefinitions: SearchDefinition[];
  productAttributeDefinitions: SearchDefinition[];
  searchConfigSources: SearchConfigSource[];
  productAttributeGroups: AttributeGroup[];
  /** Explicit selections only; inferred scope must not confirm standalone exports. */
  selectedSiteId: string;
  selectedCatalogIds: string[];
}

export interface InputDiagnostic {
  source: string;
  code: string;
  detail: string;
  action?: string;
}

export interface SourceRecord {
  source: string;
  kind: string;
  bytes: number;
  sha256: string;
  valid: boolean;
}

/** Parsed exports and diagnostics; prepare before passing data to checks. */
export interface DatasetParsingResult {
  dataset: Dataset;
  sources: SourceRecord[];
  inputErrors: InputDiagnostic[];
  inputWarnings: InputDiagnostic[];
}

export interface ReviewPolicy {
  importance: string;
  potentialImpact: string;
  actionKind: string;
}

export interface Finding {
  examples: string[];
  count: number;
}

/** An affected identifier for the separate local CSV, never an attribute value. */
export interface AffectedEntity {
  unit: string;
  entityId: string;
  productId: string;
  catalogId: string;
  siteId: string;
  attributeId: string;
  locale: string;
  source: string;
}

/**
 * Counts for the actual source population inspected by one check. `null` is
 * deliberate: occurrence counts cannot establish unique products or a
 * meaningful denominator. Counts never imply live-site impact.
 */
export interface AffectedScope {
  unit: string;
  affectedCount: null | number;
  assessedCount: null | number;
  occurrenceCount: number;
  excludedCount: null | number;
  percentage: null | number;
  basis: string;
  catalogIds: string[];
  siteIds: string[];
  locales: string[];
  attributeIds: string[];
  affectedAttributeIds: string[];
  scopeNotes: string[];
}

export interface CheckDefinition {
  group: string;
  title: string;
  description: string;
  recommendation: string;
  errorCode: string;
  steps: string[];
  reviewPolicy: ReviewPolicy;
  blocking: boolean;
}

export const DEFAULT_SCOPE_BASIS = 'Reported source occurrences; unique affected entities were not counted.';

export function createProduct(init: Partial<Product> & Pick<Product, 'productId' | 'source'>): Product {
  return {
    catalogId: '',
    names: new Map(),
    shortDescriptions: new Map(),
    longDescriptions: new Map(),
    customAttributes: new Map(),
    images: [],
    variants: [],
    variationGroups: [],
    bundledProducts: [],
    setProducts: [],
    online: new Map(),
    searchable: new Map(),
    productType: '',
    contentConflicts: [],
    onlineFrom: new Map(),
    onlineTo: new Map(),
    variationAttributes: [],
    customAttributeRecords: [],
    clearedFields: new Set(),
    classificationCategoryId: '',
    classificationCatalogId: '',
    ...init,
  };
}

export function createCatalog(
  init: Partial<Omit<Catalog, 'source'>> & {catalogId: string; source: string | XmlSource},
): Catalog {
  const source: XmlSource = typeof init.source === 'string' ? {path: init.source, inputFormat: 'bm_xml'} : init.source;
  return {
    products: [],
    categoryIds: [],
    assignments: [],
    refinements: [],
    imageSettings: new Map(),
    categoryParents: new Map(),
    attributeDefinitions: new Map(),
    variationAttributes: [],
    categoryRefinementsPresent: new Set(),
    attributeGroups: new Map(),
    ...init,
    source,
  };
}

export function createSite(init: Partial<Site> & Pick<Site, 'siteId' | 'source'>): Site {
  return {
    catalogId: '',
    inventoryListId: '',
    pricebookIds: [],
    locales: [],
    defaultLocale: '',
    preferences: new Map(),
    unresolvedSettings: [],
    ...init,
  };
}

export function createInventory(init: Partial<Inventory> & Pick<Inventory, 'listId' | 'source'>): Inventory {
  return {defaultInstock: '', records: [], recordsPresent: false, ...init};
}

export function createPricebook(init: Partial<Pricebook> & Pick<Pricebook, 'pricebookId' | 'source'>): Pricebook {
  return {currency: '', parentId: '', online: '', entries: [], onlineFrom: '', onlineTo: '', ...init};
}

export function createDataset(init: Partial<Dataset> = {}): Dataset {
  return {
    catalogs: [],
    sites: [],
    inventories: [],
    pricebooks: [],
    searchDefinitions: [],
    productAttributeDefinitions: [],
    searchConfigSources: [],
    productAttributeGroups: [],
    selectedSiteId: '',
    selectedCatalogIds: [],
    ...init,
  };
}

export function createParsingResult(init: Partial<DatasetParsingResult> = {}): DatasetParsingResult {
  return {dataset: createDataset(), sources: [], inputErrors: [], inputWarnings: [], ...init};
}

export function createAffectedEntity(
  init: Partial<AffectedEntity> & Pick<AffectedEntity, 'entityId' | 'unit'>,
): AffectedEntity {
  return {productId: '', catalogId: '', siteId: '', attributeId: '', locale: '', source: '', ...init};
}

export function createAffectedScope(init: Partial<AffectedScope> = {}): AffectedScope {
  return {
    unit: 'occurrences',
    affectedCount: null,
    assessedCount: null,
    occurrenceCount: 0,
    excludedCount: null,
    percentage: null,
    basis: DEFAULT_SCOPE_BASIS,
    catalogIds: [],
    siteIds: [],
    locales: [],
    attributeIds: [],
    affectedAttributeIds: [],
    scopeNotes: [],
    ...init,
  };
}

export function createFinding(examples: string[] = [], count = 0): Finding {
  return {examples, count};
}

/** The report form of an affected scope. */
export interface AffectedScopeJson {
  unit: string;
  affected_count: null | number;
  assessed_count: null | number;
  occurrence_count: number;
  excluded_count: null | number;
  percentage: null | number;
  basis: string;
  catalog_ids: string[];
  site_ids: string[];
  locales: string[];
  attribute_ids: string[];
  affected_attribute_ids: string[];
  scope_notes: string[];
}

/** The report form of one check result, in report key order. */
export interface CheckResultJson {
  status: CheckStatus;
  description: string;
  findings: Finding[];
  missing_inputs: string[];
  affected_scope: AffectedScopeJson;
  error_code: string;
  title: string;
  recommendation: string;
  group: string;
  customer_advice: {action_kind: string; importance: null | string; potential_impact: string};
  priority: 'BLOCKING' | 'WARNING';
}

export function affectedScopeToJson(scope: AffectedScope): AffectedScopeJson {
  return {
    unit: scope.unit,
    affected_count: scope.affectedCount,
    assessed_count: scope.assessedCount,
    occurrence_count: scope.occurrenceCount,
    excluded_count: scope.excludedCount,
    percentage: scope.percentage,
    basis: scope.basis,
    catalog_ids: [...scope.catalogIds],
    site_ids: [...scope.siteIds],
    locales: [...scope.locales],
    attribute_ids: [...scope.attributeIds],
    affected_attribute_ids: [...scope.affectedAttributeIds],
    scope_notes: [...scope.scopeNotes],
  };
}

const STATUSES = new Set<string>(['failed', 'not_applicable', 'not_assessed', 'partial', 'passed', 'review']);

export interface CheckResultInit {
  definition: CheckDefinition;
  status: CheckStatus;
  description: string;
  findings?: Finding[];
  missingInputs?: string[];
  affectedScope?: AffectedScope | null;
  affectedEntities?: AffectedEntity[];
}

/** One check's outcome. Immutable; use {@link CheckResult.with} to derive a changed copy. */
export class CheckResult {
  readonly affectedEntities: AffectedEntity[];
  readonly affectedScope: AffectedScope | null;
  readonly definition: CheckDefinition;
  readonly description: string;
  readonly findings: Finding[];
  readonly missingInputs: string[];
  readonly status: CheckStatus;

  constructor(init: CheckResultInit) {
    this.definition = init.definition;
    this.status = init.status;
    this.description = init.description;
    this.findings = init.findings ?? [];
    this.missingInputs = init.missingInputs ?? [];
    this.affectedScope = init.affectedScope ?? null;
    this.affectedEntities = init.affectedEntities ?? [];
  }

  get actionKind(): string {
    if (this.status === 'not_assessed' || this.status === 'partial') return 'provide_information';
    if (this.status === 'not_applicable') return 'none';
    if (this.status === 'review' && this.reviewPolicy.actionKind !== 'verify_exports') return 'review_in_bm';
    return this.reviewPolicy.actionKind;
  }

  get errorCode(): string {
    return this.definition.errorCode;
  }

  get group(): string {
    return this.definition.group;
  }

  /** Ordering weight; incomplete checks without findings and inapplicable checks have none. */
  get importance(): null | string {
    if (this.status === 'not_assessed' || this.status === 'partial' || this.status === 'not_applicable') return null;
    return this.reviewPolicy.importance;
  }

  get priority(): 'BLOCKING' | 'WARNING' {
    return this.status === 'failed' && this.definition.blocking ? 'BLOCKING' : 'WARNING';
  }

  get reviewPolicy(): ReviewPolicy {
    return this.definition.reviewPolicy;
  }

  get title(): string {
    return this.definition.title;
  }

  /** The report form. Affected identifiers are written to a separate CSV, never here. */
  toJson(): CheckResultJson {
    if (!STATUSES.has(this.status)) throw new Error(`Unsupported check state: ${this.status}`);
    let scope =
      this.affectedScope ??
      createAffectedScope({occurrenceCount: this.findings.reduce((total, finding) => total + finding.count, 0)});
    if (this.status === 'not_assessed') {
      scope = {
        ...scope,
        affectedCount: null,
        assessedCount: null,
        occurrenceCount: 0,
        percentage: null,
        affectedAttributeIds: [],
        scopeNotes: [...new Set([...scope.scopeNotes, 'This validation could not establish an assessed population.'])],
      };
    } else if (this.status === 'not_applicable') {
      scope = {
        ...scope,
        affectedCount: 0,
        assessedCount: 0,
        occurrenceCount: 0,
        percentage: null,
        affectedAttributeIds: [],
      };
    }
    return {
      status: this.status,
      description: this.description,
      findings: this.findings.map((finding) => ({examples: [...finding.examples], count: finding.count})),
      missing_inputs: [...this.missingInputs],
      affected_scope: affectedScopeToJson(scope),
      error_code: this.errorCode,
      title: this.title,
      recommendation: this.definition.recommendation,
      group: this.group,
      customer_advice: {
        importance: this.importance,
        potential_impact: this.reviewPolicy.potentialImpact,
        action_kind: this.actionKind,
      },
      priority: this.priority,
    };
  }

  /** A copy with some fields replaced. */
  with(changes: Partial<CheckResultInit>): CheckResult {
    return new CheckResult({
      definition: this.definition,
      status: this.status,
      description: this.description,
      findings: this.findings,
      missingInputs: this.missingInputs,
      affectedScope: this.affectedScope,
      affectedEntities: this.affectedEntities,
      ...changes,
    });
  }
}

/** The single site in the prepared scope, if unambiguous. */
export function scopeSite(dataset: Dataset): Site | null {
  return dataset.sites.length === 1 ? dataset.sites[0] : null;
}
