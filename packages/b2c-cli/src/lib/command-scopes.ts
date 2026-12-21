/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Account Manager OAuth scopes that SCAPI-backed commands request, shown in
 * `--help` under REQUIRED SCOPES. Built from the SDK's scope constants and
 * cascades so help lists what the CLI actually asks Account Manager for.
 */
import {
  CDN_ZONES_READ_SCOPES,
  CDN_ZONES_RW_SCOPES,
  CUSTOM_APIS_DEFAULT_SCOPES,
  LOGS_DEFAULT_SCOPES,
  METRICS_DEFAULT_SCOPES,
  OBJECT_DEFINITIONS_CASCADE,
  PREFERENCES_READ_SCOPES,
  PREFERENCES_RW_SCOPES,
  SCAPI_JOBS_CASCADE,
  SCAPI_MERCHANT_ROLES_READ_SCOPES,
  SCAPI_MERCHANT_ROLES_RW_SCOPES,
  SCAPI_MERCHANT_USERS_READ_SCOPES,
  SCAPI_MERCHANT_USERS_RW_SCOPES,
  SCAPI_SCHEMAS_DEFAULT_SCOPES,
  SCAPI_SCRIPTS_READ_SCOPES,
  SCAPI_SCRIPTS_RW_SCOPES,
  SCAPI_SITES_CASCADE,
  STOREFRONT_DEPLOYMENTS_CASCADE,
  STOREFRONT_ENVIRONMENTS_CASCADE,
  STOREFRONT_STOREFRONTS_CASCADE,
} from '@salesforce/b2c-tooling-sdk/clients';

/** Scope sets the CLI tries in order; the API client needs any one of them. */
export type ScopeAlternatives = readonly (readonly string[])[];

/** Same shape as the SDK's per-client scope cascades (for example `SCAPI_JOBS_CASCADE`). */
interface ScopeCascade {
  read: ScopeAlternatives;
  write: ScopeAlternatives;
}

export interface ScopeRequirement {
  /** Scope sets the CLI tries in order. */
  scopes: ScopeAlternatives;
  /** When this requirement applies (for example `With --activate`); omit when it always applies. */
  when?: string;
}

export interface CommandScopes {
  requirements: readonly ScopeRequirement[];
  /** Extra line shown after the scopes, such as how the command falls back to OCAPI. */
  note?: string;
}

/** Scopes for read operations of a cascade. */
export function readScopes(cascade: ScopeCascade): ScopeAlternatives {
  return cascade.read;
}

/** Scopes for write operations of a cascade. */
export function writeScopes(cascade: ScopeCascade): ScopeAlternatives {
  return cascade.write;
}

/** A single required scope set. */
export function allOf(scopes: readonly string[]): ScopeAlternatives {
  return [scopes];
}

/** One alternative per scope: any one of them works. */
export function anyOf(...scopes: readonly string[][]): ScopeAlternatives {
  return scopes;
}

/** Formats scope alternatives for help, e.g. `sfcc.jobs.rw or sfcc.jobs`. */
export function formatScopeAlternatives(alternatives: ScopeAlternatives): string {
  return alternatives.map((set) => set.join(' + ')).join(' or ');
}

function always(scopes: ScopeAlternatives, note?: string): CommandScopes {
  return {requirements: [{scopes}], note};
}

// Granular Replications has no read-only scope; the client always requests rw.
const GRANULAR_REPLICATIONS_SCOPES = ['sfcc.granular-replications.rw'];

const MRT_NOTE = 'Applies to the SCAPI backend (--mrt-backend scapi); the legacy backend uses an MRT API key.';
const LOGS_API_NOTE = 'Applies to the Logs API (enabled with SFCC_LOGS_API); WebDAV reads need no scope.';

const cdnRead = always(allOf(CDN_ZONES_READ_SCOPES));
const cdnWrite: CommandScopes = {
  requirements: [
    {scopes: allOf(CDN_ZONES_RW_SCOPES)},
    {when: 'With --zone given by name (zone lookup)', scopes: allOf(CDN_ZONES_READ_SCOPES)},
  ],
};
const cdnOrgWrite = always(allOf(CDN_ZONES_RW_SCOPES));

