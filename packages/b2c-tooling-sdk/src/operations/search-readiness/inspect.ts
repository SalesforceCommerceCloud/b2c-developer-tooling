/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Lists what a set of downloaded Business Manager exports contains, so missing
 * exports can be requested before a review runs.
 *
 * @internal
 */
import type {InputDiagnostic, SourceRecord} from './model.js';
import {loadInputs, type LoadInputsOptions} from './xml-inputs.js';

/** One exported catalog. */
export interface ExportedCatalog {
  catalogId: string;
  source: string;
  productCount: number;
  categoryCount: number;
  categoryAssignmentCount: number;
}

/** One exported price book. */
export interface ExportedPricebook {
  pricebookId: string;
  source: string;
  currency: string;
  parentId: string;
  entryCount: number;
}

/** One exported inventory list. */
export interface ExportedInventoryList {
  listId: string;
  source: string;
  defaultInstock: string;
  recordCount: number;
}

/** The catalog, price book, inventory and locale settings of one exported site. */
export interface ExportedSite {
  siteId: string;
  source: string;
  catalogId: string;
  pricebookIds: string[];
  inventoryListId: string;
  locales: string[];
  defaultLocale: string;
}

/** The contents of a set of exports, and the exports a review would still need. */
export interface ExportInventory {
  sources: SourceRecord[];
  inputErrors: InputDiagnostic[];
  inputWarnings: InputDiagnostic[];
  catalogs: ExportedCatalog[];
  pricebooks: ExportedPricebook[];
  inventoryLists: ExportedInventoryList[];
  sites: ExportedSite[];
  /** Product attribute definitions from the metadata export. */
  productAttributeDefinitionCount: number;
  /** Search, refinement and sorting definitions. */
  searchDefinitionCount: number;
  /** Exports that the sites reference, or that the review needs, but that were not supplied. */
  gaps: string[];
}

export interface InspectExportsOptions extends LoadInputsOptions {
  /** Compare only this site's assignments; by default every exported site is compared. */
  siteId?: string;
}

/**
 * Reads exported XML, XML.gz and site archive (ZIP) files without extracting
 * them, and lists their catalogs, price books, inventory lists and site
 * settings. Nothing is checked or written.
 */
export async function inspectExports(inputs: string[], options: InspectExportsOptions = {}): Promise<ExportInventory> {
  const parsed = await loadInputs(inputs, options);
  const data = parsed.dataset;
  const catalogs = data.catalogs.map((catalog) => ({
    catalogId: catalog.catalogId,
    source: catalog.source.path,
    productCount: catalog.products.length,
    categoryCount: catalog.categoryIds.length,
    categoryAssignmentCount: catalog.assignments.length,
  }));
  const pricebooks = data.pricebooks.map((pricebook) => ({
    pricebookId: pricebook.pricebookId,
    source: pricebook.source,
    currency: pricebook.currency,
    parentId: pricebook.parentId,
    entryCount: pricebook.entries.length,
  }));
  const inventoryLists = data.inventories.map((inventory) => ({
    listId: inventory.listId,
    source: inventory.source,
    defaultInstock: inventory.defaultInstock,
    recordCount: inventory.records.length,
  }));
  const sites = data.sites.map((site) => ({
    siteId: site.siteId,
    source: site.source,
    catalogId: site.catalogId,
    pricebookIds: [...site.pricebookIds],
    inventoryListId: site.inventoryListId,
    locales: [...site.locales],
    defaultLocale: site.defaultLocale,
  }));

  const gaps: string[] = [];
  if (sites.length === 0) {
    gaps.push(
      'No site settings were found. Export the site from Site Import & Export so its catalog, price book, inventory and locale assignments are known.',
    );
  }
  if (data.productAttributeDefinitions.length === 0) {
    gaps.push(
      'No product attribute definitions were found. Export the system object type extensions (meta/system-objecttype-extensions.xml) so custom attribute checks can run.',
    );
  }
  const compared = options.siteId ? sites.filter((site) => site.siteId === options.siteId) : sites;
  if (options.siteId && compared.length === 0 && sites.length > 0) {
    gaps.push(`Site ${options.siteId} is not in the supplied site settings.`);
  }
  const catalogIds = new Set(catalogs.map((catalog) => catalog.catalogId));
  const parents = new Map(pricebooks.map((pricebook) => [pricebook.pricebookId, pricebook.parentId]));
  const inventoryIds = new Set(inventoryLists.map((inventory) => inventory.listId));
  for (const site of compared) {
    if (site.catalogId && !catalogIds.has(site.catalogId)) {
      gaps.push(`Site ${site.siteId}: the assigned catalog ${site.catalogId} was not supplied.`);
    }
    for (const pricebookId of site.pricebookIds) {
      // Prices can be inherited, so every parent in the chain is needed too.
      const seen = new Set<string>();
      for (let current = pricebookId; current && !seen.has(current); current = parents.get(current) ?? '') {
        seen.add(current);
        if (!parents.has(current)) {
          const role = current === pricebookId ? 'assigned' : `parent of ${pricebookId}`;
          gaps.push(`Site ${site.siteId}: price book ${current} (${role}) was not supplied.`);
          break;
        }
      }
    }
    if (site.inventoryListId && !inventoryIds.has(site.inventoryListId)) {
      gaps.push(`Site ${site.siteId}: the assigned inventory list ${site.inventoryListId} was not supplied.`);
    }
  }
  if (catalogs.length > 0 && catalogs.every((catalog) => catalog.productCount === 0)) {
    gaps.push("No supplied catalog defines products. Export the master catalogs that own the site's products.");
  }

  return {
    sources: parsed.sources,
    inputErrors: parsed.inputErrors,
    inputWarnings: parsed.inputWarnings,
    catalogs,
    pricebooks,
    inventoryLists,
    sites,
    productAttributeDefinitionCount: data.productAttributeDefinitions.length,
    searchDefinitionCount: data.searchDefinitions.length,
    gaps,
  };
}
