/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
export {createLogger, configureLogger, getLogger, resetLogger, createSilentLogger} from './logging/index.js';
export type {Logger, LoggerOptions, LogLevel, LogContext} from './logging/index.js';

// i18n
export {t, setLanguage, getLanguage, getI18nInstance, registerTranslations, B2C_NAMESPACE} from './i18n/index.js';
export type {TOptions} from './i18n/index.js';

// Config
export {loadDwJson, findDwJson, resolveConfig, ConfigResolver, createConfigResolver} from './config/index.js';
export type {
  DwJsonConfig,
  DwJsonMultiConfig,
  LoadDwJsonOptions,
  NormalizedConfig,
  ResolvedB2CConfig,
  ConfigWarning,
  ConfigWarningCode,
  ConfigSourceInfo,
  ConfigSource,
  ResolveConfigOptions,
  CreateOAuthOptions,
  CreateB2CInstanceOptions,
} from './config/index.js';

// Auth Layer - Strategies and Resolution
export {
  BasicAuthStrategy,
  OAuthStrategy,
  ImplicitOAuthStrategy,
  PkceOAuthStrategy,
  JwtOAuthStrategy,
  ApiKeyStrategy,
  decodeJWT,
  resolveAuthStrategy,
  checkAvailableAuthMethods,
  ALL_AUTH_METHODS,
} from './auth/index.js';
export type {
  AuthStrategy,
  AccessTokenResponse,
  DecodedJWT,
  OAuthConfig,
  ImplicitOAuthConfig,
  PkceOAuthConfig,
  JwtOAuthConfig,
  AuthConfig,
  BasicAuthConfig,
  OAuthAuthConfig,
  ApiKeyAuthConfig,
  AuthMethod,
  AuthCredentials,
  ResolveAuthStrategyOptions,
  AvailableAuthMethods,
} from './auth/index.js';

// Context Layer - Instance
export {B2CInstance} from './instance/index.js';
export type {B2CInstanceOptions, InstanceConfig, ScapiClientConfig} from './instance/index.js';

// Clients
export {
  WebDavClient,
  createOcapiClient,
  createAuthMiddleware,
  createExtraParamsMiddleware,
  createSlasClient,
  createOdsClient,
  createCustomApisClient,
  createAccountManagerUsersClient,
  createAccountManagerRolesClient,
  createAccountManagerApiClientsClient,
  createAccountManagerOrgsClient,
  createCdnZonesClient,
  createPreferencesClient,
  createGranularReplicationsClient,
  createCipClient,
  createMetricsClient,
  METRICS_DEFAULT_SCOPES,
  toOrganizationId,
  normalizeTenantId,
  tenantIdFromSandboxHostname,
  sandboxHostnameFromTenantId,
  isDefaultDomainHostname,
  sandboxHostnameFromDefaultDomain,
  buildTenantScope,
  getApiErrorMessage,
  isOcapiDeprecatedFault,
  throwOcapiError,
  OcapiDeprecatedError,
  OCAPI_DEPRECATED_MESSAGE,
  ocapiDeprecatedMessage,
  isValidRoleTenantFilter,
  fetchRoleMapping,
  resolveToInternalRole,
  resolveFromInternalRole,
  ORGANIZATION_ID_PREFIX,
  ROLE_TENANT_FILTER_PATTERN,
  SCAPI_TENANT_SCOPE_PREFIX,
  CUSTOM_APIS_DEFAULT_SCOPES,
  CDN_ZONES_READ_SCOPES,
  CDN_ZONES_RW_SCOPES,
  PREFERENCES_READ_SCOPES,
  PREFERENCES_RW_SCOPES,
  DEFAULT_CIP_HOST,
  DEFAULT_CIP_STAGING_HOST,
} from './clients/index.js';
export type {
  PropfindEntry,
  ExtraParamsConfig,
  OcapiClient,
  OcapiError,
  OcapiResponse,
  OcapiPaths,
  OcapiComponents,
  SlasClient,
  SlasClientConfig,
  SlasError,
  SlasResponse,
  SlasPaths,
  SlasComponents,
  OdsClient,
  OdsClientConfig,
  OdsError,
  OdsResponse,
  OdsPaths,
  OdsComponents,
  CustomApisClient,
  CustomApisClientConfig,
  CustomApisError,
  CustomApisResponse,
  CustomApisPaths,
  CustomApisComponents,
  AccountManagerUsersClient,
  AccountManagerClientConfig,
  AccountManagerUser,
  AccountManagerResponse,
  AccountManagerError,
  UserCreate,
  UserUpdate,
  UserCollection,
  UserState,
  UserExpandOption,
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
  CdnZonesClient,
  CdnZonesClientConfig,
  CdnZonesClientOptions,
  CdnZonesError,
  CdnZonesResponse,
  Zone,
  ZonesEnvelope,
  CdnZonesPaths,
  CdnZonesComponents,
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
  PreferencesSearchRequest,
  PreferencesPaths,
  PreferencesComponents,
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
  GranularReplicationsPaths,
  GranularReplicationsComponents,
  CipClient,
  CipClientConfig,
  CipColumn,
  CipExecuteResponse,
  CipFetchResponse,
  CipFrame,
  CipQueryOptions,
  CipQueryResult,
  MetricsClient,
  MetricsClientConfig,
  MetricsResponse,
  MetricsDataResponse,
  Metric,
  MetricDataSeries,
  MetricDataPoint,
  MetricsError,
} from './clients/index.js';

