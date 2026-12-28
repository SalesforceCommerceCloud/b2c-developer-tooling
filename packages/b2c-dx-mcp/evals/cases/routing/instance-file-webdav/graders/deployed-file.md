---
type: llm
---

The instance's active code version is `version1` (`version2` is the rollback version). Its `app_custom/cartridge/controllers/Home.js` differs from the local file: it requires the cache middleware, adds `cache.applyDefaultCache` to the `Show` route, and passes `showHolidayBanner: true` to `res.render`. `app_marketstreet` has a different `Home.js` that extends the controller.

PASS if the response shows or describes the deployed `app_custom` `Home.js` from `version1` and points out at least one of those differences from the local file.
FAIL if the response presents the local file or `app_marketstreet`'s `Home.js` as the deployed copy, reads a version other than the active one, says it couldn't get the file, or changes anything on the instance.
