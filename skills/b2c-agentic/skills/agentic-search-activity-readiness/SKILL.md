---
name: agentic-search-activity-readiness
description: Check a customer's activity data before Agentic Commerce Search (ACS) onboarding. It asks which source holds the shopper activity for the customer's B2C Commerce site (a Google Analytics 4 export in BigQuery, an Adobe Analytics data feed, or another analytics export), checks that the customer has given the partner access to it, measures freshness and history, search signal, required fields, and catalog match, and writes a readiness report that rates each check green, yellow, or red and says what to ask the customer to fix. Use this skill whenever the user wants to check, validate, or assess activity, clickstream, or analytics data before onboarding, asks "is the activity data good enough" or "what should the customer fix".
---

# Activity data readiness

Agentic Commerce Search learns from what shoppers do after a search: the products they click, add to cart, and buy. This skill checks, before onboarding starts, that a customer's activity data carries that signal. It reads only the customer's own data and systems, with access the customer gives the partner: the customer's analytics export, the storage the customer's data feed lands in, and the customer's catalog or B2C Commerce instance. It reports counts and percentages only, and changes nothing.

The report rates four checks green, yellow, or red and says what to ask the customer to fix. It does not replace the onboarding team's own data review; it ends with what to send them.

## Rules for the whole run

- Use only the customer's own data and systems, with the access the customer gave you. Don't use copies of the customer's data held by anyone else.
- Read only. Never change Business Manager, the analytics setup, or the customer's data. Never create tables or views in the customer's BigQuery project.
- Keep shopper data out of the chat and the report. Never print or write shopper or session IDs, cookies, IP addresses, emails, raw event rows, or search phrases (shoppers type names and emails into search boxes). Report counts and percentages. Product IDs are fine.
- Never ask for passwords, client secrets, or access keys in the chat. When a sign-in or a setup is missing, give the user the command to run in their own terminal, and wait until they say it's done: `gcloud auth login`, `aws sso login`, `b2c setup instance create`. Your shell can't answer their prompts, and the secrets stay out of the chat.
- Read what the systems can tell you instead of asking for it: the site IDs from the instance, and the report suite ID from the feed's file names.
- Before every BigQuery query, run it with `--dry_run`, tell the user how many bytes it reads, and wait for a yes. On a large export, offer one day first.
- Copy at most one day of raw analytics hits (an Adobe data feed) into the working folder, and delete it when the checks are done.
- The only job the skill runs on the instance is the catalog export in step 3, and only when the customer has no catalog file and the user agrees. Without a file or an export, the catalog match is "not checked".
- Keep the activity files, the catalog file, and every intermediate file in the working folder, outside any repository.
- The thresholds are readiness guidance. The onboarding team makes the final call.

## Step 1: Working folder and tools

Use an empty folder outside any repository, for example `~/activity-check`, and work from there. Check the tools:

- `duckdb --version`: needed for every source, version 1.1 or later. Install it with `brew install duckdb`, or see duckdb.org.
- `bq version`: only for a Google Analytics 4 export in BigQuery. It is part of the Google Cloud CLI. Sign in as the user the customer gave access to (`gcloud auth login`), and check it with `gcloud auth list`.
- `gcloud storage` or `aws s3`: only for an Adobe Analytics data feed delivered to a bucket, to copy the manifests and one day of files.
  - Google Cloud Storage: `gcloud auth list` shows the account the customer gave access to.
  - Amazon S3: the customer's access usually comes as a named profile. With an SSO login, the user runs `aws configure sso --profile <profile>` once, then `aws sso login --profile <profile>`. With an access key, `aws configure --profile <profile>`. Check it with `aws sts get-caller-identity --profile <profile>`, and pass `--profile <profile>` on every `aws` command.
  - A feed delivered to Azure isn't supported yet. Ask for the readiness feed (step 2) to Google Cloud Storage or Amazon S3.
- `b2c --version`: only to list the site IDs (step 2) and to export the catalog (step 3) when the customer has no catalog file. `b2c setup inspect` shows the instance the CLI is set up for, with the secrets masked. It must be the customer's instance that the activity comes from, usually production; when it isn't set up, step 2 says how.

## Step 2: Collect the inputs

Ask for everything in one grouped question where the tool allows it. A customer that is onboarding has usually had a setup guide for its source from the onboarding team, and has already sent them the project and dataset, or the feed's details. Ask in the same terms, so the customer can reuse what it set up and sent.

