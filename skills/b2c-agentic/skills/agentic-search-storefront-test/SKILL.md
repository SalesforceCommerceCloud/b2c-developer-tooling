---
name: agentic-search-storefront-test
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
| [references/test-folder.md](references/test-folder.md)             | In step 1, before asking for the customer                              |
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
- **Never save customer details to the agent's memory.** Storefront URLs, hosts, tenant IDs, short codes, site IDs, SLAS client IDs, usernames, queries, product names, and report findings stay in the customer's test folder only. Do not write them to the agent's memory files (for example Claude Code auto memory or `MEMORY.md`), `CLAUDE.md`, or any notes outside the test folder, even when the user asks to remember them; say they stay in the test folder instead.
- **One customer per session.** Work only with the customer chosen in step 1. Do not open, read, list the contents of, or mention another customer's test folder, values, or results. The step 1 list shows folder names only. When the user wants to test another customer, ask them to start a new session (`/clear`, or quit and run `claude` again in `~/acs-tests`).

## 1. Choose the customer and create the test folder

**Read [references/test-folder.md](references/test-folder.md) now.** The session must start in `~/acs-tests`. Ask which customer the test is for as a select question (earlier folder names only, plus a new customer), then create `~/acs-tests/<customer>-<YYYYMMDD>` and run every later command there. Values from an earlier folder of the same customer are suggestions the user confirms; a new customer starts with none.

`b2c search storefront capture` loads Playwright from the working folder; the CLI does not install it. In the current folder:

```bash
npm init -y >/dev/null && npm install playwright && npx playwright install chromium
```

## 2. Collect every input, logins first

**Read [references/inputs.md](references/inputs.md) now**, before the first question: it explains each question below and how to build the command from the answers.

