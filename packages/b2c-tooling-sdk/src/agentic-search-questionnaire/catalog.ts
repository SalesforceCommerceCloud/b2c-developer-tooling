/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Every question in the current discovery questionnaire, with the text that marks where its
 * answer starts in the cell (anchors), the template's placeholder text, when it applies, and
 * its check.
 */
import {
  choiceEvaluation,
  readChoice,
  remainder,
  segmentText,
  textEvaluation,
  worst,
  yesNoEvaluation,
  YES_NO,
  type Evaluation,
  type OptionDef,
  type Segment,
} from './rules.js';
import {REDACTED} from './reader.js';
import {
  extractLabels,
  findEmails,
  findUrls,
  hasContent,
  isNone,
  linesText,
  parseCount,
  parseOptions,
  pendingPhrase,
  segmentCell,
  stripTemplateText,
  tidy,
} from './text.js';
import type {QuestionnaireDocument, QuestionnaireFieldStatus} from './types.js';

/** What a field check can see of the fields before it. */
export interface CheckContext {
  /** The final state of an earlier field, after chat answers and decisions. */
  get(id: string): undefined | {data?: Evaluation['data']; selected?: string[]; status: QuestionnaireFieldStatus};
  doc: QuestionnaireDocument;
  today: Date;
}

export interface FieldDefinition {
  ref: string;
  id: string;
  question: string;
  key: boolean;
  whyItMatters: string;
  whereToFind: string;
  /** Short team name, used to group what to fill in by whom to ask. */
  whomToAsk: string;
  /** The question to ask when working through the field in a chat. */
  ask: string;
  toFill: string;
  /** The question text that starts this field's part of the answer cell. */
  anchors: RegExp[];
  /** Applicability from earlier answers. `undefined` when they're unknown. */
  appliesWhen?: (ctx: CheckContext, own: Evaluation) => boolean | undefined;
  /** What to report when applicability is unknown: the field's own result, or not applicable. */
  whenUnknown?: 'evaluate' | 'not-applicable';
  evaluate: (seg: Segment, ctx: CheckContext) => Evaluation;
}

type Placeholders = Array<RegExp | string>;

const NAME_EMAIL = 'Name / email';
const LANGUAGE_LOCALE = 'Language / locale';

// ---------------------------------------------------------------------------------------------
// Helpers

function selectedOf(ctx: CheckContext, id: string): string[] | undefined {
  const field = ctx.get(id);
  if (!field || field.status === 'missing' || field.status === 'unsure' || field.status === 'not-applicable')
    return undefined;
  return field.selected?.length ? field.selected : undefined;
}

function isYes(ctx: CheckContext, id: string): boolean | undefined {
  const selected = selectedOf(ctx, id);
  return selected ? selected.includes('yes') : undefined;
}

function evaluation(status: Evaluation['status'], formSays: string, extra: Partial<Evaluation> = {}): Evaluation {
  return {status, formSays, ...extra};
}

/** Name and email lines, such as "Account AE: Name / email". */
function contactsEvaluation(
  seg: Segment,
  labels: Array<{key: string; label: string; match: RegExp; nameOnly?: boolean}>,
  toFill: string,
  placeholders: Placeholders = [],
): Evaluation {
  const text = stripTemplateText(linesText(seg.lines), placeholders);
  const {values} = extractLabels(text, labels);
  if (values.length === 0) {
    const rest = tidy(stripTemplateText(text, [NAME_EMAIL]));
    if (!hasContent(rest))
      return evaluation('missing', '', {reason: 'Blank, or the placeholder text is unchanged.', toFill});
    return evaluation('unsure', rest, {
      reason: 'The answer is filled in, but the labels the form uses (such as "Name / email") are missing.',
      toFill,
    });
  }
  const statuses: Array<Evaluation['status']> = [];
  const problems: string[] = [];
  const says: string[] = [];
  for (const label of labels) {
    const raw = values.find((v) => v.key === label.key)?.value ?? '';
    const value = tidy(stripTemplateText(raw, [NAME_EMAIL, 'Account name']));
    says.push(`${label.label}: ${value || '(blank)'}`);
    if (!hasContent(value)) {
      statuses.push('missing');
      problems.push(`${label.label} is blank.`);
    } else if (pendingPhrase(value)) {
      statuses.push('incomplete');
      problems.push(`${label.label} says "${pendingPhrase(value)}".`);
    } else if (
      label.nameOnly ||
      isNone(value) ||
      /\b(none|not) assigned\b/i.test(value) ||
      findEmails(value).length > 0
    ) {
      statuses.push('complete');
    } else {
      statuses.push('incomplete');
      problems.push(`${label.label} has no email address.`);
    }
  }
  const status = worst(statuses);
  return evaluation(status, says.join('; '), status === 'complete' ? {} : {reason: problems.join(' '), toFill});
}

/** A free-text answer that must name a locale or language. */
function localeEvaluation(seg: Segment, toFill: string): Evaluation {
  const base = textEvaluation(seg, {placeholders: [LANGUAGE_LOCALE], toFill, allowNone: false});
  if (base.status !== 'complete') return base;
  const codes = new Set(
    (base.formSays.match(/\b[a-z]{2}[_-][a-z]{2}\b/gi) ?? []).map((c) => c.toLowerCase().replace('-', '_')),
  );
  const languages = new Set(
    (
      base.formSays.match(
        /\b(english|german|deutsch|french|spanish|italian|dutch|portuguese|japanese|chinese|korean|swedish|danish|norwegian|finnish|polish|czech|turkish|russian|arabic|hebrew|greek|hungarian|romanian|thai|vietnamese|indonesian|malay)\b/gi,
      ) ?? []
    ).map((l) => l.toLowerCase()),
  );
  const found = codes.size > 0 ? codes.size : languages.size;
  if (found === 1 || /^[a-z]{2}$/i.test(base.formSays.trim())) return base;
  if (found > 1)
    return {
      ...base,
      status: 'unsure',
      reason: 'More than one locale or language is given. The question asks for one.',
      toFill,
    };
  return {
    ...base,
    status: 'unsure',
    reason: "The answer doesn't look like a locale code (such as en_US) or a language name.",
    toFill,
  };
}

/** A count, such as "9,800". */
function countEvaluation(seg: Segment, toFill: string): Evaluation {
  const base = textEvaluation(seg, {placeholders: ['Enter total # of items'], toFill, allowNone: false});
  if (base.status !== 'complete') return base;
  const count = parseCount(base.formSays);
  if (count === undefined) return {...base, status: 'unsure', reason: "The answer doesn't include a number.", toFill};
  return {...base, data: {count}};
}

/** A Yes / No question. */
function yesNo(placeholders: Placeholders = [], detailsWhen?: 'no' | 'yes', detailsToFill?: string) {
  return (seg: Segment, toFill: string) => yesNoEvaluation(seg, {placeholders, detailsWhen, toFill, detailsToFill});
}

/** Option text up to the next option, so details written under each option stay with it. */
function optionDetails(seg: Segment, defs: OptionDef[], placeholders: Placeholders): Map<string, string> {
  const details = new Map<string, string[]>();
  let current: string | undefined;
  for (const line of seg.lines) {
    const {options, freeText} = parseOptions([line]);
    if (options.length === 0) {
      if (current) details.get(current)?.push(line.text);
      continue;
    }
    if (current && freeText.trim()) details.get(current)?.push(freeText);
    for (const o of options) {
      const def = defs.find((d) => d.match.test(o.text));
      if (!def) continue;
      current = def.value;
      if (!details.has(current)) details.set(current, []);
      details.get(current)?.push(def.other ? o.text.replace(def.match, ' ') : remainder(o.text, def));
    }
  }
  return new Map([...details].map(([k, v]) => [k, tidy(stripTemplateText(v.join('\n'), placeholders))]));
}

function opts(
  labels: Record<string, string>,
  entries: Array<[string, RegExp, boolean?]>,
): {defs: OptionDef[]; labels: Record<string, string>} {
  return {labels, defs: entries.map(([value, match, other]) => ({value, match, other}))};
}

// ---------------------------------------------------------------------------------------------
// Option lists

const SEARCH_CURRENT = opts({native: 'Native B2C Commerce search', 'third-party': 'Third-party'}, [
  [
    'native',
    /^\s*(?:native(?:\s+(?:sf\s+ecom|b2c commerce|salesforce))?(?:\s+search)?|sf ecom search|b2c commerce search|salesforce search)(?:\s*\(lexical\))?/i,
  ],
  ['third-party', /^\s*(third[\s-]?party|3rd[\s-]?party)/i],
]);

