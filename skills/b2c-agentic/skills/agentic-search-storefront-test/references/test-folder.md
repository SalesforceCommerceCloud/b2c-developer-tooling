# The test folder

Details for step 1 of the `agentic-search-storefront-test` skill.

The user starts the agent in `~/acs-tests`, the parent folder for all tests. Each test gets its own new folder there, `~/acs-tests/<customer>-<YYYYMMDD>`, which this step creates. Check where the session started (`pwd`; `git rev-parse --show-toplevel 2>/dev/null` shows whether it is inside a repository):

- **`~/acs-tests`:** continue.
- **Anywhere else:** ask the user to start the agent from the parent folder, give the commands (`mkdir -p ~/acs-tests && cd ~/acs-tests && claude`), and stop. Do not read files in the folder the session started in.

**Ask first, before reading any configuration:** which customer the test is for, as a select question. List the earlier test folders by name only (`ls -1 ~/acs-tests`), without opening them, grouped by customer with the latest date, and offer them with a new customer as options, for example:

| Option         | Description            |
| -------------- | ---------------------- |
| acme           | Last test 2026-11-10   |
| globex         | Last test 2026-12-02   |
| A new customer | Start with no settings |

- **A new customer.** Ask for a short customer name (lowercase letters, digits, and dashes, for example `acme`). If it matches an earlier folder name, ask whether it is that customer. Treat nothing from earlier runs as known: every value comes from the questions in step 2. `b2c setup inspect` can still resolve values from `SFCC_*` variables or a shared `dw.json` that belong to another customer. Show what it resolved and ask whether each one is for this customer. Pass the right values as flags, and use `--storefront-only` when the run should not use SCAPI. The login variables may also be left over from another customer. If step 2's check prints "set", ask the user to confirm the variables are for this customer, or to set them again (or `unset` them) in their shell and restart the agent.
- **An earlier customer.** Read only that customer's latest folder, and only its non-secret values: `jq -c .request scapi-semantic.json`, `dw.json` without secrets, and `queries.txt`. In step 2, offer them as suggestions the user confirms one at a time. Never reuse them silently. Copy `queries.txt` into the new folder only after the user says yes. Do not copy captures or the report.

Create the folder with today's date, adding `-2`, `-3`, and so on when it exists already, and say its path:

```bash
mkdir -p ~/acs-tests/<customer>-<YYYYMMDD>
```

Run every later command from that folder (`cd ~/acs-tests/<customer>-<YYYYMMDD> && ...`), and write every file there.
