---
'@salesforce/b2c-tooling-sdk': major
---

Default the Managed Runtime SSR function to Node.js 26 (`SSRFunctionNodeVersion: '26.x'`) when deploying a bundle. Previously bundles defaulted to Node.js 24. To stay on an earlier runtime, pass `--node-version 24.x` to `b2c mrt bundle deploy`/`save`/`upload-v2`, or set `SSRFunctionNodeVersion` in your project's `config.server.{ts,js}`.
