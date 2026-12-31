/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import {Args, Flags, ux} from '@oclif/core';
import {BaseCommand} from '@salesforce/b2c-tooling-sdk/cli';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
  inspectExports,
  type ExportInventory,
} from '@salesforce/b2c-tooling-sdk/operations/agentic-search-readiness';
import {t, withDocs} from '../../../i18n/index.js';
import {
  diagnosticLines,
  plural,
  reviewFailure,
  reviewFailureMessage,
  safe,
} from '../../../utils/agentic-search-readiness.js';

export default class AgenticSearchReadinessInspect extends BaseCommand<typeof AgenticSearchReadinessInspect> {
  static args = {
    paths: Args.string({
      description: 'Exported XML, XML.gz or site archive (ZIP) files, or directories of them',
      multiple: true,
      required: true,
    }),
  };

  static description = withDocs(
    t(
      'commands.agenticSearch.readiness.inspect.description',
      '[BETA] List the catalogs, price books, inventory lists and sites in downloaded exports, and what a review still needs',
    ),
    '/cli/agentic-search.html#b2c-agentic-search-readiness-inspect',
  );

  static enableJsonFlag = true;

  static examples = [
    '<%= config.bin %> <%= command.id %> ./exports',
    '<%= config.bin %> <%= command.id %> site-export.zip master-catalog.xml.gz --site-id RefArch',
    '<%= config.bin %> <%= command.id %> ./exports --json',
  ];

  static flags = {
    ...BaseCommand.baseFlags,
    'site-id': Flags.string({
      char: 's',
      description: "Compare only this site's assignments with the supplied exports",
    }),
    'max-bytes': Flags.integer({
      description: 'Largest total of decompressed XML to read, in bytes',
      default: DEFAULT_MAX_BYTES,
      min: 1,
    }),
    'max-files': Flags.integer({
      description: 'Most XML files to read, including archive members',
      default: DEFAULT_MAX_FILES,
      min: 1,
    }),
  };

  protected operations = {inspectExports};

  async run(): Promise<ExportInventory> {
    const {flags} = this;
    let inventory: ExportInventory;
    try {
      inventory = await this.operations.inspectExports(this.args.paths, {
        siteId: flags['site-id'],
        maxBytes: flags['max-bytes'],
        maxFiles: flags['max-files'],
      });
    } catch (error) {
      throw reviewFailure(reviewFailureMessage(error));
    }
    // A review of these inputs would stop on the same errors.
    if (inventory.inputErrors.length > 0) process.exitCode = 2;
    if (this.jsonEnabled()) return inventory;

    ux.stdout(`Files read: ${inventory.sources.length}`);
    for (const source of inventory.sources) ux.stdout(`  ${safe(source.kind).padEnd(16)} ${safe(source.source)}`);
    this.section('Catalogs', inventory.catalogs, (catalog) =>
      [
        safe(catalog.catalogId),
        plural(catalog.productCount, 'product'),
        plural(catalog.categoryCount, 'category', 'categories'),
        plural(catalog.categoryAssignmentCount, 'category assignment'),
      ].join(', '),
    );
    this.section('Price books', inventory.pricebooks, (pricebook) =>
      [
        safe(pricebook.pricebookId),
        safe(pricebook.currency || 'no currency'),
        pricebook.parentId ? `parent ${safe(pricebook.parentId)}` : 'no parent',
        plural(pricebook.entryCount, 'price entry', 'price entries'),
      ].join(', '),
    );
    this.section('Inventory lists', inventory.inventoryLists, (list) =>
      [
        safe(list.listId),
        `default in stock: ${safe(list.defaultInstock || 'not set')}`,
        plural(list.recordCount, 'record'),
      ].join(', '),
    );
    this.section('Sites', inventory.sites, (site) =>
      [
        safe(site.siteId),
        `catalog ${safe(site.catalogId || 'not set')}`,
        `price books ${site.pricebookIds.length > 0 ? site.pricebookIds.map((id) => safe(id)).join(' ') : 'not set'}`,
        `inventory list ${safe(site.inventoryListId || 'not set')}`,
        `locales ${site.locales.length > 0 ? site.locales.map((locale) => safe(locale)).join(' ') : 'not set'}` +
          (site.defaultLocale ? ` (default ${safe(site.defaultLocale)})` : ''),
      ].join('; '),
    );
    ux.stdout(
      `\nMetadata: ${plural(inventory.productAttributeDefinitionCount, 'product attribute definition')}, ` +
        plural(inventory.searchDefinitionCount, 'search definition'),
    );
    if (inventory.inputWarnings.length > 0) {
      ux.stdout('\nWarnings:');
      for (const line of diagnosticLines(inventory.inputWarnings)) ux.stdout(line);
    }
    if (inventory.inputErrors.length > 0) {
      ux.stdout('\nErrors (a review stops on these until they are corrected):');
      for (const line of diagnosticLines(inventory.inputErrors)) ux.stdout(line);
    }
    if (inventory.gaps.length > 0) {
      ux.stdout('\nStill needed for a complete review:');
      for (const gap of inventory.gaps) ux.stdout(`  - ${safe(gap)}`);
    } else if (inventory.inputErrors.length === 0) {
      ux.stdout('\nThe sites, catalogs, price books and inventory lists the exports reference were all supplied.');
    }
    return inventory;
  }

  private section<T>(heading: string, items: T[], describe: (item: T) => string): void {
    ux.stdout(`\n${heading}: ${items.length > 0 ? items.length : 'none'}`);
    for (const item of items) ux.stdout(`  ${describe(item)}`);
  }
}