const VENDORS = opts(
  {
    algolia: 'Algolia',
    coveo: 'Coveo',
    bloomreach: 'Bloomreach',
    constructor: 'Constructor.io',
    vertex: 'Vertex',
    other: 'Other',
  },
  [
    ['algolia', /^\s*algolia/i],
    ['coveo', /^\s*coveo/i],
    ['bloomreach', /^\s*bloomreach/i],
    ['constructor', /^\s*constructor(\.io)?/i],
    ['vertex', /^\s*vertex/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const OWNERS = opts({salesforce: 'Salesforce', customer: 'Customer', partner: 'Partner'}, [
  ['salesforce', /^\s*salesforce(\s*\(eng,?\s*proserv\))?/i],
  ['customer', /^\s*customer\b/i],
  ['partner', /^\s*partner\b/i],
]);

const ARCHITECTURES = opts(
  {sitegenesis: 'SiteGenesis', sfra: 'SFRA', pwa: 'PWA Kit', 'storefront-next': 'Storefront Next', other: 'Other'},
  [
    ['sitegenesis', /^\s*(sfcc\s*)?site\s*genesis/i],
    ['sfra', /^\s*(sfcc\s*)?sfra\b/i],
    ['pwa', /^\s*(sfcc?\s*)?pwa(\s*kit)?\b/i],
    ['storefront-next', /^\s*(sfcc?\s*)?storefront next\b/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const ADOPTION = opts(
  {
    search: 'On-Site Search',
    agent: 'Shopper Agent',
    both: 'Both: On-Site Search & Shopper Agent',
    'search-first': 'Search First, Shopper Agent Next',
    'agent-with-acs': 'Shopper Agent with ACS',
    other: 'Other',
  },
  [
    ['both', /^\s*both\b[^[\]\n]*?(shopper agent)?(?=\s*$|\s*\[|[.;])/i],
    ['search-first', /^\s*search first,?\s*(shopper agent next)?/i],
    ['agent-with-acs', /^\s*shopper agent with (acs|agentic commerce search)/i],
    ['agent', /^\s*shopper agent\b(\s*only)?/i],
    ['search', /^\s*on-?\s?site search\b(\s*only)?/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const ACS_CAPABILITIES = opts(
  {'on-site-search': 'On-Site Search', suggestions: 'Suggestions', 'category-browse': 'Category Browse'},
  [
    ['on-site-search', /^\s*on-?\s?site search\b/i],
    ['suggestions', /^\s*suggestions\b/i],
    ['category-browse', /^\s*category browse\b/i],
  ],
);

const INTERFACES = opts(
  {browser: 'Browser', 'mobile-app': 'Mobile App', devices: 'Custom store devices', other: 'Other'},
  [
    ['browser', /^\s*(web\s*)?browsers?\b/i],
    ['mobile-app', /^\s*mobile apps?\b/i],
    ['devices', /^\s*custom store devices\b/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const AGENT_CAPABILITIES = opts(
  {
    'product-expert': 'Product Expert',
    'cart-actions': 'Cart Actions',
    'site-faq': 'Site FAQ',
    'pdp-entry': 'Agent Entry Point from PDP',
    'service-agent': 'Integration with Service Agent',
    'custom-actions': 'Integration with your own customer actions',
    other: 'Other',
    'out-of-scope': 'Out of Scope',
  },
  [
    ['product-expert', /^\s*product expert\b/i],
    ['cart-actions', /^\s*cart actions\b/i],
    ['site-faq', /^\s*site faqs?\b/i],
    ['pdp-entry', /^\s*agent entry point( from pdp)?\b/i],
    ['service-agent', /^\s*integration with service agent\b/i],
    ['custom-actions', /^\s*integration with your own customer actions(\s*\([^)]*\))?/i],
    ['out-of-scope', /^\s*out of scope(\s*\(not applicable\))?/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const ACTIVITY_SOURCES = opts(
  {cip: 'Commerce Intelligence (CIP)', ga4: 'Google Analytics (GA4)', adobe: 'Adobe Analytics', other: 'Other'},
  [
    ['cip', /^\s*(?:(?:sf\s*)?(?:oob\s*)?commerce intelligence(?: platform)?(?:\s*\(cip\))?|cip\b)/i],
    ['ga4', /^\s*(?:google analytics(?:\s*\(?ga4\)?)?|ga4\b)/i],
    ['adobe', /^\s*adobe analytics\b/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const PRODUCT_TYPES = opts(
  {
    bundle: 'Product Bundle',
    option: 'Product Option',
    set: 'Product Set',
    product: 'Product',
    master: 'Variation Base Product (Master)',
    variant: 'Variation Product',
    'variation-group': 'Variation Group',
  },
  [
    ['bundle', /^\s*product bundles?\b/i],
    ['option', /^\s*product options?\b/i],
    ['set', /^\s*product sets?\b/i],
    ['master', /^\s*(variation base products?(\s*\(master\))?|masters?\b)/i],
    ['variant', /^\s*(variation products?|variants?)\b/i],
    ['variation-group', /^\s*variation groups?\b/i],
    ['product', /^\s*(standard\s*)?products?\b/i],
  ],
);

const GROUPING = opts(
  {masters: 'Display only Variation Base Product (Master)', 'variation-groups': 'Display individual Variation Groups'},
  [
    ['masters', /^\s*(display only variation base products?(\s*\(master\))?|masters? only)/i],
    ['variation-groups', /^\s*(display individual variation groups?|variation groups?)/i],
  ],
);

const CUSTOM_LOGIC = opts(
  {
    'runtime-filters': 'Dynamically applied runtime filters',
    'geo-fencing': 'Geo-fencing and local availability',
    'multi-pricebook': 'Multi-price-book resolution',
    entitlements: 'Entitlements and B2B catalogs',
    other: 'Other',
  },
  [
    ['runtime-filters', /^\s*dynamically applied runtime filters\.?/i],
    ['geo-fencing', /^\s*geo-?\s?fencing(\s*&\s*local availability)?(\s*\(bopis\s*\/\s*regional inventory\))?\.?/i],
    ['multi-pricebook', /^\s*multi-?\s?price-?\s?book resolution:?/i],
    ['entitlements', /^\s*entitlements(\s*&\s*b2b catalogs)?(\s*\(account-bound price & sku visibility\))?\.?/i],
    ['other', /^\s*other(?![a-z])[\s:,_]*(please specify)?/i, true],
  ],
);

const CUSTOM_LOGIC_TEMPLATE: Placeholders = [
  'Programmatically modifying, injecting, or stripping search parameters (q, refine, sort, inventoryListID) on the server or API gateway before executing queries against the search index.',
  "Dynamically intercept search queries to inject warehouse, fulfillment, or local store IDs based on the shopper's postal code, IP geolocation, or chosen BOPIS store.",
  'Enforcing differential pricing based on brick-and-mortar store locations, regional tax brackets, or localized cost centers.',
  'The application intercepts search calls and dynamically appends contract entitlement IDs or allowed price book ranges to the query.',
  'Provide function & logic details',
];

const OVERRIDES = opts(
  {
    'orderable-only': 'Show orderable products only',
    all: 'Include products regardless of availability',
    dynamic: 'Dynamic override',
  },
  [
    ['orderable-only', /^\s*show orderable products only(\s*\(orderable_only\s*=\s*true\))?/i],
    ['all', /^\s*include products regardless of availability(\s*\(orderable_only\s*=\s*false\))?/i],
    ['dynamic', /^\s*dynamic override( based on custom business logic or storefront context)?/i],
  ],
);

// ---------------------------------------------------------------------------------------------
// Field checks with several parts

const REALM_LABELS = [
  {key: 'realm', match: /realm\s*id\s*:?/},
  {key: 'site', match: /site\s*id\s*:?/},
  {key: 'url', match: /storefront\s*url\s*:?/},
];

function realmIdCheck(value: string): {hint?: string; status: Evaluation['status']} {
  const v = value.trim();
  if (!v) return {status: 'missing'};
  if (/^[a-z]{4}$/i.test(v)) return {status: 'complete'};
  const scapi = v.match(/f_ecom_([a-z]{4})_/i);
  if (scapi)
    return {
      status: 'invalid',
      hint: `"${v}" is a Commerce API organization ID. The realm ID is the 4 letters after f_ecom_, here "${scapi[1].toLowerCase()}".`,
    };
  if (/[./]/.test(v)) {
    const fromHost = v.replace(/^https?:\/\//, '').match(/^([a-z]{4})[-_]\d{3}\b/i);
    return {
      status: 'invalid',
      hint: fromHost
        ? `"${v}" is an instance host name. The realm ID is its first 4 letters, here "${fromHost[1].toLowerCase()}".`
        : `"${v}" looks like a host name. The realm ID is 4 letters, the first part of the tenant ID in Business Manager.`,
    };
  }
  if (/^[a-z0-9]{4}$/i.test(v)) return {status: 'unsure', hint: `"${v}" has a digit. Realm IDs are usually 4 letters.`};
  return {status: 'invalid', hint: `"${v}" isn't a realm ID. A realm ID is 4 letters, such as "abcd".`};
}

function siteIdCheck(value: string): {hint?: string; status: Evaluation['status']} {
  const v = value.trim();
  if (!v) return {status: 'missing'};
  const sites = v.match(/^Sites-(.+)-Site$/);
  if (sites) return {status: 'invalid', hint: `"${v}" is the site's path name. The site ID is "${sites[1]}".`};
  if (/\s/.test(v))
    return {
      status: 'invalid',
      hint: `"${v}" has spaces, so it looks like the site's display name. Copy the ID from Manage Sites.`,
    };
  if (/^[A-Za-z0-9][\w-]*$/.test(v)) return {status: 'complete'};
  return {status: 'invalid', hint: `"${v}" isn't a site ID. Copy the ID from Administration > Sites > Manage Sites.`};
}

function realmEvaluation(seg: Segment, toFill: string): Evaluation {
  const text = stripTemplateText(linesText(seg.lines), ['Production Realm Details', 'Test Realm Details']);
  const {values, leading} = extractLabels(text, REALM_LABELS);
  const get = (key: string) => tidy(values.find((v) => v.key === key)?.value ?? '');
  if (values.length === 0) {
    const rest = tidy(leading);
    if (!hasContent(rest))
      return evaluation('missing', '', {reason: 'Realm ID, site ID, and storefront URL are blank.', toFill});
    return evaluation('unsure', rest, {
      reason: 'The answer is filled in, but the Realm ID, Site ID, and Storefront URL labels are missing.',
      toFill,
    });
  }
  const realm = get('realm');
  const site = get('site');
  const url = get('url');
  const realmCheck = realmIdCheck(realm);
  const siteCheck = siteIdCheck(site);
  const urlStatus: Evaluation['status'] = !url ? 'missing' : findUrls(url).length > 0 ? 'complete' : 'invalid';
  const problems = [
    realmCheck.status === 'missing' ? 'Realm ID is blank.' : realmCheck.hint,
    siteCheck.status === 'missing' ? 'Site ID is blank.' : siteCheck.hint,
    urlStatus === 'missing'
      ? 'Storefront URL is blank.'
      : urlStatus === 'invalid'
        ? `"${url}" isn't a URL.`
        : undefined,
  ].filter(Boolean);
  const status = worst([realmCheck.status, siteCheck.status, urlStatus]);
  const formSays = `Realm ID: ${realm || '(blank)'}; Site ID: ${site || '(blank)'}; Storefront URL: ${url || '(blank)'}`;
  return evaluation(status, formSays, {
    data: {realm: realm.toLowerCase(), site, url, filled: [realm, site, url].filter(Boolean).length},
    ...(status === 'complete' ? {} : {reason: problems.join(' '), toFill}),
  });
}

const LICENSE_ITEMS: Array<{id: string; label: string; anchor: RegExp}> = [
  {id: 'b2c', label: 'B2C Commerce', anchor: /b2c commerce(\s*\(any type\))?\s*\??/i},
  {id: 'acs', label: 'Agentic Commerce Search', anchor: /agentic commerce search\s*\??/i},
  {id: 'core', label: 'Core Foundations', anchor: /core foundations\s*\??/i},
  {id: 'flex', label: 'Flex Credits', anchor: /flex credits\s*\??/i},
  {id: 'data-cloud', label: 'Data Cloud provisioning', anchor: /data cloud( provisioning)?\s*\??/i},
  {id: 'admins', label: 'At least 5 core system admin licenses', anchor: /core system admin licen[cs]es[^?\n]*\??/i},
  {id: 'sandboxes', label: '2 Partial or 2 Full core sandboxes', anchor: /2 partial or 2 full[^?\n]*\??/i},
];

function licensesEvaluation(seg: Segment, toFill: string): Evaluation {
  const parts = segmentCell(
    seg.lines,
    LICENSE_ITEMS.map((i) => ({id: i.id, patterns: [i.anchor]})),
  );
  const anchored = [...parts.values()].filter((p) => p.anchored).length;
  if (anchored === 0) {
    const text = segmentText(seg, [
      'Do you have the required Shopper Agent Licenses?',
      'Do you have the required Core Org Requirements?',
    ]);
    if (!hasContent(text)) return evaluation('missing', '', {reason: 'No license item is answered.', toFill});
    return evaluation('unsure', text, {
      reason: "The license items aren't listed one by one, so each yes or no can't be read.",
      toFill,
    });
  }
  const statuses: Array<Evaluation['status']> = [];
  const says: string[] = [];
  const problems: string[] = [];
  const noItems: string[] = [];
  for (const item of LICENSE_ITEMS) {
    const part = parts.get(item.id);
    if (!part?.anchored) {
      statuses.push('missing');
      problems.push(`${item.label} isn't in the form.`);
      continue;
    }
    const placeholders = [
      'Do you have the required Core Org Requirements?',
      'Note: If No, please contact your Salesforce account team.',
    ];
    const result = yesNoEvaluation(part, {placeholders, toFill});
    statuses.push(result.status);
    says.push(`${item.label}: ${result.formSays || '(blank)'}`);
    if (result.status !== 'complete') problems.push(`${item.label}: ${result.reason ?? 'not answered.'}`);
    if (result.selected?.[0] === 'no') noItems.push(item.label);
  }
  const status = worst(statuses);
  return evaluation(status, says.join('; '), {
    data: {no: noItems},
    ...(status === 'complete' ? {} : {reason: problems.join(' '), toFill}),
    reviews:
      noItems.length > 0
        ? [
            {
              action: `Arrange the missing licenses and core org items (${noItems.join(', ')}). The Shopper Agent can't be set up without every one.`,
            },
          ]
        : undefined,
  });
}

function activityDays(text: string): number | undefined {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(days?|weeks?|months?|mos?|years?|yrs?)\b/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit.startsWith('d')) return Math.round(n);
  if (unit.startsWith('w')) return Math.round(n * 7);
  if (unit.startsWith('m')) return Math.round(n * 30);
  return Math.round(n * 365);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function goLiveEvaluation(seg: Segment, ctx: CheckContext, toFill: string): Evaluation {
  const base = textEvaluation(seg, {placeholders: ['Month, year'], toFill, allowNone: false});
  if (base.status !== 'complete') return base;
  const t = base.formSays;
  let year: number | undefined;
  let month: number | undefined;
  const named = t.match(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(20\d\d)\b/i,
  );
  const isoLike = t.match(/\b(20\d\d)[-/](0?[1-9]|1[0-2])\b/);
  const usLike = t.match(/\b(0?[1-9]|1[0-2])[-/](?:\d{1,2}[-/])?(20\d\d)\b/);
  const quarter = t.match(/\bq([1-4])\s*'?\s*(20\d\d)\b/i);
  const yearOnly = t.match(/\b(20\d\d)\b/);
  if (named) [month, year] = [MONTHS.indexOf(named[1].toLowerCase()) + 1, Number(named[2])];
  else if (isoLike) [year, month] = [Number(isoLike[1]), Number(isoLike[2])];
  else if (usLike) [month, year] = [Number(usLike[1]), Number(usLike[2])];
  else if (quarter) [month, year] = [Number(quarter[1]) * 3, Number(quarter[2])];
  else if (yearOnly) year = Number(yearOnly[1]);
  if (!year) return {...base, status: 'unsure', reason: "The answer doesn't include a month and year.", toFill};
  const nowYear = ctx.today.getFullYear();
  const nowMonth = ctx.today.getMonth() + 1;
  if (year < nowYear || (year === nowYear && month !== undefined && month < nowMonth)) {
    return {...base, status: 'invalid', reason: 'The go-live date is in the past.', toFill};
  }
  if (month === undefined)
    return {...base, status: 'incomplete', reason: 'Only the year is given.', toFill: 'Add the month.'};
  return base;
}

function imageEndpointsEvaluation(seg: Segment, toFill: string): Evaluation {
  const base = textEvaluation(seg, {
    placeholders: ['Provide environment-specific image URL mappings.'],
    toFill,
    allowNone: false,
  });
  if (base.status !== 'complete') return base;
  const urls = findUrls(base.formSays);
  if (urls.length === 0) return {...base, status: 'unsure', reason: 'No image host or URL is given.', toFill};
  const nonProd = /stag|stg|\bdev|test|sandbox|\buat\b|\bqa\b/i;
  const prod = base.formSays.match(
    /\bprod(?:uction)?\b[^:\n,;]{0,20}?[:=]?\s*((?:https?:\/\/)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}\S*)/i,
  );
  if (prod && nonProd.test(prod[1])) {
    return {
      ...base,
      status: 'invalid',
      reason: `The production host "${prod[1]}" looks like a staging or test host.`,
      toFill: 'Give the host that serves images on the production site.',
    };
  }
  if (!prod && urls.every((u) => nonProd.test(u))) {
    return {
      ...base,
      status: 'incomplete',
      reason: 'Only staging or test hosts are given.',
      toFill: 'Add the host that serves images on the production site.',
    };
  }
  return base;
}

function customLogicEvaluation(seg: Segment, toFill: string): Evaluation {
  const read = readChoice(seg, CUSTOM_LOGIC.defs, {multi: true, placeholders: CUSTOM_LOGIC_TEMPLATE});
  const result = choiceEvaluation(read, CUSTOM_LOGIC.labels, {multi: true, toFill});
  if (read.selected.length === 0 && !read.unclear) {
    if (read.extra && isNone(read.extra))
      return {...result, status: 'complete', formSays: read.extra, reason: undefined, toFill: undefined};
    if (result.status === 'missing')
      return {
        ...result,
        reason: 'No option is ticked, and the form doesn\'t say "none".',
        toFill: 'Tick each custom logic that applies, with details, or write "none".',
      };
    return result;
  }
  if (result.status !== 'complete') return result;
  const details = optionDetails(seg, CUSTOM_LOGIC.defs, CUSTOM_LOGIC_TEMPLATE);
  const withoutDetails = read.selected.filter(
    (v) => !hasContent(details.get(v) ?? '') && !(read.selected.length === 1 && hasContent(read.extra)),
  );
  const followUps: Evaluation['followUps'] = [];
  if (read.selected.includes('multi-pricebook'))
    followUps.push({
      area: 'Prices',
      prepare:
        "Can every applicable price book be assigned to the site? Price books picked per shopper at runtime aren't supported.",
    });
  if (read.selected.includes('geo-fencing'))
    followUps.push({area: 'Store pickup', prepare: 'Does every store have an inventory list?'});
  if (read.selected.includes('entitlements'))
    followUps.push({
      area: 'Entitlements',
      prepare: 'How are contract price books or allowed products picked at runtime?',
    });
  if (read.selected.includes('runtime-filters'))
    followUps.push({
      area: 'Storefront',
      prepare: 'Which search parameters does the server or API gateway change, and when?',
    });
  if (withoutDetails.length > 0) {
    return {
      ...result,
      status: 'incomplete',
      reason: `No function or logic details for: ${withoutDetails.map((v) => CUSTOM_LOGIC.labels[v]).join(', ')}.`,
      toFill: 'Describe the function and logic for each ticked option.',
      followUps,
    };
  }
  return {...result, followUps};
}

const SORT_LABELS = [
  {key: 'name', match: /sorting option name\s*:?/},
  {key: 'attribute', match: /product attribute\s*:?/},
  {key: 'direction', match: /sort direction(\s*\(ascending\s*\/\s*descending\))?\s*:?/},
];

function sortOptionsEvaluation(seg: Segment, toFill: string): Evaluation {
  const text = stripTemplateText(linesText(seg.lines), []);
  const {values} = extractLabels(text, SORT_LABELS);
  const multi = /,|\band\b|\+|\bthen\b|&|\bweight/i;
  const multiReview = (names: string[]) => [
    {
      action: `Replace the multi-attribute sorting options (${names.join(', ')}) with single-attribute ones. Agentic Commerce Search supports only single-attribute sorting.`,
    },
  ];
  if (values.length > 0) {
    const names = values.filter((v) => v.key === 'name').map((v) => tidy(v.value));
    const attrs = values.filter((v) => v.key === 'attribute').map((v) => tidy(v.value));
    const dirs = values.filter((v) => v.key === 'direction').map((v) => tidy(v.value));
    const count = Math.max(names.length, attrs.length, dirs.length);
    const entries = Array.from({length: count}, (_, i) => ({
      name: names[i] ?? '',
      attribute: attrs[i] ?? '',
      direction: dirs[i] ?? '',
    }));
    const filled = entries.filter((e) => hasContent(e.name) || hasContent(e.attribute) || hasContent(e.direction));
    const formSays = filled
      .map((e) => `${e.name || '(no name)'}: ${e.attribute || '(no attribute)'}, ${e.direction || '(no direction)'}`)
      .join('; ');
    if (filled.length === 0) {
      return evaluation('missing', '', {
        reason: 'No sorting option is listed, and the form doesn\'t say "none".',
        toFill,
      });
    }
    if (filled.length === 1 && isNone(filled[0].name || filled[0].attribute)) return evaluation('complete', 'None');
    const multiAttr = filled.filter((e) => multi.test(e.attribute));
    if (multiAttr.length > 0) {
      return evaluation('invalid', formSays, {
        reason: 'An option uses more than one attribute.',
        toFill: 'Give one attribute per sorting option.',
        reviews: multiReview(multiAttr.map((e) => e.name || e.attribute)),
      });
    }
    const partial = filled.filter((e) => !hasContent(e.attribute) || !/asc|desc/i.test(e.direction));
    if (partial.length > 0)
      return evaluation('incomplete', formSays, {
        reason: 'An option is missing its attribute or its direction (Ascending or Descending).',
        toFill,
      });
    return evaluation('complete', formSays);
  }
  const rest = tidy(text);
  if (!hasContent(rest))
    return evaluation('missing', '', {
      reason: 'No sorting option is listed, and the form doesn\'t say "none".',
      toFill,
    });
  if (isNone(rest)) return evaluation('complete', rest);
  const pending = pendingPhrase(rest);
  if (pending) return evaluation('incomplete', rest, {reason: `The answer says "${pending}".`, toFill});
  const parts = rest
    .split(/[;\n]|\.\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  // Several attributes in one option, with or without a direction, such as "Best Sellers: revenue, units".
  const multiParts = parts.filter((p) => {
    const value = p.match(/^[^:]+:\s*(.+)$/)?.[1];
    return value !== undefined && multi.test(value.replace(/\s*,?\s*(asc|desc)[a-z]*\.?$/i, ''));
  });
  if (multiParts.length > 0) {
    return evaluation('invalid', rest, {
      reason: 'An option uses more than one attribute.',
      toFill: 'Give one attribute per sorting option.',
      reviews: multiReview(multiParts.map((p) => p.split(':')[0].trim())),
    });
  }
  const parsed = parts.map((p) => p.match(/^([^:]+):\s*(.+?)\s*,\s*(asc|desc)[a-z]*\.?$/i));
  if (parsed.every(Boolean)) {
    const multiAttr = parsed.filter((m) => m && multi.test(m[2]));
    if (multiAttr.length > 0) {
      return evaluation('invalid', rest, {
        reason: 'An option uses more than one attribute.',
        toFill: 'Give one attribute per sorting option.',
        reviews: multiReview(multiAttr.map((m) => m?.[1] ?? '')),
      });
    }
    return evaluation('complete', rest);
  }
  return evaluation('unsure', rest, {
    reason: "Each option should have a name, one product attribute, and a direction. Some of these couldn't be read.",
    toFill,
  });
}

function availabilityEvaluation(seg: Segment, toFill: string): Evaluation {
  const parts = segmentCell(seg.lines, [
    {id: 'main', patterns: [/does your storefront implementation override[^?\n]*\??/i]},
    {id: 'which', patterns: [/if yes,? which availability override[^?\n]*\??/i]},
    {id: 'details', patterns: [/please specify where these overrides[^?\n]*\??/i]},
  ]);
  const main = parts.get('main') ?? seg;
  const which = parts.get('which') ?? seg;
  const detailsSeg = parts.get('details') ?? seg;
  const answer = yesNoEvaluation(main, {toFill});
  if (answer.status !== 'complete' || answer.selected?.[0] === 'no') return answer;
  const override = readChoice(which, OVERRIDES.defs, {});
  const overrideResult = choiceEvaluation(override, OVERRIDES.labels, {toFill: 'Tick which override is used.'});
  const details = readChoice(detailsSeg, [...OVERRIDES.defs, ...YES_NO], {placeholders: ['Provide details.']}).extra;
  const formSays = [`Yes`, override.selected.length ? `Override: ${overrideResult.formSays}` : '', details]
    .filter(Boolean)
    .join('. ');
  const followUps = override.selected.includes('dynamic')
    ? [{area: 'Availability', prepare: 'What decides when out-of-stock products are shown?'}]
    : undefined;
  if (overrideResult.status !== 'complete') return {...overrideResult, formSays, selected: ['yes']};
  if (!hasContent(details))
    return evaluation('incomplete', formSays, {
      selected: ['yes'],
      reason: "Yes, but where the override applies and any custom logic aren't described.",
      toFill: 'Say where the override applies (search, browse, other pages) and describe any custom logic.',
      followUps,
    });
  return evaluation('complete', formSays, {selected: ['yes'], data: {override: override.selected}, followUps});
}

/** The text without the storefront username and password answers. */
function withoutCredentials(text: string): string {
  return (
    text
      // A line that starts with the label, even when the colon was typed over.
      .replaceAll(/^[ \t]*(storefront[ \t]*)?(user ?name|password|passcode|pwd)[^\n]*/gim, ' ')
      .replaceAll(/\b(user ?name|pass(word|code)?|pwd)\b[^:\n]{0,30}:[^.;\n]*/gi, ' ')
  );
}

function environmentEvaluation(seg: Segment, toFill: string, keyField: boolean): Evaluation {
  const labels = [
    'Business Manager URL:',
    'Storefront URL:',
    // Credential labels go only when left empty, so a filled-in username or password keeps its label.
    /^[ \t]*Storefront (Username|Password) ?\(if applicable\):?[ \t]*$/m,
  ];
  const text = tidy(stripTemplateText(linesText(seg.lines), labels));
  if (!hasContent(text)) return evaluation('missing', '', {reason: 'The URLs are blank.', toFill});
  const urls = findUrls(text);
  // Storefront usernames and passwords are optional and kept as written. Any answer for them is
  // accepted, including that they won't be shared, so it isn't checked for pending wording.
  const dedicated =
    /dedicated|not shared|isn't shared|is not shared|shared with|exclusive|only (used )?(by|for) this/i.test(
      withoutCredentials(text),
    );
  const followUps =
    keyField && !dedicated
      ? [
          {
            area: 'Environments',
            prepare: 'Is this instance dedicated to this project, or shared with other projects that may reset it?',
          },
        ]
      : undefined;
  const pending = pendingPhrase(withoutCredentials(text).replace(REDACTED, ' '));
  if (pending) return evaluation('incomplete', text, {reason: `The answer says "${pending}".`, toFill, followUps});
  if (urls.length < 2)
    return evaluation('incomplete', text, {
      reason: 'Both the Business Manager URL and the storefront URL are needed.',
      toFill,
      followUps,
    });
  return evaluation('complete', text, {followUps});
}

// ---------------------------------------------------------------------------------------------
// The catalog

interface Spec extends Omit<FieldDefinition, 'evaluate'> {
  evaluate: (seg: Segment, ctx: CheckContext, toFill: string) => Evaluation;
}

const SPECS: Spec[] = [
  // 0. Account and Intake Information
  {
    ref: '0.1',
    id: 'account.contacts',
    question: 'Account name, Account AE, Commerce AE, Account Lead CSM',
    key: false,
    whyItMatters: 'Establishes who coordinates the project on each side.',
    whereToFind: 'Your order form, or your Salesforce account team.',
    whomToAsk: 'Your Salesforce account team',
    ask: 'Who are the Account AE, Commerce AE, and Account Lead CSM, with their email addresses?',
    toFill: 'Fill in the account name, and a name and email for each contact (or "none assigned").',
    anchors: [],
    evaluate: (seg, _ctx, toFill) =>
      contactsEvaluation(
        seg,
        [
          {key: 'account', label: 'Account name', match: /account name\s*:?/, nameOnly: true},
          {key: 'ae', label: 'Account AE', match: /account ae\s*:?/},
          {key: 'commerce', label: 'Commerce AE', match: /commerce ae\s*:?/},
          {key: 'csm', label: 'Account Lead CSM', match: /(account lead )?csm\s*:?/},
        ],
        toFill,
      ),
  },
  {
    ref: '0.2',
    id: 'search.current',
    question: 'Existing search solution',
    key: true,
    whyItMatters: 'Decides how data is extracted and how much integration work is needed.',
    whereToFind: 'Your e-commerce team.',
    whomToAsk: 'Your e-commerce team',
    ask: 'Is the site on native B2C Commerce search today, or on a third-party engine?',
    toFill: 'Tick native B2C Commerce search or third-party.',
    anchors: [/what is the customer'?s existing search solution\s*\??/i, /existing search( solution)?\s*:/i],
    evaluate: (seg, _ctx, toFill) =>
      choiceEvaluation(readChoice(seg, SEARCH_CURRENT.defs), SEARCH_CURRENT.labels, {toFill}),
  },
  {
    ref: '0.2',
    id: 'search.vendor',
    question: 'Third-party search vendor',
    key: false,
    whyItMatters: 'Third-party integrations change the integration work.',
    whereToFind: 'Your e-commerce team.',
    whomToAsk: 'Your e-commerce team',
    ask: 'Which third-party search engine does the site use?',
    toFill: 'Tick or name the vendor.',
    anchors: [/if third[\s-]?party,? please specify the vendor\s*\??/i, /\bvendor\s*:/i],
    appliesWhen: (ctx) => selectedOf(ctx, 'search.current')?.includes('third-party'),
    evaluate: (seg, _ctx, toFill) => {
      const read = readChoice(seg, VENDORS.defs);
      const result = choiceEvaluation(read, VENDORS.labels, {toFill});
      if (
        result.status === 'unsure' &&
        seg.anchored &&
        read.selected.length === 0 &&
        !read.unclear &&
        hasContent(read.extra)
      ) {
        return {
          ...result,
          status: 'complete',
          selected: ['other'],
          formSays: read.extra,
          reason: undefined,
          toFill: undefined,
        };
      }
      return result;
    },
  },
  {
    ref: '0.2',
    id: 'search.replacing',
    question: 'Will Agentic Commerce Search replace the third-party search?',
    key: true,
    whyItMatters: 'Replacing an engine and running alongside one are different projects.',
    whereToFind: 'Your business owner for search.',
    whomToAsk: 'Your business owner',
    ask: 'Will Agentic Commerce Search fully replace the third-party engine, or run alongside it?',
    toFill: 'Tick Yes or No.',
    anchors: [/will (acs|agentic commerce search) be replacing[^?\n]*\??/i, /replacing\s*:/i],
    appliesWhen: (ctx) => selectedOf(ctx, 'search.current')?.includes('third-party'),
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '0.3',
    id: 'order.signed',
    question: 'Signed order form',
    key: true,
    whyItMatters: 'Onboarding starts after the order form is signed.',
    whereToFind: 'Your Salesforce account team.',
    whomToAsk: 'Your Salesforce account team',
    ask: 'Can you add a link to the signed order form? Your Salesforce account team can share it.',
    toFill: 'Add a link to the signed order form.',
    anchors: [],
    evaluate: (seg, _ctx, toFill) => {
      const base = textEvaluation(seg, {
        placeholders: ['Signed Order Form:', /^[ \t]*link to [a-z0-9]+[ \t]*$/im],
        toFill,
        allowNone: false,
      });
      if (base.status !== 'complete') return base;
      const t = base.formSays;
      const hasLink = findUrls(t).length > 0 || /\b[\w-]+\.(pdf|docx?)\b/i.test(t);
      if (hasLink) {
        if (/\b(draft|unsigned|not (yet )?signed|awaiting signature|pending signature|redline)\b/i.test(t)) {
          return {
            ...base,
            status: 'incomplete',
            reason: "The linked document isn't signed yet.",
            toFill: "Add the signed version when it's ready.",
          };
        }
        return base;
      }
      if (
        /^(yes|y|of|signed|done|ok|attached|in place|available)\.?$/i.test(t.trim()) ||
        /^[\d\s-]+$/.test(t) ||
        t.trim().split(/\s+/).length <= 2
      ) {
        return {...base, status: 'incomplete', reason: `"${t}" isn't a link to the signed order form.`, toFill};
      }
      return {
        ...base,
        status: 'unsure',
        reason:
          'The answer describes the order form but has no link. Read it to decide whether it shows the form is signed.',
        toFill,
      };
    },
  },
  {
    ref: '0.4',
    id: 'impl.owner',
    question: 'Who implements Agentic Commerce Search',
    key: true,
    whyItMatters: 'Makes clear who leads the project and makes the storefront changes.',
    whereToFind: 'Your project lead.',
    whomToAsk: 'Your project lead',
    ask: 'Who makes the storefront changes, and who owns each workstream (search, Shopper Agent)?',
    toFill: 'Tick who implements: Salesforce, the customer, or a partner.',
    anchors: [/who is responsible for implementing[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const read = readChoice(seg, OWNERS.defs, {multi: true});
      const result = choiceEvaluation(read, OWNERS.labels, {multi: true, toFill});
      if (result.status !== 'complete' || read.selected.length < 2) return result;
      if (hasContent(read.extra)) {
        return {
          ...result,
          status: 'unsure',
          reason: 'More than one owner is ticked. Read the note to see whether it says who owns which workstream.',
          toFill: 'Say who owns which workstream (search, Shopper Agent, storefront changes).',
        };
      }
      return {
        ...result,
        status: 'incomplete',
        reason: 'More than one owner is ticked, with no note on who owns which workstream.',
        toFill: 'Say who owns which workstream (search, Shopper Agent, storefront changes).',
      };
    },
  },
  {
    ref: '0.4',
    id: 'impl.partner',
    question: 'Partner name and contact (name and email)',
    key: false,
    whyItMatters: 'The partner usually makes the storefront changes.',
    whereToFind: 'Your project lead.',
    whomToAsk: 'Your project lead',
    ask: "What is the partner's name, and who is the contact (name and email)?",
    toFill: 'Fill in the partner name and a contact name and email.',
    anchors: [/partner contact information\s*:?/i, /partner name\s*:/i],
    appliesWhen: (ctx) => selectedOf(ctx, 'impl.owner')?.includes('partner'),
    evaluate: (seg, _ctx, toFill) => {
      const base = textEvaluation(seg, {
        placeholders: ['Contact name / email', 'Partner name'],
        toFill,
        allowNone: false,
      });
      if (base.status !== 'complete') return base;
      if (findEmails(base.formSays).length === 0)
        return {
          ...base,
          status: 'incomplete',
          reason: 'No contact email address.',
          toFill: "Add the partner contact's email.",
        };
      return base;
    },
  },

  // 1. Business and Operations
  {
    ref: '1.1',
    id: 'raci.contacts',
    question: 'Executive sponsor, business contact, technical contact',
    key: false,
    whyItMatters: 'Dedicated leads speed up setup and keep business goals aligned.',
    whereToFind: 'Your project lead.',
    whomToAsk: 'Your project lead',
    ask: 'Who are the executive sponsor, business contact, and technical contact, with their email addresses?',
    toFill: 'Fill in a name and email for each contact.',
    anchors: [],
    evaluate: (seg, _ctx, toFill) =>
      contactsEvaluation(
        seg,
        [
          {key: 'sponsor', label: 'Executive Sponsor', match: /executive sponsor\s*:?/},
          {key: 'business', label: 'Business Contact', match: /business contact\s*:?/},
          {key: 'technical', label: 'Technical Contact', match: /technical contact\s*:?/},
        ],
        toFill,
        [
          'Can you provide contact info for resources that will be readily available from kickoff through post-launch support?',
        ],
      ),
  },
  {
    ref: '1.2',
    id: 'timeline.golive',
    question: 'Desired go-live date',
    key: false,
    whyItMatters: 'Drives the onboarding schedule.',
    whereToFind: 'Your project plan.',
    whomToAsk: 'Your project lead',
    ask: 'What month and year do you want to go live?',
    toFill: 'Fill in the month and year.',
    anchors: [/what is the desired go[\s-]?live date\s*\??/i, /(desired )?go[\s-]?live( date)?\s*:/i],
    evaluate: (seg, ctx, toFill) => goLiveEvaluation(seg, ctx, toFill),
  },
  {
    ref: '1.2',
    id: 'timeline.freezes',
    question: 'Code freezes, platform upgrades, or major releases planned',
    key: false,
    whyItMatters: 'Avoids scheduling conflicts.',
    whereToFind: 'Your release calendar.',
    whomToAsk: 'Your project lead',
    ask: 'Are any code freezes, platform upgrades, or major releases planned? When?',
    toFill: 'List the dates, or write "none".',
    anchors: [/are there any upcoming code freeze[^?\n]*\??/i, /code freezes?( windows?)?\s*:?/i],
    evaluate: (seg, _ctx, toFill) => textEvaluation(seg, {placeholders: ['List all applicable'], toFill}),
  },
  {
    ref: '1.3',
    id: 'ops.deployment',
    question: 'Deployment process; who replicates data to dev and code to production',
    key: false,
    whyItMatters: 'Shows how quickly configuration and code changes can be made.',
    whereToFind: 'Your technical contact or partner.',
    whomToAsk: 'Your technical contact',
    ask: 'Who deploys code and replicates data, what approvals are needed, and how often does replication run?',
    toFill: 'Describe who deploys and replicates, the approval steps, and how often replication runs.',
    anchors: [/what is your deployment process\?[^\n]*/i],
    evaluate: (seg, _ctx, toFill) =>
      textEvaluation(seg, {
        placeholders: ['List specific deployment protocols, security compliance, and organizational approval gates'],
        toFill,
        allowNone: false,
      }),
  },
  {
    ref: '1.4',
    id: 'abtest.planned',
    question: 'Planning an A/B test?',
    key: false,
    whyItMatters: 'An A/B test can change the project timeline.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Do you plan to A/B test Agentic Commerce Search against your current search?',
    toFill: 'Tick Yes or No.',
    anchors: [/are you planning on doing an a\/b test\s*\??/i, /a\/b test(ing)?( planned)?\s*:/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo()(seg, toFill);
      if (result.status === 'complete' && result.selected?.[0] === 'yes') {
        result.followUps = [
          {
            area: 'A/B testing',
            prepare:
              "When do you want the test to start, and which pages does it cover? You'll receive setup guidance for the test.",
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '1.4',
    id: 'abtest.tool',
    question: 'Third-party testing tool',
    key: false,
    whyItMatters: 'The test setup depends on the tool.',
    whereToFind: 'Your e-commerce or optimization team.',
    whomToAsk: 'Your e-commerce team',
    ask: 'Which testing tool will run the A/B test?',
    toFill: 'Name the testing tool.',
    anchors: [/what 3rd part(y)? testing tool[^?\n]*\??/i, /testing tool\s*:/i],
    appliesWhen: (ctx) => isYes(ctx, 'abtest.planned'),
    evaluate: (seg, _ctx, toFill) => textEvaluation(seg, {placeholders: ['Vendor name'], toFill, allowNone: false}),
  },

  // 2. Feature Scope
  {
    ref: '2.1',
    id: 'realm.prod',
    question: 'Production realm: realm ID, site ID, storefront URL',
    key: true,
    whyItMatters: "Models are trained on this realm's production data.",
    whereToFind:
      'Realm ID: Business Manager > Administration > Site Development > Salesforce Commerce API Settings (the first part of the tenant ID). Site ID: Administration > Sites > Manage Sites, or `b2c sites list`.',
    whomToAsk: 'Your technical contact',
    ask: 'Is this the realm your live production traffic runs on, and is the site ID copied exactly from Manage Sites?',
    toFill: 'Fill in the realm ID (4 letters), the site ID from Manage Sites, and the storefront URL.',
    anchors: [/production realm details\s*:?/i, /production realm\s*:?/i, /\bprod(uction)?\s*:/i],
    evaluate: (seg, _ctx, toFill) => realmEvaluation(seg, toFill),
  },
  {
    ref: '2.1',
    id: 'realm.test',
    question: 'Test realm: realm ID, site ID, storefront URL',
    key: true,
    whyItMatters:
      'A test realm needs its own setup and testing alongside production, and Salesforce reviews these requests.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'Why is a test realm needed, and how is the production catalog kept in sync with it?',
    toFill:
      "Fill in the test realm's realm ID, site ID, and storefront URL, or leave all three blank if there is no test realm.",
    anchors: [/if there is a test only realm,?/i, /test realm details\s*:?/i, /test realm\s*:/i],
    appliesWhen: (_ctx, own) => Number(own.data?.filled ?? 0) > 0 || own.status === 'unsure',
    evaluate: (seg, ctx, toFill) => {
      const result = realmEvaluation(seg, toFill);
      const prodRealm = ctx.get('realm.prod')?.data?.realm;
      if (result.data?.realm && prodRealm && result.data.realm === prodRealm) {
        return {
          ...result,
          status: 'invalid',
          reason: 'The test realm has the same realm ID as production.',
          toFill: "Give the test realm's own realm ID.",
        };
      }
      if (Number(result.data?.filled ?? 0) > 0) {
        result.reviews = [
          {
            action:
              "A test realm needs its own setup and testing alongside production. Tell your account team early, with why production can't be used and how the production catalog is kept in sync, so it's planned into your timeline.",
            whomToAsk: 'Your Salesforce account team',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '2.2',
    id: 'site.architecture',
    question: 'Storefront architecture',
    key: true,
    whyItMatters: 'Decides the integration design.',
    whereToFind: 'Your storefront developers.',
    whomToAsk: 'Your storefront developers',
    ask: 'Which storefront technology serves the site today?',
    toFill: 'Tick the storefront architecture that runs today.',
    anchors: [/what platform architecture does the site use\s*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const read = readChoice(seg, ARCHITECTURES.defs);
      const result = choiceEvaluation(read, ARCHITECTURES.labels, {toFill});
      if (result.status === 'complete' && /replatform|migrat|moving to|will move|planned|going to/i.test(read.extra)) {
        return {
          ...result,
          status: 'unsure',
          reason: 'The note mentions a planned change. The question asks what runs today.',
          toFill,
        };
      }
      return result;
    },
  },
  {
    ref: '2.3',
    id: 'scope.adoption',
    question: 'Adoption pattern',
    key: false,
    whyItMatters: 'Sets the order of the search and Shopper Agent work.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Do you want on-site search, the Shopper Agent, or both, and in what order?',
    toFill: 'Tick one adoption pattern.',
    anchors: [/what is the desired adoption pattern[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => choiceEvaluation(readChoice(seg, ADOPTION.defs), ADOPTION.labels, {toFill}),
  },
  {
    ref: '2.4',
    id: 'scope.acs',
    question: 'Agentic Commerce Search capabilities: On-Site Search, Suggestions, Category Browse',
    key: true,
    whyItMatters:
      'Confirms the search configuration matches your expectations. Category Browse timing is confirmed separately.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Which capabilities do you need at go-live? If Category Browse is ticked, can browse stay on your existing search at first?',
    toFill: 'Tick each capability you need.',
    anchors: [/what capabilities are in scope[^?\n]*\??/i, /\bacs\s*:/i],
    evaluate: (seg, _ctx, toFill) => {
      const read = readChoice(seg, ACS_CAPABILITIES.defs, {
        multi: true,
        placeholders: ['Agentic Commerce Search (ACS)'],
      });
      const result = choiceEvaluation(read, ACS_CAPABILITIES.labels, {multi: true, toFill});
      if (result.status === 'complete' && read.selected.includes('category-browse')) {
        result.followUps = [
          {
            area: 'Capabilities',
            prepare:
              'Can browse stay on your existing search at first, and only on-site search use Agentic Commerce Search? Your Salesforce account team confirms the Category Browse timing.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '2.4',
    id: 'scope.interfaces',
    question: 'Interfaces that connect to Agentic Commerce Search',
    key: false,
    whyItMatters: 'Results can vary by interface, depending on how each one calls search.',
    whereToFind: 'Your e-commerce team.',
    whomToAsk: 'Your e-commerce team',
    ask: 'Which interfaces call search: the web storefront, a mobile app, store devices, others?',
    toFill: 'Tick each interface.',
    anchors: [/what are the interfaces that would connect[^?\n]*\??/i, /interfaces\s*:/i],
    evaluate: (seg, _ctx, toFill) =>
      choiceEvaluation(readChoice(seg, INTERFACES.defs, {multi: true}), INTERFACES.labels, {multi: true, toFill}),
  },
  {
    ref: '2.4',
    id: 'scope.agent',
    question: 'Shopper Agent capabilities',
    key: false,
    whyItMatters: 'Confirms the agent setup matches your expectations.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Which Shopper Agent capabilities do you need?',
    toFill: 'Tick each Shopper Agent capability, or "Out of Scope".',
    anchors: [/^\s*shopper agent\s*:?\s*$/im, /shopper agent( capabilities)?\s*:/i],
    appliesWhen: (ctx, own) => {
      const adoption = selectedOf(ctx, 'scope.adoption');
      if (adoption?.includes('search') && (own.selected ?? []).some((v) => v !== 'out-of-scope')) return true;
      return adoption ? !adoption.includes('search') && !adoption.includes('other') : undefined;
    },
    evaluate: (seg, ctx, toFill) => {
      const read = readChoice(seg, AGENT_CAPABILITIES.defs, {multi: true});
      const result = choiceEvaluation(read, AGENT_CAPABILITIES.labels, {multi: true, toFill});
      const adoption = selectedOf(ctx, 'scope.adoption');
      if (adoption?.includes('search') && read.selected.some((v) => v !== 'out-of-scope')) {
        return {
          ...result,
          status: 'invalid',
          reason: 'Shopper Agent capabilities are ticked, but the adoption pattern in 2.3 is on-site search only.',
          toFill: 'Correct the adoption pattern in 2.3, or untick the Shopper Agent capabilities.',
        };
      }
      if (result.status === 'complete' && read.selected.includes('out-of-scope') && read.selected.length > 1) {
        return {
          ...result,
          status: 'invalid',
          reason: '"Out of Scope" is ticked along with Shopper Agent capabilities.',
          toFill,
        };
      }
      return result;
    },
  },
  {
    ref: '2.5',
    id: 'licenses.agent',
    question: 'Shopper Agent licenses and core org requirements',
    key: true,
    whyItMatters: "The Shopper Agent can't be set up without them.",
    whereToFind: 'Your Salesforce account team and your Salesforce admin.',
    whomToAsk: 'Your Salesforce account team',
    ask: 'Has your Salesforce account team confirmed each license and core org item, today?',
    toFill: 'Tick Yes or No for each license and core org item.',
    anchors: [],
    appliesWhen: (ctx) => {
      const adoption = selectedOf(ctx, 'scope.adoption');
      return adoption ? !adoption.includes('search') && !adoption.includes('other') : undefined;
    },
    whenUnknown: 'evaluate',
    evaluate: (seg, _ctx, toFill) => licensesEvaluation(seg, toFill),
  },

  // 3. Activity Data
  {
    ref: '3.1',
    id: 'activity.source',
    question: 'Where activity data lives: Commerce Intelligence (CIP), Google Analytics 4, Adobe Analytics, or other',
    key: true,
    whyItMatters:
      "CIP data doesn't need exporting. Data in another analytics tool has to be exported, which takes time. Modeling starts once at least 90 days of activity data is provided.",
    whereToFind: 'Your analytics team.',
    whomToAsk: 'Your analytics team',
    ask: 'Which analytics tool holds the shopper activity data for this site? Is at least 90 days of production data available?',
    toFill: 'Tick where the activity data lives.',
    anchors: [/what system does activity data live in[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const read = readChoice(seg, ACTIVITY_SOURCES.defs, {multi: true});
      const result = choiceEvaluation(read, ACTIVITY_SOURCES.labels, {multi: true, toFill});
      if (result.status !== 'complete') return result;
      if (read.selected.length > 1) {
        if (hasContent(read.extra))
          return {
            ...result,
            status: 'unsure',
            reason: 'Several sources are ticked. Read the note to see which to use first.',
            toFill: 'Say which source to use first.',
          };
        return {
          ...result,
          status: 'incomplete',
          reason: 'Several sources are ticked, with no note on which to use first.',
          toFill: 'Say which source to use first.',
        };
      }
      const days = activityDays(read.extra);
      const followUps: Evaluation['followUps'] = [];
      const reviews: Evaluation['reviews'] = [];
      if (read.selected.some((v) => v !== 'cip'))
        followUps.push({
          area: 'Activity data',
          prepare: "Who on your team can export the data? You'll receive export instructions.",
        });
      if (days === undefined)
        followUps.push({area: 'Activity data', prepare: 'Is at least 90 days of production activity data available?'});
      else if (days < 90)
        reviews.push({
          action: `About ${days} days of activity data is given. Modeling starts once at least 90 days of activity data is provided. Plan when that much will be available.`,
        });
      return {...result, data: {days}, followUps, reviews};
    },
  },
  {
    ref: '3.2',
    id: 'activity.production',
    question: 'Catalog and activity data come from the live production realm and site',
    key: true,
    whyItMatters: "Models need production data. Onboarding can't proceed without it.",
    whereToFind: 'Your analytics and catalog teams.',
    whomToAsk: 'Your analytics team',
    ask: 'Do both the catalog and the activity data come from the live production site?',
    toFill: 'Tick Yes or No.',
    anchors: [/can you confirm that the catalog and shopper activity data[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo([], 'no', 'Explain where the data comes from.')(seg, toFill);
      if (result.selected?.[0] === 'no' && result.status === 'complete') {
        result.reviews = [
          {
            action:
              'Models are trained on production catalog and activity data. Plan how production data will be provided.',
          },
        ];
      }
      return result;
    },
  },

  // 4. Catalog Data
  {
    ref: '4.1',
    id: 'locale.richest',
    question: 'Catalog locale with the most detailed product descriptions',
    key: true,
    whyItMatters:
      "Models perform best on the locale with the best product information. It doesn't have to be live on the storefront.",
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: "Which locale has the most complete product names and descriptions, even if it isn't live?",
    toFill: 'Fill in one locale, such as en_US.',
    anchors: [/which catalog locale contains[^?\n]*\??/i, /most detailed( locale)?\s*:/i, /richest locale\s*:/i],
    evaluate: (seg, _ctx, toFill) => localeEvaluation(seg, toFill),
  },
  {
    ref: '4.1',
    id: 'locale.english',
    question: 'Can an English version of the catalog be provided?',
    key: true,
    whyItMatters: 'Shows early whether an English catalog is needed.',
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: 'Is there a full English catalog, or only another language?',
    toFill: 'Tick Yes or No.',
    anchors: [/can you provide an english version[^?\n]*\??/i, /english (version|catalog)\s*:?/i],
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '4.1',
    id: 'locale.modeling',
    question: 'Primary language for modeling, if no English version',
    key: true,
    whyItMatters: 'Sets up modeling in the right language.',
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: 'Which single language should modeling use?',
    toFill: 'Fill in one language or locale.',
    anchors: [/please specify the catalogs?'? primary language[^?\n]*\??/i, /primary language\s*:/i],
    appliesWhen: (ctx) => {
      const yes = isYes(ctx, 'locale.english');
      return yes === undefined ? undefined : !yes;
    },
    evaluate: (seg, _ctx, toFill) => localeEvaluation(seg, toFill),
  },
  {
    ref: '4.2',
    id: 'catalog.product-types',
    question: 'Product types in the catalog',
    key: false,
    whyItMatters: 'Shows which product structures search has to handle.',
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: 'Which product types does the catalog use?',
    toFill: 'Tick each product type in the catalog.',
    anchors: [/what are the different product types[^?\n]*\??/i, /\btypes\s*:/i],
    evaluate: (seg, _ctx, toFill) =>
      choiceEvaluation(readChoice(seg, PRODUCT_TYPES.defs, {multi: true}), PRODUCT_TYPES.labels, {multi: true, toFill}),
  },
  {
    ref: '4.2',
    id: 'catalog.grouping',
    question: 'How products are grouped on the search page: masters only, or individual variation groups',
    key: true,
    whyItMatters: 'Mismatched grouping distorts the results layout.',
    whereToFind: 'Your storefront team; look at a search results page.',
    whomToAsk: 'Your storefront developers',
    ask: 'On a search results page today, does one tile show a master or a variation group?',
    toFill: 'Tick one grouping.',
    anchors: [/how do you want to group products on search page\s*\??/i, /grouping\s*:/i],
    evaluate: (seg, _ctx, toFill) => choiceEvaluation(readChoice(seg, GROUPING.defs), GROUPING.labels, {toFill}),
  },
  {
    ref: '4.2',
    id: 'catalog.variants-assigned',
    question: 'Are variants merchandised independently or assigned to categories directly?',
    key: true,
    whyItMatters: 'Can cause duplicate tiles on the search results page.',
    whereToFind: 'Your catalog or merchandising team.',
    whomToAsk: 'Your merchandising team',
    ask: 'Are any variants assigned to categories directly, not only through their master?',
    toFill: 'Tick Yes or No.',
    anchors: [
      /are individual variation products merchandised[^?\n]*\??/i,
      /variants? (assigned|merchandised)[^:\n]*:/i,
    ],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo(
        [
          'If Yes, please describe how individual variation products are merchandised and assigned to categories.',
          'Provide details.',
        ],
        'yes',
        'Describe how the variants are assigned and merchandised.',
      )(seg, toFill);
      if (result.selected?.[0] === 'yes' && result.status === 'complete') {
        result.followUps = [
          {
            area: 'Tiles',
            prepare:
              'Can those variants be assigned through their master instead? Direct assignments can cause duplicate tiles.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '4.3',
    id: 'catalog.total',
    question: 'Total products in the catalog',
    key: false,
    whyItMatters: 'Shows the size of the catalog extraction.',
    whereToFind:
      'Business Manager: Merchant Tools > Products and Catalogs > Products > Advanced > Find ("showing x of x total items").',
    whomToAsk: 'Your catalog team',
    ask: 'How many products are in the catalog?',
    toFill: 'Fill in the number of products.',
    anchors: [/how many items are in the product catalog\s*\??/i, /\btotal\s*:/i],
    evaluate: (seg, _ctx, toFill) => countEvaluation(seg, toFill),
  },
  {
    ref: '4.3',
    id: 'catalog.searchable',
    question: 'Products searchable on the storefront',
    key: true,
    whyItMatters: 'Shows how much of the catalog matters for search.',
    whereToFind: 'Business Manager: the same product search, filtered on Online, Searchable, and Categorized.',
    whomToAsk: 'Your catalog team',
    ask: "Is this filtered on Online, Searchable, and Categorized together, for this site's storefront catalog?",
    toFill: 'Fill in the number of products that are online, searchable, and categorized.',
    anchors: [/how many items are searchable on the storefront\s*\??/i, /\bsearchable\s*:/i],
    evaluate: (seg, ctx, toFill) => {
      const result = countEvaluation(seg, toFill);
      const total = ctx.get('catalog.total')?.data?.count;
      const count = result.data?.count;
      if (typeof total === 'number' && typeof count === 'number' && count > total) {
        return {
          ...result,
          status: 'invalid',
          reason: `The searchable count (${count}) is higher than the catalog total (${total}).`,
          toFill,
        };
      }
      return result;
    },
  },
  {
    ref: '4.3',
    id: 'catalog.cleanup',
    question: 'Can expired, discontinued, or obsolete products be removed before onboarding?',
    key: false,
    whyItMatters: 'Removing them speeds up extraction and indexing.',
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: 'Can expired or discontinued products be removed before onboarding?',
    toFill: 'Tick Yes or No.',
    anchors: [/if your catalog contains expired[^?\n]*\??/i, /remove (obsolete|expired)[^:\n]*:?/i],
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '4.4',
    id: 'images.external',
    question: 'Are product images hosted outside Business Manager?',
    key: true,
    whyItMatters: 'Images that load on the storefront may not load when the catalog is exported.',
    whereToFind: 'Your catalog team; look at a product image URL on the storefront.',
    whomToAsk: 'Your catalog team',
    ask: 'Where do product image URLs on the storefront point: the instance, a CDN, or an external image service?',
    toFill: 'Tick Yes or No.',
    anchors: [/are product images hosted externally[^?\n]*\??/i, /hosted externally\s*:?/i],
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '4.4',
    id: 'images.endpoints',
    question: 'External image hosts for each environment (dev, staging, production)',
    key: true,
    whyItMatters: 'Prevents broken images during quality reviews.',
    whereToFind: 'Your catalog team.',
    whomToAsk: 'Your catalog team',
    ask: 'Which host serves images in each environment?',
    toFill: 'List the image host for each environment.',
    anchors: [/please provide the external image hosting endpoints[^\n]*/i, /endpoints\s*:/i],
    appliesWhen: (ctx) => isYes(ctx, 'images.external'),
    evaluate: (seg, _ctx, toFill) => imageEndpointsEvaluation(seg, toFill),
  },
  {
    ref: '4.4',
    id: 'images.public',
    question: 'Can image URLs be loaded without authentication, IP allowlisting, VPN, or expiring links?',
    key: true,
    whyItMatters: "Images that can't be fetched fail during catalog processing and look broken in reviews.",
    whereToFind: 'Your catalog team or CDN owner.',
    whomToAsk: 'Your catalog team',
    ask: 'Does an image URL load from outside your network, without signing in or a VPN?',
    toFill: 'Tick Yes or No.',
    anchors: [/can product image urls be accessed without[^?\n]*\??/i, /accessible without restrictions\s*:?/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo(
        ['If No, please describe the access restrictions.', 'Provide details.'],
        'no',
        'Describe the access restrictions.',
      )(seg, toFill);
      if (result.selected?.[0] === 'no' && result.status !== 'missing') {
        result.reviews = [
          {
            action:
              "Images that can't be fetched break catalog processing. Make image URLs reachable, or name a host that is.",
          },
        ];
      }
      return result;
    },
  },

  // 5. Current-State Search Implementation
  {
    ref: '5.1',
    id: 'sayt.current',
    question:
      'Search-as-you-type before and after typing: trending terms, recently searched, popular products, recently viewed',
    key: false,
    whyItMatters: 'Custom suggestion logic nobody lists shows up as differences during reviews.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Search Suggestions, and your storefront code.',
    whomToAsk: 'Your storefront developers',
    ask: 'What does search-as-you-type show before and after the shopper types?',
    toFill: 'Describe each search-as-you-type feature, or write "not used".',
    anchors: [/list current state sayt features[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const text = linesText(seg.lines);
      const {values} = extractLabels(text, [
        {key: 'trending', match: /trending terms\s*:/},
        {key: 'recent-searches', match: /recently searched\s*:/},
        {key: 'popular', match: /popular products\s*:/},
        {key: 'recently-viewed', match: /recently viewed\s*:/},
        {key: 'before', match: /before typing( behavior)?\s*:/},
        {key: 'after', match: /after typing\s*:/},
      ]);
      const items = values.filter((v) => v.key !== 'before' && v.key !== 'after');
      if (items.length === 0) return textEvaluation(seg, {toFill});
      const filled = items.filter((v) => hasContent(v.value));
      const formSays = tidy(stripTemplateText(text, []).replaceAll('\n', ' '));
      if (filled.length === 0) {
        const rest = values.filter((v) => hasContent(v.value));
        if (rest.length > 0) return evaluation('complete', formSays);
        return evaluation('missing', '', {reason: 'Blank, or the placeholder text is unchanged.', toFill});
      }
      if (filled.length < items.length)
        return evaluation('incomplete', formSays, {reason: 'Some search-as-you-type features are blank.', toFill});
      return evaluation('complete', formSays);
    },
  },
  {
    ref: '5.1',
    id: 'sayt.manual',
    question: 'Manually configured search suggestions',
    key: false,
    whyItMatters: 'Custom suggestion logic nobody lists shows up as differences during reviews.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Search Suggestions.',
    whomToAsk: 'Your merchandising team',
    ask: 'Are any search suggestions configured by hand?',
    toFill: 'Describe the manual suggestions, or write "none".',
    anchors: [/do you display any manually configured search suggestions\s*\??/i, /manual suggestions\s*:?/i],
    evaluate: (seg, _ctx, toFill) => textEvaluation(seg, {placeholders: ['Provide details'], toFill}),
  },
  {
    ref: '5.1',
    id: 'sayt.enhanced',
    question: 'Enable enhanced suggested phrases for trending queries?',
    key: false,
    whyItMatters: 'Sets up the suggestions you want.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Do you want enhanced suggested phrases for trending queries?',
    toFill: 'Tick Yes or No.',
    anchors: [/would you like to enable enhanced suggested phrases[^?\n]*\??/i, /enhanced (suggested )?phrases\s*:?/i],
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '5.1',
    id: 'sayt.align',
    question: 'Should suggested products match the top search results for the same query?',
    key: false,
    whyItMatters: 'Sets up the suggestions you want.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Should suggested products match the top search results for the same query?',
    toFill: 'Tick Yes or No.',
    anchors: [/should the suggested products displayed in sayt align[^?\n]*\??/i, /align with (search )?results\s*:?/i],
    evaluate: (seg, _ctx, toFill) => yesNo()(seg, toFill),
  },
  {
    ref: '5.2',
    id: 'custom.search-logic',
    question: 'Custom logic on search results, refinements, or sorting',
    key: true,
    whyItMatters: "Custom logic nobody lists can't be reproduced, and shows up as differences during reviews.",
    whereToFind: 'Your storefront developers.',
    whomToAsk: 'Your storefront developers',
    ask: 'Does any server code, controller, or API gateway change search parameters or pick a price book at runtime?',
    toFill: 'Tick each custom logic that applies, with details, or write "none".',
    anchors: [/do you have any custom logic tied to search results[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => customLogicEvaluation(seg, toFill),
  },
  {
    ref: '5.3',
    id: 'prefs.custom',
    question: 'Custom site preferences tied to search, refinements, or sorting',
    key: false,
    whyItMatters: 'Keeps the intended behavior.',
    whereToFind: 'Your storefront developers.',
    whomToAsk: 'Your storefront developers',
    ask: 'Are there custom site preferences that change search, refinements, or sorting?',
    toFill: 'Tick Yes or No, with details if Yes.',
    anchors: [/do you have any custom site preferences[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) =>
      yesNo(['If Yes, please provide details', 'Provide function & logic details'], 'yes')(seg, toFill),
  },
  {
    ref: '5.4',
    id: 'refinements.hidden',
    question: 'Hidden (background) search refinements',
    key: false,
    whyItMatters: 'Keeps the intended refinements.',
    whereToFind: 'Your storefront developers.',
    whomToAsk: 'Your storefront developers',
    ask: "Does the storefront apply any refinements shoppers don't see?",
    toFill: 'Tick Yes or No, with details if Yes.',
    anchors: [/do you use any hidden \(background\) search refinements\s*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo(['If Yes, please provide details', 'Provide use and logic details'], 'yes')(seg, toFill);
      if (result.selected?.[0] === 'yes' && result.status === 'complete') {
        result.followUps = [
          {
            area: 'Refinements',
            prepare: 'Which attribute does each hidden refinement filter on, and where is it applied?',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '5.5',
    id: 'searchable.attrs',
    question: 'Searchable attributes (product and category)',
    key: false,
    whyItMatters: "Shows which fields shoppers' queries match today, including SKU or model numbers.",
    whereToFind: 'Business Manager: Merchant Tools > Search > Searchable Attributes.',
    whomToAsk: 'Your merchandising team',
    ask: 'Which attributes are searchable, and which one holds the SKU or model number shoppers search by?',
    toFill: 'List the searchable attribute IDs.',
    anchors: [/what are the searchable attributes configured[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => textEvaluation(seg, {placeholders: ['Provide details'], toFill, allowNone: false}),
  },
  {
    ref: '5.6',
    id: 'redirects',
    question: 'Search-driven redirects',
    key: false,
    whyItMatters: 'Redirects send terms to landing pages instead of results.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Search Driven Redirects.',
    whomToAsk: 'Your merchandising team',
    ask: 'How many search-driven redirects are there, and of which types?',
    toFill: 'Give the count and types of redirects, or write "none".',
    anchors: [/do you have any search redirect rules configured\s*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = textEvaluation(seg, {
        placeholders: ['Provide a summary of count and type (i.e. category, product, url, content)'],
        toFill,
      });
      if (result.status === 'complete' && !isNone(result.formSays)) {
        result.followUps = [
          {
            area: 'Redirects',
            prepare: 'Which redirects still matter? Plan to review each one during acceptance testing.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '5.7',
    id: 'sort.keyword',
    question: 'Keyword search sorting rule and its definition',
    key: false,
    whyItMatters: 'Keeps the intended ranking for keyword searches.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Sorting Rules (keyword search).',
    whomToAsk: 'Your merchandising team',
    ask: 'Which sorting rule do keyword searches use, and which attributes does it rank by?',
    toFill: 'Give the rule ID and its attributes.',
    anchors: [/keyword search sorting option[^?\n]*\??/i, /keyword (sorting )?rule\s*:?/i],
    evaluate: (seg, _ctx, toFill) =>
      textEvaluation(seg, {placeholders: ['List rule attributes'], toFill, allowNone: false}),
  },
  {
    ref: '5.7',
    id: 'sort.keyword-group',
    question: 'Keyword group sorting rules used? With configuration',
    key: false,
    whyItMatters: 'Group rules change ranking for specific keywords.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Sorting Rules.',
    whomToAsk: 'Your merchandising team',
    ask: 'Do any keyword groups have their own sorting rules?',
    toFill: 'Tick Yes or No, with the configuration if Yes.',
    anchors: [/do you use keyword group based sorting rules\s*\??/i, /keyword group (sorting )?rules\s*:?/i],
    evaluate: (seg, _ctx, toFill) =>
      yesNo(['If Yes, list configuration details.', 'List configuration'], 'yes')(seg, toFill),
  },
  {
    ref: '5.8',
    id: 'sort.options',
    question: 'Additional single-attribute sorting options: name, product attribute, direction',
    key: true,
    whyItMatters:
      'Only single-attribute sorting is supported. Best Match and price ascending and descending are available by default.',
    whereToFind: 'Business Manager: Merchant Tools > Search > Storefront Sorting Options.',
    whomToAsk: 'Your merchandising team',
    ask: 'Does each extra sorting option use exactly one attribute?',
    toFill: 'List each sorting option with its name, one product attribute, and a direction, or write "none".',
    anchors: [/in addition to the out-of-the-box sorting options[^?\n]*\??/i, /sorting options\s*:/i],
    evaluate: (seg, _ctx, toFill) => sortOptionsEvaluation(seg, toFill),
  },
  {
    ref: '5.8',
    id: 'sort.search-vs-browse',
    question: 'Different sorting options on search and browse pages?',
    key: false,
    whyItMatters: 'On SFRA and SiteGenesis, separate options need a cartridge update.',
    whereToFind: 'Your business owner.',
    whomToAsk: 'Your business owner',
    ask: 'Do search and browse pages need different sorting options?',
    toFill: 'Tick Yes or No.',
    anchors: [
      /do you want to display different sorting options[^?\n]*\??/i,
      /different (on|for) search and browse\s*:?/i,
    ],
    evaluate: (seg, ctx, toFill) => {
      const result = yesNo([
        'If Yes, please note the following,',
        /^[ \t]*sfra or sitegenesis storefront:.*$/im,
        /^[ \t]*other storefront architectures:.*$/im,
      ])(seg, toFill);
      const architecture = selectedOf(ctx, 'site.architecture');
      if (
        result.selected?.[0] === 'yes' &&
        result.status === 'complete' &&
        (!architecture || architecture.some((a) => a === 'sfra' || a === 'sitegenesis'))
      ) {
        result.followUps = [
          {
            area: 'Sorting',
            prepare:
              'Who will make the cartridge update? SFRA and SiteGenesis need one for separate search and browse sorting options.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '5.9',
    id: 'merch.rules',
    question: 'Brand boost and bury rules (search rank, search placement)',
    key: false,
    whyItMatters:
      "Existing merchandising rules don't carry over and must be recreated in the Agentic Commerce Search configuration.",
    whereToFind: 'Your merchandising team.',
    whomToAsk: 'Your merchandising team',
    ask: 'Which boost and bury rules do you use, and on which attributes?',
    toFill: 'List the rules and their attributes, or write "none".',
    anchors: [/do you use brand boost[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = textEvaluation(seg, {placeholders: ['List rule and attributes'], toFill});
      if (result.status === 'complete' && !isNone(result.formSays)) {
        result.followUps = [
          {
            area: 'Merchandising',
            prepare: 'Which rules still apply? They have to be recreated in the Agentic Commerce Search configuration.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '5.10',
    id: 'availability.override',
    question: 'Does the storefront override "Show Orderable Products Only" through SCAPI or Script API calls?',
    key: true,
    whyItMatters: "API overrides can't be seen in Business Manager and must be captured to keep the behavior.",
    whereToFind: 'Your storefront developers.',
    whomToAsk: 'Your storefront developers',
    ask: 'Does any storefront code pass orderable_only or change availability filtering on search or browse calls?',
    toFill: 'Tick Yes or No. If Yes, tick the override and say where it applies.',
    anchors: [],
    evaluate: (seg, _ctx, toFill) => availabilityEvaluation(seg, toFill),
  },
  {
    ref: '5.11',
    id: 'pagination',
    question: 'Custom pagination logic',
    key: true,
    whyItMatters:
      'Agentic Commerce Search returns only the current page. Code that skips products within returned results needs a change.',
    whereToFind: 'Your storefront developers; the search results code.',
    whomToAsk: 'Your storefront developers',
    ask: 'When a shopper loads more, does the code request the next page, or skip products within results it already has?',
    toFill: 'Tick Yes or No. If Yes, describe the pagination type and how the next page is requested.',
    anchors: [/have you implemented custom pagination logic[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo(
        [
          'If Yes, please provide details of the pagination implementation',
          'Provide Details of Pagination type (page numbers, Load More, infinite scroll, etc.), logic used to retrieve subsequent pages, and any custom offset-based product retrieval logic:',
        ],
        'yes',
        'Describe the pagination type and how the next page is requested.',
      )(seg, toFill);
      if (result.status !== 'complete' || result.selected?.[0] !== 'yes') return result;
      const details = String(result.data?.details ?? '');
      if (!/page numbers?|load more|show more|infinite scroll|pagination|paging|offset|next page/i.test(details)) {
        return {
          ...result,
          status: 'incomplete',
          reason: "Yes, but the pagination type isn't given.",
          toFill: 'Say which pagination type is used (page numbers, load more, infinite scroll).',
        };
      }
      if (
        /\bskip|within (the )?(returned )?results|client[\s-]side|slic(e|ing)|already (has|have|loaded)|all results/i.test(
          details,
        )
      ) {
        result.reviews = [
          {
            action:
              'Agentic Commerce Search returns only the requested page, so code that skips products within returned results needs a storefront code change. Add it to your implementation plan.',
          },
        ];
      }
      return result;
    },
  },

  // 6. Environments
  {
    ref: '6.1',
    id: 'env.dev',
    question: 'Dev instance: Business Manager URL, storefront URL, storefront username and password',
    key: true,
    whyItMatters: 'A shared environment that others reset stops the work.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'Is this environment dedicated to this project, and not reset by others?',
    toFill:
      'Fill in the dev Business Manager URL and storefront URL, and the storefront username and password if the storefront is password protected.',
    anchors: [/provide b2c dev instance[^:\n]*:/i, /\bdev\b[^:\n]{0,25}:/i],
    evaluate: (seg, _ctx, toFill) => environmentEvaluation(seg, toFill, true),
  },
  {
    ref: '6.1',
    id: 'env.staging',
    question: 'Staging instance: Business Manager URL, storefront URL, storefront username and password',
    key: false,
    whyItMatters: 'Needed to verify changes before production.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'What are the staging Business Manager and storefront URLs?',
    toFill:
      'Fill in the staging Business Manager URL and storefront URL, and the storefront username and password if the storefront is password protected.',
    anchors: [/provide b2c staging instance[^:\n]*:/i, /\bstaging\b[^:\n]{0,25}:/i],
    evaluate: (seg, _ctx, toFill) => environmentEvaluation(seg, toFill, false),
  },
  {
    ref: '6.1',
    id: 'env.ip-allowlist',
    question: 'Is non-production storefront access controlled by a CDN or firewall that needs IP allowlisting?',
    key: true,
    whyItMatters: "Storefronts that can't be reached can't be tested.",
    whereToFind: 'Your network or CDN team.',
    whomToAsk: 'Your network or CDN team',
    ask: 'Can the dev and staging storefronts be reached from outside your network?',
    toFill: 'Tick Yes or No.',
    anchors: [/is the non-prod storefront[^?\n]*\??/i, /ip allowlist(ing)?[^:\n]*:/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo()(seg, toFill);
      if (result.selected?.[0] === 'yes' && result.status === 'complete') {
        result.reviews = [
          {
            action:
              'The dev and staging storefronts must be reachable for testing. Tell your Salesforce contact so access can be arranged.',
          },
        ];
      }
      return result;
    },
  },
  {
    ref: '6.2',
    id: 'env.parity',
    question: 'Can dev have the same catalog, price, inventory, and search configuration as production?',
    key: true,
    whyItMatters: 'Differences make search pass in testing and fail in production.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'Can dev get the same catalog, prices, inventory, and search configuration as production? Who replicates it, and how often?',
    toFill: 'Tick Yes or No.',
    anchors: [/can the dev instance be configured with the same[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) => {
      const result = yesNo()(seg, toFill);
      if (
        result.selected?.[0] === 'yes' &&
        result.status === 'complete' &&
        !hasContent(String(result.data?.details ?? ''))
      ) {
        result.followUps = [{area: 'Environments', prepare: 'Who replicates production data to dev, and how often?'}];
      }
      return result;
    },
  },
  {
    ref: '6.2',
    id: 'env.parity-diff',
    question: 'Intentional dev differences (catalog, facets, sort options, listing page settings)',
    key: true,
    whyItMatters: 'Differences make search pass in testing and fail in production.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'Are these all the intentional differences between dev and production?',
    toFill: 'List the intentional differences between dev and production.',
    anchors: [/if no,? list the intentional environment differences[^\n]*/i, /differences\s*:/i],
    appliesWhen: (ctx) => {
      const yes = isYes(ctx, 'env.parity');
      return yes === undefined ? undefined : !yes;
    },
    evaluate: (seg, _ctx, toFill) => textEvaluation(seg, {placeholders: ['Provide details'], toFill, allowNone: false}),
  },
  {
    ref: '6.3',
    id: 'env.stability',
    question: 'Storefront search is live and stable, and third-party integrations stay locked during implementation',
    key: false,
    whyItMatters: 'Protects the implementation from rework.',
    whereToFind: 'Your technical contact.',
    whomToAsk: 'Your technical contact',
    ask: 'Will storefront search and third-party integrations stay unchanged during implementation?',
    toFill: 'Tick Yes or No, with the planned changes if No.',
    anchors: [/can you confirm that the storefront search functionality is live and stable[^?\n]*\??/i],
    evaluate: (seg, _ctx, toFill) =>
      yesNo(
        ['If No, provide further details.', 'Provide details'],
        'no',
        'Describe the changes planned during implementation.',
      )(seg, toFill),
  },
];

/** Every question in the current questionnaire, in form order. */
export const QUESTIONNAIRE_FIELDS: FieldDefinition[] = SPECS.map((spec) => ({
  ...spec,
  evaluate: (seg: Segment, ctx: CheckContext) => spec.evaluate(seg, ctx, spec.toFill),
}));
