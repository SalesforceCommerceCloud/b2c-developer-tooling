/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Review of native product and pricebook activation settings without simulating a storefront.
 *
 * The native catalog schema makes product dates site-specific and nillable, so an explicit empty override
 * clears a bound. Pricebook dates are optional. A missing time zone or inheritance context is never turned
 * into a guessed time.
 *
 * @internal
 */
import {getOrCreate, repr, strip, unique} from './compat.js';
import {
  compareInstants,
  instantFromDate,
  parseDateTime,
  UNSUPPORTED_DATE_RANGE,
  type BmInstant,
  type ParsedDateTime,
} from './bm-datetime.js';
import {
  ACTIVATION_DATE_INVALID,
  ACTIVATION_ORDER_INVALID,
  ACTIVATION_TIMING_EXCLUDED,
  PRICE_ACTIVATION_DATE_INVALID,
  PRICE_ACTIVATION_FLAG_INVALID,
  PRICE_ACTIVATION_ORDER_INVALID,
} from './check-definitions.js';
import {CheckResult, scopeSite, type CheckDefinition, type CheckStatus, type Dataset, type Product} from './model.js';
import {ScopeMetrics} from './scope-metrics.js';
import {buildSourceScope} from './source-scope.js';

const TRUE_FLAGS = new Set(['true', '1']);
const FALSE_FLAGS = new Set(['false', '0']);

/** The activation checks' definitions, by canonical error code. */
export const GUIDANCE_ADDITIONS: ReadonlyMap<string, CheckDefinition> = new Map(
  [
    ACTIVATION_DATE_INVALID,
    ACTIVATION_ORDER_INVALID,
    ACTIVATION_TIMING_EXCLUDED,
    PRICE_ACTIVATION_FLAG_INVALID,
    PRICE_ACTIVATION_DATE_INVALID,
    PRICE_ACTIVATION_ORDER_INVALID,
  ].map((definition) => [definition.errorCode, definition]),
);

const UNSUPPORTED_ACTIVATION_DATE = 'Activation dates outside the supported year or microsecond range need review.';

/** A parsed activation date. `offsetMicros` is the exported UTC offset, kept to print the date as written. */
export interface ActivationDate extends ParsedDateTime {
  offsetMicros: bigint;
}

const TRAILING_ZONE = /(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses an exported activation date. The rules are those of the shared native date parser, but an
 * unsupported value is reported with the activation-specific wording.
 */
export function activationDate(value: unknown): ActivationDate {
  const parsed = parseDateTime(value);
  let offsetMicros = 0n;
  if (parsed.value && typeof value === 'string') {
    const zone = strip(value).match(TRAILING_ZONE)?.[1];
    if (zone && zone !== 'Z') {
      const sign = zone[0] === '-' ? -1n : 1n;
      offsetMicros = BigInt(Number(zone.slice(1, 3)) * 3600 + Number(zone.slice(4, 6)) * 60) * 1_000_000n * sign;
    }
  }
  return {
    ...parsed,
    unsupported: parsed.unsupported === UNSUPPORTED_DATE_RANGE ? UNSUPPORTED_ACTIVATION_DATE : parsed.unsupported,
    offsetMicros,
  };
}

const MICROS_PER_SECOND = 1_000_000n;
const MICROS_PER_DAY = 86_400n * MICROS_PER_SECOND;
/** Days from 0001-01-01 to 1970-01-01. */
const DAYS_TO_EPOCH = 719_162n;

function pad(value: bigint | number, width: number): string {
  return String(value).padStart(width, '0');
}

/** Formats an aware instant with the given UTC offset (`2026-11-17T12:00:00+05:30`). */
function isoformat(instant: BmInstant, offsetMicros: bigint): string {
  const local = instant.micros + offsetMicros;
  const days = local / MICROS_PER_DAY;
  const dayMicros = local % MICROS_PER_DAY;
  // Civil date from a day count (proleptic Gregorian calendar).
  const shifted = days - DAYS_TO_EPOCH + 719_468n;
  const era = shifted / 146_097n;
  const dayOfEra = shifted % 146_097n;
  const yearOfEra = (dayOfEra - dayOfEra / 1460n + dayOfEra / 36_524n - dayOfEra / 146_096n) / 365n;
  const dayOfYear = dayOfEra - (365n * yearOfEra + yearOfEra / 4n - yearOfEra / 100n);
  const monthIndex = (5n * dayOfYear + 2n) / 153n;
  const day = dayOfYear - (153n * monthIndex + 2n) / 5n + 1n;
  const month = monthIndex < 10n ? monthIndex + 3n : monthIndex - 9n;
  const year = yearOfEra + era * 400n + (month <= 2n ? 1n : 0n);
  const seconds = dayMicros / MICROS_PER_SECOND;
  const micro = dayMicros % MICROS_PER_SECOND;
  const offsetMinutes = (offsetMicros < 0n ? -offsetMicros : offsetMicros) / (60n * MICROS_PER_SECOND);
  return (
    `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(seconds / 3600n, 2)}:${pad((seconds / 60n) % 60n, 2)}:` +
    `${pad(seconds % 60n, 2)}${micro ? `.${pad(micro, 6)}` : ''}` +
    `${offsetMicros < 0n ? '-' : '+'}${pad(offsetMinutes / 60n, 2)}:${pad(offsetMinutes % 60n, 2)}`
  );
}

function createResult(
  definition: CheckDefinition,
  examples: string[],
  options: {missingInputs: string[]; review?: boolean; applicable?: boolean; metrics?: ScopeMetrics},
): CheckResult {
  const distinctExamples = unique(examples);
  const missingInputs = unique(options.missingInputs);
  let status: CheckStatus;
  if (distinctExamples.length > 0) status = options.review ? 'review' : 'failed';
  else if (missingInputs.length > 0) status = 'not_assessed';
  else status = (options.applicable ?? true) ? 'passed' : 'not_applicable';
  const descriptions: Record<string, string> = {
    review: definition.description,
    failed: definition.description,
    not_assessed: 'More information is needed before this activation check can reach a conclusion.',
    passed: 'No issue found in the supplied activation settings.',
    not_applicable: 'No applicable activation settings are present in the supplied scope.',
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
    affectedEntities: metrics && distinctExamples.length > 0 ? metrics.entities() : [],
  });
}

