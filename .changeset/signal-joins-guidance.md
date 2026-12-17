---
'@salesforce/b2c-agent-plugins': patch
'@salesforce/b2c-dx-mcp': patch
---

Operations runbooks and the logs and metrics skills now show agents how to move between a Metrics API series, the log entries behind it, and the job runs around it (searching logs by thread for a controller, SCAPI API family, or job run), how to size a failure's reach with the metrics before concluding from logs, what each source can and can't prove, and what to do when any source, including log files and job executions, isn't accessible.
