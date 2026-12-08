/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Storefront manage-access operations for Managed Runtime.
 *
 * Reports which surface manages a project's storefront (Runtime Admin or
 * Business Manager), whether SCAPI and direct MRT API access are enabled,
 * and which B2C Commerce instances the project's environments connect to.
 *
 * @module operations/mrt/manage-access
 */
import type {AuthStrategy} from '../../auth/types.js';
import {createMrtB2CClient} from '../../clients/mrt-b2c.js';
import {createMrtClient, DEFAULT_MRT_ORIGIN} from '../../clients/mrt.js';
import type {components} from '../../clients/mrt.js';
import {getLogger} from '../../logging/logger.js';
import {toB2COrigin} from './b2c-config.js';
import {listEnvs} from './env.js';
import {getProject} from './project.js';

type PatchedAPIProjectV2Update = components['schemas']['PatchedAPIProjectV2Update'];

/**
 * Surface where a storefront's governance is managed.
 * - `mrt`: Runtime Admin
 * - `b2c`: Business Manager
 */
export type UiManagedAt = 'mrt' | 'b2c';

/**
 * An MRT environment and the B2C Commerce instance it connects to.
 */
export interface StorefrontEnvironment {
  /** Environment (target) slug. */
  slug: string;
  /** Environment display name. */
  name: string;
  /** Connected B2C instance ID, or null when not connected (or lookup failed). */
  instanceId: string | null;
  /** B2C site IDs configured for the environment. */
  sites: string[];
}

/**
 * Manage-access state for a storefront (MRT project).
 */
export interface StorefrontManageAccess {
  /** Project slug. */
  slug: string;
  /** Surface managing the storefront. A null backend value is treated as `mrt`. */
  uiManagedAt: UiManagedAt;
  /** Whether the SCAPI MRT Admin API is enabled; null when not reported. */
  scapiEnabled: boolean | null;
  /** Whether direct (legacy) MRT API access is enabled; null when not reported. */
  mrtApiEnabled: boolean | null;
  /** Project environments with their B2C connections. */
  environments: StorefrontEnvironment[];
  /** Distinct connected B2C instance IDs, in first-seen order. */
  instanceIds: string[];
}

/**
 * Options for getting storefront manage-access state.
 */
export interface GetStorefrontManageAccessOptions {
  /**
   * Project slug.
   */
  projectSlug: string;

  /**
   * MRT API origin URL.
   * @default "https://cloud.mobify.com"
   */
  origin?: string;
}

/**
 * Gets manage-access state for a storefront, including the environments and
 * B2C instances it applies to.
 *
 * Environments with no B2C target info (404) are kept with a null `instanceId`.
 *
 * @param options - Operation options
 * @param auth - Authentication strategy (ApiKeyStrategy)
 * @returns Manage-access state
 * @throws Error if the project, its environments, or an environment's B2C
 * target info cannot be retrieved (other than 404)
 *
 * @example
 * ```typescript
 * import { ApiKeyStrategy } from '@salesforce/b2c-tooling-sdk/auth';
 * import { getStorefrontManageAccess } from '@salesforce/b2c-tooling-sdk/operations/mrt';
 *
 * const auth = new ApiKeyStrategy(process.env.MRT_API_KEY!, 'Authorization');
 *
 * const access = await getStorefrontManageAccess({ projectSlug: 'my-storefront' }, auth);
 * console.log(`Managed at: ${access.uiManagedAt}`);
 * ```
 */
export async function getStorefrontManageAccess(
  options: GetStorefrontManageAccessOptions,
  auth: AuthStrategy,
): Promise<StorefrontManageAccess> {
  const logger = getLogger();
  const {projectSlug, origin} = options;

  const project = await getProject({projectSlug, origin}, auth);
  const {environments: envs} = await listEnvs({projectSlug, origin}, auth);

  const b2cClient = createMrtB2CClient({origin: toB2COrigin(origin)}, auth);

  const environments = await Promise.all(
    envs.map(async (env): Promise<StorefrontEnvironment> => {
      const slug = env.slug ?? '';
      const name = env.name ?? slug;
      const {data, error, response} = await b2cClient.GET('/projects/{project_slug}/b2c-target-info/{target_slug}/', {
        params: {path: {project_slug: projectSlug, target_slug: slug}},
      });

      if (response.status === 404) {
        logger.debug({projectSlug, targetSlug: slug}, '[MRT] No B2C target info for environment');
        return {slug, name, instanceId: null, sites: []};
      }

      if (error) {
        throw new Error(`Failed to get B2C target info for environment ${slug}: ${JSON.stringify(error)}`);
      }

      return {slug, name, instanceId: data.instance_id ?? null, sites: data.sites ?? []};
    }),
  );

  const instanceIds = [...new Set(environments.map((e) => e.instanceId).filter((id): id is string => id !== null))];

  return {
    slug: project.slug ?? projectSlug,
    uiManagedAt: project.ui_managed_at ?? 'mrt',
    scapiEnabled: project.is_scapi_enabled ?? null,
    mrtApiEnabled: project.is_mrt_api_enabled ?? null,
    environments,
    instanceIds,
  };
}