type ActivationField = 'online' | 'online_from' | 'online_to';

function fieldMap(product: Product, field: ActivationField): Map<string, string> {
  return field === 'online' ? product.online : field === 'online_from' ? product.onlineFrom : product.onlineTo;
}

/** The single value of a field across the rows for a site, or the reason it cannot be determined. */
function effective(rows: Product[], field: ActivationField, siteId: string): {value: null | string; gaps: string[]} {
  const mappings = rows.map((product) => fieldMap(product, field));
  if (!siteId && mappings.some((mapping) => [...mapping.keys()].some((key) => key !== 'default'))) {
    return {value: null, gaps: ['Confirm the selected site before interpreting site-specific online dates or flags.']};
  }
  const key = siteId && mappings.some((mapping) => mapping.has(siteId)) ? siteId : 'default';
  if (rows.some((product) => product.contentConflicts.includes(`${field.replace('_', '-')}:${key}`))) {
    return {
      value: null,
      gaps: ['Resolve conflicting same-scope activation values or confirm which catalog snapshot applies.'],
    };
  }
  const values = new Set(mappings.filter((mapping) => mapping.has(key)).map((mapping) => strip(mapping.get(key)!)));
  if (values.size > 1) {
    return {value: null, gaps: ['Confirm catalog precedence for conflicting activation settings on the same product.']};
  }
  return {value: values.size > 0 ? [...values][0] : null, gaps: []};
}

/** True when a bound is exported empty without an explicit xsi:nil clearing marker. */
function unmarkedEmpty(rows: Product[], field: ActivationField, siteId: string): boolean {
  const mappings = rows.map((product) => fieldMap(product, field));
  const key = siteId && mappings.some((mapping) => mapping.has(siteId)) ? siteId : 'default';
  return rows.some(
    (product, index) => mappings[index].get(key) === '' && !product.clearedFields.has(`${field}:${key}`),
  );
}

interface DateWindow {
  malformed: string[];
  inverted: string[];
  gaps: string[];
  start: ActivationDate;
  end: ActivationDate;
}

function dateWindow(
  label: string,
  startText: null | string,
  endText: null | string,
  options: {emptyStart?: boolean; emptyEnd?: boolean} = {},
): DateWindow {
  const start = activationDate(startText ?? '');
  const end = activationDate(endText ?? '');
  const malformed: string[] = [];
  for (const [field, value, parsed, invalidEmpty] of [
    ['online-from', startText, start, options.emptyStart ?? false],
    ['online-to', endText, end, options.emptyEnd ?? false],
  ] as const) {
    if (parsed.malformed || invalidEmpty) malformed.push(`${label}: ${field}=${repr(value)}`);
  }
  const gaps = [start, end].filter((parsed) => parsed.unsupported).map((parsed) => parsed.unsupported);
  const inverted: string[] = [];
  if (start.value !== null && end.value !== null) {
    if (!start.value.aware || !end.value.aware) {
      gaps.push('Confirm timezone-aware activation dates before comparing the date range.');
    } else if (compareInstants(start.value, end.value) > 0) {
      inverted.push(`${label}: online-from ${startText} is after online-to ${endText}`);
    }
  }
  if (malformed.length > 0) {
    gaps.push('Correct or re-export malformed activation dates before comparing their range or timing.');
  }
  return {malformed, inverted, gaps, start, end};
}

