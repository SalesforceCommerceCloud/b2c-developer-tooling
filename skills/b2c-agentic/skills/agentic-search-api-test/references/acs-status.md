# Check that Agentic Commerce Search is serving

Details for step 1 of the `agentic-search-api-test` skill. The stop points are in SKILL.md; this file explains the output and what to tell the user.

Run `status` with two or three multi-word queries that match products in the catalog (1 to 5 are allowed, and each sends three requests). Single-word queries can be served by native search even when ACS is on, so they cannot show whether ACS serves the site.

```bash
b2c search status --query "red dress" --query "men's running shoes" --query "gift for a runner"
```

The table lists each request and the engine that served it (`Served by`). Below it, `Agentic Commerce Search:` reads `serving`, `not serving`, or `unknown`, and `Site default engine:` names the engine that answers requests that do not pin a search mode (`semantic`, `lexical`, `mixed`, `unreported`, or `failed`). With `--json`, read `agenticCommerceSearch` (`serving`, `not-serving`, or `unknown`), `siteDefault`, `semanticRequests`, `probes`, and `warnings`. Relay every warning to the user.

| Result        | Meaning                                                                                                                                    | Action                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `serving`     | A semantic request was served by ACS                                                                                                       | Continue with step 2                                    |
| `not-serving` | The API rejected `searchMode=semantic`, or multi-word semantic requests fell back to native search: ACS is off, provisioning, or not ready | **Stop and ask the user** (below)                       |
| `unknown`     | The requests do not settle it: only single-word queries fell back, the API did not report the engine, or requests failed                   | **Ask the user to confirm in Business Manager** (below) |

`serving` says ACS answers when asked. If `Site default engine` is `lexical` or `mixed`, requests that do not pin a search mode still get native search for some or all queries, which is what shoppers get. The captures below pin `--search-mode`, so they still compare the two engines; tell the user.

**`not-serving`: stop here.** A semantic capture now would compare native search with itself. Do not change Business Manager yourself. Tell the user:

- ACS is not serving this site. To turn it on, open Business Manager, go to Merchant Tools > Agentic Commerce Search, choose the site in the Site dropdown, then Search Dashboard > Go to Search Preferences > Enable Agentic Commerce Search. Some releases put Search Preferences under Merchant Tools > Search > Search Preferences. Provisioning has to finish first, and `status` keeps reporting `not-serving` until it completes.
- If Business Manager has no Merchant Tools > Agentic Commerce Search menu, the feature is not available on that instance yet. Stop, and tell the user to ask their Salesforce account team to make it available. Do not call this a permissions problem. Only when the menu is there but the Enable toggle is read-only does their Business Manager role need write access to the Agentic Commerce Search module.

For goal (a), before and after: capture the native baseline now (steps 2 and 3 with `--search-mode lexical`), then stop for the user to turn ACS on. Otherwise wait for the user to say ACS is on, then run `status` again. Continue only when it reports `serving`.

**`unknown`: ask first.** Read the warnings; they say which case applies. If you used single-word queries, run `status` again with multi-word ones. If requests failed, check the site ID, the SLAS client, and `--locale` and `--currency`. If the API did not report the engine that served each request (`effectiveSearchMode`), fallbacks cannot be detected. If it stays `unknown`, ask the user to confirm in Business Manager (Merchant Tools > Agentic Commerce Search > Search Dashboard) that ACS is enabled and provisioning has finished, and wait for the answer. If they confirm, continue and say in the report that the engine could not be verified from the responses. If that menu does not exist, the feature is not available on the instance yet; handle it as `not-serving`.
