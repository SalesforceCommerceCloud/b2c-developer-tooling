/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * API clients for B2C Commerce operations.
 *
 * This module provides typed client classes for interacting with B2C Commerce
 * APIs including WebDAV, OCAPI, SCAPI, and ODS.
 *
 * ## Available Clients
 *
 * - {@link WebDavClient} - File operations via WebDAV
 * - {@link OcapiClient} - Data API operations via OCAPI (openapi-fetch Client)
 * - {@link SlasClient} - SLAS Admin API for managing tenants and clients
 * - {@link OdsClient} - On-Demand Sandbox API for managing developer sandboxes
 * - {@link CipClient} - B2C Commerce Intelligence (CIP/CCAC) query client
 * - {@link CustomApisClient} - Custom APIs DX API for retrieving endpoint status
 * - {@link ScapiSchemasClient} - SCAPI Schemas API for discovering and retrieving OpenAPI schemas
 *
 * ## Usage
 *
 * **Note:** These clients are typically accessed via `B2CInstance` rather than
 * instantiated directly. The `B2CInstance` class handles authentication setup
 * and provides convenient `webdav` and `ocapi` getters.
 *
 * ```typescript
 * import { resolveConfig } from '@salesforce/b2c-tooling-sdk/config';
 *
 * const config = resolveConfig({
 *   clientId: process.env.SFCC_CLIENT_ID,
 *   clientSecret: process.env.SFCC_CLIENT_SECRET,
 * });
 * const instance = config.createB2CInstance();
 *
 * // WebDAV operations via instance.webdav
 * await instance.webdav.put('Cartridges/v1/app.zip', content);
 *
 * // OCAPI operations via instance.ocapi (openapi-fetch)
 * const { data } = await instance.ocapi.GET('/sites', {});
 * ```
 *
 * ## Direct Client Usage
 *
 * For advanced use cases, clients can be instantiated directly:
 *
 * ```typescript
 * import { WebDavClient, createOcapiClient, createSlasClient } from '@salesforce/b2c-tooling-sdk/clients';
 *
 * const webdav = new WebDavClient('sandbox.demandware.net', authStrategy);
 * const ocapi = createOcapiClient('sandbox.demandware.net', authStrategy);
 *
 * // SLAS client for managing SLAS clients and tenants
 * const slas = createSlasClient({ shortCode: 'kv7kzm78' }, oauthStrategy);
 * ```
 *
 * ## Creating New API Clients
 *
 * API clients follow a consistent pattern using
 * {@link https://openapi-ts.dev/openapi-fetch/ | openapi-fetch} for type-safe
 * HTTP requests and {@link https://openapi-ts.dev/ | openapi-typescript} for
 * generating TypeScript types from OpenAPI specifications.
 *
 * ### Step 1: Add the OpenAPI Specification
 *
 * Place the OpenAPI spec (JSON or YAML) in `specs/`:
 *
 * ```
 * packages/b2c-tooling/specs/my-api-v1.yaml
 * ```
 *
 * ### Step 2: Generate TypeScript Types
 *
 * Add a generation command to `package.json` and run it:
 *
 * ```bash
 * openapi-typescript specs/my-api-v1.yaml -o src/clients/my-api.generated.ts
 * ```
 *
 * ### Step 3: Create the Client Module
 *
 * Create a new client file following this pattern:
 *
 * ```typescript
 * // src/clients/my-api.ts
 * import type { Client } from 'openapi-fetch';
 * import { createHttpClient } from './http-transport.js';
 * import type { AuthStrategy } from '../auth/types.js';
 * import type { paths, components } from './my-api.generated.js';
 * import { createAuthMiddleware, createLoggingMiddleware } from './middleware.js';
 *
 * export type { paths, components };
 * export type MyApiClient = Client<paths>;
 *
 * export function createMyApiClient(config: MyApiConfig, auth: AuthStrategy): MyApiClient {
 *   const client = createHttpClient<paths>({
 *     baseUrl: `https://${config.host}/api/v1`,
 *   }, auth);
 *
 *   // Add middleware - auth first, logging last (so logging sees complete request)
 *   client.use(createAuthMiddleware(auth));
 *   client.use(createLoggingMiddleware('MYAPI'));
 *
 *   return client;
 * }
 * ```
 *
 * ### Conventions
 *
 * - **Factory function**: Use `createXxxClient()` pattern (not classes)
 * - **Type exports**: Re-export `paths` and `components` for consumers
 * - **Client type**: Export a type alias `XxxClient = Client<paths>`
 * - **Middleware order**: Logging first, then auth (auth runs last on request)
 * - **Log prefix**: Use short, uppercase identifier (e.g., 'OCAPI', 'SLAS', 'SCAPI')
 * - **Generated files**: Name as `xxx.generated.ts` to indicate auto-generation
 *
 * @module clients
 */
export {WebDavClient} from './webdav.js';
export type {PropfindEntry, WebDavClientOptions, WebDavRequestOptions} from './webdav.js';
export {
  normalizeWebDavPath,
  readWebDavResponse,
  readWebDavTextRange,
  WEBDAV_ROOTS,
  WebDavReadError,
} from './webdav-paths.js';
export type {WebDavReadErrorCode, WebDavRootKey, WebDavTextRange, WebDavTextRangeOptions} from './webdav-paths.js';
export {describeWebDavUserAccessFailure, getWebDavRootPermission} from './webdav-access-hint.js';

export {
  createAuthMiddleware,
  createRateLimitMiddleware,
  createLoggingMiddleware,
  createExtraParamsMiddleware,
  createUserAgentMiddleware,
  createSafetyMiddleware,
} from './middleware.js';
export type {
  ExtraParamsConfig,
  LoggingMiddlewareConfig,
  UserAgentConfig,
  RateLimitMiddlewareConfig,
} from './middleware.js';

// User-Agent provider (auto-registers on import)
export {setUserAgent, getUserAgent, resetUserAgent, userAgentProvider} from './user-agent.js';

export {
  createApiWebSocket,
  createHttpClient,
  createWebDavDispatcher,
  getApiDispatcher,
  getApiFetch,
} from './http-transport.js';
export type {ApiFetch, HttpClientOptions, HttpTransportOptions} from './http-transport.js';

export {MiddlewareRegistry, globalMiddlewareRegistry} from './middleware-registry.js';
export type {HttpClientType, HttpMiddlewareProvider, UnifiedMiddleware} from './middleware-registry.js';

export {createOcapiClient} from './ocapi.js';
export type {
  OcapiClient,
  OcapiClientOptions,
  OcapiError,
  OcapiResponse,
  paths as OcapiPaths,
  components as OcapiComponents,
} from './ocapi.js';

export {createSlasClient} from './slas-admin.js';
export {createSlasShopperClient, type SlasShopperClient, type SlasShopperClientConfig} from './slas-shopper.js';
export type {paths as SlasShopperPaths, components as SlasShopperComponents} from './slas-shopper.js';
export {
  createShopperSearchClient,
  type ShopperSearchClient,
  type ShopperSearchClientConfig,
  type ProductSearchResult,
  type ProductSearchHit,
  type ProductSearchRefinement,
  type SearchMode,
} from './shopper-search.js';
export type {paths as ShopperSearchPaths, components as ShopperSearchComponents} from './shopper-search.js';
export type {
  SlasClient,
  SlasClientConfig,
  SlasError,
  SlasResponse,
  paths as SlasPaths,
  components as SlasComponents,
} from './slas-admin.js';

export {createOdsClient} from './ods.js';
export type {
  OdsClient,
  OdsClientConfig,
  OdsError,
  OdsResponse,
  paths as OdsPaths,
  components as OdsComponents,
} from './ods.js';

export {
  createMrtClient,
  createMrtMaintenanceMiddleware,
  runWithMrtReadOnlyListener,
  DEFAULT_MRT_ORIGIN,
  MRT_READ_ONLY_HEADER,
  isMrtReadOnlyResponse,
  MrtMaintenanceError,
} from './mrt.js';
export type {
  MrtClient,
  MrtClientConfig,
  MrtError,
  MrtResponse,
  MrtReadOnlyListener,
  BuildPushResponse,
  paths as MrtPaths,
  components as MrtComponents,
} from './mrt.js';

export {
  createCustomApisClient,
  toOrganizationId,
  normalizeTenantId,
  tenantIdFromSandboxHostname,
  sandboxHostnameFromTenantId,
  isDefaultDomainHostname,
  sandboxHostnameFromDefaultDomain,
  buildTenantScope,
  ORGANIZATION_ID_PREFIX,
  SCAPI_TENANT_SCOPE_PREFIX,
  CUSTOM_APIS_DEFAULT_SCOPES,
} from './custom-apis.js';
export type {
  CustomApisClient,
  CustomApisClientConfig,
  CustomApisError,
  CustomApisResponse,
  paths as CustomApisPaths,
  components as CustomApisComponents,
} from './custom-apis.js';

export {createScapiSchemasClient, SCAPI_SCHEMAS_DEFAULT_SCOPES} from './scapi-schemas.js';
export type {
  ScapiSchemasClient,
  ScapiSchemasClientConfig,
  ScapiSchemasError,
  ScapiSchemasResponse,
  SchemaListItem,
  SchemaListResult,
  OpenApiSchema,
  paths as ScapiSchemasPaths,
  components as ScapiSchemasComponents,
} from './scapi-schemas.js';

export {
  createAccountManagerClient,
  createAccountManagerUsersClient,
  getUser,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  purgeUser,
  resetUser,
  findUserByLogin,
  fetchRoleMapping,
  resolveToInternalRole,
  resolveFromInternalRole,
  createAccountManagerRolesClient,
  getRole,
  listRoles,
  createAccountManagerApiClientsClient,
  createAccountManagerOrgsClient,
  isValidRoleTenantFilter,
  ROLE_TENANT_FILTER_PATTERN,
  NotPermittedError,
} from './am-api.js';
export {
  AM_STANDARD_DEFAULT_SCOPES,
  API_CLIENT_PASSWORD_MIN_LENGTH,
  API_CLIENT_PASSWORD_MAX_LENGTH,
  generateApiClientPassword,
  normalizeTenantIdForFilter,
  buildCommerceApiRoleTenantFilter,
  buildCommerceApiClientRequest,
  provisionCommerceApiClient,
} from './am-provisioning.js';
export type {CommerceApiClientOptions, ProvisionedCommerceApiClient} from './am-provisioning.js';
export type {
  AccountManagerClient,
  AccountManagerClientConfig,
  AccountManagerUsersClient,
  AccountManagerUser,
  AccountManagerResponse,
  AccountManagerError,
  UserExpandOption,
  UserCreate,
  UserUpdate,
  UserCollection,
  UserState,
  ListUsersOptions,
  AccountManagerRolesClient,
  AccountManagerRole,
  AccountManagerRolesResponse,
  AccountManagerRolesError,
  RoleCollection,
  ListRolesOptions,
  RoleMapping,
  OrgMapping,
  AccountManagerApiClientsClient,
  AccountManagerApiClient,
  APIClientCreate,
  APIClientUpdate,
  APIClientCollection,
  ApiClientExpandOption,
  ListApiClientsOptions,
  AccountManagerOrgsClient,
  AccountManagerOrganization,
  OrganizationCollection,
  ListOrgsOptions,
} from './am-api.js';

export {createCdnZonesClient, listAllZones, CDN_ZONES_READ_SCOPES, CDN_ZONES_RW_SCOPES} from './cdn-zones.js';
export type {
  ListAllZonesResult,
  CdnZonesClient,
  CdnZonesClientConfig,
  CdnZonesClientOptions,
  CdnZonesError,
  CdnZonesResponse,
  Zone,
  ZonesEnvelope,
  Certificate,
  SecuritySetting,
  SpeedSetting,
  paths as CdnZonesPaths,
  components as CdnZonesComponents,
} from './cdn-zones.js';

export {createMrtB2CClient, DEFAULT_MRT_B2C_ORIGIN} from './mrt-b2c.js';
export type {
  MrtB2CClient,
  MrtB2CClientConfig,
  MrtB2CError,
  MrtB2CResponse,
  B2COrgInfo,
  B2CTargetInfo,
  PatchedB2CTargetInfo,
  paths as MrtB2CPaths,
  components as MrtB2CComponents,
} from './mrt-b2c.js';

export {createCipClient, CipClient, DEFAULT_CIP_HOST, DEFAULT_CIP_STAGING_HOST} from './cip.js';
export type {
  CipClientConfig,
  CipColumn,
  CipExecuteResponse,
  CipFetchResponse,
  CipFrame,
  CipQueryOptions,
  CipQueryResult,
} from './cip.js';

export {createPreferencesClient, PREFERENCES_READ_SCOPES, PREFERENCES_RW_SCOPES} from './preferences.js';
export type {
  PreferencesClient,
  PreferencesClientConfig,
  PreferencesClientOptions,
  PreferencesError,
  PreferencesResponse,
  PreferenceInstanceType,
  CustomPreference,
  CustomPreferenceList,
  OrganizationPreferences,
  SitePreferences,
  PreferenceValue,
  PreferenceValueSearchResult,
  SearchRequest as PreferencesSearchRequest,
  paths as PreferencesPaths,
  components as PreferencesComponents,
} from './preferences.js';

export {createMetricsClient, METRICS_DEFAULT_SCOPES} from './metrics.js';
export type {
  MetricsClient,
  MetricsClientConfig,
  MetricsResponse,
  MetricsDataResponse,
  Metric,
  MetricDataSeries,
  MetricDataPoint,
  MetricsError,
  paths as MetricsPaths,
  components as MetricsComponents,
} from './metrics.js';

export {createLogsClient, LOGS_DEFAULT_SCOPES} from './logs.js';
export type {
  LogsClient,
  LogsClientConfig,
  LogsApiEntry,
  LogsApiEntryResult,
  LogsApiSearchRequest,
  LogsApiTypedFilter,
  LogsApiSeverity,
  LogsApiError,
  paths as LogsPaths,
  components as LogsComponents,
} from './logs.js';

export {createGranularReplicationsClient} from './granular-replications.js';
export type {
  GranularReplicationsClient,
  GranularReplicationsClientConfig,
  GranularReplicationsError,
  GranularReplicationsResponse,
  ProductItem,
  PriceTableItem,
  ContentAssetItemPrivate,
  ContentAssetItemShared,
  PublishProcessResponse,
  PublishProcessListResponse,
  PublishIdResponse,
  paths as GranularReplicationsPaths,
  components as GranularReplicationsComponents,
} from './granular-replications.js';

// SCAPI Jobs
export {createScapiJobsClient, SCAPI_JOBS_CASCADE} from './scapi-jobs.js';
export type {
  ScapiJobsClient,
  ScapiJobsClientConfig,
  ScapiJobsError,
  ScapiJobsResponse,
  paths as ScapiJobsPaths,
  components as ScapiJobsComponents,
} from './scapi-jobs.js';

// SCAPI Merchant Roles
export {
  createScapiMerchantRolesClient,
  SCAPI_MERCHANT_ROLES_READ_SCOPES,
  SCAPI_MERCHANT_ROLES_RW_SCOPES,
} from './scapi-merchant-roles.js';
export type {
  ScapiMerchantRolesClient,
  ScapiMerchantRolesClientConfig,
  ScapiMerchantRolesError,
  ScapiMerchantRolesResponse,
  paths as ScapiMerchantRolesPaths,
  components as ScapiMerchantRolesComponents,
} from './scapi-merchant-roles.js';

// SCAPI Merchant Users
export {
  createScapiMerchantUsersClient,
  SCAPI_MERCHANT_USERS_READ_SCOPES,
  SCAPI_MERCHANT_USERS_RW_SCOPES,
} from './scapi-merchant-users.js';
export type {
  ScapiMerchantUsersClient,
  ScapiMerchantUsersClientConfig,
  ScapiMerchantUsersError,
  ScapiMerchantUsersResponse,
  paths as ScapiMerchantUsersPaths,
  components as ScapiMerchantUsersComponents,
} from './scapi-merchant-users.js';

// SCAPI Scripts (code versions)
export {createScapiScriptsClient, SCAPI_SCRIPTS_READ_SCOPES, SCAPI_SCRIPTS_RW_SCOPES} from './scapi-scripts.js';
export type {
  ScapiScriptsClient,
  ScapiScriptsClientConfig,
  ScapiScriptsError,
  ScapiScriptsResponse,
  paths as ScapiScriptsPaths,
  components as ScapiScriptsComponents,
} from './scapi-scripts.js';

// SCAPI Sites
export {createScapiSitesClient, SCAPI_SITES_CASCADE} from './scapi-sites.js';
export type {
  ScapiSitesClient,
  ScapiSitesClientConfig,
  ScapiSitesError,
  Site as ScapiSite,
  Sites as ScapiSites,
  SiteSearchResult as ScapiSiteSearchResult,
  paths as ScapiSitesPaths,
  components as ScapiSitesComponents,
} from './scapi-sites.js';

// SCAPI Catalogs
export {createScapiCatalogsClient, SCAPI_CATALOGS_CASCADE} from './scapi-catalogs.js';
export type {
  ScapiCatalogsClient,
  ScapiCatalogsClientConfig,
  Catalog as ScapiCatalog,
  Catalogs as ScapiCatalogs,
  paths as ScapiCatalogsPaths,
  components as ScapiCatalogsComponents,
} from './scapi-catalogs.js';

// Object Definitions (dx/object-definitions/v1)
export {
  createObjectDefinitionsClient,
  OBJECT_DEFINITIONS_CASCADE,
  OBJECT_DEFINITIONS_READ_SCOPE,
  OBJECT_DEFINITIONS_RW_SCOPE,
} from './object-definitions.js';
export type {
  ObjectDefinitionsClient,
  ObjectDefinitionsClientConfig,
  ObjectTypeDefinition,
  ObjectAttributeDefinition,
  ObjectAttributeGroup,
  ObjectAttributeValueDefinition,
  ObjectAttributeValueType,
  ObjectDefinitionsSearchRequest,
  ObjectDefinitionsQuery,
  paths as ObjectDefinitionsPaths,
  components as ObjectDefinitionsComponents,
} from './object-definitions.js';

// SCAPI Storefront family (storefront/*/v1) — the modern MRT backend. One
// client per API; Deployments now, Environments + Storefronts to follow.
export {createStorefrontDeploymentsClient, STOREFRONT_DEPLOYMENTS_CASCADE} from './storefront-deployments.js';
export type {
  StorefrontDeploymentsClient,
  StorefrontDeploymentsClientConfig,
  StorefrontDeploymentsError,
  StorefrontDeploymentsResponse,
  Bundle as StorefrontBundle,
  BundleResult as StorefrontBundleResult,
  BundleUploadResponse as StorefrontBundleUploadResponse,
  Deployment as StorefrontDeployment,
  DeploymentResult as StorefrontDeploymentResult,
  DeploymentCreateRequest as StorefrontDeploymentCreateRequest,
  DeploymentStatus as StorefrontDeploymentStatus,
  paths as StorefrontDeploymentsPaths,
  components as StorefrontDeploymentsComponents,
} from './storefront-deployments.js';

export {createStorefrontEnvironmentsClient, STOREFRONT_ENVIRONMENTS_CASCADE} from './storefront-environments.js';
export type {
  StorefrontEnvironmentsClient,
  StorefrontEnvironmentsClientConfig,
  StorefrontEnvironmentsError,
  StorefrontEnvironmentsResponse,
  EnvironmentVariables as StorefrontEnvironmentVariables,
  EnvironmentVariableEntry as StorefrontEnvironmentVariableEntry,
  EnvironmentVariablesUpdateRequest as StorefrontEnvironmentVariablesUpdateRequest,
  EnvironmentVariableUpdateEntry as StorefrontEnvironmentVariableUpdateEntry,
  PublishingStatus as StorefrontEnvironmentVariablePublishingStatus,
  paths as StorefrontEnvironmentsPaths,
  components as StorefrontEnvironmentsComponents,
} from './storefront-environments.js';

export {createStorefrontStorefrontsClient, STOREFRONT_STOREFRONTS_CASCADE} from './storefront-storefronts.js';
export type {
  StorefrontStorefrontsClient,
  StorefrontStorefrontsClientConfig,
  StorefrontStorefrontsError,
  StorefrontStorefrontsResponse,
  Storefront,
  StorefrontResult,
  StorefrontCreateRequest,
  StorefrontUpdateRequest,
  StorefrontType,
  StorefrontCreateType,
  StorefrontSetupStatus,
  SsrRegion as StorefrontSsrRegion,
  paths as StorefrontStorefrontsPaths,
  components as StorefrontStorefrontsComponents,
} from './storefront-storefronts.js';

// SCAPI dual-backend utilities (shared across SCAPI/OCAPI domains)
export {
  createScapiRequestError,
  assertOcapiCompatibilityAllowed,
  assertScapiAdminAuthSupported,
  isFallbackTrigger,
  isInvalidScopeError,
  resolvePreferredBackend,
  resolveScapiOrOcapi,
  SAFE_SCAPI_FALLBACK_STATUSES,
  SCAPI_CAPABILITY_BASELINE_RELEASE,
  ScapiCapabilityUnsupportedError,
  ScapiRequestError,
  ScapiUserAuthUnsupportedError,
  scapiUnavailableMessage,
  scapiCapabilityUnsupportedMessage,
  withScopes,
} from './scapi-backend-utils.js';
export type {
  ApiBackendPreference,
  BackendBase,
  ResolveBackendOptions,
  ResolvePreferredBackendOptions,
} from './scapi-backend-utils.js';
export {createFallbackBackend} from './scapi-fallback-backend.js';
export {createDualBackend} from './dual-backend-factory.js';
export type {DualBackendConfig, DualBackendCtors, ScapiBackendCtorConfig} from './dual-backend-factory.js';
export {buildScapiClient} from './scapi-client-factory.js';
export {getScapiOrigin, getScapiBaseUrl, setScapiBaseUrl, SCAPI_BASE_URL_ENV_VAR} from './scapi-origin.js';
export type {BuildScapiClientOptions, ScapiClientConfig} from './scapi-client-factory.js';
export {ScopeTierManager} from './scapi-scope-tier.js';
export type {ScopeTier, ScopeTierManagerOptions} from './scapi-scope-tier.js';

export {
  getApiErrorMessage,
  isOcapiDeprecatedFault,
  throwOcapiError,
  OcapiDeprecatedError,
  OCAPI_DEPRECATED_MESSAGE,
  ocapiDeprecatedMessage,
  redactAccessTokens,
} from './error-utils.js';

export {createTlsDispatcher} from './tls-dispatcher.js';
export type {TlsOptions} from './tls-dispatcher.js';