function outsideAssessment(
  label: string,
  start: ActivationDate,
  end: ActivationDate,
  assessmentTime: BmInstant,
): {details: string[]; gaps: string[]} {
  const details: string[] = [];
  const gaps: string[] = [];
  for (const [field, parsed, isOutside] of [
    ['online-from', start, (value: BmInstant) => compareInstants(assessmentTime, value) < 0],
    ['online-to', end, (value: BmInstant) => compareInstants(assessmentTime, value) > 0],
  ] as const) {
    if (parsed.value === null) continue;
    if (!parsed.value.aware) {
      gaps.push('Confirm the timezone for activation dates before comparing them with the assessment time.');
    } else if (isOutside(parsed.value)) {
      details.push(
        `${label}: ${field} ${isoformat(parsed.value, parsed.offsetMicros)} excludes assessment time ${isoformat(assessmentTime, 0n)}`,
      );
    }
  }
  return {details, gaps};
}

function unsupportedNotes(...dates: ActivationDate[]): string[] {
  return dates.filter((parsed) => parsed.unsupported).map((parsed) => parsed.unsupported);
}

function productChecks(dataset: Dataset, assessmentTime: BmInstant): CheckResult[] {
  const catalogs = dataset.catalogs;
  const products = catalogs.flatMap((catalog) => catalog.products);
  const base =
    catalogs.length > 0 && products.length > 0 ? [] : ['Native catalog exports containing the selected products'];
  if (catalogs.length > 1 && dataset.selectedCatalogIds.length === 0) {
    base.push('Confirm the catalog IDs belonging to the selected assessment.');
  }
  const scope = buildSourceScope(dataset);
  const included = new Set(scope.anchors);
  for (const members of scope.members.values()) for (const productId of members) included.add(productId);
  for (const definitions of scope.contentDefinitions.values()) for (const p of definitions) included.add(p.productId);
  const selected = products.filter((product) => included.has(product.productId));
  const grouped = new Map<string, Product[]>();
  const parents = new Map<string, Set<string>>();
  for (const product of products) {
    for (const child of [...product.variants, ...product.variationGroups]) {
      getOrCreate(parents, child, () => new Set()).add(product.productId);
    }
  }
  for (const product of selected) getOrCreate(grouped, product.productId, () => []).push(product);
  const byId = new Map<string, Product[]>();
  for (const product of products) getOrCreate(byId, product.productId, () => []).push(product);
  const site = scopeSite(dataset);
  const siteId = dataset.selectedSiteId || (site ? site.siteId : '');
  const malformed: string[] = [];
  const inverted: string[] = [];
  const timing: string[] = [];
  const basis =
    'Unique supplied product IDs with a supported explicit activation comparison inspected; intentional schedules are not defects and live eligibility was not checked.';
  const metrics = {
    date: new ScopeMetrics({basis}),
    order: new ScopeMetrics({basis}),
    timing: new ScopeMetrics({basis}),
  };
  const dateMissing = [...base];
  const orderMissing = [...base];
  const timingMissing = [...base];
  for (const [productId, rows] of grouped) {
    const start = effective(rows, 'online_from', siteId);
    const end = effective(rows, 'online_to', siteId);
    const flag = effective(rows, 'online', siteId);
    const inheritedGap: string[] = [];
    for (const [field, own] of [
      ['online_from', start.value],
      ['online_to', end.value],
    ] as const) {
      const hasInheritedDates = [...(parents.get(productId) ?? [])].some((parentId) =>
        (byId.get(parentId) ?? []).some((parent) => fieldMap(parent, field).size > 0),
      );
      if (own === null && hasInheritedDates) {
        inheritedGap.push(
          "Confirm inherited master/group activation dates before interpreting this product's complete window.",
        );
      }
    }
    const win = dateWindow(productId, start.value, end.value, {
      emptyStart: start.gaps.length === 0 && unmarkedEmpty(rows, 'online_from', siteId),
      emptyEnd: end.gaps.length === 0 && unmarkedEmpty(rows, 'online_to', siteId),
    });
    const context = {catalogId: rows[0].catalogId, siteId};
    const contextKnown = start.gaps.length === 0 && end.gaps.length === 0;
    if (
      contextKnown &&
      !win.start.unsupported &&
      !win.end.unsupported &&
      (start.value !== null || end.value !== null)
    ) {
      metrics.date.inspect(productId, context);
    }
    if (win.malformed.length > 0) metrics.date.flag(productId, context);
    if (contextKnown && win.gaps.length === 0 && win.start.value !== null && win.end.value !== null) {
      metrics.order.inspect(productId, context);
    }
    if (win.inverted.length > 0) metrics.order.flag(productId, context);
    malformed.push(...win.malformed);
    inverted.push(...win.inverted);
    dateMissing.push(...start.gaps, ...end.gaps, ...unsupportedNotes(win.start, win.end));
    orderMissing.push(...start.gaps, ...end.gaps, ...win.gaps, ...inheritedGap);
    if (flag.value !== null && FALSE_FLAGS.has(flag.value.toLowerCase())) continue;
    timingMissing.push(...start.gaps, ...end.gaps, ...flag.gaps, ...win.gaps, ...inheritedGap);
    if (flag.value === null || !TRUE_FLAGS.has(flag.value.toLowerCase())) {
      timingMissing.push('An explicit valid online flag is needed before reviewing product activation timing.');
      continue;
    }
    if (
      win.malformed.length === 0 &&
      win.inverted.length === 0 &&
      start.gaps.length === 0 &&
      end.gaps.length === 0 &&
      flag.gaps.length === 0
    ) {
      const result = outsideAssessment(productId, win.start, win.end, assessmentTime);
      if (result.gaps.length === 0 && inheritedGap.length === 0 && !win.start.unsupported && !win.end.unsupported) {
        metrics.timing.inspect(productId, context);
      }
      if (result.details.length > 0) metrics.timing.flag(productId, context);
      timing.push(...result.details);
      timingMissing.push(...result.gaps);
    }
  }
  const applicable = selected.length > 0;
  return [
    createResult(ACTIVATION_DATE_INVALID, malformed, {missingInputs: dateMissing, applicable, metrics: metrics.date}),
    createResult(ACTIVATION_ORDER_INVALID, inverted, {missingInputs: orderMissing, applicable, metrics: metrics.order}),
    createResult(ACTIVATION_TIMING_EXCLUDED, timing, {
      missingInputs: timingMissing,
      applicable,
      metrics: metrics.timing,
      review: true,
    }),
  ];
}

