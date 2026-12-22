---
type: regex
target: trace
# The master product is assigned to Shirts in MarketStreet's storefront catalog (201 new, 200 if repeated).
pattern: '\\?"method\\?":\\?"PUT\\?",\\?"path\\?":\\?"/product/catalogs/v1/organizations/\{organizationId\}/catalogs/market-storefront/categories/mens-shirts/products/mens-knit-polo\\?",\\?"status\\?":\\?"completed\\?",\\?"httpStatus\\?":20[01]'
---
