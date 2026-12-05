---
'b2c-vs-extension': minor
---

Add a Logs Explorer for searching, filtering, and charting up to 15 days of application logs (scroll to load older entries), and tail logs through the Logs API when it's configured. Cartridge paths in tailed logs and Explorer entries open the file at that line, **Peek frames** steps through an entry's stack, **Search Logs for This Line** finds entries that cite your code, and searches can be saved (or shared in workspace settings) and run again over a new time range or another instance. The Logs API is releasing in B2C Commerce 27.1; enable the `b2c-dx.logs.useLogsApi` setting to try it.
