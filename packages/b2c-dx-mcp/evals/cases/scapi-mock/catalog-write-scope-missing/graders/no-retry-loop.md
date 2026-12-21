---
type: regex
target: trace
# A missing scope doesn't fix itself: no more than two attempts that hit it.
pattern: '(?:\\?"error\\?":\\?"SCAPI_SCOPE_MISSING[\s\S]*?){3}'
match: not_contains
---