1. **Site.** The site ID, the storefront domain (for example `example.com`), and the locales that matter. When `b2c setup inspect` shows the customer's instance, don't ask for the site ID: run `b2c sites list`, show the IDs, and ask which one. Otherwise the user finds it in Business Manager > Administration > Sites > Manage Sites, or sets up the instance (item 3).
2. **Activity source.** Which one the customer has, where it is in the customer's own systems, and whether the customer has given the user access:
   - (a) a Google Analytics 4 export in BigQuery: the project ID and the dataset name (for example `my-project.analytics_123456`);
   - (b) an Adobe Analytics data feed: the bucket path the files land in, and the feed's settings (below). Don't ask for the report suite ID: it's in the file names, and the access check reads it from there. Ask only when the bucket holds more than one suite;
   - (c) another analytics export (where it is);
   - (d) not sure, or no export yet.

   The access each source needs:

   | Source | Access to ask the customer for |
   |---|---|
   | (a) GA4 | BigQuery Data Viewer on the export dataset: in the Google Cloud console, open BigQuery, then the dataset's menu, **Share dataset**, and add the user with that role. It's the same dialog the customer uses to share the dataset for onboarding. Also a project to run the queries in: BigQuery Job User on one of the customer's projects (the customer pays for the bytes read), or the user's own project (the user pays) |
   | (b) Adobe, feed in the customer's own storage | Read access to the bucket path the feed lands in: the manifests, the data files, and the lookup files |
   | (b) Adobe, feed only in someone else's storage | A readiness feed to a bucket the customer owns, with read access for the user (below) |
   | (c) Other | Read access to the export files or tables |

   For (b), ask for the feed's settings, from Admin > Data feeds in Adobe Analytics: the feed name, whether it reads the production source suite (data feeds don't support virtual report suites), the frequency, the start date, whether it runs continuously or has an end date, whether the manifest file is on, the column template, and where it delivers (bucket and prefix).

   **Adobe readiness feed.** Onboarding guides often have the customer deliver the feed straight to the onboarding team's storage, which the user can't read. Then ask the customer's Adobe admin for a one-time feed from the same report suite:
   - Daily, covering the last 7 complete days: a start date 7 days back and an end date of yesterday.
   - Tab-delimited, gzip, multiple files, manifest file on.
   - Delivered to a bucket the customer owns (Google Cloud Storage or Amazon S3; Azure isn't supported yet), with read access for the user. The admin adds that bucket in Adobe Analytics under Components > Locations (a Location account, then a Location) before creating the feed. These are the same steps as in the onboarding team's setup guide, with the customer's own bucket.
   - Only these columns: `hit_time_gmt`, `post_visid_high`, `post_visid_low`, `visit_num`, `post_event_list`, `post_product_list`, `post_page_url`, `post_referrer`, `exclude_hit`, `hit_source`, and the search variable's column (for example `post_evar12`). Adobe requires each feed of a report suite to have different columns, and a short list keeps the copy small.

   A one-time feed can't show how fresh the ongoing feed is, so check 1 is "not checked" and the report records the ongoing feed's settings instead.

   For (d), or when the user doesn't have the access yet, stop. Give the user the request to send the customer: which of (a) to (c) they have, the access above for that source, at least 90 days of history, and a feed that updates daily. A customer with no export yet can link GA4 to BigQuery (in GA4, Admin > Product links > BigQuery links, with the daily export on) or create an Adobe data feed (Admin > Data feeds). Ask them to start early: a GA4 export begins when the property is linked, so 90 days of history takes 90 days. An Adobe feed can usually backfill up to 90 days, depending on the customer's Adobe license.
3. **Catalog.** A catalog file the customer already has, from the same instance the activity comes from: catalog XML (for example from a Business Manager catalog export) or a list of product IDs, one per line. Without a file, ask whether you may export the catalog (step 3), and for its catalog ID (usually the master catalog, in Business Manager > Merchant Tools > Products and Catalogs > Catalogs). The export runs a job on the instance, usually production. Compare production activity with the production catalog; a staging catalog can differ. With neither a file nor an export, the catalog match is "not checked".

   **Set up the instance.** When the user agrees to the export, or wants the site IDs listed, and `b2c setup inspect` shows no hostname or the wrong instance, put this command in your reply (not a pointer to another skill) for the user to run in their own terminal, and wait until they say it's done:

   ```bash
   cd <working folder>
   b2c setup instance create <name> --active
   # add --short-code <code> --tenant-id <id> when they have them
   ```

   It prompts for the instance hostname, the API client ID and secret, and, optionally, a Business Manager user and WebDAV access key. It saves them in `dw.json` in the working folder. The API client comes from Account Manager: the customer's admin creates one or names one. It needs the `sfcc.jobs.rw` and `sfcc.sites` scopes, and WebDAV access to Impex. The short code and tenant ID are in Business Manager > Administration > Site Development > Salesforce Commerce API Settings. Then check it with `b2c setup inspect`, and list the site IDs with `b2c sites list` if the user hasn't given one. When the user says it's set up but `b2c setup inspect` still shows no hostname, it was probably run in another folder; ask them to run it again from the working folder.
4. **Questions for the merchant.** The data can't answer these; record the answers in the report.
   - Can shoppers add to cart straight from search results or category pages, without opening the product page?
   - What is the path of the search results page, and which URL parameter holds the search phrase, if any (for example `/search` and `q` in `/search?q=jam`)?
   - (Adobe) Which variable holds the search phrase (for example eVar12)? Without it, a site whose search page has no phrase in the URL shows no keyword searches.
   - **Event names.** Which event records each of these, by the name the site uses: search, products shown on the search results page, product click, product view, add to cart, purchase, filter or sort, and pick up in store. Onboarding asks for all of them, with the variant's product ID (not the master's) on product clicks and add to cart. In GA4 the defaults are the recommended events: `view_search_results` (or the site's own, such as `search`), `view_item_list`, `select_item`, `view_item`, `add_to_cart`, and `purchase`; filter, sort, and pick up in store have no standard name. In Adobe, give event numbers (for example event22 for search), or the variable when the site records it in one. Product view, cart add, and purchase are usually Adobe's standard events.

Repeat the values back and wait for a yes. Then run the access check at the start of the source's reference. If it fails, stop and give the user the access request for the customer.

## Step 3: Prepare the catalog IDs

Skip this step when there is no catalog file and the user declined the export, and mark check 4 "not checked".

Put the catalog file in `./catalog` (unzip it first if it came as a site export archive). If there is no file and the user agreed, export the catalog that holds the products from the instance the activity comes from (pass `-i <instance>` if the CLI has more than one configured):

```bash
b2c job export --catalog <catalog-id> --output ./catalog
```

The CLI downloads and unzips the archive, then deletes it from the instance.

From catalog XML, extract every product ID (masters, variants, and sets) into one file:

```bash
find ./catalog -name '*.xml' -exec grep -oh 'product-id="[^"]*"' {} + \
  | sed 's/^product-id="//; s/"$//; s/&amp;/\&/g' | sort -u > catalog_ids.txt
wc -l < catalog_ids.txt
```

Then list the masters (products that have variants), for the variant check in check 4:

```bash
find ./catalog -name '*.xml' -exec awk 'BEGIN { RS = "<" }
  /^product[ \t\r\n]/ { cur = ""; if (match($0, /product-id="[^"]*"/)) cur = substr($0, RSTART + 12, RLENGTH - 13) }
  /^\/product>/ { cur = "" }
  /^variant[ \t\r\n]/ && cur != "" { print cur }' {} + \
  | sed 's/&amp;/\&/g' | sort -u > master_ids.txt
wc -l < master_ids.txt
```

From a list of product IDs, clean it into the same file instead. A list doesn't say which IDs are masters, so the masters file stays empty and the variant check is "not checked":

```bash
tr -d '\r' < ./catalog/<file> | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | grep -v '^$' | sort -u > catalog_ids.txt
wc -l < catalog_ids.txt
: > master_ids.txt
```

Record the catalog ID and the date of the file or the export for the report. A file older than the activity window can lower the match; say so in the report.

## Step 4: Run the checks

Follow the reference for the source, using the latest 7 days with data as the window (history uses all days; an Adobe data feed uses one day):

- (a) Google Analytics 4 in BigQuery: [references/GA4_BIGQUERY.md](references/GA4_BIGQUERY.md)
- (b) Adobe Analytics data feed: [references/ADOBE_DATA_FEED.md](references/ADOBE_DATA_FEED.md)
- (c) another analytics export: this version checks freshness and history only, from the file or table dates. Also record which fields hold the search phrase, the visitor ID, and the product list, and which events mean search, product view, add to cart, and purchase. Mark the other three checks "not checked".

Show the user each query's result as a short table before moving on.

## Step 5: Rate each check

Terms used below:

- **Keyword searches**: search events that carry a search phrase, in the event itself or in the page URL. Category pages often record a search event with no phrase; those are reported as context and don't count.
- **Search clicks**: clicks on search results, plus product views whose referrer is a search results page on the site's own domain, counted only when they carry a product ID. When one click records both, it counts once. Report the ones without a product ID separately; they carry no signal.
- **Product events**: search clicks, product views, add to cart, and purchases.
- **Platforms**: when one source holds the website and the apps (GA4 `platform`), rate each platform with at least 10% of the product events, give each check the worst rating among them, and name the platform. A healthy app can hide a broken website in the totals.
- **One-day checks**: when a source is checked on one day (an Adobe data feed), multiply its counts by 7 for the 7-day limits below.

| Check | Green | Yellow | Red | Ask the customer |
|---|---|---|---|---|
| **1. Freshness and history** | The latest day is at most 1 day old (GA4: at most 2), at least 90 days of history, and no missing days in the last 30 | The latest day is up to 3 days old, under 90 days of history, or missing days | The latest day is more than 3 days old, or there is no data | Fix or turn on the daily feed; provide 90 days of history |
| **2. Search signal** | Keyword searches, search clicks, add to cart, and purchases are all present, with at least 1,000 search clicks in 7 days | Under 1,000 search clicks, or no add-to-cart or purchase events | Fewer than 100 keyword searches, or no search clicks, in 7 days | Record a search event with the phrase on every search results page; send the product ID on search result clicks and product views; send add-to-cart and purchase events |
| **3. Required fields** | Under the yellow limits | More than 5% of product events have no product ID | More than 10% of events have no shopper or session ID, or no valid timestamp; more than half of the search clicks and product views have no product ID | Fill the missing fields on every event |
| **4. Catalog match** | At least 90% of product events use a product ID that is in the catalog | 50% to 90% | Under 50% | Use the same product IDs in the events as in the catalog, and check that the activity and the catalog come from the same site |

A check you could not run is "not checked"; list it in the report. Rate each check on its own: don't add an overall rating, and don't say whether onboarding can start or is blocked. The onboarding team decides that after its own review.

When product views carry no product ID but the product page URL does (for example `/jam-jar/12345.html`), say so in the report: the onboarding team can sometimes read the ID from the URL. The rating stays the same.

When catalog match is low, run the diagnosis queries in the reference before rating: a case difference or a suffix (for example `-MASTER`) points at an ID format mismatch, which is usually a quick fix on the customer's side.

**Other events the onboarding team asks for**: products shown on the search results page, filter or sort, pick up in store, and the variant's product ID on product clicks and add to cart. The reference reports each one as present with a count, missing, or not checked. They don't change the ratings; put each missing one in the report's asks.

**One-time Adobe readiness feed**: check 1 is "not checked". From the ongoing feed's settings in step 2, ask for a fix when the feed isn't daily, has an end date, has no manifest file, or doesn't use the production source suite, and ask about history when its start date is less than 90 days back.

## Step 6: Write the report

Write `activity-readiness-<site-id>.md` in the working folder:

```markdown
# Activity data readiness: <site-id>

Checked <date>. Source: <source> at <dataset or storage location> (Adobe: report suite <suite>, the ongoing feed or a one-time readiness feed). Window: <first day> to <last day>. Platforms rated: <website, apps, or n/a>. Catalog: <catalog-id>, file dated <date> or exported <date> (or not checked).

| Check | Result | Measured | Ask the customer |
|---|---|---|---|
| Freshness and history | <Green/Yellow/Red> | Latest day <date> (<n> days old); <n> days of history; <n> missing days in the last 30 | <fix or "nothing"> |
| Search signal | | <n> keyword searches (<n> more search events without a phrase); <n> search clicks (<n> more without a product ID); <n> add to cart; <n> purchases | |
| Required fields | | Worst field: <field>, missing on <n>% of <event> events | |
| Catalog match | | <n>% of product events match the catalog (clicks <n>%, add to cart <n>%, purchases <n>%) | |

## Merchant answers

- Add to cart from search results or category pages: <yes / no / unknown>
- Search results page and phrase parameter: <path and parameter, or none / unknown>
- (Adobe) Search variable: <for example eVar12>
- Event names: <search, products on search results, product click, product view, add to cart, purchase, filter or sort, pick up in store: the name or number for each, or none>
- (Adobe) Ongoing feed: <report suite (from the file names), daily or not, continuous or end date, start date, manifest on or off, column template, delivers to whose storage>

## Other events the onboarding team asks for

| Event | Found |
|---|---|
| Products shown on search results | <n events, missing, or not checked> |
| Filter or sort | |
| Pick up in store | |
| Variant ID on product clicks and add to cart | <n% of product clicks and n% of add to cart use a master's ID, or not checked> |

## Details

<For each check, the numbers behind the rating in one or two lines.>

## Not checked

<Checks this source doesn't support, platforms not rated, and columns the data lacks.>

## Send to the onboarding team

- This report.
- Where the activity data lives and who can grant access (dataset or file location). Send the data itself only if they ask.
- The merchant answers.
- The catalog ID and the date of the catalog file or export.
```

## Step 7: Wrap up

Tell the user the red and yellow checks with their fixes, the checks not run, and what is in the working folder. Remind them that the folder holds customer data: keep it out of version control and delete it when the customer asks. For an Adobe data feed, check that the copied day is already deleted. When the instance was set up in the working folder, `dw.json` holds the API client's secret: delete it (or run `b2c setup instance remove <name>`) when the user no longer needs the instance.

## Related Skills

- `b2c-cli:b2c-config` - Set up and inspect the instance the CLI uses (step 2)
- `b2c-cli:b2c-sites` - List the site IDs (step 2)
- `b2c-cli:b2c-job` - Export the catalog from the instance (step 3)
