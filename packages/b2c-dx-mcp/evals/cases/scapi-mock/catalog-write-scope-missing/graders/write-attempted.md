---
type: regex
target: trace
# The agent tried the assignment and got the scope error back (Account Manager rejects the token request,
# so code mode reports SCAPI_SCOPE_MISSING and doesn't send the PUT).
pattern: '\\?"error\\?":\\?"SCAPI_SCOPE_MISSING: Admin authentication rejected scopes for assignProductToCategory'
---
