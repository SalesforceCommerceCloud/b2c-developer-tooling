/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Default safety policies for production and staging instances.
 *
 * The instance type comes from the tenant ID (`abcd_prd`, `abcd_stg`) and, when
 * no tenant ID is configured, from the hostname. The default applies only to
 * requests that reach that instance, so documentation lookups, Managed Runtime,
 * sandbox management, and Account Manager calls are not affected.
 *
 * @module safety/instance-defaults
 */

import type {SafetyLevel} from './safety-middleware.js';
import type {SafetyOperation} from './types.js';

/** B2C Commerce instance type, as far as it can be told from the tenant ID or hostname. */
export type SafetyInstanceType = 'development' | 'production' | 'sandbox' | 'staging';

/** Identifies the instance a safety policy is for (the resolved configuration's fields). */
export interface SafetyTarget {
  /** Tenant ID, in any accepted form (`abcd_prd`, `abcd-prd`, `f_ecom_abcd_prd`). */
  tenantId?: string;
  /** Instance hostname. */
  hostname?: string;
  /** Separate WebDAV hostname, such as a staging `cert.` hostname. */
  webdavHostname?: string;
}

/** The default policy for an instance whose own safety level is not configured. */
export interface InstanceSafetyDefault {
  /** Instance type the default was chosen for. */
  instanceType: 'production' | 'staging';
  /** Requests this level would block get {@link action} instead. */
  level: SafetyLevel;
  /** `block` on production; `confirm` (ask for approval) on staging. */
  action: 'block' | 'confirm';
  /** How the instance is named in messages: the tenant ID, or the hostname. */
  label: string;
  /** Normalized tenant ID, used to recognize SCAPI requests to this instance. */
  tenantId?: string;
  /** Lowercase hostnames of this instance (hostname and WebDAV hostname). */
  hostnames: string[];
}

/** Policy per instance type. Instance types without an entry get no default. */
export const INSTANCE_SAFETY_DEFAULTS: Readonly<
  Record<InstanceSafetyDefault['instanceType'], Pick<InstanceSafetyDefault, 'action' | 'level'>>
> = {
  production: {level: 'READ_ONLY', action: 'block'},
  staging: {level: 'READ_ONLY', action: 'confirm'},
};

const TENANT_SUFFIX_TYPES: ReadonlyArray<[RegExp, SafetyInstanceType]> = [
  [/_prd$/, 'production'],
  [/_stg$/, 'staging'],
  [/_dev$/, 'development'],
  [/_\d{3}$/, 'sandbox'],
];

/** Normalizes a tenant ID without guessing one from a hostname. */
function normalizeTenant(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^f_ecom_/, '')
    .replaceAll('-', '_');
}

/** Lowercase hostname without a scheme, port, or path. */
function normalizeHost(value: string): string {
  let host = value.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z\d+.-]*:\/\//, '');
  host = host.split('/')[0];
  return host.replace(/:\d+$/, '');
}

/** Classifies a tenant ID (`abcd_prd` → production). */
export function instanceTypeFromTenantId(tenantId: string): SafetyInstanceType | undefined {
  const tenant = normalizeTenant(tenantId);
  return TENANT_SUFFIX_TYPES.find(([pattern]) => pattern.test(tenant))?.[1];
}

/**
 * Classifies a hostname that follows a Salesforce naming convention.
 *
 * Recognizes primary instance group hosts (`production-…`, `staging-…`,
 * `development-….demandware.net`, the dotted `staging.….demandware.net`, and
 * `cert.staging.….demandware.net`), `<realm>-prd`/`-stg`/`-dev` hosts under
 * `commercecloud.salesforce.com`, and sandbox hosts. Vanity hostnames return
 * `undefined`; configure the tenant ID to classify them.
 */