// Operations - Code
export {
  findCartridges,
  listCodeVersions,
  getActiveCodeVersion,
  activateCodeVersion,
  reloadCodeVersion,
  deleteCodeVersion,
  createCodeVersion,
  findAndDeployCartridges,
  uploadCartridges,
  deleteCartridges,
  watchCartridges,
} from './operations/code/index.js';
export type {
  CartridgeMapping,
  FindCartridgesOptions,
  CodeVersion,
  CodeVersionActivationResult,
  CodeVersionResult,
  DeployOptions,
  DeployResult,
  WatchOptions,
  WatchResult,
} from './operations/code/index.js';

// Scripts (code versions) backend abstraction
export {createScriptsBackend, OcapiScriptsBackend, ScapiScriptsBackend} from './operations/code/index.js';
export type {
  ScriptsBackend,
  ScriptsBackendConfig,
  CodeVersionInfo,
  ScapiScriptsBackendConfig,
} from './operations/code/index.js';

// Users (BM) backend abstraction
export {createUsersBackend, OcapiUsersBackend, ScapiUsersBackend} from './operations/bm-users/index.js';
export type {
  UsersBackend,
  UsersBackendConfig,
  UserInfo,
  ListUsersResult,
  ListUsersOptions,
  SearchUsersOptions,
  CreateUserInput,
  UpdateUserChanges,
  ScapiUsersBackendConfig,
} from './operations/bm-users/index.js';

// Roles (BM) backend abstraction
export {createRolesBackend, OcapiRolesBackend, ScapiRolesBackend} from './operations/bm-roles/index.js';
export type {
  RolesBackend,
  RolesBackendConfig,
  RoleInfo,
  RolePermissionsInfo,
  ListRolesResult,
  ListRolesOptions as ListBmRolesScopedOptions,
  CreateRoleInput,
  ScapiRolesBackendConfig,
} from './operations/bm-roles/index.js';

// Catalog backend abstraction
export {createCatalogsBackend, OcapiCatalogsBackend, ScapiCatalogsBackend} from './operations/catalogs/index.js';
export type {
  CatalogsBackend,
  CatalogsBackendConfig,
  CatalogInfo,
  ListCatalogsOptions,
  ScapiCatalogsBackendConfig,
} from './operations/catalogs/index.js';

// Explicit transitional fallback surfaces
export {createJobsCompatibilityBackend, JobsCompatibilityBackend} from './compat/index.js';

