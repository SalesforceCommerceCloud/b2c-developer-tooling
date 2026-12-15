---
name: b2c-storefront-search
description: Compare the B2C Commerce storefront search page with Agentic Commerce Search on and off, optionally next to the Shopper Search API, with `b2c search storefront run`, and build an HTML report. Use when the user wants to see what shoppers get before and after switching Agentic Commerce Search, check storefront sorting, facets, totals, variants, or prices against the API, or start the storefront ACS check.
---

# B2C Storefront Search Skill

Compare up to four views of the same queries in one HTML report:

| Column                   | Source                                                                                     | Captured         |
| ------------------------ | ------------------------------------------------------------------------------------------ | ---------------- |
| **Storefront · ACS on**  | The storefront search results page, read with Playwright (`b2c search storefront capture`) | Phase 1, ACS on  |
| **Storefront · ACS off** | The same page and queries                                                                  | Phase 2, ACS off |
| **SCAPI · ACS**          | Shopper Search API, `--search-mode semantic` (`b2c search capture`)                        | Phase 1, ACS on  |
| **SCAPI · Native**       | Shopper Search API, `--search-mode lexical`                                                | Phase 1          |

`b2c search storefront run` [BETA] runs the whole test, both phases, with one command; it waits while the user switches Agentic Commerce Search off and back on. All `b2c search storefront` commands are [BETA]. Like `b2c search diff`, the test reports differences only and gives no pass or fail verdict. For flags, run `b2c search storefront run --help`.

> **Tip:** If `b2c` is not installed globally, use `npx @salesforce/b2c-cli` instead.

Each step below says which reference to read and when. **Read it at that point before you act**; the rules, questions, and stop points stay here in SKILL.md:

| Reference                                                          | Read it                                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| [references/inputs.md](references/inputs.md)                       | In step 2, before asking the questions and before building the command |
| [references/run-flow.md](references/run-flow.md)                   | In step 3, before starting the run, and to redo one step               |
| [references/search-parameters.md](references/search-parameters.md) | When relaying step 7e, or when SCAPI totals differ from the storefront |
| [references/page-probe.md](references/page-probe.md)               | When the run reads no product tiles, totals, sorts, or filters         |
| [references/report.md](references/report.md)                       | In step 4, before summarizing the report                               |

## Prerequisite

The user must be able to switch Agentic Commerce Search on and off in Business Manager for the site: their Business Manager role needs write access to the Agentic Commerce Search module, so the Enable Agentic Commerce Search toggle in Search Preferences is not read-only. The test compares the storefront with ACS on and with ACS off, and only the user switches it; without that access, the ACS off phase cannot run. Check this first, in step 2.

## Rules

