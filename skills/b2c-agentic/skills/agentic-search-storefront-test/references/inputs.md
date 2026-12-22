# Collecting the inputs

Details for step 2 of the `agentic-search-storefront-test` skill. The rules and the order of the questions are in SKILL.md; this file explains each question.

## Select questions

When the agent has a multiple-choice question tool (in Claude Code, `AskUserQuestion`), use it for each choice, so the user clicks one option. Put the one or two lines of why in the question text, give each option a short label and a one-line description, and wait for the selection. Choices: the customer (step 1), the Business Manager access check, the storefront login, SCAPI or not, how to get the search queries, the instance check, and the final confirmation. The tool takes 2 to 4 options and always adds "Other" for a typed answer; for more than 4 (for example many earlier customers), show the 3 most recent and the new customer, and say the user can type another name under "Other". When the user has to check something to answer (a list, a table of values), print it as visible reply text in the same message, right before the question (never only in your reasoning, which some terminals collapse to one line), and also put it in the option `preview` where the tool shows previews. If the tool rejects `preview` ("not previews"), ask again at once without it; do not retry the same call. Only when no such tool exists, offer numbered short answers, for example "1 = with SCAPI, 2 = storefront only".

## Check the storefront answers without loading pages yourself

Do not load storefront pages yourself (with `curl` or similar) while collecting the inputs: it is slow, one page at a time, and puts the storefront password on a command line. When a choice depends on how the storefront answers the searches, for example which ones it serves as a category (a `cgid`), check them all at once with the command, which loads several pages in parallel and reads the login from the environment:

```bash
b2c search storefront capture --base-url <origin> --queries-file queries.txt --concurrency 4 --output precheck.json
jq -r '.results[] | [.query, (.total // "-"), (.categorySearch.cgid // "-"), (.finalUrl // "")] | @tsv' precheck.json
```

A `cgid` means the storefront served that search as a category: use such searches for the native sort (ACS off), and searches without one for the sample searches and the ACS sorts. A `finalUrl` on another path is a redirect; leave it out of the samples.

## 3. Compare with the Shopper Search API (SCAPI)?

Optional. Explain in short lines why it depends on the storefront technology, and let the user choose:

- **PWA Kit or another headless storefront** calls SCAPI from the browser, so the SCAPI columns show what the page asks for and help explain it. Comparing is useful.
- **SFRA or SiteGenesis** builds the page on the server and does not call SCAPI. SCAPI is then a separate channel (apps, headless clients), and comparing it says little about the page shoppers see. Storefront only is usually enough.
- **Not sure:** open the search page with the browser developer tools; requests to `.../shopper-search/...` mean the page calls SCAPI. The command also prints a NOTE after phase 1 when the pages made no SCAPI requests.

**Without SCAPI settings the run is storefront only** (the rule: tenant, short code, site, and SLAS client all left out): ACS on and off on the search page, no SCAPI captures, no `b2c search status`, no step 7e or 7f, and the report has the two storefront columns only. Skip items 4 and 5 then. When none of the settings resolves, the command runs storefront only.

## 4. Site and SLAS client

Tenant ID, short code, site ID, and SLAS client ID, from `b2c setup inspect` when configured; ask only for the ones missing. It needs the `sfcc.shopper-product-search` scope and the site in its channels; see the `b2c-cli:b2c-slas` skill to find or create one. For a private client, the user sets `SFCC_SLAS_CLIENT_SECRET` in their shell; without a secret the command uses the client as a public one. A public client needs the redirect URI registered on it if it is not `http://localhost:3000/callback`.

## 6. Search queries

Always ask for the list of searches to run on the storefront, and wait for the answer, even when a `queries.txt` exists. Offer three choices:

