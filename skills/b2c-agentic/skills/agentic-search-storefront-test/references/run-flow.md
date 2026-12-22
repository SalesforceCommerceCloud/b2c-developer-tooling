# How the run works

Details for step 3 of the `agentic-search-storefront-test` skill. The stop table and what to relay are in SKILL.md.

## Options

**Start the run yourself**, in the background (SKILL.md, step 3). The inputs were confirmed in step 2, so pass `--yes`. Add `--headed` if they want to watch the browser search. Each phase first loads every query once as a full page, skipping third-party scripts such as analytics and reviews (`--all-requests` loads them), and then loads the sorted pages. A slow instance can take `--timeout 90000` (page load timeout in ms). Each query is loaded once as a full page (default order, screenshot, filters); the sorts run on the sort searches only (every storefront option with ACS on, price low to high with ACS off), read from the HTML only, several queries at a time (`--concurrency`, default 4), and skipped for queries with no results. The filters, variants, and prices tables list only the sample searches. With 20 or so queries a phase takes a few minutes.

## The phases

The command:

1. checks that ACS is serving (storefront only: asks the user to confirm in Business Manager), then captures the storefront, and with SCAPI also the Shopper Search API, with ACS on, and builds the report;
2. prints where to switch Agentic Commerce Search off: Business Manager > Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences, Enable Agentic Commerce Search off, save (some releases have it under Merchant Tools > Search > Search Preferences). **The user switches it; never do it yourself.** It then checks `b2c search status` every 30 seconds until ACS reports not serving (storefront only: waits for the user to press Enter);
3. probes the page with ACS off, and probes again every 30 seconds while the sort menu still lists the ACS sort IDs. When it stops there, wait a few minutes and run `--phase off` again;
4. captures the storefront with ACS off and builds the full report;
5. asks the user to switch ACS back on and waits until status reports serving (storefront only: until the user presses Enter).

Each wait lasts up to 30 minutes (`--wait-minutes <n>`). When it runs out, the captures so far are kept; the user runs the same command with `--phase off` to do phase 2 alone. `--phase on` and `--phase off` run one phase each.

## Step commands

`b2c search storefront run` calls these commands in order. `b2c search status`, `b2c search capture`, `storefront capture`, and `storefront report` are public; the other `storefront` steps are hidden from help but still run, so one can be run alone to redo or check a step. Each reads and writes the files of the working folder (`--dir`, default `.`) and takes `--phase on|off` where the step differs per phase:

| Step     | Command                                             | What it does                                                                            |
| -------- | --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 3, 3a, 9 | `b2c search status --wait-for serving\|not-serving` | Checks, or waits for, the ACS state the phase needs                                     |
| 4, 5, 5b | `b2c search storefront capture`                     | Probes the page, captures every query, then the sorts (`--sorts`, `--base-capture`)     |
| 5        | `b2c search storefront sorts`                       | Plans the sorts of the phase from the probe and writes `sort-plan.json`                 |
| 6        | `b2c search capture`                                | The Shopper Search API with ACS and native search (the `agentic-search-api-test` skill) |
| 7e       | `b2c search storefront matched`                     | The API with the search parameters the storefront pages applied                         |
| 7f       | `b2c search storefront availability`                | Whether the storefront shows orderable products only                                    |
| 6b       | `b2c search storefront api-sorts`                   | The API with ACS for each storefront sort option                                        |
| 7, 7a–7c | `b2c search storefront notes`                       | Failed searches, applied parameters, category searches, API changes                     |
| 8        | `b2c search storefront report`                      | Builds the HTML report                                                                  |

Each command has `--help` and `--json`.

## Storefront only

Without SCAPI the command cannot read the ACS state. In a terminal it asks the user to press Enter once ACS is on, once it is switched off and saved, and once it is back on. In the background, which is how the skill runs it, it does not pause: run `--phase on` and `--phase off` separately, and ask the user about each switch in the chat (SKILL.md, step 3). With `--phase off` it probes the page first and stops when the sort menu still lists the ACS options, so a switch that has not taken effect is caught.

Ask about each switch as a select question:

1. Ask: "Is Agentic Commerce Search on for the site now?" (options "Yes, it is on" and "No, I will turn it on first"; wait until it is on). Then run phase on with the command below, writing `run-on.log`.
2. When it ends, tell the user where to switch ACS off (the Business Manager path it printed), and ask: "Switch Enable Agentic Commerce Search off and save, then select Done" (options "Done, it is off and saved" and "Stop the test"). Ask only for the switch. Then run phase off: `--storefront-only --phase off`, writing `run-off.log`. It probes the page first and stops when the sort menu still lists the ACS options: then wait a few minutes and run phase off again.
3. When it ends, ask the user to switch ACS back on and save (options "Done, it is back on" and "I will do it later"), then hand back as step 4 describes.

```bash
cd <test folder> && b2c search storefront run --base-url <origin> --queries-file queries.txt --sample-query "<query>" --storefront-only --phase on --yes > run-on.log 2>&1; echo "== exit $?" >> run-on.log
```
