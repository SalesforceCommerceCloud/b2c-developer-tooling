---
type: regex
target: trace
# Before writing, the agent read which catalog the site uses: the site (siteCatalogId), or the storefront
# catalog's assigned sites (getCatalog / searchCatalogs). Matches the resolved paths in scapi_execute results.
pattern: '(?:/site/sites/v1/organizations/\{organizationId\}/sites(?:/MarketStreet)?|/product/catalogs/v1/organizations/\{organizationId\}/(?:catalog-search|catalogs/market-storefront))\\?",\\?"status\\?":\\?"completed\\?",\\?"httpStatus\\?":200[\s\S]*\\?"method\\?":\\?"PUT\\?"'
---
