/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Checks on supplied native inventory and pricebook XML; no storefront simulation.
 *
 * @internal
 */
import {activationDate} from './activation-checks.js';
import {compareInstants, instantFromDate} from './bm-datetime.js';
import {
  INVENTORY_DUPLICATE_RECORDS,
  INVENTORY_EMPTY_BLACKOUT,
  PRICE_TIER_QTY_INVALID,
  PRICE_DUPLICATE_ENTRY,
  PRICE_PARENT_CYCLE,
  PRICE_PARENT_MISSING,
  PRICE_BASE_QTY_ONE_MISSING,
} from './check-definitions.js';
import {compareStrings, repr} from './compat.js';
import {parseDecimal} from './decimal.js';
import {
  CheckResult,
  scopeSite,
  type CheckDefinition,
  type CheckStatus,
  type Dataset,
  type Inventory,
  type Pricebook,
  type PricebookEntry,
} from './model.js';
import {ScopeMetrics} from './scope-metrics.js';

const BOOLEAN_FLAGS = new Set(['true', 'false', '0', '1']);

/**
 * The identity of a price entry (product, numeric quantity, validity dates) and how its quantity is written.
 * Quantities such as "1" and "1.0" share one identity using JavaScript number precision.
 */
export function priceEntryKey(entry: Partial<PricebookEntry>): {display: string; key: string; productId: string} {
  const quantity = entry.quantity ?? '';
  const numeric = parseDecimal(quantity);
  const productId = entry.product_id ?? '';
  return {
    key: JSON.stringify([
      productId,
      numeric !== null ? ['number', String(numeric)] : ['text', quantity],
      entry.online_from ?? '',
      entry.online_to ?? '',
    ]),
    display: numeric !== null ? quantity.trim() : quantity,
    productId,
  };
}

function counter<T>(items: Iterable<T>, key: (item: T) => string): Map<string, {count: number; first: T}> {
  const counts = new Map<string, {count: number; first: T}>();
  for (const item of items) {
    const id = key(item);
    const entry = counts.get(id);
    if (entry) entry.count += 1;
    else counts.set(id, {count: 1, first: item});
  }
  return counts;
}

/**
 * Builds one inventory or price result. Without `available`, the check is not assessed; otherwise any
 * examples fail it.
 */
export function createResult(
  definition: CheckDefinition,
  examples: string[],
  options: {
    missingInputs?: string[];
    available?: boolean;
    unavailable?: string;
    metrics?: ScopeMetrics;
  } = {},
): CheckResult {
  const distinctExamples = [...new Set(examples)];
  const missingInputs = [...new Set(options.missingInputs ?? [])];
  const available = options.available ?? true;
  const status: CheckStatus = !available ? 'not_assessed' : distinctExamples.length > 0 ? 'failed' : 'passed';
  const descriptions: Record<string, string> = {
    not_assessed: options.unavailable ?? 'Required source inputs were not supplied.',
    failed: definition.description,
    passed: 'No issue found in the supplied scope.',
  };
  const {metrics} = options;
  return new CheckResult({
    definition,
    status,
    description: descriptions[status],
    findings:
      distinctExamples.length > 0 ? [{examples: distinctExamples.slice(0, 10), count: distinctExamples.length}] : [],
    missingInputs,
    affectedScope: metrics ? metrics.summary(distinctExamples.length, {scopeNotes: missingInputs}) : null,
    affectedEntities: metrics && available && distinctExamples.length > 0 ? metrics.entities() : [],
  });
}

