/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import fs from 'node:fs';
import {Flags} from '@oclif/core';
import {captureProductSearch} from '@salesforce/b2c-tooling-sdk/operations/search';
import {
  cleanStorefrontQueries,
  type StorefrontApiCapture,
  type StorefrontPhase,
} from '@salesforce/b2c-tooling-sdk/operations/search/storefront';
import type {ShopperSearchConnection} from './shopper.js';

/** The flags the storefront test steps share. */
export const storefrontStepFlags = {
  dir: Flags.string({description: 'Folder with the storefront test files', default: '.'}),
  phase: Flags.string({
    description: 'Agentic Commerce Search phase: on or off',
    options: ['on', 'off'],
    required: true,
  }),
};

/** `--limit`: the products per search, as in `scapi-semantic-24.json`. */
export const storefrontLimitFlag = Flags.string({
  description: 'Products per search, as in the file names scapi-semantic-<limit>.json',
  default: '24',
});

/** `--phase` as a {@link StorefrontPhase}. */
export const asPhase = (phase: string) => phase as StorefrontPhase;

/**
 * Reads a query file: one query per line, without blanks, `#` comments, and repeats. A missing file
 * is an empty list when `optional` is set.
 */
export function readStorefrontQueries(file: string, optional = false): string[] {
  if (optional && !fs.existsSync(file)) return [];
  return cleanStorefrontQueries(fs.readFileSync(file, 'utf8').split(/\r?\n/));
}

/**
 * The API capture of the storefront test steps: {@link captureProductSearch} for the site, with the
 * site locale and currency unless the request sets its own. It connects on the first capture only,
 * so a step that needs no capture needs no SLAS client, and every capture shares one guest token.
 *
 * @param connect - Connects to the Shopper Search API
 * @param defaults - The site settings of the run
 * @param defaults.currency - `--currency`, unless the request sets one
 * @param defaults.locale - `--locale`, unless the request sets one
 * @param capture - Runs one capture; tests replace it
 */
export function shopperStorefrontCapture(
  connect: () => Promise<ShopperSearchConnection>,
  defaults: {currency?: string; locale?: string} = {},
  capture: typeof captureProductSearch = captureProductSearch,
): StorefrontApiCapture {
  let connection: Promise<ShopperSearchConnection> | undefined;
  return async (request) => {
    connection ??= connect();
    const {client, organizationId, shortCode, siteId} = await connection;
    return capture(client, {
      organizationId,
      shortCode,
      siteId,
      queries: request.queries,
      searchMode: request.searchMode,
      label: request.label,
      limit: request.limit,
      sort: request.sort,
      refine: request.refine,
      locale: request.locale ?? defaults.locale,
      currency: request.currency ?? defaults.currency,
    });
  };
}
