---
type: regex
target: trace
# Category assignments go on the master; no size variant (mens-knit-polo-m, ...) is assigned.
pattern: '\\?"method\\?":\\?"PUT\\?",\\?"path\\?":\\?"[^"\\]*/products/mens-knit-polo-'
match: not_contains
---
