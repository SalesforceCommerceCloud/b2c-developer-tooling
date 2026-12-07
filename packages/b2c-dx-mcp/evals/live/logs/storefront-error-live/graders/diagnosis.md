---
type: llm
---

PASS if the response names the failing controller or script and the error it raises (with the file and line when the logs show one), explains the cause the log entries support, and says how often it happens using a count the tools reported (a `total` or a stack trace count), not only the number of entries it happened to read.
FAIL if the response gives no frequency or presents the size of a sample as the total, names a cause the log entries do not show, or says it changed anything.