const objectTypesRead = always(readScopes(OBJECT_DEFINITIONS_CASCADE));
const objectTypesSearch = always(writeScopes(OBJECT_DEFINITIONS_CASCADE));
const objectTypesWrite = always(writeScopes(OBJECT_DEFINITIONS_CASCADE));

const storefrontsRead = always(readScopes(STOREFRONT_STOREFRONTS_CASCADE), MRT_NOTE);
const storefrontsWrite = always(writeScopes(STOREFRONT_STOREFRONTS_CASCADE), MRT_NOTE);
const environmentsRead = always(readScopes(STOREFRONT_ENVIRONMENTS_CASCADE), MRT_NOTE);
const environmentsWrite = always(writeScopes(STOREFRONT_ENVIRONMENTS_CASCADE), MRT_NOTE);
const deploymentsRead = always(readScopes(STOREFRONT_DEPLOYMENTS_CASCADE), MRT_NOTE);
const deploymentsWrite = always(writeScopes(STOREFRONT_DEPLOYMENTS_CASCADE), MRT_NOTE);

const OCAPI_NOTE = 'Uses OCAPI instead when SCAPI is not configured, or with --api-backend ocapi.';

// Users, roles and scripts reads request rw first and drop to the read-only scope when it is refused.
const usersRead = always(anyOf([...SCAPI_MERCHANT_USERS_RW_SCOPES], [...SCAPI_MERCHANT_USERS_READ_SCOPES]), OCAPI_NOTE);
const usersWrite = always(allOf(SCAPI_MERCHANT_USERS_RW_SCOPES), OCAPI_NOTE);
const rolesRead = always(anyOf([...SCAPI_MERCHANT_ROLES_RW_SCOPES], [...SCAPI_MERCHANT_ROLES_READ_SCOPES]), OCAPI_NOTE);
const rolesWrite = always(allOf(SCAPI_MERCHANT_ROLES_RW_SCOPES), OCAPI_NOTE);
const scriptsReadScopes = anyOf([...SCAPI_SCRIPTS_RW_SCOPES], [...SCAPI_SCRIPTS_READ_SCOPES]);
const scriptsWrite = always(allOf(SCAPI_SCRIPTS_RW_SCOPES), OCAPI_NOTE);
const activeVersionLookup: ScopeRequirement = {
  when: 'Without a configured code version (to find the active one)',
  scopes: scriptsReadScopes,
};

const jobsRead = always(readScopes(SCAPI_JOBS_CASCADE), OCAPI_NOTE);
const jobsWrite = always(writeScopes(SCAPI_JOBS_CASCADE), OCAPI_NOTE);
const sitesLookup: ScopeRequirement = {
  when: 'Without --site-id (to find sites)',
  scopes: readScopes(SCAPI_SITES_CASCADE),
};
const sitesRead = always(readScopes(SCAPI_SITES_CASCADE), OCAPI_NOTE);
const sitesWrite: CommandScopes = {
  requirements: [
    {scopes: writeScopes(SCAPI_SITES_CASCADE)},
    {when: 'If the direct update fails (site archive import fallback)', scopes: writeScopes(SCAPI_JOBS_CASCADE)},
  ],
  note: OCAPI_NOTE,
};

const preferencesRead = always(allOf(PREFERENCES_READ_SCOPES));
const preferencesWrite = always(allOf(PREFERENCES_RW_SCOPES));

/**
 * Required scopes by command id or topic prefix (`:`-separated). `null` marks a
 * command that requests no scope under a topic that does.
 */
