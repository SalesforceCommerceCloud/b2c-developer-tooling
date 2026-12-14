/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Small deterministic counters over structured source identities.
 *
 * No display-string parsing and no business-population inference. Entity sets
 * exist only during detection; reports receive bounded metadata and exact counts.
 *
 * @internal
 */
import {displayValue, roundHalfEven, sorted, unique} from './compat.js';
import {createAffectedEntity, createAffectedScope, type AffectedEntity, type AffectedScope} from './model.js';

/** A counted entity: an ID, or a tuple of IDs. */
export type ScopeEntity = readonly (number | string)[] | string;

export interface ScopeContext {
  catalogId?: string;
  siteId?: string;
  locale?: string;
  attributeId?: string;
  productId?: string;
  source?: string;
}

export const DEFAULT_PRODUCT_BASIS =
  'Unique supplied product IDs with an applicable value inspected; not live storefront eligibility.';

/** The set key for an entity. A string entity is its own key, so sets of product IDs can be passed directly. */
export function entityKey(entity: ScopeEntity): string {
  return typeof entity === 'string' ? entity : `\u0000${JSON.stringify(entity)}`;
}

export interface ScopeMetricsOptions {
  unit?: string;
  basis?: string;
  /** Entity keys (for product IDs, the IDs themselves) excluded from the assessed population. */
  excluded?: Iterable<string> | null;
}

export class ScopeMetrics {
  /** Keys of affected entities. */
  readonly affected = new Set<string>();
  readonly affectedAttributeIds = new Set<string>();
  /** Keys of assessed entities. */
  readonly assessed = new Set<string>();
  readonly attributeIds = new Set<string>();
  basis: string;
  readonly catalogIds = new Set<string>();
  excluded: null | Set<string>;
  readonly locales = new Set<string>();
  readonly siteIds = new Set<string>();
  unit: string;

  private readonly rows = new Map<string, {key: string[]; row: AffectedEntity}>();

  constructor(options: ScopeMetricsOptions = {}) {
    this.unit = options.unit ?? 'products';
    this.basis = options.basis ?? DEFAULT_PRODUCT_BASIS;
    this.excluded = options.excluded ? new Set(options.excluded) : null;
  }

  /** Affected entity rows for the CSV, in a stable order. */
  entities(): AffectedEntity[] {
    return sorted(this.rows.values(), (entry) => entry.key).map((entry) => entry.row);
  }

  /** Counts an entity as affected (and assessed). */
  flag(entity: ScopeEntity, context: ScopeContext = {}): void {
    this.inspect(entity, context);
    this.affected.add(entityKey(entity));
    if (context.attributeId) this.affectedAttributeIds.add(context.attributeId);
    const identity = typeof entity === 'string' ? entity : JSON.stringify(entity);
    const productId =
      context.productId || (this.unit === 'products' || this.unit === 'product_families' ? displayValue(entity) : '');
    const row = createAffectedEntity({
      unit: this.unit,
      entityId: identity,
      productId,
      catalogId: context.catalogId ?? '',
      siteId: context.siteId ?? '',
      locale: context.locale ?? '',
      attributeId: context.attributeId ?? '',
      source: context.source ?? '',
    });
    const key = [
      row.unit,
      row.entityId,
      row.productId,
      row.catalogId,
      row.siteId,
      row.attributeId,
      row.locale,
      row.source,
    ];
    this.rows.set(JSON.stringify(key), {key, row});
  }

  /** Counts an entity as assessed, recording its context. */
  inspect(entity: ScopeEntity, context: ScopeContext = {}): void {
    this.assessed.add(entityKey(entity));
    if (context.catalogId) this.catalogIds.add(context.catalogId);
    if (context.siteId) this.siteIds.add(context.siteId);
    if (context.locale) this.locales.add(context.locale);
    if (context.attributeId) this.attributeIds.add(context.attributeId);
  }

  isAffected(entity: ScopeEntity): boolean {
    return this.affected.has(entityKey(entity));
  }

  isAssessed(entity: ScopeEntity): boolean {
    return this.assessed.has(entityKey(entity));
  }

  summary(
    occurrences: number,
    options: {denominatorKnown?: boolean; scopeNotes?: Iterable<string>} = {},
  ): AffectedScope {
    const total = options.denominatorKnown === false ? null : this.assessed.size;
    return createAffectedScope({
      unit: this.unit,
      affectedCount: this.affected.size,
      assessedCount: total,
      occurrenceCount: occurrences,
      excludedCount: this.excluded === null ? null : this.excluded.size,
      percentage: total ? roundHalfEven((this.affected.size / total) * 100, 2) : null,
      basis: this.basis,
      catalogIds: sorted(this.catalogIds),
      siteIds: sorted(this.siteIds),
      locales: sorted(this.locales),
      attributeIds: sorted(this.attributeIds),
      affectedAttributeIds: sorted(this.affectedAttributeIds),
      scopeNotes: unique(options.scopeNotes ?? []),
    });
  }
}
