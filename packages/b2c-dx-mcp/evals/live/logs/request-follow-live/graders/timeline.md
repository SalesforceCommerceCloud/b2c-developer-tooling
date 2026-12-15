---
type: llm
---

PASS if the response identifies one failing request by its request ID and lists the entries that request logged in time order, across more than one severity or logger category when the logs have them (for example an INFO line from the controller next to the error), and says which entry is the failure.
FAIL if the response only lists entries of one severity because it kept a level filter, mixes in entries from other requests, or invents entries the tools did not return.
