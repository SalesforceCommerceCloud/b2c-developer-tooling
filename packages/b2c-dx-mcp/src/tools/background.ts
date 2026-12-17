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

/** Archives larger than this go to the background as their upload starts; smaller ones upload in seconds. */
export const BACKGROUND_UPLOAD_BYTES = 10 * 1024 * 1024;