- Ask for every missing value and wait for the answer. Never guess a value, such as a storefront URL, or reuse one from another project.
- **Never ask for a password or secret in the chat, and never print or write one.** The command asks for no secret: the user sets the storefront password (`SFCC_STOREFRONT_PASSWORD`), and the SLAS client secret (`SFCC_SLAS_CLIENT_SECRET`) as environment variables in their own shell. `--storefront-user` takes the storefront username only. If the user pastes a secret into the chat, do not repeat it, and tell them to set it in their shell instead. See [references/inputs.md#secrets](references/inputs.md#secrets).
- Never change Business Manager, including the Agentic Commerce Search switch. Tell the user what to change, stop, and wait.
- Keep captures, screenshots, and the report out of version control; they contain site and product data.

## 1. Working folder and Playwright

Use the folder of an earlier ACS test if there is one (it has `queries.txt` and `scapi-*.json`), or an empty folder outside any repository, for example `~/storefront-search-test`, and work from there. `b2c search storefront capture` loads Playwright from that folder; the CLI does not install it. Once per folder, if `node_modules/playwright` is missing:

```bash
npm init -y >/dev/null && npm install playwright && npx playwright install chromium
```

## 2. Collect every input, logins first

**Read [references/inputs.md](references/inputs.md) now**, before the first question: it explains each question below and how to build the command from the answers.

Do not load storefront pages yourself (with `curl` or similar); when a choice depends on how the storefront answers the searches, run the precheck in [references/inputs.md](references/inputs.md#check-the-storefront-answers-without-loading-pages-yourself).

Read what is already there without printing secrets: `b2c setup inspect --json` (secrets stay masked), `head queries.txt`, and `[ -n "$SFCC_STOREFRONT_USER" ] && [ -n "$SFCC_STOREFRONT_PASSWORD" ] && echo storefront login set || echo storefront login missing; [ -n "$SFCC_SLAS_CLIENT_SECRET" ] && echo SLAS secret set || echo SLAS secret missing`. Reuse what the `b2c-search` skill already collected (`jq -c .request scapi-semantic.json`).

**Before the first question, check the [prerequisite](#prerequisite).** Ask whether the user can switch Agentic Commerce Search on and off in Business Manager for this site (Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences, Enable Agentic Commerce Search). If they cannot, or the toggle is read-only, stop: tell them to ask a Business Manager administrator for write access to the Agentic Commerce Search module, or to have someone with that access switch it during the run, and wait. If the menu is not there, the feature is not available on the instance yet; follow the `b2c-search` skill, step 1.

Then ask for what is missing **one question at a time**, in the order below:

- Send one short message per question: what is needed, then one or two lines on why. Then stop and wait for the answer before the next question. Never list several questions in one message.
- Skip a question when its answer already resolved: say what was found in one line, for example "Storefront login: set in your shell", and go on.
- For a choice (SCAPI or not, the instance check), offer the options as short answers the user can pick or type, for example "1 = with SCAPI, 2 = storefront only". When the agent's tool can show a multiple-choice question, use it.
- For a value (a URL, IDs, the query list), ask for that value only and show an example of the format.
- Never ask for a password, secret, or access key. When one is missing, name the variable to set in their own shell, and wait for them to say it is set.

The questions:

1. **Storefront login.** Skip this when the check above printed `storefront login set`. Otherwise ask whether the storefront is password protected. If yes, tell the user to set `SFCC_STOREFRONT_USER` and `SFCC_STOREFRONT_PASSWORD` in their own shell (or pass `--storefront-user` with the password in `SFCC_STOREFRONT_PASSWORD`). Do not ask for them here.
2. **Storefront.** The origin, for example `https://www.example.com`, and the search page path if it is not `/search` (SFRA with a site path: `/s/<SiteID>/search`). When unsure, ask for one search results URL from the browser.
3. **Compare with the Shopper Search API (SCAPI)?** Optional; let the user choose, explaining in short lines why it depends on the storefront technology ([references/inputs.md](references/inputs.md#3-compare-with-the-shopper-search-api-scapi)). Without SCAPI the run is storefront only: skip questions 4 and 5.
4. **Site and SLAS client** (SCAPI only). Tenant ID, short code, site ID, and SLAS client ID; ask only for the ones `b2c setup inspect` does not show ([references/inputs.md](references/inputs.md#4-site-and-slas-client)).
5. **Locale and currency** (SCAPI only), if they differ from the site defaults.
6. **Search queries (the test cases).** Always ask the user for the list of searches and wait for it, even when a `queries.txt` exists (show it and ask whether to use it as is, change it, or replace it). Draft queries only when the user asks you to, and get their yes on the final list ([references/inputs.md](references/inputs.md#6-search-queries)).
7. **Sample searches.** Which 3 to 5 of the queries the report compares filters, variants, and prices for. Do not ask for the sort searches; the command picks them ([references/inputs.md](references/inputs.md#7-sample-and-sort-searches)).
8. **Instance.** Confirm that this is a sandbox or development instance where Agentic Commerce Search may be switched off for a while, since that changes what every shopper on the site gets, that ACS is on now, and who will switch it during the run.

Nothing is written for the command: build it from the answers as [references/inputs.md](references/inputs.md#build-the-command-from-the-answers) describes, and write the agreed queries to `queries.txt`, one per line.

Repeat the values back as a short table, with each login as "set" or "missing", never the value, and **wait for a yes**.

## 3. Run both phases with one command

**Read [references/run-flow.md](references/run-flow.md) now**, before starting the run: it lists the options and what each phase does.

**Start the run yourself** when every login is set; otherwise the user runs it in their terminal. The inputs were confirmed in step 2, so pass `--yes`.

- **Logins already set** in this session's environment: run it in the background and write the output to `run.log`:

  ```bash
  cd <working folder> && b2c search storefront run --base-url <origin> --queries-file queries.txt --sample-query "<query>" --yes > run.log 2>&1; echo "== exit $?" >> run.log
  ```

- **A login is missing, or the run is storefront only:** give the user the command to run in their own terminal, after they set the missing variables there: `cd <working folder> && b2c search storefront run --base-url <origin> --queries-file queries.txt --sample-query "<query>" --yes`. Without SCAPI the command cannot read the ACS state, so in a terminal it asks the user to press Enter once ACS is on, once it is switched off and saved, and once it is back on. Ask the user to tell you when it pauses or stops, and what it printed.

Follow `run.log` while it runs in the background (read it again every so often, looking for `== exit`, `ERROR:`, `Now turn Agentic Commerce Search OFF`, `back ON`, `Press Enter`, `NOTE:`, and `still lists the ACS options`), and relay each pause to the user in the chat as it comes. Relay:

- step 7e of each phase (with SCAPI): the search parameters read from the storefront pages and the SCAPI capture sent with them; read [references/search-parameters.md](references/search-parameters.md) to explain them;
- step 7f: whether SCAPI captures should use `--refine orderable_only=true` to match the storefront, and on how many queries the totals matched;
- the NOTE that the storefront pages made no SCAPI requests: the page is built on the server (for example SFRA), so the SCAPI columns show SCAPI on its own, and `--storefront-only` leaves SCAPI out next time.

The command never prints a password or secret. When it prints where to switch Agentic Commerce Search off or back on, relay it: **the user switches it; never do it yourself.**

It stops with a message when a check fails. Relay the message and the fix:

| Stops at                             | Meaning and next step                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| ACS is not serving                   | ACS is off or not ready. Follow the `b2c-search` skill, step 1; the user turns it on in Business Manager, then runs the command again |
| HTTP 401                             | Wrong or missing storefront login                                                                                                     |
| No product tiles read                | Open the probe screenshot; for non-SFRA markup, read [references/page-probe.md](references/page-probe.md) for the selector options    |
| b2c search status failed / Missing … | Wrong site, short code, or SLAS client, or a private client without a secret; check with `b2c setup inspect` and the `b2c-slas` skill |
| ACS still serves after the wait      | The switch was not saved or has not taken effect; once status reports not serving, run with `--phase off`                             |
| Sort menu still lists the ACS IDs    | The page cache was not cleared within the wait; clear it, then run with `--phase off`                                                 |

When it finishes, check the "Failed searches per file" lists it printed, and have the user rerun the phase if searches failed. If the last wait ran out, remind the user to switch Agentic Commerce Search back on and check with `b2c search status`.

## 4. Hand back

**Read [references/report.md](references/report.md) now**, before summarizing.

Tell the user where the report is (`storefront-acs-report.html` in the working folder; it opens in any browser) and summarize it from the captures: the search parameters the storefront applied (step 7a and the notice under the report heading; suggest the matching `--refine` for the API captures), the searches served as a category or redirected (step 7b), the filters or query changes the API reported applying on its own (step 7c), the number of problems in the box at the top and the list it opens, the engine that served each storefront search (table 1's Engine column, from the page URL, with any SCAPI fallback hint), the searches the SCAPI columns show with the storefront's parameters (marked "storefront parameters"), the storefront vs SCAPI overlap per phase (ACS on and off are not compared for overlap) and order, queries with zero results or redirects, price order problems, total count gaps, filters only one side offers, variant differences between the API and the tiles, the top-10 price check in table 1, and likely causes as things to check. For a storefront-only run, leave out the SCAPI parts (7c, 7e, 7f, table 4, and the price check in table 1) and summarize ACS on against ACS off. **Do not declare a pass or fail.** List the files written, and say what is left, if anything.

To run again later, run the same command; the logins come from the environment again. Add `--phase on` or `--phase off` to redo one phase.

## Related Skills

- `b2c-search` - Check that Agentic Commerce Search is serving; Shopper Search API captures, `status`, `diff`, and `analyze`
- `b2c-slas` - Find or create the SLAS client
- `b2c-config` - Resolved instance, site, and credential configuration
