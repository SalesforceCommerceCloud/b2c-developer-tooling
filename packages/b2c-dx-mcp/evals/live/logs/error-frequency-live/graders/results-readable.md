---
type: regex
target: trace
# Every log result fits inline; an oversized one is saved to a file the agent then has to work around.
pattern: 'exceeds maximum allowed tokens|too long to show'
match: not_contains
---
