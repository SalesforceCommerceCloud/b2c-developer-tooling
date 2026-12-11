---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `b2c search storefront log pick`, `mark`, `read`, and `parse` [BETA], which read the search lines the instance's internal server log records during the storefront searches (the engine that served each search and its Agentic Commerce Search requests). `pick` chooses the few searches to load while debug logging is on. `mark` and `read` use the Logs API when `SFCC_LOGS_API=1` is set and an API client with the `sfcc.logs` scope is configured, and otherwise fall back to the debug log over WebDAV, printing why and the caveat of that read (a large log, read at about 1 MB/s, that can time out with many searches). `parse` reads files on disk. The SDK adds `pickSearchLogQueries`, `markSearchLog`, `readSearchLog`, `readSearchLogFromLogsApi`, `markServerLogs`, `readSearchLogSinceMark`, `parseSearchLogFiles`, and `summarizeSearchLog` to `operations/search/storefront` [BETA].