function pricebookChecks(dataset: Dataset): CheckResult[] {
  const missing =
    dataset.pricebooks.length > 0 ? [] : ['Supply native pricebook exports to inspect their activation settings.'];
  const invalidFlags: string[] = [];
  const malformed: string[] = [];
  const inverted: string[] = [];
  const basis =
    'Supplied pricebook source/ID definitions with an applicable explicit activation value inspected; not primary pricebook selection, inherited activation or live storefront eligibility.';
  const metrics = {
    flag: new ScopeMetrics({unit: 'pricebooks', basis}),
    date: new ScopeMetrics({unit: 'pricebooks', basis}),
    order: new ScopeMetrics({unit: 'pricebooks', basis}),
  };
  const dateMissing = [...missing];
  const orderMissing = [...missing];
  for (const book of dataset.pricebooks) {
    const identity = [book.source, book.pricebookId];
    const label = `Pricebook ${book.pricebookId} (${book.source})`;
    const flag = strip(book.online);
    if (flag) {
      metrics.flag.inspect(identity);
      if (!TRUE_FLAGS.has(flag) && !FALSE_FLAGS.has(flag)) {
        invalidFlags.push(`${label}: online-flag=${repr(book.online)}`);
        metrics.flag.flag(identity, {source: book.source});
      }
    }
    const win = dateWindow(label, book.onlineFrom, book.onlineTo);
    if ((book.onlineFrom || book.onlineTo) && !win.start.unsupported && !win.end.unsupported) {
      metrics.date.inspect(identity);
    }
    if (win.malformed.length > 0) metrics.date.flag(identity, {source: book.source});
    if (win.gaps.length === 0 && win.start.value !== null && win.end.value !== null) metrics.order.inspect(identity);
    if (win.inverted.length > 0) metrics.order.flag(identity, {source: book.source});
    malformed.push(...win.malformed);
    inverted.push(...win.inverted);
    dateMissing.push(...unsupportedNotes(win.start, win.end));
    orderMissing.push(...win.gaps);
  }
  return [
    createResult(PRICE_ACTIVATION_FLAG_INVALID, invalidFlags, {
      missingInputs: missing,
      applicable: metrics.flag.assessed.size > 0,
      metrics: metrics.flag,
    }),
    createResult(PRICE_ACTIVATION_DATE_INVALID, malformed, {
      missingInputs: dateMissing,
      applicable: metrics.date.assessed.size > 0,
      metrics: metrics.date,
    }),
    createResult(PRICE_ACTIVATION_ORDER_INVALID, inverted, {
      missingInputs: orderMissing,
      applicable: metrics.order.assessed.size > 0,
      metrics: metrics.order,
    }),
  ];
}

/**
 * Returns the six activation checks. Reads no clock: `startedAt` is the assessment time used to review
 * product schedules.
 */
export function runActivationChecks(dataset: Dataset, options: {startedAt: Date}): CheckResult[] {
  return [...productChecks(dataset, instantFromDate(options.startedAt)), ...pricebookChecks(dataset)];
}