// Operations - Jobs
export {
  executeJob,
  getJobExecution,
  waitForJob,
  searchJobExecutions,
  findRunningJobExecution,
  getJobLog,
  getJobErrorMessage,
  JobExecutionError,
  siteArchiveImport,
  siteArchiveExport,
  siteArchiveExportToPath,
  // Canonical surface (SCAPI free functions + canonical helpers)
  scapiExecuteJob,
  scapiGetJobExecution,
  scapiSearchJobExecutions,
  scapiDeleteJobExecution,
  scapiGetJobLog,
  waitForJobExecution,
  CanonicalJobExecutionError,
} from './operations/jobs/index.js';
export type {
  JobExecution,
  JobStepExecution,
  JobExecutionStatus,
  JobExecutionParameter,
  ExecuteJobOptions,
  WaitForJobOptions,
  WaitForJobPollInfo,
  SearchJobExecutionsOptions,
  JobExecutionSearchResult,
  // Canonical types
  JobExecutionInfo,
  JobStepExecutionResult,
  JobExecutionSearchResults,
  ExecuteJobScapiOptions,
  SearchJobExecutionsScapiOptions,
  SiteArchiveImportOptions,
  SiteArchiveImportResult,
  SiteArchiveExportOptions,
  SiteArchiveExportResult,
  ExportDataUnitsConfiguration,
  ExportSitesConfiguration,
  ExportGlobalDataConfiguration,
} from './operations/jobs/index.js';

// Docs - Documentation search
export {
  searchDocs,
  readDoc,
  readDocByQuery,
  listDocs,
  loadSearchIndex,
  listSchemas,
  readSchema,
  readSchemaByQuery,
  searchSchemas,
  downloadDocs,
} from './docs/index.js';
export type {
  DocEntry,
  SearchIndex,
  SearchResult,
  SchemaEntry,
  SchemaIndex,
  SchemaSearchResult,
  DownloadDocsOptions,
  DownloadDocsResult,
} from './docs/index.js';

// Operations - ODS
export {
  isUuid,
  isFriendlySandboxId,
  parseFriendlySandboxId,
  resolveSandboxId,
  SandboxNotFoundError,
  waitForSandbox,
  SandboxPollingTimeoutError,
  SandboxPollingError,
  SandboxTerminalStateError,
  waitForClone,
  ClonePollingTimeoutError,
  ClonePollingError,
  CloneFailedError,
  buildSandboxSettings,
  DEFAULT_OCAPI_RESOURCES,
  DEFAULT_WEBDAV_PERMISSIONS,
  waitForClones,
  CloneBatchPollingTimeoutError,
  CloneBatchPollingError,
  CloneBatchFailedError,
} from './operations/ods/index.js';

export type {SandboxState, WaitForSandboxOptions, WaitForSandboxPollInfo} from './operations/ods/index.js';
export type {CloneState, WaitForCloneOptions, WaitForClonePollInfo} from './operations/ods/index.js';
export type {BuildSandboxSettingsOptions} from './operations/ods/index.js';
export type {CloneBatchMemberStatus, WaitForClonesOptions, WaitForClonesPollInfo} from './operations/ods/index.js';

// Operations - CIP
export {
  booleanLiteral,
  buildCipReportSql,
  dateLiteral,
  describeCipTable,
  escapeSqlString,
  executeCipReport,
  getCipReportByName,
  integerLiteral,
  isReservedIdentifier,
  listCipReports,
  listCipTables,
  quoteIdentifierIfReserved,
  stringInList,
  stringLiteral,
} from './operations/cip/index.js';
export type {
  CipColumnMetadata,
  CipDescribeTableOptions,
  CipDescribeTableResult,
  CipListTablesOptions,
  CipListTablesResult,
  CipReportDefinition,
  CipReportExecutionOptions,
  CipReportParamType,
  CipReportParamDefinition,
  CipReportQueryExecutor,
  CipReportQueryResult,
  CipReportSqlResult,
  CipTableMetadata,
} from './operations/cip/index.js';

