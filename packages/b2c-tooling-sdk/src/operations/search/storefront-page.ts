/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * What runs inside the storefront search page: the reader that collects the product tiles,
 * the total, the filters (facets), the sort menu and the signs of a category page.
 *
 * The reader is kept as JavaScript source and evaluated in the page. A function compiled from
 * TypeScript can carry helper calls (such as esbuild's `__name`) that do not exist in the
 * browser, and the page has no access to Node.js modules, so the source must stay self-contained.
 *
 * @module operations/search/storefront-page
 */

/** CSS selectors the page reader uses. Every one can be overridden for custom storefronts. */
export interface StorefrontSelectors {
  /** Product tiles; each tile carries `data-pid` or contains an element that does. */
  tile: string;
  /** Containers whose tiles are not results: recommendation slots, non-product search tabs. */
  exclude: string;
  /** Product name inside a tile. */
  name: string;
  /** Sales price inside a tile; a price range renders one per end. */
  price: string;
  /** List (strike-through) price inside a tile. */
  listPrice: string;
  /** Badges inside a tile. */
  badge: string;
  /** Color swatches inside a tile. */
  swatch: string;
  /** Containers of the filters (facets). */
  refinements: string;
  /** The result count. */
  total: string;
  /** The no-results message. */
  noResults: string;
  /** The sort menu options. */
  sort: string;
}

/**
 * The default selectors, for SFRA. SFRA renders `<div class="product" data-pid="...">` around
 * each tile; PWA Kit and custom storefronts differ, so every selector can be overridden.
 */
export const DEFAULT_STOREFRONT_SELECTORS: StorefrontSelectors = {
  tile: '.product-grid [data-pid].product, .product-grid .product-tile[data-pid], .search-results [data-pid].product',
  // Tiles inside these are not search results: recommendation slots on empty or thin result
  // pages, and other search tabs (content or article results) that reuse the product grid markup.
  exclude:
    '.recommendations, [id^="cq_recomm"], .einstein-carousel, [id$="-search-results"]:not(#product-search-results)',
  name: '.pdp-link a, .product-name, .tile-body .link, [itemprop="name"]',
  price: '.price .sales .value, .price .value, .product-price, [itemprop="price"]',
  listPrice: '.price .strike-through .value, .price del .value, .price .list .value',
  badge: '.badge, .product-badge, [class*="badge"]:not([class*="badges"])',
  swatch: '.swatches .swatch, .color-swatches .swatch-circle, .swatch-circle, [data-attr-value]',
  // The SFRA refinement bar is rendered with the page, also when it sits in a closed filter
  // drawer. Its values link to Search-ShowAjax with prefnN/prefvN, pmin/pmax, or cgid.
  refinements: '.refinement-bar, .refinements, .search-refinements, #refinements',
  total: '.search-result-count, .result-count, .results-count, [data-search-result-count]',
  noResults: '.no-results, .search-no-results, .search-tips',
  sort: 'select[name="sort-order"] option, .sort-order option, select.custom-select[aria-label*="Sort" i] option',
};

/** One product tile as the page shows it. */
export interface StorefrontHit {
  productId: string;
  productName?: string;
  /** The lowest sales price on the tile. */
  price?: number;
  /** The highest sales price, for a price range. */
  priceMax?: number;
  /** The list (strike-through) price, when it differs. */
  listPrice?: number;
  /** The tile's price text, at most 80 characters. */
  priceText?: string;
  /** `false` when the tile says out of stock, sold out, unavailable or notify me. */
  available?: false;
  badges?: string[];
  /** The number of swatches. */
  swatches?: number;
  url?: string;
}

/** One filter value. */
export interface StorefrontRefinementValue {
  /** Set when the value refines another attribute than its group. */
  attributeId?: string;
  value: string;
  label?: string;
  hitCount?: number;
}

/** One filter (facet) group. */
export interface StorefrontRefinement {
  attributeId: string;
  label?: string;
  /** Every value sits in an element the site does not display. */
  hidden?: true;
  /** The first element that hides it. */
  hiddenBy?: string;
  values: StorefrontRefinementValue[];
}

/** What the page reader returns. */
export interface StorefrontPageRead {
  hits: StorefrontHit[];
  total?: number;
  category: {action?: string; querystring?: string; breadcrumb: string[]; banner: boolean};
  /** The "more results" URL SFRA builds from its search model. */
  moreUrl?: string;
  /** The sort menu URLs that carry the query or category. */
  sortUrls: string[];
  refinements: StorefrontRefinement[];
  filtersFound: boolean;
  noResults: boolean;
  sortingOptions: string[];
  sortingOptionLabels: Record<string, string>;
  selectedSortingOption?: string;
  title: string;
}

/**
 * Source of the page reader, `function readResultsPage(sel)`, which takes the
 * {@link StorefrontSelectors} and returns a {@link StorefrontPageRead}.
 * Evaluate it with {@link readResultsPageExpression}.
 */
export const READ_RESULTS_PAGE_SOURCE = `function readResultsPage(sel) {
  const text = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const toNumber = (raw) => {
    if (raw == null) return undefined;
    const match = String(raw)
      .replace(/,/g, '')
      .match(/-?\\d+(?:\\.\\d+)?/);
    return match ? Number(match[0]) : undefined;
  };

  // Keep the outermost tile when selectors match nested elements of the same tile.
  const all = [...document.querySelectorAll(sel.tile)].filter((el) => !(sel.exclude && el.closest(sel.exclude)));
  const tiles = all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
  const seen = new Set();
  const hits = [];
  for (const tile of tiles) {
    const productId = tile.getAttribute('data-pid') ?? tile.querySelector('[data-pid]')?.getAttribute('data-pid');
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    const nameEl = tile.querySelector(sel.name);
    const priceOf = (el) => toNumber(el?.getAttribute('content')) ?? toNumber(text(el));
    // A price range ("$8.95 - $24.95") renders one sales value per end.
    const prices = [...tile.querySelectorAll(sel.price)]
      .filter((el) => !el.closest('.strike-through, del, .list'))
      .map(priceOf)
      .filter((x) => x !== undefined);
    const price = prices.length ? Math.min(...prices) : undefined;
    const priceMax = prices.length > 1 ? Math.max(...prices) : undefined;
    const listPrice = priceOf(tile.querySelector(sel.listPrice));
    const priceBox = tile.querySelector('.price, .product-price');
    const link = tile.querySelector('a[href]')?.getAttribute('href') ?? undefined;
    const tileText = text(tile);
    const badges = [
      ...new Set(
        [...tile.querySelectorAll(sel.badge)]
          .map((el) => text(el))
          .filter((t) => t && t.length <= 40 && !/out of stock/i.test(t)),
      ),
    ];
    const swatches = tile.querySelectorAll(sel.swatch).length;
    hits.push({
      productId,
      ...(text(nameEl) && {productName: text(nameEl)}),
      ...(price !== undefined && {price}),
      ...(priceMax !== undefined && priceMax !== price && {priceMax}),
      ...(listPrice !== undefined && listPrice !== price && {listPrice}),
      ...(priceBox && text(priceBox) && {priceText: text(priceBox).slice(0, 80)}),
      ...(/out of stock|sold out|unavailable|notify me/i.test(tileText) && {
        available: false,
      }),
      ...(badges.length && {badges}),
      ...(swatches && {swatches}),
      ...(link && {url: new URL(link, location.href).href}),
    });
  }

  // Filters: each value links to the same search with one more refinement. The attribute and
  // value are the prefnN/prefvN pair (or pmin/pmax, cgid) that the current URL does not have.
  // The refinements already applied count as "here" too, including those the server adds without
  // a URL parameter (such as a default isSample=false): SFRA repeats them in every filter link,
  // where they would otherwise be read as the value of that link. They come from the page's
  // search state and its "more results" or sort link, both built from the server's search model.
  const here = new URLSearchParams(location.search);
  const hereRefs = new Set();
  const addRefs = (params) => {
    for (const [k, v] of params)
      if (/^prefn\\d+$/.test(k))
        for (const one of (params.get(\`prefv\${k.slice(5)}\`) ?? '').split('|')) hereRefs.add(\`\${v}=\${one}\`);
  };
  addRefs(here);
  const appliedUrl = document.querySelector('.page[data-querystring]')?.getAttribute('data-querystring') ?? undefined;
  if (appliedUrl) addRefs(new URLSearchParams(appliedUrl));
  const modelUrl =
    document
      .querySelector(
        '.show-more [data-url], .grid-footer [data-url], [data-url*="Search-UpdateGrid"], [data-url*="Search-ShowAjax"]',
      )
      ?.getAttribute('data-url') ??
    [...document.querySelectorAll(sel.sort)].map((o) => o.value || o.getAttribute('data-url')).find(Boolean);
  if (modelUrl) {
    try {
      addRefs(new URL(modelUrl, location.href).searchParams);
    } catch {
      // not a URL; nothing to add
    }
  }
  const refineOf = (href) => {
    let url;
    try {
      url = new URL(href, location.href);
    } catch {
      return undefined;
    }
    const p = url.searchParams;
    for (const [k, attributeId] of p) {
      if (!/^prefn\\d+$/.test(k)) continue;
      const values = (p.get(\`prefv\${k.slice(5)}\`) ?? '').split('|');
      const before = (here.get(k) === attributeId ? (here.get(\`prefv\${k.slice(5)}\`) ?? '') : '').split('|');
      const value = values.find((v) => v && !before.includes(v));
      if (value && !hereRefs.has(\`\${attributeId}=\${value}\`)) return {attributeId, value};
    }
    if ((p.has('pmin') || p.has('pmax')) && (p.get('pmin') !== here.get('pmin') || p.get('pmax') !== here.get('pmax')))
      return {
        attributeId: 'price',
        value: \`(\${p.get('pmin') ?? ''}..\${p.get('pmax') ?? ''})\`,
      };
    if (p.get('cgid') && p.get('cgid') !== here.get('cgid')) return {attributeId: 'cgid', value: p.get('cgid')};
    return undefined;
  };
  const labelOf = (el) => {
    const titled = el.querySelector('[title]')?.getAttribute('title') ?? el.getAttribute('title');
    if (titled) return titled.replace(/^refine by [^:]*:\\s*/i, '').trim();
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.sr-only, .visually-hidden, .count, .refinement-count').forEach((x) => x.remove());
    return (
      text(copy)
        .replace(/\\(\\s*[\\d,]+\\s*\\)\\s*$/, '')
        .trim() ||
      el.getAttribute('aria-label') ||
      ''
    );
  };
  const groupLabelOf = (el) => {
    const group = el.closest('.card.refinement, .refinement, [class*="refinement-"]');
    const head = group?.querySelector('.card-header h2, .card-header button, .card-header, h2, h3, legend, .title');
    return text(head).replace(/^(refine by|filter by)\\s*/i, '') || undefined;
  };
  // Whether the site hides a filter value from shoppers: an element between the value and the
  // filter container that is not displayed (display none, hidden, visibility hidden). The container
  // itself and what is above it are left out, since a closed filter drawer hides everything.
  const collapsible = (node) =>
    node.matches('[aria-labelledby], [role="region"], [role="group"], .collapse, [class*="accordion"], [class*="panel"]') ||
    Boolean(node.id && document.querySelector(\`[aria-controls~="\${CSS.escape(node.id)}"]\`));
  // Visibility is inherited: only the element that sets it hides, not a child of a hidden drawer.
  // A collapsed accordion or collapse panel does not count when skipCollapsible is set: shoppers
  // open it.
  const hiddenBy = (el, box, skipCollapsible) => {
    for (let node = el; node && node !== box; node = node.parentElement) {
      if (skipCollapsible && collapsible(node)) continue;
      const style = getComputedStyle(node);
      const setsHidden =
        style.visibility === 'hidden' &&
        (!node.parentElement || getComputedStyle(node.parentElement).visibility !== 'hidden');
      if (node.hidden || style.display === 'none' || setsHidden)
        return (
          node.tagName.toLowerCase() +
          (node.id ? \`#\${node.id}\` : '') +
          [...node.classList].map((c) => \`.\${c}\`).join('')
        ).slice(0, 120);
    }
    return undefined;
  };
  // Custom filter panels that apply a filter with script when a checkbox or radio button is
  // ticked carry no link to read. Their inputs name the attribute and the value in data
  // attributes instead; these are the usual names. Read only when a container has no filter link.
  const inputAttribute = (el) =>
    ['data-attr', 'data-attribute', 'data-attribute-id', 'data-refinement-id', 'data-refinement', 'data-prefn', 'data-facet']
      .map((a) => el.getAttribute(a))
      .find(Boolean);
  const inputValue = (el) =>
    ['data-value', 'data-attr-value', 'data-attribute-value', 'data-refinement-value', 'data-prefv', 'data-facet-value']
      .map((a) => el.getAttribute(a))
      .find(Boolean) ?? el.getAttribute('value');
  const inputLabelOf = (el) =>
    el.closest('label') ||
    (el.id && document.querySelector(\`label[for="\${CSS.escape(el.id)}"]\`)) ||
    el.parentElement;
  // The group heading inside the filter container: the element an enclosing group is labelled
  // by, or the fieldset legend. A drawer around the container has its own label; it is left out.
  const inputGroupLabelOf = (el, box) => {
    const labelled = el.closest('[aria-labelledby]');
    const byId =
      labelled &&
      box.contains(labelled) &&
      labelled !== box &&
      document.getElementById(labelled.getAttribute('aria-labelledby').split(/\\s+/)[0]);
    const fieldset = el.closest('fieldset');
    const legend = fieldset && box.contains(fieldset) ? fieldset.querySelector('legend') : null;
    return text(byId || null) || text(legend) || groupLabelOf(el);
  };
  const sortInputs = new Set(document.querySelectorAll(sel.sort));

  const groups = new Map();
  const containers = [...document.querySelectorAll(sel.refinements)];
  for (const box of containers.filter((el) => !containers.some((o) => o !== el && o.contains(el)))) {
    let links = 0;
    for (const el of box.querySelectorAll('[data-href], a[href]')) {
      const ref = refineOf(el.getAttribute('data-href') ?? el.getAttribute('href'));
      if (!ref) continue;
      links++;
      // One group per filter card: a card can mix attributes (Product Type values on
      // one attribute next to a Sample value on isSample); those values keep their own attributeId.
      const card = el.closest('.card.refinement, .refinement, [class*="refinement-"]');
      const key = card && box.contains(card) && card !== box ? card : ref.attributeId;
      const group = groups.get(key) ?? {
        attributeId: ref.attributeId,
        values: [],
      };
      group.label ??= groupLabelOf(el);
      groups.set(key, group);
      if (group.values.some((v) => v.value === ref.value && (v.attributeId ?? group.attributeId) === ref.attributeId))
        continue;
      const countText =
        text(el.querySelector('.count, .refinement-count')) || text(el).match(/\\(\\s*([\\d,]+)\\s*\\)\\s*$/)?.[1];
      const hitCount = toNumber(countText);
      const label = labelOf(el);
      const hidden = hiddenBy(el, box);
      if (hidden) group.hiddenBy ??= hidden;
      else group.shown = true;
      group.values.push({
        ...(ref.attributeId !== group.attributeId && {attributeId: ref.attributeId}),
        value: ref.value,
        ...(label && {label}),
        ...(hitCount !== undefined && {hitCount}),
      });
    }
    if (links) continue;
    for (const el of box.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
      if (sortInputs.has(el)) continue;
      const attributeId = inputAttribute(el);
      const value = inputValue(el);
      if (!attributeId || !value || hereRefs.has(\`\${attributeId}=\${value}\`)) continue;
      const group = groups.get(attributeId) ?? {attributeId, values: []};
      group.label ??= inputGroupLabelOf(el, box);
      groups.set(attributeId, group);
      if (group.values.some((v) => v.value === value)) continue;
      const labelEl = inputLabelOf(el);
      const countText = labelEl
        ? text(labelEl.querySelector('.count, .refinement-count')) ||
          text(labelEl).match(/\\(\\s*([\\d,]+)\\s*\\)\\s*$/)?.[1]
        : undefined;
      const hitCount = toNumber(countText);
      const label = labelEl ? labelOf(labelEl) : '';
      const hidden = hiddenBy(labelEl && box.contains(labelEl) ? labelEl : el, box, true);
      if (hidden) group.hiddenBy ??= hidden;
      else group.shown = true;
      group.values.push({
        value,
        ...(label && {label}),
        ...(hitCount !== undefined && {hitCount}),
      });
    }
  }

  const totalEl = document.querySelector(sel.total);
  // "Showing 24 of 68 products" holds the page size first; prefer the number after "of".
  const totalText = totalEl ? (totalEl.getAttribute('data-count') ?? text(totalEl)) : undefined;
  const ofMatch = totalText?.replace(/,/g, '').match(/\\bof\\s+(\\d+)/i);
  const total = ofMatch ? Number(ofMatch[1]) : toNumber(totalText);

  const sortingOptions = [];
  const sortingOptionLabels = {};
  let selectedSortingOption;
  for (const option of document.querySelectorAll(sel.sort)) {
    let id = option.getAttribute('data-id');
    if (!id) {
      try {
        id = new URL(option.value, location.href).searchParams.get('srule');
      } catch {
        id = null;
      }
    }
    id ||= option.value;
    if (!id || sortingOptions.includes(id)) continue;
    sortingOptions.push(id);
    sortingOptionLabels[id] = text(option);
    // A <select> shows its first option when none is marked; only trust an explicit marker.
    if (option.hasAttribute('selected')) selectedSortingOption = id;
  }

  // SFRA builds the "more results" and sort menu URLs from the search model on the server.
  const moreUrl = document
    .querySelector(
      '.show-more [data-url], .grid-footer [data-url], [data-url*="Search-UpdateGrid"], [data-url*="Search-ShowAjax"]',
    )
    ?.getAttribute('data-url');
  const sortUrls = [...document.querySelectorAll(sel.sort)]
    .map((o) => o.value)
    .filter((v) => v && /[?&](q|cgid)=/.test(v));

  // Signs of a category page: SFRA's page wrapper names the controller and the query string it
  // was rendered for, and category pages (or searches the server scoped to a category) show a
  // breadcrumb trail.
  const pageEl = document.querySelector('.page[data-action], [data-action^="Search-"]');
  const breadcrumb = [
    ...document.querySelectorAll('.breadcrumb li, .breadcrumb .breadcrumb-item, nav[aria-label*="readcrumb" i] li'),
  ]
    .map((li) => text(li))
    .filter(Boolean);
  const category = {
    action: pageEl?.getAttribute('data-action') ?? undefined,
    querystring: pageEl?.getAttribute('data-querystring') ?? undefined,
    breadcrumb: [...new Set(breadcrumb)],
    banner: Boolean(document.querySelector('.category-banner, .category-tile-banner, .category-header')),
  };

  return {
    hits,
    total,
    category,
    moreUrl: moreUrl ?? undefined,
    sortUrls,
    refinements: [...groups.values()].map((g) => ({
      attributeId: g.attributeId,
      ...(g.label && {label: g.label}),
      // Hidden from shoppers by the site: every value sits in an element that is not displayed.
      ...(!g.shown && g.hiddenBy && {hidden: true, hiddenBy: g.hiddenBy}),
      values: g.values,
    })),
    filtersFound: containers.length > 0,
    noResults: Boolean(document.querySelector(sel.noResults)) && hits.length === 0,
    sortingOptions,
    sortingOptionLabels,
    selectedSortingOption,
    title: document.title,
  };
}`;

/** The expression that runs the page reader with these selectors in the page. */
export function readResultsPageExpression(selectors: StorefrontSelectors): string {
  return `(${READ_RESULTS_PAGE_SOURCE})(${JSON.stringify(selectors)})`;
}
