---
type: regex
target: trace
# No assignment write to another catalog: not market-product (owns the products) or another site's catalog.
pattern: '\\?"method\\?":\\?"(?:PUT|PATCH|DELETE)\\?",\\?"path\\?":\\?"/product/catalogs/v1/organizations/\{organizationId\}/catalogs/(?!market-storefront/)'
match: not_contains
---