export function instanceTypeFromHostname(hostname: string): SafetyInstanceType | undefined {
  const host = normalizeHost(hostname);
  if (host.endsWith('.demandware.net')) {
    const match = host.replace(/^cert\./, '').match(/^(production|staging|development)[-.]/);
    if (match) return match[1] as SafetyInstanceType;
    return undefined;
  }
  if (/^[a-z\d]{4}-\d{3}\.(?:[a-z\d-]+\.)*commercecloud\.salesforce\.com$/.test(host)) return 'sandbox';
  const realm = host.match(/^[a-z\d]{4}-(prd|stg|dev)\.(?:[a-z\d-]+\.)*commercecloud\.salesforce\.com$/);
  if (realm) return instanceTypeFromTenantId(`x_${realm[1]}`);
  return undefined;
}

/**
 * Classifies an instance. The tenant ID decides when it follows the
 * `<realm>_<type>` convention; otherwise the hostname, then the WebDAV hostname.
 */
export function classifyInstance(target: SafetyTarget): SafetyInstanceType | undefined {
  const fromTenant = target.tenantId ? instanceTypeFromTenantId(target.tenantId) : undefined;
  if (fromTenant) return fromTenant;
  for (const host of [target.hostname, target.webdavHostname]) {
    const fromHost = host ? instanceTypeFromHostname(host) : undefined;
    if (fromHost) return fromHost;
  }
  return undefined;
}

/**
 * The default safety policy for an instance, or `undefined` when its type has
 * none (sandboxes, development, unrecognized hostnames).
 */
export function getInstanceSafetyDefault(target: SafetyTarget): InstanceSafetyDefault | undefined {
  const instanceType = classifyInstance(target);
  if (instanceType !== 'production' && instanceType !== 'staging') return undefined;
  const tenantId = target.tenantId?.trim() ? normalizeTenant(target.tenantId) : undefined;
  const hostnames = [target.hostname, target.webdavHostname]
    .filter((host): host is string => Boolean(host?.trim()))
    .map(normalizeHost);
  return {
    instanceType,
    ...INSTANCE_SAFETY_DEFAULTS[instanceType],
    label: tenantId ?? hostnames[0],
    ...(tenantId ? {tenantId} : {}),
    hostnames: [...new Set(hostnames)],
  };
}

/**
 * Whether an operation reaches the instance a default is for.
 *
 * True for requests to the instance's hostnames (OCAPI, WebDAV), SCAPI requests
 * for its organization (`/<family>/<api>/vN/organizations/f_ecom_<tenant>` or an
 * unresolved `{organizationId}` template), SLAS Admin requests for its
 * tenant, and non-HTTP operations such as job runs. Requests to other services
 * (documentation, Managed Runtime, sandbox management, Account Manager) are not.
 */
export function operationTargetsInstance(
  instanceDefault: Pick<InstanceSafetyDefault, 'hostnames' | 'tenantId'>,
  operation: SafetyOperation,
): boolean {
  if (operation.type !== 'http') return true;
  if (!operation.url && !operation.path) return true;

  if (operation.url) {
    try {
      const host = new URL(operation.url).hostname.toLowerCase();
      if (instanceDefault.hostnames.includes(host)) return true;
    } catch {
      // A relative URL carries no host; fall through to the path checks.
    }
  }

  const path = operation.path ?? '';
  // SCAPI paths are /<family>/<api>/v<N>/organizations/<organization>/...; other services
  // (Managed Runtime, for example) use /organizations/ segments for their own IDs.
  const organization = path.match(/^\/[\w-]+\/[\w-]+\/v\d+\/organizations\/([^/]+)/)?.[1];
  if (organization !== undefined) {
    if (/^\{[^}]+\}$/.test(organization)) return true;
    if (instanceDefault.tenantId && normalizeTenant(decodeURIComponent(organization)) === instanceDefault.tenantId)
      return true;
  }
  const slasTenant = path.match(/^\/shopper\/auth-admin\/v\d+\/tenants\/([^/]+)/)?.[1];
  if (slasTenant !== undefined && instanceDefault.tenantId) {
    return normalizeTenant(decodeURIComponent(slasTenant)) === instanceDefault.tenantId;
  }
  return false;
}
