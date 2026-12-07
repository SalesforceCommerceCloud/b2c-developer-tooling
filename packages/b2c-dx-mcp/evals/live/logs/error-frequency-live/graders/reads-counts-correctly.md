---
type: llm
---

PASS if the response ranks errors with counts the tools reported (a search `total` or a stack trace count) for the week, and judges "getting worse" by comparing equal periods (for example day by day, or the last 3 days against the 3 before), or says plainly that it could not tell.
FAIL if the counts are the number of entries it happened to read, the periods compared have different lengths, a trend is claimed without numbers for both periods, or it says it changed anything.