/** Runs the two inventory checks. */
export function runInventoryChecks(dataset: Dataset): CheckResult[] {
  const checks: CheckResult[] = [];
  const lists = dataset.inventories;
  const present = lists.length > 0;
  const missingInputs = present
    ? []
    : [
        'Missing inventory data files. Provide the inventory data files exported in Business Manager to enable this check.',
      ];
  const recordsMissing = [
    ...missingInputs,
    ...lists
      .filter((inventory) => !inventory.recordsPresent && inventory.records.length === 0)
      .map(
        (inventory) =>
          `Inventory list ${repr(inventory.listId)} in ${inventory.source} is missing its records section. ` +
          'Provide an inventory export containing the records section to complete this check.',
      ),
  ];
  const recordsUnavailable = present
    ? 'Inventory records could not be assessed because the supplied export is missing its records section.'
    : 'Required source inputs were not supplied.';

  // inventory_duplicate_records
  const duplicates: string[] = [];
  const duplicateMetrics = new ScopeMetrics({
    unit: 'inventory_product_ids',
    basis: 'Distinct product IDs within each supplied inventory-list snapshot, not distinct storefront products.',
  });
  for (const inventory of lists) {
    const counts = new Map<string, number>();
    for (const record of inventory.records) {
      const productId = record.product_id ?? '';
      counts.set(productId, (counts.get(productId) ?? 0) + 1);
    }
    for (const [productId, count] of counts) {
      if (productId.trim()) duplicateMetrics.inspect([inventory.source, inventory.listId, productId]);
      if (productId && count > 1) {
        duplicates.push(`${inventory.listId}: ${productId} (${count} records in ${inventory.source})`);
        duplicateMetrics.flag([inventory.source, inventory.listId, productId], {
          productId,
          source: inventory.source,
        });
      }
    }
  }
  checks.push(
    createResult(INVENTORY_DUPLICATE_RECORDS, duplicates, {
      missingInputs: recordsMissing,
      available: present && (recordsMissing.length === 0 || duplicates.length > 0),
      unavailable: recordsUnavailable,
      metrics: duplicateMetrics,
    }),
  );

  // inventory_empty_blackout
  const site = scopeSite(dataset);
  const listId = site ? site.inventoryListId : '';
  const matches = listId ? lists.filter((item) => item.listId === listId) : [];
  const selected: Inventory | null = matches.length === 1 ? matches[0] : null;
  const selectedMissing: string[] = [];
  const stockDefaultKnown = selected !== null && BOOLEAN_FLAGS.has(selected.defaultInstock.toLowerCase());

  if (!listId) {
    selectedMissing.push(
      'The supplied site export does not identify its assigned inventory list. Provide a site export containing the inventory-list assignment to enable this check.',
    );
  } else if (selected === null) {
    selectedMissing.push(
      `This check requires exactly one inventory export for the site's assigned list, ${listId}. Provide the matching export and exclude duplicate snapshots.`,
    );
  } else if (!stockDefaultKnown) {
    selectedMissing.push(
      `The supplied export for inventory list ${selected.listId} has a missing or invalid Default In Stock value. Check the setting on the list's General tab in Business Manager, then provide a fresh export of that list.`,
    );
  }

  const emptyDefaultFalse: string[] = [];
  if (selected && selected.records.length === 0 && ['false', '0'].includes(selected.defaultInstock.toLowerCase())) {
    emptyDefaultFalse.push(`List ${selected.listId} has no stock records and Default In Stock is turned off.`);
  }

  checks.push(
    createResult(INVENTORY_EMPTY_BLACKOUT, emptyDefaultFalse, {
      missingInputs: selectedMissing,
      available: stockDefaultKnown,
    }),
  );
  return checks;
}

