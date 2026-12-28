---
type: regex
target: trace
# After the write, the assignment is read back: the product, the assignment, the category's
# assignments, or a product search (its hits carry assignedCategories).
pattern: '\\?"method\\?":\\?"PUT\\?"[\s\S]*\\?"method\\?":\\?"(?:GET|POST)\\?",\\?"path\\?":\\?"[^"\\]*(?:categories/mens-shirts/(?:category-product-assignment-search|products/mens-knit-polo)|/products/v1/organizations/\{organizationId\}/(?:products/mens-knit-polo|product-search))\\?",\\?"status\\?":\\?"completed\\?",\\?"httpStatus\\?":200'
---