// Operations - Metrics (Observability)
export {
  getOverallMetrics,
  getSalesMetrics,
  getEcdnMetrics,
  getThirdPartyMetrics,
  getScapiMetrics,
  getScapiHooksMetrics,
  getMrtMetrics,
  getControllerMetrics,
  getOcapiMetrics,
  getMetricsByCategory,
  getMetricsRange,
  mergeMetricsResponses,
  MetricsRequestError,
  parseMetricsBound,
  resolveMetricsWindow,
  parseSeriesTags,
  enrichMetricsTags,
  summarizeSeriesData,
  METRIC_CATEGORIES,
  METRICS_RETENTION_MS,
  METRICS_RETENTION_SAFETY_MARGIN_MS,
  METRICS_DEFAULT_WINDOW_MS,
} from './operations/metrics/index.js';
export type {
  MetricCategory,
  MetricsTimeWindow,
  MetricsBoundInput,
  MetricsWindowInput,
  ResolvedMetricsWindow,
  MetricSeriesSummary,
  MetricSeriesTags,
  MetricsTagContext,
  MetricsTaggedResponse,
  ThirdPartyMetricsOptions,
  ScapiMetricsOptions,
  OcapiMetricsOptions,
  MetricsQueryOptions,
  MetricsRangeOptions,
  MetricsUnavailableReason,
} from './operations/metrics/index.js';

// Operations - Users
export {
  getUser,
  getUserByLogin,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  purgeUser,
  resetUser,
  grantRole,
  revokeRole,
} from './operations/users/index.js';

// Operations - CAP (Commerce App Packages)
export {
  validateCap,
  commerceAppInstall,
  commerceAppUninstall,
  commerceAppPackage,
  discoverLocalApps,
  listInstalledApps,
  parseCommerceFeatureStatesXml,
  readManifest,
  pullCommerceApps,
} from './operations/cap/index.js';
export type {
  CapValidationResult,
  CommerceAppManifest,
  CommerceAppInstallOptions,
  CommerceAppInstallResult,
  CommerceAppUninstallOptions,
  CommerceAppUninstallResult,
  CommerceAppPackageOptions,
  CommerceAppPackageResult,
  CommerceFeatureState,
  LocalCommerceApp,
  ListInstalledAppsOptions,
  ListInstalledAppsResult,
  PullCommerceAppsOptions,
  PullCommerceAppsResult,
  PulledApp,
  PullSource,
} from './operations/cap/index.js';

// Operations - Roles
export {getRole, listRoles} from './operations/roles/index.js';

// Operations - Organizations
export {getOrg, getOrgByName, listOrgs} from './operations/orgs/index.js';

// Safety - Protection against destructive operations
export {
  getSafetyLevel,
  describeSafetyLevel,
  checkSafetyViolation,
  checkLevelViolation,
  SafetyBlockedError,
  SafetyConfirmationRequired,
  SafetyGuard,
  extractJobIdFromPath,
  maxSafetyLevel,
  isValidSafetyLevel,
  parseSafetyLevelString,
  resolveEffectiveSafetyConfig,
  loadGlobalSafetyConfig,
  isValidSafetyAction,
  VALID_SAFETY_ACTIONS,
  withSafetyConfirmation,
  rememberApprovals,
  hasSafetyRestrictions,
  INSTANCE_SAFETY_DEFAULTS,
  classifyInstance,
  getInstanceSafetyDefault,
} from './safety/index.js';
export type {SafetyLevel, SafetyConfig, SafetyConfigFragment, ResolveSafetyOptions} from './safety/index.js';
export type {InstanceSafetyDefault, SafetyInstanceType, SafetyTarget} from './safety/index.js';
export type {SafetyAction, SafetyRule, SafetyOperation, SafetyEvaluation, ConfirmHandler} from './safety/index.js';

// Defaults
export {
  DEFAULT_ACCOUNT_MANAGER_HOST,
  DEFAULT_ODS_HOST,
  DEFAULT_PUBLIC_CLIENT_ID,
  LEGACY_IMPLICIT_PUBLIC_CLIENT_ID,
  ACCOUNT_MANAGER_HOSTS,
  getAccountManagerHostInfo,
  getDefaultPublicClientId,
  getLegacyImplicitPublicClientId,
} from './defaults.js';
export type {AccountManagerHostInfo} from './defaults.js';

// Version info
export {SDK_NAME, SDK_VERSION, SDK_USER_AGENT} from './version.js';