export const COMMAND_SCOPES: Readonly<Record<string, CommandScopes | null>> = {
  // Business Manager users and roles (bm whoami and bm access-key use OCAPI only)
  'bm:users': usersWrite,
  'bm:users:list': usersRead,
  'bm:users:get': usersRead,
  'bm:users:search': usersRead,
  'bm:roles': rolesWrite,
  'bm:roles:list': rolesRead,
  'bm:roles:get': rolesRead,
  'bm:roles:permissions:get': rolesRead,

  // Code versions; uploads and downloads use WebDAV
  'code:list': always(scriptsReadScopes, OCAPI_NOTE),
  'code:activate': scriptsWrite,
  'code:delete': scriptsWrite,
  'code:deploy': {
    requirements: [{when: 'With --activate or --reload', scopes: allOf(SCAPI_SCRIPTS_RW_SCOPES)}, activeVersionLookup],
    note: OCAPI_NOTE,
  },
  'code:download': {requirements: [activeVersionLookup], note: OCAPI_NOTE},
  'code:watch': {requirements: [activeVersionLookup], note: OCAPI_NOTE},

  // Jobs (archive transfers also use WebDAV)
  job: jobsWrite,
  'job:log': jobsRead,
  'job:search': jobsRead,
  'job:wait': jobsRead,
  'job:execution:delete': always(writeScopes(SCAPI_JOBS_CASCADE)),

  // Content libraries are read through a site archive export job
  'content:export': {
    requirements: [{when: 'Without --library-file', scopes: writeScopes(SCAPI_JOBS_CASCADE)}],
    note: OCAPI_NOTE,
  },
  'content:list': {
    requirements: [{when: 'Without --library-file', scopes: writeScopes(SCAPI_JOBS_CASCADE)}],
    note: OCAPI_NOTE,
  },

  // Sites and cartridge paths
  'sites:list': sitesRead,
  'sites:cartridges:list': sitesRead,
  'sites:cartridges:add': sitesWrite,
  'sites:cartridges:remove': sitesWrite,
  'sites:cartridges:set': sitesWrite,

  // Commerce App Packages run system jobs
  'cap:install': jobsWrite,
  'cap:uninstall': jobsWrite,
  'cap:tasks': jobsWrite,
  'cap:list': {
    requirements: [{when: 'Without --local', scopes: writeScopes(SCAPI_JOBS_CASCADE)}, sitesLookup],
    note: OCAPI_NOTE,
  },
  'cap:pull': {requirements: [{scopes: writeScopes(SCAPI_JOBS_CASCADE)}, sitesLookup], note: OCAPI_NOTE},

  // IDE types with custom attributes read object definitions; enum values need rw
  'setup:ide:vscode-types': {
    requirements: [{when: 'With --custom-attributes', scopes: readScopes(OBJECT_DEFINITIONS_CASCADE)}],
  },

  // eCDN: reads use the read-only client and writes the rw client; neither falls back to the other.
  ecdn: cdnWrite,
  'ecdn:certificates:list': cdnRead,
  'ecdn:cipher-suites:get': cdnRead,
  'ecdn:firewall:get': cdnRead,
  'ecdn:firewall:list': cdnRead,
  'ecdn:logpush:jobs:get': cdnRead,
  'ecdn:logpush:jobs:list': cdnRead,
  'ecdn:mrt-rules:get': cdnRead,
  'ecdn:origin-headers:get': cdnRead,
  'ecdn:page-shield:policies:get': cdnRead,
  'ecdn:page-shield:policies:list': cdnRead,
  'ecdn:page-shield:scripts:get': cdnRead,
  'ecdn:page-shield:scripts:list': cdnRead,
  'ecdn:rate-limit:get': cdnRead,
  'ecdn:rate-limit:list': cdnRead,
  'ecdn:security:get': cdnRead,
  'ecdn:speed:get': cdnRead,
  'ecdn:waf:groups:list': cdnRead,
  'ecdn:waf:managed-rules:list': cdnRead,
  'ecdn:waf:owasp:get': cdnRead,
  'ecdn:waf:rules:get': cdnRead,
  'ecdn:waf:rules:list': cdnRead,
  'ecdn:waf:rulesets:list': cdnRead,
  'ecdn:zones:list': cdnRead,
  'ecdn:mtls:get': cdnRead,
  'ecdn:mtls:list': cdnRead,
  'ecdn:page-shield:notifications:list': cdnRead,
  'ecdn:zones:create': cdnOrgWrite,
  'ecdn:mtls:create': cdnOrgWrite,
  'ecdn:mtls:delete': cdnOrgWrite,
  'ecdn:page-shield:notifications:create': cdnOrgWrite,
  'ecdn:page-shield:notifications:delete': cdnOrgWrite,
  'ecdn:mtls:setup': {
    requirements: [{scopes: allOf(CDN_ZONES_RW_SCOPES)}, {scopes: allOf(CDN_ZONES_READ_SCOPES)}],
  },
  'ecdn:mtls:issue': null,

  // Metrics API
  metrics: always(allOf(METRICS_DEFAULT_SCOPES)),
  'metrics:list': null,

  // Logs API (WebDAV-backed logs commands need no scope)
  'logs:get': {requirements: [{when: 'With the Logs API', scopes: allOf(LOGS_DEFAULT_SCOPES)}], note: LOGS_API_NOTE},
  'logs:tail': {requirements: [{when: 'With the Logs API', scopes: allOf(LOGS_DEFAULT_SCOPES)}], note: LOGS_API_NOTE},
  'logs:search': always(allOf(LOGS_DEFAULT_SCOPES)),
  'logs:entry': always(allOf(LOGS_DEFAULT_SCOPES)),
  'logs:stack-trace': always(allOf(LOGS_DEFAULT_SCOPES)),

  // SCAPI
  'scapi:custom': always(allOf(CUSTOM_APIS_DEFAULT_SCOPES)),
  'scapi:schemas': always(allOf(SCAPI_SCHEMAS_DEFAULT_SCOPES)),
  'scapi:replications': always(allOf(GRANULAR_REPLICATIONS_SCOPES)),

  // Object definitions: reads try rw first; attribute search (filters, enum values) needs rw.
  'object-types': objectTypesWrite,
  'object-types:list': objectTypesRead,
  'object-types:get': objectTypesRead,
  'object-types:groups:list': objectTypesRead,
  'object-types:groups:get': objectTypesRead,
  'object-types:attributes:list': {
    requirements: [
      {scopes: readScopes(OBJECT_DEFINITIONS_CASCADE)},
      {
        when: 'With --custom, --system, --search, --group, --values or --extended',
        scopes: writeScopes(OBJECT_DEFINITIONS_CASCADE),
      },
    ],
  },
  'object-types:attributes:get': objectTypesSearch,
  'object-types:export': objectTypesSearch,
  'object-types:apply': {
    requirements: [
      {scopes: writeScopes(OBJECT_DEFINITIONS_CASCADE)},
      {when: 'With --import', scopes: writeScopes(SCAPI_JOBS_CASCADE)},
    ],
  },

  // Preferences
  preferences: preferencesRead,
  'preferences:global:update': preferencesWrite,
  'preferences:site:update': preferencesWrite,
  'preferences:site:preference:update': preferencesWrite,

  // Managed Runtime over the SCAPI backend; other mrt commands use only the MRT API key.
  'mrt:project:list': storefrontsRead,
  'mrt:project:get': storefrontsRead,
  'mrt:project:create': storefrontsWrite,
  'mrt:project:update': storefrontsWrite,
  'mrt:project:delete': storefrontsWrite,
  'mrt:env:list': environmentsRead,
  'mrt:env:get': environmentsRead,
  'mrt:env:create': environmentsWrite,
  'mrt:env:update': environmentsWrite,
  'mrt:env:delete': environmentsWrite,
  'mrt:env:set-primary': environmentsWrite,
  'mrt:env:invalidate': environmentsWrite,
  'mrt:env:clone': environmentsWrite,
  'mrt:env:var:list': environmentsRead,
  'mrt:env:var:set': environmentsWrite,
  'mrt:env:var:delete': environmentsWrite,
  'mrt:env:var:push': environmentsWrite,
  'mrt:env:redirect:list': environmentsRead,
  'mrt:env:redirect:get': environmentsRead,
  'mrt:env:redirect:create': environmentsWrite,
  'mrt:env:redirect:update': environmentsWrite,
  'mrt:env:redirect:delete': environmentsWrite,
  'mrt:env:redirect:clone': environmentsWrite,
  'mrt:env:access-control:list': environmentsRead,
  'mrt:env:access-control:get': environmentsRead,
  'mrt:env:access-control:create': environmentsWrite,
  'mrt:env:access-control:delete': environmentsWrite,
  'mrt:bundle:list': deploymentsRead,
  'mrt:bundle:history': deploymentsRead,
  'mrt:bundle:deploy': deploymentsWrite,
  'mrt:bundle:upload-v2': deploymentsWrite,
};

/**
 * Required scopes for a command: an exact id match, else the longest topic
 * prefix. Accepts ids with either the `:` or the ` ` topic separator.
 */
export function scopesForCommand(id: string): CommandScopes | undefined {
  const parts = id.replaceAll(' ', ':').split(':');
  for (let length = parts.length; length > 0; length--) {
    const key = parts.slice(0, length).join(':');
    if (key in COMMAND_SCOPES) return COMMAND_SCOPES[key] ?? undefined;
  }
  return undefined;
}