Do not load storefront pages yourself (with `curl` or similar); when a choice depends on how the storefront answers the searches, run the precheck in [references/inputs.md](references/inputs.md#check-the-storefront-answers-without-loading-pages-yourself).

Read what is already set, from the test folder and without printing secrets: `b2c setup inspect --json` (secrets stay masked), and `[ -n "$SFCC_STOREFRONT_USER" ] && [ -n "$SFCC_STOREFRONT_PASSWORD" ] && echo storefront login set || echo storefront login missing; [ -n "$SFCC_SLAS_CLIENT_SECRET" ] && echo SLAS secret set || echo SLAS secret missing`. For the same customer, the values read from the earlier folder in step 1 are suggestions only.

**Before the first question, check the [prerequisite](#prerequisite).** Ask whether the user can switch Agentic Commerce Search on and off in Business Manager for this site (Merchant Tools > Agentic Commerce Search > Search Dashboard > Go to Search Preferences, Enable Agentic Commerce Search). If they cannot, or the toggle is read-only, stop: tell them to ask a Business Manager administrator for write access to the Agentic Commerce Search module, or to have someone with that access switch it during the run, and wait. If the menu is not there, the feature is not available on the instance yet; follow the `agentic-search-api-test` skill, step 1.

Then ask for what is missing **one question at a time**, in the order below:

- Send one short message per question: what is needed, then one or two lines on why. Then stop and wait for the answer before the next question. Never list several questions in one message.
- When an answer already resolved (from the configuration, the shell, or the earlier folder for the same customer), do not skip the question: show the value in one line and ask the user to confirm it for this customer, for example "Storefront: https://www.example.com from your last run. Use it again?". Never show a secret; for the logins, say only "set" or "missing".
- **Ask every choice as a select question, never as text to type** (in Claude Code, `AskUserQuestion`), and print any list or table the user must check as visible reply text right before the question ([references/inputs.md](references/inputs.md#select-questions)).
- For a value (a URL, IDs, the query list), ask for that value only and show an example of the format.
- Never ask for a password, secret, or access key. When one is missing, name the variable to set in their own shell, and wait for them to say it is set.

The questions:

1. **Storefront login.** Skip this when the check above printed `storefront login set`. Otherwise ask whether the storefront is password protected. If yes, tell the user to set `SFCC_STOREFRONT_USER` and `SFCC_STOREFRONT_PASSWORD` in their own shell (or pass `--storefront-user` with the password in `SFCC_STOREFRONT_PASSWORD`). Do not ask for them here.
2. **Storefront.** The origin, for example `https://www.example.com`, and the search page path if it is not `/search` (SFRA with a site path: `/s/<SiteID>/search`). When unsure, ask for one search results URL from the browser.
3. **Compare with the Shopper Search API (SCAPI)?** Optional; let the user choose, explaining in short lines why it depends on the storefront technology ([references/inputs.md](references/inputs.md#3-compare-with-the-shopper-search-api-scapi)). Without SCAPI the run is storefront only: skip questions 4 and 5.
4. **Site and SLAS client** (SCAPI only). Tenant ID, short code, site ID, and SLAS client ID; ask only for the ones `b2c setup inspect` does not show ([references/inputs.md](references/inputs.md#4-site-and-slas-client)).
5. **Locale and currency** (SCAPI only), if they differ from the site defaults.
6. **Search queries (the test cases).** Always ask, as a select question with these options: "Use the existing queries.txt" (offer it only when the folder has one, for the same customer; show the list first), "I paste a list or give a file", "Draft a list from the storefront". For 3, read the storefront's categories and products as [references/inputs.md](references/inputs.md#3-draft-a-list-from-the-storefront) describes, then show the draft grouped by case. Whatever the choice, print the whole list as a numbered table in the visible reply, right before the approval question (and in the `preview` of each option where previews are shown), and get the user's approval before writing `queries.txt` ([references/inputs.md](references/inputs.md#6-search-queries)).
7. **Sample searches.** Which 3 to 5 of the queries the report compares filters, variants, and prices for. Do not ask for the sort searches; the command picks them ([references/inputs.md](references/inputs.md#7-sample-and-sort-searches)).
8. **Instance.** Confirm that this is a sandbox or development instance where Agentic Commerce Search may be switched off for a while, since that changes what every shopper on the site gets, that ACS is on now, and who will switch it during the run.

Nothing is written for the command: build it from the answers as [references/inputs.md](references/inputs.md#build-the-command-from-the-answers) describes, and write the agreed queries to `queries.txt`, one per line.

Repeat the values back as a short table, with each login as "set" or "missing", never the value, and **wait for a yes**: ask it as a select question ("Start the run" or "Change a value") with the table printed as reply text right before it (and in the `preview` of both options where previews are shown).

## 3. Run both phases with one command

**Read [references/run-flow.md](references/run-flow.md) now**, before starting the run: it lists the options and what each phase does.

**Always start the run yourself, in this session, in the background**; do not hand the user a command to run in another terminal. The inputs were confirmed in step 2, so pass `--yes`, and write the output to `run.log` in the test folder.

The command reads the logins from this session's environment, which comes from the terminal the agent was started in. If step 2 printed "missing" for a login the storefront needs, stop: ask the user to quit the agent, set the variables in that terminal (as the guide shows), and start the agent again from `~/acs-tests`. Variables set in another terminal, or after the agent started, do not reach this session.

- **With SCAPI:** run both phases with one command. It checks the ACS state itself with `b2c search status` and waits while the user switches ACS off and back on:

  ```bash
  cd <test folder> && b2c search storefront run --base-url <origin> --queries-file queries.txt --sample-query "<query>" --yes > run.log 2>&1; echo "== exit $?" >> run.log
  ```

- **Storefront only:** the command cannot read the ACS state, so run `--storefront-only --phase on`, then `--phase off`, writing `run-on.log` and `run-off.log`, and ask the user about each switch as a select question, as [references/run-flow.md](references/run-flow.md#storefront-only) describes.

Follow the log (`run.log`, or `run-on.log` and `run-off.log`) while it runs in the background (read it again every so often, looking for `== exit`, `ERROR:`, `Now turn Agentic Commerce Search OFF`, `back ON`, `Press Enter`, `NOTE:`, and `still lists the ACS options`), and relay each pause to the user in the chat as it comes. Relay:

- step 7e of each phase (with SCAPI): the search parameters read from the storefront pages and the SCAPI capture sent with them; read [references/search-parameters.md](references/search-parameters.md) to explain them;
- step 7f: whether SCAPI captures should use `--refine orderable_only=true` to match the storefront, and on how many queries the totals matched;
- the NOTE that the storefront pages made no SCAPI requests: the page is built on the server (for example SFRA), so the SCAPI columns show SCAPI on its own, and `--storefront-only` leaves SCAPI out next time.

The command never prints a password or secret. When it prints where to switch Agentic Commerce Search off or back on, relay only that path and the switch: **the user switches it; never do it yourself.**

It stops with a message when a check fails. Relay the message and the fix:

| Stops at                             | Meaning and next step                                                                                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| ACS is not serving                   | ACS is off or not ready. Follow the `agentic-search-api-test` skill, step 1; the user turns it on in Business Manager, then runs the command again |
| HTTP 401                             | Wrong or missing storefront login                                                                                                                  |
| No product tiles read                | Open the probe screenshot; for non-SFRA markup, read [references/page-probe.md](references/page-probe.md) for the selector options                 |
| b2c search status failed / Missing … | Wrong site, short code, or SLAS client, or a private client without a secret; check with `b2c setup inspect` and the `b2c-cli:b2c-slas` skill      |
| ACS still serves after the wait      | The switch was not saved or has not taken effect; once status reports not serving, run with `--phase off`                                          |
| Sort menu still lists the ACS IDs    | The page does not show ACS off yet; wait a few minutes, then run with `--phase off`                                                                |

When it finishes, check the "Failed searches per file" lists it printed, and have the user rerun the phase if searches failed. If the last wait ran out, remind the user to switch Agentic Commerce Search back on and check with `b2c search status`.

## 4. Hand back

**Read [references/report.md](references/report.md) now**, before summarizing.

Tell the user where the report is (`storefront-acs-report.html` in the working folder; it opens in any browser) and summarize it from the captures: the search parameters the storefront applied (step 7a and the notice under the report heading; suggest the matching `--refine` for the API captures), the searches served as a category or redirected (step 7b), the filters or query changes the API reported applying on its own (step 7c), the number of problems in the box at the top and the list it opens, the engine that served each storefront search (table 1's Engine column, from the page URL, with any SCAPI fallback hint), the searches the SCAPI columns show with the storefront's parameters (marked "storefront parameters"), the storefront vs SCAPI overlap per phase (ACS on and off are not compared for overlap) and order, queries with zero results or redirects, price order problems, total count gaps, filters only one side offers, variant differences between the API and the tiles, the top-10 price check in table 1, and likely causes as things to check. For a storefront-only run, leave out the SCAPI parts (7c, 7e, 7f, table 4, and the price check in table 1) and summarize ACS on against ACS off. **Do not declare a pass or fail.** List the files written, and say what is left, if anything.

To redo one phase of this run, run the same command in the same folder with `--phase on` or `--phase off`. A new test, for the same customer or another one, starts in a new session at step 1, which creates a new folder.

## Related Skills

- `agentic-search-api-test` - Check that Agentic Commerce Search is serving; Shopper Search API captures, `status`, `diff`, and `analyze`
- `b2c-cli:b2c-slas` - Find or create the SLAS client
- `b2c-cli:b2c-config` - Resolved instance, site, and credential configuration