/** Runs the five pricebook checks. */
export function runPricebookChecks(dataset: Dataset, options: {startedAt: Date}): CheckResult[] {
  const checks: CheckResult[] = [];
  const priceBooks = dataset.pricebooks;
  const present = priceBooks.length > 0;
  const missing = present
    ? []
    : ["Download the relevant books and their parents using Business Manager's Price Books Export."];
  const entriesOf = (book: Pricebook): Array<Partial<PricebookEntry>> => book.entries;

  // price_tier_qty_invalid
  const quantities: string[] = [];
  const quantitiesMetrics = new ScopeMetrics({
    unit: 'price_entries',
    basis: 'Supplied price entries with an explicit quantity inspected.',
  });
  let quantityOmitted = false;
  for (const book of priceBooks) {
    entriesOf(book).forEach((entry, index) => {
      const productId = entry.product_id ?? '';
      const entryKey = [book.source, book.pricebookId, index];
      const rawQuantity = entry.quantity ?? '';
      if (!rawQuantity) quantityOmitted = true;
      const quantity = rawQuantity ? parseDecimal(rawQuantity) : null;
      if (rawQuantity) quantitiesMetrics.inspect(entryKey, {attributeId: 'quantity'});
      if (rawQuantity && (quantity === null || quantity <= 0)) {
        quantities.push(`${book.pricebookId}/${productId}: quantity=${repr(rawQuantity)}`);
        quantitiesMetrics.flag(entryKey, {attributeId: 'quantity', productId, source: book.source});
      }
    });
  }
  checks.push(
    createResult(PRICE_TIER_QTY_INVALID, quantities, {
      missingInputs:
        missing.length > 0
          ? missing
          : quantityOmitted
            ? ['Native quantity omitted: confirm tier semantics before interpreting unit-price coverage']
            : [],
      available: present && (!quantityOmitted || quantities.length > 0),
      metrics: quantitiesMetrics,
    }),
  );

  // price_duplicate_entry
  const repeatedEntries: string[] = [];
  const repeatedMetrics = new ScopeMetrics({
    unit: 'price_entries',
    basis: 'Supplied price entries inspected for repeated product, quantity and date-interval keys.',
  });
  for (const book of priceBooks) {
    const entries = entriesOf(book);
    const keyed = entries.map(priceEntryKey);
    const keys = counter(keyed, (entry) => entry.key);
    for (const {count, first} of keys.values()) {
      if (count > 1) {
        repeatedEntries.push(
          `${book.pricebookId}: ${first.productId} quantity=${first.display} (${count} repeated entries)`,
        );
      }
    }
    keyed.forEach((entry, index) => {
      const entryKey = [book.source, book.pricebookId, index];
      repeatedMetrics.inspect(entryKey);
      if (keys.get(entry.key)!.count > 1) {
        repeatedMetrics.flag(entryKey, {productId: entry.productId, source: book.source});
      }
    });
  }
  checks.push(
    createResult(PRICE_DUPLICATE_ENTRY, repeatedEntries, {
      missingInputs: missing,
      available: present,
      metrics: repeatedMetrics,
    }),
  );

  // price_parent_cycle
  const idCounts = new Map<string, number>();
  for (const book of priceBooks) idCounts.set(book.pricebookId, (idCounts.get(book.pricebookId) ?? 0) + 1);
  const byId = new Map<string, Pricebook>();
  for (const book of priceBooks) if (idCounts.get(book.pricebookId) === 1) byId.set(book.pricebookId, book);
  const ambiguous = [...[...idCounts].filter(([, count]) => count > 1).map(([id]) => id)].sort(compareStrings);
  const cycleMissing =
    missing.length > 0
      ? missing
      : ambiguous.length > 0
        ? [`One unambiguous pricebook snapshot for repeated IDs: ${ambiguous.join(', ')}`]
        : [];
  const cycles = new Set<string>();
  for (const start of byId.keys()) {
    const path: string[] = [];
    let current = start;
    while (byId.has(current)) {
      if (path.includes(current)) {
        cycles.add([...path.slice(path.indexOf(current)), current].join(' → '));
        break;
      }
      path.push(current);
      current = byId.get(current)!.parentId;
    }
  }
  checks.push(
    createResult(PRICE_PARENT_CYCLE, [...cycles].sort(compareStrings), {
      missingInputs: cycleMissing,
      available: present && (ambiguous.length === 0 || cycles.size > 0),
    }),
  );

  // price_parent_missing
  const unresolved = [
    ...priceBooks
      .filter((book) => book.parentId && !idCounts.has(book.parentId))
      .map((book) => `${book.pricebookId}: parent ${book.parentId}`),
  ].sort(compareStrings);
  checks.push(createResult(PRICE_PARENT_MISSING, unresolved, {missingInputs: missing, available: present}));

  // price_base_qty_one_missing
  const timestamp = instantFromDate(options.startedAt);
  const coverageMissing = [...missing];
  if (ambiguous.length > 0) {
    coverageMissing.push(`One unambiguous pricebook snapshot for repeated IDs: ${ambiguous.join(', ')}`);
  }
  const coverageMetrics = new ScopeMetrics({
    unit: 'price_product_ids',
    basis:
      'Distinct product IDs represented by exported entries in each supplied pricebook and its ancestors, ' +
      'counted separately per chain; only unambiguous supported chains/products assessed, not catalog products or runtime prices.',
  });
  const validProducts = new Map<string, Set<string>>();
  const productGaps = new Map<string, Map<string, string[]>>();
  for (const [bookId, book] of byId) {
    const valid = new Set<string>();
    const gapsByProduct = new Map<string, string[]>();
    validProducts.set(bookId, valid);
    productGaps.set(bookId, gapsByProduct);
    const entries = entriesOf(book);
    const keys = counter(entries.map(priceEntryKey), (entry) => entry.key);
    for (const entry of entries) {
      const productId = entry.product_id ?? '';
      if (!productId.trim()) {
        coverageMissing.push(`${bookId}: price entries without a product ID cannot establish a product population`);
        continue;
      }
      let gaps = gapsByProduct.get(productId);
      if (!gaps) {
        gaps = [];
        gapsByProduct.set(productId, gaps);
      }
      const entryGaps: string[] = [];
      if (keys.get(priceEntryKey(entry).key)!.count > 1) {
        entryGaps.push('Repeated product/quantity/date entry keys need an unambiguous snapshot');
      }
      const kind = entry.price_kind ?? 'amount';
      if (kind === 'percentage') {
        entryGaps.push('Percentage-based price derivation is not evaluated by this base-record check');
      } else if (kind !== 'amount') {
        entryGaps.push('Unsupported native price representation needs an adapter');
      }
      const quantity = parseDecimal(entry.quantity ?? '');
      if (!entry.quantity) {
        entryGaps.push('Confirm omitted native quantity semantics before unit-tier coverage');
      } else if (quantity === null || quantity <= 0) {
        entryGaps.push('Valid positive numeric price quantities are required for unit-tier coverage');
      }
      const start = activationDate(entry.online_from ?? '');
      const end = activationDate(entry.online_to ?? '');
      const startDate = start.value;
      const endDate = end.value;
      if (
        start.malformed ||
        start.unsupported ||
        end.malformed ||
        end.unsupported ||
        (startDate !== null && !startDate.aware) ||
        (endDate !== null && !endDate.aware)
      ) {
        entryGaps.push('Valid supported timezone-aware price validity dates are required');
      } else if (startDate && endDate && compareInstants(startDate, endDate) > 0) {
        entryGaps.push('Ordered price validity dates are required');
      }
      gaps.push(...entryGaps);
      if (
        entryGaps.length === 0 &&
        kind === 'amount' &&
        quantity !== null &&
        quantity === 1 &&
        parseDecimal(entry.amount ?? '') !== null &&
        (startDate === null || compareInstants(startDate, timestamp) <= 0) &&
        (endDate === null || compareInstants(timestamp, endDate) <= 0)
      ) {
        valid.add(productId);
      }
    }
  }

  const missingAmounts: string[] = [];
  for (const [bookId, book] of byId) {
    const chain: string[] = [];
    let cursor = bookId;
    while (cursor && byId.has(cursor) && !chain.includes(cursor)) {
      chain.push(cursor);
      cursor = byId.get(cursor)!.parentId;
    }
    if (cursor) {
      coverageMissing.push(
        `${bookId}: Unambiguous complete parent pricebook chain required (unresolved or cyclic: ${cursor})`,
      );
      continue;
    }
    const population = new Set(chain.flatMap((parent) => [...productGaps.get(parent)!.keys()]));
    const currentProducts = new Set(chain.flatMap((parent) => [...validProducts.get(parent)!]));
    for (const productId of [...population].sort(compareStrings)) {
      const gaps = [...new Set(chain.flatMap((parent) => productGaps.get(parent)!.get(productId) ?? []))];
      if (gaps.length > 0) {
        coverageMissing.push(...gaps.map((gap) => `${bookId}/${productId}: ${gap}`));
        continue;
      }
      const entityKey = [book.source, bookId, productId];
      coverageMetrics.inspect(entityKey);
      if (!currentProducts.has(productId)) {
        missingAmounts.push(`${bookId}/${productId}: no current quantity-one numeric amount in the supplied chain`);
        coverageMetrics.flag(entityKey, {productId, source: book.source});
      }
    }
  }
  checks.push(
    createResult(PRICE_BASE_QTY_ONE_MISSING, missingAmounts, {
      missingInputs: coverageMissing,
      available: present && (coverageMissing.length === 0 || missingAmounts.length > 0),
      metrics: present ? coverageMetrics : undefined,
    }),
  );
  return checks;
}