1. **Use the existing `queries.txt`.** Offer this only when the folder has one (copied from the customer's earlier test in step 1). Show it, and ask whether to use it as is or change it.
2. **The user pastes a list or gives a file.** Ask for the searches that matter to them: top searches, zero-result searches, complaints, new products, seasonal terms.
3. **Draft a list from the storefront.** Read the storefront's categories and products (below), and draft the list from them.

Whichever they choose, check that the list covers the cases in the `agentic-search-api-test` skill, step 2: single words and product types, multi-word and attribute queries, descriptive or intent queries, synonyms, misspellings, brand and product names, and a nonsense control such as `xqzv` (the report uses it to confirm which engine served each phase). Aim for 15 to 30 queries, with at least two multi-word queries (the SCAPI status check needs them). Offer to fill any gaps. Then get the user's approval as [Approve the list](#approve-the-list) describes, before writing it to `queries.txt`.

### 3. Draft a list from the storefront

Read the storefront with the browser in the working folder, never with `curl`. The login comes from the environment and never goes on a command line.

1. **Categories.** Read the category names and links from the home page navigation:

   ```bash
   cat > read-nav.mjs <<'JS'
   import {chromium} from 'playwright';
   const base = process.argv[2];
   const u = process.env.SFCC_STOREFRONT_USER, p = process.env.SFCC_STOREFRONT_PASSWORD;
   const browser = await chromium.launch();
   const page = await browser.newPage(u && p ? {httpCredentials: {username: u, password: p, origin: new URL(base).origin}} : {});
   await page.goto(base, {waitUntil: 'domcontentloaded', timeout: 60000});
   const links = await page.$$eval('nav a, header a, [role="navigation"] a', (as) =>
     as.map((a) => [a.textContent.replace(/\s+/g, ' ').trim(), a.getAttribute('href') || '']).filter(([t]) => t && t.length < 40));
   for (const [t, h] of [...new Map(links.map((l) => [l[0], l])).values()]) console.log(`${t}\t${h}`);
   await browser.close();
   JS
   node read-nav.mjs <origin> | head -80
   ```

   Keep the product categories (leave out account, cart, store locator, and content links). If the page shows no menu, ask the user for 5 to 10 category names.

2. **Products, brands, and filters.** Write a few category names (product types such as "dresses" or "boots") to `seed-queries.txt`, and capture them on the storefront with the command:

   ```bash
   b2c search storefront capture --base-url <origin> --queries-file seed-queries.txt --concurrency 4 --output seed.json
   jq -r '.results[] | .query as $q | .hits[:8][] | [$q, .productName] | @tsv' seed.json
   jq -r '[.results[].refinements[]? | {g: (.label // .attributeId), v: [.values[] | (.label // .value)]}] | group_by(.g)[] | [.[0].g, ([.[].v[]] | unique | .[:12] | join(", "))] | @tsv' seed.json
   ```

3. **Draft the list** from what was read, for example: product types from the categories (`boots`); attribute and multi-word queries from the filter values (`black leather boots`); descriptive or intent queries for the categories (`warm jacket for winter hiking`, `gift for a runner`); synonyms (`sneakers` and `trainers`); a misspelling of a top category (`snekers`); brand and product names from the tiles; and a nonsense control (`xqzv`). Then show it for approval, as [Approve the list](#approve-the-list) describes.

`read-nav.mjs`, `seed-queries.txt`, and `seed.json` hold site data: keep them in the working folder, out of version control.

### Approve the list

Whichever way the list was made, show the whole list on screen before writing `queries.txt`, and wait for the user's approval:

1. **As reply text, in the same message as the question, before it.** Print the full list as a numbered markdown table in the visible reply, one row per query, with its case (product type, multi-word, descriptive, synonym, misspelling, brand or product name, nonsense control) and, for a drafted list, where it came from (a category, a filter value, a product tile). End with the totals: the number of queries, and how many are multi-word. Never put the table only in your reasoning or a tool call: some terminals show reasoning as a one-line summary, so the user never sees it. Do not print only a summary or only the file path, and never write "listed above" unless this message printed the table.
2. **Then ask for approval as a select question.** Keep the question text short and give the count, for example "Use these 28 queries for the test?" (options "Approve this list": write all 28 to queries.txt, and "Change it": type what to add, remove, or change, for example remove 7, add rain jacket). Where the question tool shows option previews, also put the same list in the `preview` of both options, since the dialog can cover the chat. Some terminals reject previews ("Only an option's label and description are shown here, not previews"): then ask again at once without any `preview`, and do not retry the same call; the table printed in step 1 is what the user reads.

   Under "Change it" or "Other", the user types the changes. Without a select question tool, print the list right before the question, in the same message.

3. **After a change,** print the updated table again and ask again. Write `queries.txt` only after "Approve this list".

## 7. Sample and sort searches

**Sample searches.** Which 3 to 5 of the queries the report compares filters, variants, and prices for. Results and totals still cover every query. Suggest queries that cover large result sets with variation groups, another category, sets or bundles, and a multi-word query.

**Sort searches.** Do not ask for them; the command picks them, and its inputs table lists the picks. With ACS on, it reads the sort options from the storefront's sort menu and runs every one of them (custom ones included) on the first 2 conversational searches in the query list (three words or more), on the storefront and with SCAPI · ACS, and the report compares the order. With ACS off, it runs only the native price low to high sort on the first 2 one-word searches (product types), on the storefront, and the report checks the price order. Name the picks in the summary. Pass `--acs-sort-query` or `--native-sort-query` when the user asks for other searches, or when the precheck above shows the picks do not fit: the ACS sorts need 2 searches the storefront answers as text searches (no `cgid`) that ACS answers well, and the native sort needs 2 searches the storefront serves as a category (a `cgid`).

## Build the command from the answers

Nothing is written for the command: it takes the site, the SLAS client, and the instance from the toolkit configuration, and everything else as flags. Build the command from the answers: `--base-url`, `--search-path` (when not `/search`), `--queries-file queries.txt`, `--sample-query` per sample search, `--acs-sort-query` and `--native-sort-query` only when the user asked for other sort searches, and `--locale`, `--currency`, or `--redirect-uri` when given. Values that `b2c setup inspect` does not show go in as flags (`--tenant-id`, `--short-code`, `--site-id`, `--slas-client-id`, and `--slas-client-type private` or `public`), or the user adds them to their configuration (see the `b2c-cli:b2c-config` skill). For a storefront-only run, add `--storefront-only`, so configured SCAPI settings do not turn SCAPI back on. Write the agreed queries to `queries.txt`, one per line. The command prints the numbered list of queries with the other inputs before it sends any request.

## Secrets

The command takes secrets only from environment variables the user sets in their own shell: `SFCC_STOREFRONT_PASSWORD` (with `SFCC_STOREFRONT_USER` or `--storefront-user`), and `SFCC_SLAS_CLIENT_SECRET` for a private SLAS client. Name the variables the run needs and let the user set them the way they usually set secrets; see the `b2c-cli:b2c-config` skill for how the toolkit reads `SFCC_*` variables. Variables reach only the commands started from that shell, so either the user runs the command there, or starts the agent session from that shell after setting them. The command stops if a login variable is set but empty.
