---
name: b2c-acs-test
description: Guided start for testing Agentic Commerce Search on a B2C Commerce site with the b2c CLI. Run it as /b2c-acs-test. It collects the site, SLAS client, and query details, checks whether Agentic Commerce Search is serving, then hands off to b2c-search (Shopper Search API captures). Use this skill whenever the user wants to start, onboard, or get set up to test Agentic Commerce Search or semantic search on their site, says "where do I begin" or "walk me through the search test", or runs /b2c-acs-test.
---

# Test Agentic Commerce Search

This skill is the front door to the search tests. It gathers every input once, confirms them, runs the preflight, and then follows `b2c-cli:b2c-search`. It covers the Shopper Search API only; for the storefront search page, use `b2c-cli:b2c-storefront-search`. It reports differences only and gives no pass or fail verdict.

> **Tip:** If `b2c` is not installed globally, use `npx @salesforce/b2c-cli` instead (e.g., `npx @salesforce/b2c-cli setup inspect`).

## Rules for the whole run

- Ask for every missing value and wait for the answer. Never guess a value or reuse one from another project.
- Never ask for a secret in the chat, and never print or write one. The user sets `SFCC_SLAS_CLIENT_SECRET` in their own shell. You cannot see or set them. If one is missing, tell the user to export it in the shell that started this session and restart the session from it.
- Never change Business Manager. Tell the user what to change and wait.
- Keep captures out of version control; they contain site details and product data.

## Step 1: Pick the working folder

Use an empty folder outside any repository, for example `~/acs-test`. Create it, and work from there.

## Step 2: Collect the inputs

Run `b2c setup inspect` and list what is already resolved. Ask for what is missing, in one grouped question where the tool allows it:

1. **Goal.** Which test? (a) Before and after turning Agentic Commerce Search on. (b) Agentic Commerce Search is already on and they want to compare engines.
2. **Site.** Tenant ID, short code, and site ID.
3. **SLAS client.** Client ID, and public or private. It needs the `sfcc.shopper-product-search` scope and the site in its channels. If they have none, use `b2c-cli:b2c-slas` to find or create one.
4. **Locale and currency**, if they differ from the site defaults.
5. **Agentic Commerce Search state.** Whether Business Manager shows Merchant Tools > Agentic Commerce Search for the site, and whether it is off, provisioning, or on.
6. **Queries.** Use their file, or draft 15 to 30 with them using the query guidance in `b2c-cli:b2c-search` step 2. Write them to `queries.txt`.

Write the non-secret values to `dw.json` in the working folder:

```json
{
  "tenantId": "<tenant-id>",
  "shortCode": "<short-code>",
  "siteId": "<site-id>",
  "slasClientId": "<slas-client-id>"
}
```

Then check the secrets without printing them, for example `[ -n "$SFCC_SLAS_CLIENT_SECRET" ] && echo set || echo missing` (a public client needs no secret), and run `b2c setup inspect` again.

Repeat the values back as a short table (no secrets) and **wait for a yes** before sending any request.

## Step 3: Preflight

Run `b2c search status` with two or three multi-word queries from the list. Read `Agentic Commerce Search:` and `Site default engine:` and relay every warning. Then choose the path:

| Goal and state                          | Continue with                                                                                                                |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Before and after, `not serving`         | `b2c-cli:b2c-search` from step 2: capture the native baseline now, then stop for the user to turn Agentic Commerce Search on |
| Already on, `serving`                   | `b2c-cli:b2c-search` from step 2                                                                                             |
| `not serving` and the goal is a compare | Stop. `b2c-cli:b2c-search` step 1 explains how to turn it on; wait for the user                                              |
| `unknown`                               | Follow the `unknown` handling in `b2c-cli:b2c-search` step 1                                                                 |

If Business Manager has no Merchant Tools > Agentic Commerce Search menu, the feature is not available on the instance yet. Stop, and tell the user to ask their Salesforce account team to make it available.

## Step 4: Run the chosen skill

Follow `b2c-cli:b2c-search` from the step named above, using the values already collected. Do not ask again for anything answered in step 2. Keep its stop points: the questions about sort options, facets, and orderable products; the stop where the user turns Agentic Commerce Search on; and the stop when no price sort is offered.

## Step 5: Hand back

When a round finishes, build the HTML report (`b2c-cli:b2c-search` step 8) and give its path, list the files written, summarize the `diff` and `analyze` findings (warnings first, affected queries, likely causes as things to check), and say what is left, for example "turn Agentic Commerce Search on, then run `/b2c-acs-test` again and choose round two". On a rerun, read the `request` section of the earlier capture files (`jq -c .request scapi-lexical.json`) to reuse their settings.

## Related Skills

- `b2c-cli:b2c-search` - Check that Agentic Commerce Search is serving; Shopper Search API captures, diff, and analyze
- `b2c-cli:b2c-slas` - Find or create the SLAS client
- `b2c-cli:b2c-config` - Resolved instance, site, and credential configuration
- `b2c-cli:b2c-storefront-search` - The storefront search page with Agentic Commerce Search on and off, next to the Shopper Search API
