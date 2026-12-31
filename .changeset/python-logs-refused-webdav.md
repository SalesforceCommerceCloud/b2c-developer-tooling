---
'@salesforce/b2c-tooling-sdk-python': patch
---

`list_log_files`, `get_recent_logs`, and `tail_logs` now raise a clear error when WebDAV refuses access to the Logs directory, instead of returning no logs. The error names the refused user or API client and how to fix it. Code that relied on an empty result should catch `RuntimeError`.