/**
 * Manage-access fields to change. Omitted fields are left unchanged.
 */
export interface StorefrontManageAccessChanges {
  /** Surface managing the storefront. */
  uiManagedAt?: UiManagedAt;
  /** Whether the SCAPI MRT Admin API is enabled. */
  scapiEnabled?: boolean;
  /** Whether direct (legacy) MRT API access is enabled. */
  mrtApiEnabled?: boolean;
}

/**
 * Options for setting storefront manage-access state.
 */
export interface SetStorefrontManageAccessOptions extends StorefrontManageAccessChanges {
  /**
   * Project slug.
   */
  projectSlug: string;

  /**
   * MRT API origin URL.
   * @default "https://cloud.mobify.com"
   */
  origin?: string;
}

/**
 * Applies manage-access changes to a storefront in a single PATCH request.
 * Only the supplied fields are sent.
 *
 * @param options - Operation options
 * @param auth - Authentication strategy (ApiKeyStrategy)
 * @throws Error if no changes are supplied or the API rejects the update
 *
 * @example
 * ```typescript
 * import { setStorefrontManageAccess } from '@salesforce/b2c-tooling-sdk/operations/mrt';
 *
 * await setStorefrontManageAccess({ projectSlug: 'my-storefront', uiManagedAt: 'b2c', scapiEnabled: true }, auth);
 * ```
 */
export async function setStorefrontManageAccess(
  options: SetStorefrontManageAccessOptions,
  auth: AuthStrategy,
): Promise<void> {
  const logger = getLogger();
  const {projectSlug, origin, uiManagedAt, scapiEnabled, mrtApiEnabled} = options;

  const body: PatchedAPIProjectV2Update = {};
  if (uiManagedAt !== undefined) body.ui_managed_at = uiManagedAt;
  if (scapiEnabled !== undefined) body.is_scapi_enabled = scapiEnabled;
  if (mrtApiEnabled !== undefined) body.is_mrt_api_enabled = mrtApiEnabled;

  if (Object.keys(body).length === 0) {
    throw new Error('No manage-access changes to apply.');
  }

  logger.debug({projectSlug, body}, '[MRT] Updating storefront manage-access');

  const client = createMrtClient({origin: origin || DEFAULT_MRT_ORIGIN}, auth);
  const {error, response} = await client.PATCH('/api/projects/{project_slug}/', {
    params: {path: {project_slug: projectSlug}},
    body,
  });

  // Read before narrowing: the spec declares no error responses, so `response` narrows to `never` below.
  // Also check `ok`: openapi-fetch returns `error: undefined` for an error response with an empty body.
  const {ok, status, statusText} = response;
  if (error || !ok) {
    throw new MrtManageAccessError(projectSlug, status, describeMrtError(error, status, statusText), error);
  }
}

/**
 * Thrown when Managed Runtime returns an error for a manage-access update. The
 * update is transactional, so a 4xx rejection means none of the requested changes
 * were applied. For a 5xx (for example a gateway timeout) the outcome is unknown.
 */
export class MrtManageAccessError extends Error {
  /** Project slug the update was sent for. */
  readonly projectSlug: string;

  /** Server-provided reason, extracted from the error body. */
  readonly reason: string;

  /** HTTP status of the rejected request (for example 400 or 403). */
  readonly status: number;

  constructor(projectSlug: string, status: number, reason: string, body?: unknown) {
    super(`Failed to update manage-access for ${projectSlug}: ${reason}`, {cause: body});
    this.name = 'MrtManageAccessError';
    this.projectSlug = projectSlug;
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Extracts a readable message from an MRT error body. Handles `message`,
 * `detail`, and Django REST Framework validation bodies (`non_field_errors`
 * and per-field error lists). An HTML error page (for example from a gateway)
 * or an empty body is replaced by the HTTP status; anything else is returned as JSON.
 */
function describeMrtError(error: unknown, status: number, statusText: string): string {
  const statusLine = `HTTP ${status}${statusText ? ` ${statusText}` : ''}`;
  if (error === undefined || error === null || (typeof error === 'string' && !error.trim())) {
    return statusLine;
  }

  if (typeof error === 'string') {
    return /^\s*</.test(error) ? statusLine : error;
  }

  if (error && typeof error === 'object') {
    const body = error as Record<string, unknown>;
    if (typeof body.message === 'string' && body.message) return body.message;
    if (typeof body.detail === 'string' && body.detail) return body.detail;

    const messages: string[] = [];
    for (const [key, value] of Object.entries(body)) {
      const texts = (Array.isArray(value) ? value : [value]).filter(
        (v): v is string => typeof v === 'string' && v.length > 0,
      );
      if (texts.length === 0) continue;
      messages.push(key === 'non_field_errors' ? texts.join(' ') : `${key}: ${texts.join(' ')}`);
    }
    if (messages.length > 0) return messages.join('; ');
  }

  return JSON.stringify(error);
}
