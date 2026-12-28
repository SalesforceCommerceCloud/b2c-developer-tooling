/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * When a long tool call may move to the background as an MCP task.
 *
 * A tool signs in before the work that needs it (`B2CInstance.authenticate`),
 * so prompts it can predict come while the user is waiting on the call. A
 * prompt it cannot predict, such as a refresh the server rejects, reaches the
 * client through the task.
 *
 * @module tools/background
 */

/**
 * A site import still running this long after validation and sign-in goes to the background. Time, not
 * archive size: XML compresses well, and the import job's time depends on what the archive holds.
 */
export const IMPORT_BACKGROUND_AFTER_MS = 10_000;

/**
 * Cartridge archives larger than this go to the background as their upload starts. The unzip after it
 * is quick, so the upload is most of a deploy; smaller ones finish in seconds, and the agent usually
 * needs the result before its next step.
 */
export const DEPLOY_BACKGROUND_BYTES = 25 * 1024 * 1024;
