# Collecting the inputs

Details for step 2 of the `b2c-storefront-search` skill. The rules and the order of the questions are in SKILL.md; this file explains each question.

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

Tenant ID, short code, site ID, and SLAS client ID, from `b2c setup inspect` when configured; ask only for the ones missing. It needs the `sfcc.shopper-product-search` scope and the site in its channels; see the `b2c-slas` skill to find or create one. For a private client, the user sets `SFCC_SLAS_CLIENT_SECRET` in their shell; without a secret the command uses the client as a public one. A public client needs the redirect URI registered on it if it is not `http://localhost:3000/callback`.

## 6. Search queries

Always ask the user for the list of searches to run on the storefront, and wait for it, even when a `queries.txt` exists (show it and ask whether to use it as is, change it, or replace it). Ask for the searches that matter to them: top searches, zero-result searches, complaints, new products, seasonal terms. They can paste the list into the chat, give a file, or type it into the command, which asks for the queries when there is no file. Offer to complete the list so it covers the cases in the `b2c-search` skill, step 2 (single words, multi-word and attribute queries, descriptive or intent queries, synonyms, misspellings, brand and product names, a zero-result control), aiming for 15 to 30, with at least two multi-word queries (the SCAPI status check needs them). Draft queries only when the user asks you to, and get their yes on the final list.

## 7. Sample and sort searches

**Sample searches.** Which 3 to 5 of the queries the report compares filters, variants, and prices for. Results and totals still cover every query. Suggest queries that cover large result sets with variation groups, another category, sets or bundles, and a multi-word query.

**Sort searches.** Do not ask for them; the command picks them, and its inputs table lists the picks. With ACS on, it reads the sort options from the storefront's sort menu and runs every one of them (custom ones included) on the first 2 conversational searches in the query list (three words or more), on the storefront and with SCAPI · ACS, and the report compares the order. With ACS off, it runs only the native price low to high sort on the first 2 one-word searches (product types), on the storefront, and the report checks the price order. Name the picks in the summary. Pass `--acs-sort-query` or `--native-sort-query` when the user asks for other searches, or when the precheck above shows the picks do not fit: the ACS sorts need 2 searches the storefront answers as text searches (no `cgid`) that ACS answers well, and the native sort needs 2 searches the storefront serves as a category (a `cgid`).

## Build the command from the answers

Nothing is written for the command: it takes the site, the SLAS client, and the instance from the toolkit configuration, and everything else as flags. Build the command from the answers: `--base-url`, `--search-path` (when not `/search`), `--queries-file queries.txt`, `--sample-query` per sample search, `--acs-sort-query` and `--native-sort-query` only when the user asked for other sort searches, and `--locale`, `--currency`, or `--redirect-uri` when given. Values that `b2c setup inspect` does not show go in as flags (`--tenant-id`, `--short-code`, `--site-id`, `--slas-client-id`, and `--slas-client-type private` or `public`), or the user adds them to their configuration (see the `b2c-config` skill). For a storefront-only run, add `--storefront-only`, so configured SCAPI settings do not turn SCAPI back on. Write the agreed queries to `queries.txt`, one per line. The command prints the numbered list of queries with the other inputs before it sends any request.

## Secrets

The command takes secrets only from environment variables the user sets in their own shell: `SFCC_STOREFRONT_PASSWORD` (with `SFCC_STOREFRONT_USER` or `--storefront-user`), and `SFCC_SLAS_CLIENT_SECRET` for a private SLAS client. Name the variables the run needs and let the user set them the way they usually set secrets; see the `b2c-config` skill for how the toolkit reads `SFCC_*` variables. Variables reach only the commands started from that shell, so either the user runs the command there, or starts the agent session from that shell after setting them. The command stops if a login variable is set but empty.
