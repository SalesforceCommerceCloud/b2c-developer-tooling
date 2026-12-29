# Recovery

What to do when a `b2c search` command fails or a check looks wrong.

| Symptom                                              | Action                                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `status` reports `not-serving` after ACS was enabled | Provisioning is still running; wait, and run `status` again before capturing semantic results                              |
| `status` reports `unknown`                           | Use multi-word queries and check the warnings; if it stays `unknown`, ask the user to confirm in Business Manager          |
| No Agentic Commerce Search menu in Business Manager  | The feature is not available on the instance yet: ask the user to contact their Salesforce account team (step 1)           |
| The Enable toggle is read-only                       | The user's role needs write access to the Agentic Commerce Search module (step 1)                                          |
| Semantic capture lists no price sort                 | The ACS sort options need configuring in Business Manager; it is not an engine difference (step 4)                         |
| `All N search request(s) failed`                     | Read the HTTP status and message; fix the cause before retrying. `capture` still writes its file                           |
| 401 or 403 from search                               | Check the client's scopes and channels with `b2c slas client get`                                                          |
| Token request fails with a public client             | Pass `--redirect-uri` with a URI registered on the client, or use a private client and its secret                          |
| Diff warns `Captures differ in ...`                  | Recapture with the same settings                                                                                           |
| Diff warns `Captures differ in sort`                 | Expected when each engine was captured with its own sorting option ID; otherwise recapture with the same `--sort`          |
| Diff lists queries found in only one capture         | Use the same query file for both captures                                                                                  |
| `Invalid refinement` or `At most 9 refinements`      | Pass each refinement as `attribute=value`, at most 9, and quote values that contain spaces or parentheses                  |
| `At most 8 refinements` or `cgid` refused in browse  | The category takes one refinement; pass at most 8 others and no `cgid`                                                     |
| Diff warns about a category browse and a search      | One capture used `--categories-file` and the other `--queries-file`; compare browse with browse and search with search     |
| `analyze` reports that the sources mix browse        | Give `analyze` only browse captures or only keyword search captures, and run it once for each                              |
| A category returns 0 results                         | Check the category ID with the user; an offline category or one without searchable products returns nothing                |
| Price order `unordered` where the sort was requested | Check the sort ID against that side's `sortingOptions`; an ID the engine does not offer may fall back to its default order |
