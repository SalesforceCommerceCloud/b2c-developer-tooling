/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Managed Runtime (MRT) operations.
 *
 * This module provides functions for managing bundles and deployments
 * on Salesforce Managed Runtime.
 *
 * ## Bundle Operations
 *
 * - {@link createBundle} - Create a bundle from a build directory
 * - {@link pushBundle} - Push a bundle to MRT (creates and uploads)
 * - {@link uploadBundle} - Upload a pre-created bundle
 * - {@link listBundles} - List bundles for a project
 *
 * ## Usage
 *
 * ```typescript
 * import { pushBundle } from '@salesforce/b2c-tooling-sdk/operations/mrt';
 * import { ApiKeyStrategy } from '@salesforce/b2c-tooling-sdk/auth';
 *
 * const auth = new ApiKeyStrategy(process.env.MRT_API_KEY!, 'Authorization');
 *
 * // Push and deploy a bundle
 * const result = await pushBundle({
 *   projectSlug: 'my-storefront',
 *   ssrOnly: ['ssr.js'],
 *   ssrShared: ['**\/*.js', 'static/**\/*'],
 *   buildDirectory: './build',
 *   message: 'Release v1.0.0',
 *   target: 'staging'
 * }, auth);
 *
 * console.log(`Bundle ${result.bundleId} deployed to ${result.target}`);
 * ```
 *
 * ## Authentication
 *
 * MRT operations use API key authentication. Get your API key from the
 * [Runtime Admin](https://runtime.commercecloud.com/) dashboard.
 *
 * @module operations/mrt
 */

// Bundle creation
export {
  createBundle,
  createBundleV2,
  createGlobFilter,
  getDefaultMessage,
  DEFAULT_SSR_PARAMETERS,
  DEFAULT_V2_ROOT_DIR,
  DEFAULT_V2_CONFIG_PATH,
  DEFAULT_V2_MATCH_MODE,
} from './bundle.js';
export type {
  CreateBundleOptions,
  Bundle,
  MrtServerConfig,
  CreateBundleV2Options,
  BundleV2,
  BundleV2Config,
  BundleV2Metadata,
  BundleV2MatchMode,
} from './bundle.js';

// Push and bundle operations
export {
  pushBundle,
  uploadBundle,
  pushBundleV2,
  uploadBundleV2,
  listBundles,
  downloadBundle,
  deleteBundle,
  bulkDeleteBundles,
  listBundlesScapi,
  uploadBundleScapi,
  listMrtBundles,
  pushMrtBundle,
  normalizeLegacyBundle,
  normalizeScapiBundle,
} from './push.js';
export type {
  PushOptions,
  PushResult,
  PushV2Options,
  PushV2Result,
  ListBundlesOptions,
  ListBundlesResult,
  DownloadBundleOptions,
  DownloadBundleResult,
  DeleteBundleOptions,
  BulkDeleteBundlesOptions,
  BulkDeleteBundlesResult,
  BulkDeleteRejectedBundle,
  MrtBundle,
  MrtBundleView,
  MrtBundlesView,
  ListMrtBundlesBackendOptions,
  UploadBundleScapiResult,
  PushMrtBundleBackendOptions,
  MrtPushResultView,
} from './push.js';

// Environment variable operations
export {
  listEnvVars,
  setEnvVar,
  setEnvVars,
  deleteEnvVar,
  getEnvironmentVariablesScapi,
  updateEnvironmentVariablesScapi,
  listEnvVarsWithBackend,
  setEnvVarWithBackend,
  setEnvVarsWithBackend,
  deleteEnvVarWithBackend,
  normalizeLegacyEnvVar,
  normalizeEnvVarScapi,
} from './env-var.js';
export type {
  EnvVarOptions,
  SetEnvVarOptions,
  SetEnvVarsOptions,
  DeleteEnvVarOptions,
  ListEnvVarsResult,
  EnvironmentVariable,
  MrtEnvVarView,
  MrtEnvVarsView,
  MrtEnvVarWriteResult,
  EnvVarBackendOptions,
  SetEnvVarBackendOptions,
  SetEnvVarsBackendOptions,
  DeleteEnvVarBackendOptions,
} from './env-var.js';

// Environment (target) operations
export {
  cloneEnv,
  createEnv,
  deleteEnv,
  getEnv,
  waitForEnv,
  listEnvs,
  updateEnv,
  getEnvironmentsScapi,
  createEnvironmentScapi,
  cloneEnvironmentScapi,
  getEnvironmentByIdScapi,
  waitForEnvironmentScapi,
  updateEnvironmentScapi,
  deleteEnvironmentScapi,
  setPrimaryEnvironmentScapi,
  createCacheInvalidationScapi,
  listEnvironmentsWithBackend,
  createEnvironmentWithBackend,
  cloneEnvironmentWithBackend,
  getEnvironmentWithBackend,
  updateEnvironmentWithBackend,
  deleteEnvironmentWithBackend,
  setPrimaryEnvironmentWithBackend,
  invalidateCacheWithBackend,
  normalizeLegacyEnv,
  normalizeEnvironmentScapi,
} from './env.js';
export type {
  CloneEnvOptions,
  CreateEnvOptions,
  DeleteEnvOptions,
  GetEnvOptions,
  WaitForEnvOptions,
  WaitForEnvPollInfo,
  ListEnvsOptions,
  ListEnvsResult,
  UpdateEnvOptions,
  MrtEnvironment,
  MrtEnvironmentState,
  MrtEnvironmentUpdate,
  PatchedMrtEnvironment,
  MrtEnvironmentView,
  MrtEnvironmentsView,
  MrtEnvironmentResult,
  MrtEnvironmentWriteResult,
  MrtCacheInvalidationResult,
  CloneEnvironmentFlagsScapi,
  EnvironmentScapiPollInfo,
  WaitForEnvironmentScapiOptions,
  EnvBackendOptions,
  ListEnvironmentsBackendOptions,
  CreateEnvironmentBackendOptions,
  CloneEnvironmentBackendOptions,
  GetEnvironmentBackendOptions,
  UpdateEnvironmentBackendOptions,
  DeleteEnvironmentBackendOptions,
  SetPrimaryEnvironmentBackendOptions,
  InvalidateCacheBackendOptions,
} from './env.js';

// Deployment operations
export {
  listDeployments,
  createDeployment,
  listDeploymentsScapi,
  createDeploymentScapi,
  getDeploymentScapi,
  waitForDeploymentScapi,
  listMrtDeployments,
  deployMrtBundle,
  normalizeLegacyDeployment,
  normalizeDeploymentScapi,
} from './deployment.js';
export type {
  ListDeploymentsOptions,
  ListDeploymentsResult,
  CreateDeploymentOptions,
  CreateDeploymentResult,
  MrtDeployment,
  MrtDeploymentCreate,
  MrtDeploymentView,
  MrtDeploymentsView,
  MrtDeployResultView,
  CreateDeploymentScapiResult,
  DeploymentScapiPollInfo,
  WaitForDeploymentScapiOptions,
  ListMrtDeploymentsBackendOptions,
  DeployMrtBundleBackendOptions,
} from './deployment.js';

// MRT backend selection and fallback
export {resolveMrtBackend, runMrtWithFallback, mrtScapiUnavailableMessage} from './mrt-backend.js';
export type {
  MrtBackend,
  MrtBackendPreference,
  ScapiMrtConnection,
  MrtBackendBranches,
  MrtBackendRun,
  RunMrtWithFallbackOptions,
} from './mrt-backend.js';

// Organization operations
export {listOrganizations} from './organization.js';
export type {
  ListOrganizationsOptions,
  ListOrganizationsResult,
  MrtOrganization,
  OrganizationLimits,
} from './organization.js';

// Certificate operations (organization-scoped, used by env clone/create with custom domains)
export {
  listCertificates,
  getCertificate,
  createCertificate,
  deleteCertificate,
  restartCertificateValidation,
} from './certificate.js';
export type {
  ListCertificatesOptions,
  ListCertificatesResult,
  GetCertificateOptions,
  CreateCertificateOptions,
  DeleteCertificateOptions,
  RestartCertificateValidationOptions,
  MrtCertificate,
  MrtCertificateListCreate,
} from './certificate.js';

// Organization member operations
export {
  listOrgMembers,
  addOrgMember,
  getOrgMember,
  updateOrgMember,
  removeOrgMember,
  ORG_ROLES,
} from './organization-member.js';
export type {
  ListOrgMembersOptions,
  ListOrgMembersResult,
  AddOrgMemberOptions,
  GetOrgMemberOptions,
  UpdateOrgMemberOptions,
  RemoveOrgMemberOptions,
  MrtOrgMember,
  MrtOrgMemberCreate,
  MrtOrgMemberUpdate,
  OrgRoleValue,
  OrgCertPermission,
} from './organization-member.js';

// Project operations
export {
  listProjects,
  createProject,
  getProject,
  updateProject,
  deleteProject,
  getStorefrontsScapi,
  createStorefrontScapi,
  getStorefrontByIdScapi,
  updateStorefrontScapi,
  deleteStorefrontScapi,
  listProjectsWithBackend,
  createProjectWithBackend,
  getProjectWithBackend,
  updateProjectWithBackend,
  deleteProjectWithBackend,
  normalizeLegacyProject,
  normalizeProjectScapi,
} from './project.js';
export type {
  ListProjectsOptions,
  ListProjectsResult,
  CreateProjectOptions,
  GetProjectOptions,
  UpdateProjectOptions,
  DeleteProjectOptions,
  MrtProject,
  MrtProjectUpdate,
  PatchedMrtProject,
  SsrRegion,
  MrtProjectView,
  MrtProjectsView,
  MrtProjectResult,
  MrtProjectWriteResult,
  ProjectBackendOptions,
  ListProjectsBackendOptions,
  CreateProjectBackendOptions,
  GetProjectBackendOptions,
  UpdateProjectBackendOptions,
  DeleteProjectBackendOptions,
} from './project.js';

// Member operations
export {listMembers, addMember, getMember, updateMember, removeMember, MEMBER_ROLES} from './member.js';
export type {
  ListMembersOptions,
  ListMembersResult,
  AddMemberOptions,
  GetMemberOptions,
  UpdateMemberOptions,
  RemoveMemberOptions,
  MrtMember,
  PatchedMrtMember,
  MemberRoleValue,
} from './member.js';

// Notification operations
export {
  listNotifications,
  createNotification,
  getNotification,
  updateNotification,
  deleteNotification,
} from './notification.js';
export type {
  ListNotificationsOptions,
  ListNotificationsResult,
  CreateNotificationOptions,
  GetNotificationOptions,
  UpdateNotificationOptions,
  DeleteNotificationOptions,
  MrtNotification,
  MrtEmailNotification,
  PatchedMrtNotification,
} from './notification.js';

// Redirect operations
export {
  listRedirects,
  createRedirect,
  getRedirect,
  updateRedirect,
  deleteRedirect,
  cloneRedirects,
  getRedirectsScapi,
  createRedirectScapi,
  getRedirectScapi,
  updateRedirectScapi,
  deleteRedirectScapi,
  cloneRedirectsScapi,
  listRedirectsWithBackend,
  createRedirectWithBackend,
  getRedirectWithBackend,
  updateRedirectWithBackend,
  deleteRedirectWithBackend,
  cloneRedirectsWithBackend,
  normalizeLegacyRedirect,
  normalizeRedirectScapi,
} from './redirect.js';
export type {
  ListRedirectsOptions,
  ListRedirectsResult,
  CreateRedirectOptions,
  GetRedirectOptions,
  UpdateRedirectOptions,
  DeleteRedirectOptions,
  CloneRedirectsOptions,
  CloneRedirectsResult,
  MrtRedirect,
  PatchedMrtRedirect,
  RedirectHttpStatusCode,
  ScapiRedirectInput,
  MrtRedirectView,
  MrtRedirectsView,
  MrtRedirectResult,
  MrtRedirectWriteResult,
  MrtRedirectCloneResult,
  RedirectBackendOptions,
  ListRedirectsBackendOptions,
  CreateRedirectBackendOptions,
  GetRedirectBackendOptions,
  UpdateRedirectBackendOptions,
  DeleteRedirectBackendOptions,
  CloneRedirectsBackendOptions,
} from './redirect.js';

// Access control header operations
export {
  listAccessControlHeaders,
  createAccessControlHeader,
  getAccessControlHeader,
  deleteAccessControlHeader,
  getAccessControlHeadersScapi,
  createAccessControlHeaderScapi,
  getAccessControlHeaderScapi,
  deleteAccessControlHeaderScapi,
  listAccessControlHeadersWithBackend,
  createAccessControlHeaderWithBackend,
  getAccessControlHeaderWithBackend,
  deleteAccessControlHeaderWithBackend,
  normalizeLegacyAccessControlHeader,
  normalizeAccessControlHeaderScapi,
} from './access-control.js';
export type {
  ListAccessControlHeadersOptions,
  ListAccessControlHeadersResult,
  CreateAccessControlHeaderOptions,
  GetAccessControlHeaderOptions,
  DeleteAccessControlHeaderOptions,
  MrtAccessControlHeader,
  MrtAccessControlHeaderView,
  MrtAccessControlHeadersView,
  MrtAccessControlHeaderResult,
  MrtAccessControlWriteResult,
  AccessControlBackendOptions,
  ListAccessControlHeadersBackendOptions,
  CreateAccessControlHeaderBackendOptions,
  GetAccessControlHeaderBackendOptions,
  DeleteAccessControlHeaderBackendOptions,
} from './access-control.js';

// Cache operations
export {invalidateCache} from './cache.js';
export type {InvalidateCacheOptions, InvalidateCacheResult} from './cache.js';

// User operations
export {getProfile, resetApiKey, getEmailPreferences, updateEmailPreferences} from './user.js';
export type {
  UserOperationOptions,
  ApiKeyResult,
  UpdateEmailPreferencesOptions,
  MrtUserProfile,
  MrtEmailPreferences,
  PatchedMrtEmailPreferences,
} from './user.js';

// B2C Commerce config operations
export {getB2COrgInfo, getB2CTargetInfo, setB2CTargetInfo, updateB2CTargetInfo} from './b2c-config.js';
export type {
  GetB2COrgInfoOptions,
  GetB2CTargetInfoOptions,
  SetB2CTargetInfoOptions,
  UpdateB2CTargetInfoOptions,
  B2COrgInfo,
  B2CTargetInfo,
  PatchedB2CTargetInfo,
} from './b2c-config.js';

// Storefront manage-access operations
export {getStorefrontManageAccess, MrtManageAccessError, setStorefrontManageAccess} from './manage-access.js';
export type {
  GetStorefrontManageAccessOptions,
  SetStorefrontManageAccessOptions,
  StorefrontEnvironment,
  StorefrontManageAccess,
  StorefrontManageAccessChanges,
  UiManagedAt,
} from './manage-access.js';

// Log tailing operations
export {createLoggingToken, parseMrtLogLine, getLogsWebSocketUrl, tailMrtLogs} from './tail-logs.js';
export type {MrtLogEntry, CreateLoggingTokenOptions, TailMrtLogsOptions, TailMrtLogsResult} from './tail-logs.js';
export {watchMrtLogs} from './watch-logs.js';
export type {MrtLogWatch, MrtLogWatchInfo, MrtLogWatchPoll, WatchMrtLogsOptions} from './watch-logs.js';
