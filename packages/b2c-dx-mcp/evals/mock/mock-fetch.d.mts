/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/** A `fetch` answered by the named scenario under `scenarios/`. */
export function createMockFetch(name: string): Promise<typeof fetch>;
