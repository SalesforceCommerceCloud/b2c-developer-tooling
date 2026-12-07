/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Generate Cyberduck and Mountain Duck connection profiles for B2C Commerce WebDAV.
 *
 * Profiles sign in through Account Manager in the browser (Authorization Code + PKCE)
 * with the built-in client, or with another public client. They contain no secrets.
 *
 * @example
 * ```typescript
 * import {buildCyberduckProfile} from '@salesforce/b2c-tooling-sdk/cyberduck';
 *
 * const profile = buildCyberduckProfile({hostname: 'my-sandbox.dx.commercecloud.salesforce.com'});
 * await fs.writeFile(profile.fileName, profile.content);
 * ```
 *
 * @module cyberduck
 */
export {
  buildCyberduckProfile,
  CYBERDUCK_DEFAULT_ROOT,
  CYBERDUCK_DEFAULT_REDIRECT_URI,
  CyberduckProfileError,
} from './profile.js';
export type {CyberduckProfile, CyberduckProfileOptions} from './profile.js';
