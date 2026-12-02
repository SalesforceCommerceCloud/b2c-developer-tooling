/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type {Context} from 'mocha';
import {parseFriendlySandboxId} from '@salesforce/b2c-tooling-sdk/operations/ods';
import {setSharedContext, clearSharedContext, isSharedSandboxEnabled} from './shared-context.js';
import {
  runCLIWithRetry,
  parseJSONOutput,
  SANDBOX_READY_TIMEOUT,
  sleep,
  TIMEOUTS,
  waitForScapiReady,
} from './test-utils.js';

/**
 * Mocha Root Hooks - Run once before/after ALL test files
 *
 * These hooks create a shared sandbox when TEST_USE_SHARED_SANDBOX=true,
 * significantly reducing test execution time and sandbox creation costs.
 */

let createdSandboxId: null | string = null;
let firstSandboxId: null | string = null;
const originalTenantId = process.env.SFCC_TENANT_ID;

export const mochaHooks = {
  /**
   * Global setup - runs ONCE before all test files
   */
  async beforeAll(this: Context) {
    // Sandbox creation plus waiting for its SCAPI tenant
    this.timeout(SANDBOX_READY_TIMEOUT);

    // Shared sandbox mode is enabled by default; set TEST_USE_SHARED_SANDBOX=false to disable
    if (!isSharedSandboxEnabled()) {
      console.log('\nShared sandbox mode disabled. Each test suite will create its own sandbox.');
      console.log('Unset TEST_USE_SHARED_SANDBOX or set it to any value other than "false" to enable shared mode.\n');
      return;
    }

    console.log('\nCreating shared sandbox for all E2E tests...\n');

    // Validate required environment variables
    const requiredEnvVars = ['SFCC_CLIENT_ID', 'SFCC_CLIENT_SECRET', 'TEST_REALM', 'SFCC_SHORTCODE'];
    const missing = requiredEnvVars.filter((v) => !process.env[v]);
    if (missing.length > 0) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }

    const realm = process.env.TEST_REALM!;
    const shortCode = process.env.SFCC_SHORTCODE!;
    const clientId = process.env.SFCC_CLIENT_ID!;
    // OCAPI permissions for the test sandbox.
    // DBInit (26.6.0.220) validates that each method string is actually
    // implemented for the given resource_id. Only list methods the OCAPI
    // Data API exposes per resource — use the same methods proven in
    // DEFAULT_OCAPI_RESOURCES (sandbox create command) plus extras for
    // resources the e2e suite exercises.
    const ocapiSettings = JSON.stringify([
      {
        client_id: clientId,
        resources: [
          {resource_id: '/code_versions', methods: ['get']},
          {resource_id: '/code_versions/*', methods: ['patch', 'delete']},
          {resource_id: '/jobs/*/executions', methods: ['post']},
          {resource_id: '/jobs/*/executions/*', methods: ['get']},
          {resource_id: '/job_execution_search', methods: ['post']},
          {resource_id: '/sites', methods: ['get']},
          {resource_id: '/sites/*/cartridges', methods: ['post']},
        ].map((r) => ({...r, read_attributes: '(**)', write_attributes: '(**)'})),
      },
    ]);

    try {
      // Temporary workaround for SLAS 401s on instance 001. Only wait on the second sandbox.
      const firstResult = await runCLIWithRetry(['ods', 'create', '--realm', realm, '--ttl', '24', '--json'], {
        maxRetries: 0,
        verbose: true,
      });
      if (firstResult.exitCode !== 0) {
        throw new Error(`Failed to create first sandbox: ${firstResult.stderr || firstResult.stdout}`);
      }
      firstSandboxId = (parseJSONOutput(firstResult) as {id: string}).id;
      if (!firstSandboxId) throw new Error('First sandbox response missing ID');
      console.log(`First sandbox ${firstSandboxId} requested; giving it 10 seconds to begin starting.`);
      await sleep(10_000);

      // Create sandbox with long TTL (24 hours to cover all tests) + retry for transient errors
      const result = await runCLIWithRetry(
        [
          'ods',
          'create',
          '--realm',
          realm,
          '--ttl',
          '24',
          '--wait',
          '--timeout',
          '1200',
          '--set-permissions',
          '--ocapi-settings',
          ocapiSettings,
          '--json',
        ],
        {
          timeout: TIMEOUTS.ODS_OPERATION,
          maxRetries: 3,
          verbose: true,
        },
      );

      if (result.exitCode !== 0) {
        throw new Error(`Failed to create sandbox: ${result.stderr || result.stdout}`);
      }

      const sandbox = parseJSONOutput(result) as {id: string; hostName: string; instance: string};
      createdSandboxId = sandbox.id;

      // Derive the tenant ID from the hostname used by every instance command
      // (for example, zzzz-006.unified.demandware.net -> zzzz_006).
      const parsedSandboxId = parseFriendlySandboxId(sandbox.hostName.split('.')[0]);
      if (!parsedSandboxId) {
        throw new Error(`Could not derive tenant ID from sandbox hostname: ${sandbox.hostName}`);
      }
      const tenantId = `${parsedSandboxId.realm}_${parsedSandboxId.instance}`;
      process.env.SFCC_TENANT_ID = tenantId;

      await waitForScapiReady({hostname: sandbox.hostName, shortCode, tenantId});

      // Store in shared context
      setSharedContext({
        sandboxId: sandbox.id,
        hostname: sandbox.hostName,
        tenantId,
        instanceNum: sandbox.instance,
        realm,
        shortCode,
      });

      console.log('Shared sandbox created successfully:');
      console.log(`   Sandbox ID:   ${sandbox.id}`);
      console.log(`   Hostname:     ${sandbox.hostName}`);
      console.log(`   Instance:     ${sandbox.instance}`);
      console.log(`   Tenant ID:    ${tenantId}`);
      console.log(`   Short Code:   ${shortCode}`);
      console.log('\nAll test suites will use this sandbox\n');

      // Wait a bit for sandbox to fully stabilize
      console.log('⏳ Waiting for sandbox services to stabilize...');
      await sleep(30_000); // 30 seconds
      console.log('Sandbox ready for testing\n');
    } catch (error) {
      console.error('Failed to create shared sandbox:', error);
      throw error;
    }
  },

  /**
   * Global teardown - runs ONCE after all test files
   */
  async afterAll(this: Context) {
    // Set timeout for cleanup
    this.timeout(600_000); // Allow cleanup attempts for both sandboxes

    // Skip if no sandbox was created
    if (!createdSandboxId && !firstSandboxId) {
      return;
    }

    console.log('\n🧹 Cleaning up shared sandbox...\n');

    await Promise.all(
      [createdSandboxId, firstSandboxId].map(async (sandboxId) => {
        if (!sandboxId) return;
        try {
          const result = await runCLIWithRetry(['ods', 'delete', sandboxId, '--force'], {
            timeout: 120_000, // 2 minutes
            maxRetries: 2,
            verbose: true,
          });

          if (result.exitCode === 0) {
            console.log(`Sandbox ${sandboxId} deleted successfully\n`);
          } else {
            console.warn(`Failed to delete sandbox ${sandboxId}: ${result.stderr || result.stdout}`);
            console.warn('You may need to manually delete it via the CLI or UI\n');
          }
        } catch (error) {
          console.error(`Error during sandbox cleanup: ${error}`);
        }
      }),
    );
    clearSharedContext();
    createdSandboxId = null;
    firstSandboxId = null;

    if (originalTenantId === undefined) {
      delete process.env.SFCC_TENANT_ID;
    } else {
      process.env.SFCC_TENANT_ID = originalTenantId;
    }
  },
};
