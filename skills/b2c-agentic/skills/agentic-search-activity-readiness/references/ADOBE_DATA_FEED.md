# Adobe Analytics data feed

Checks for an Adobe Analytics data feed with DuckDB. Every query returns counts, percentages, dates, event codes, or product IDs; none returns shopper data. Don't add queries that select raw rows, and never select from the `hits` view except through the queries below.

A data feed delivers these files for each day and report suite:

| File | What it holds |
|---|---|
| `<suite>_<day>.txt` | The manifest: file names, sizes, and record counts. No shopper data. |
| `<suite>_<day>-lookup_data.tar.gz` | Lookup tables, including the column names (`column_headers.tsv`) and the event names (`event.tsv`) |
| `NN-<suite>_<day>.tsv.gz`, or one `<suite>_<day>.tsv.gz` | The hits: tab-separated, no header row. Shopper-level data. |

`<suite>` is the report suite ID and `<day>` is `YYYY-MM-DD`. A feed set up with zip compression delivers `.zip` files instead; unzip them into the same folder before running the queries.

Before you start, get from the merchant or the analytics team:

- Where the feed lands in the customer's own storage: a bucket path (`gs://...`, `s3://...`) or a folder the customer shares. The user needs read access to it. The report suite ID is in the file names, so the access check below reads it. When the ongoing feed goes only to someone else's storage, this is the one-time readiness feed from step 2 of the skill. Azure storage isn't supported yet.
- The ongoing feed's settings from step 2: daily or not, continuous or with an end date, start date, manifest file on or off, column template.
- Which variable holds the search phrase (an eVar or a prop, for example eVar12). In the feed it's a column such as `post_evar12` or `post_prop3`. Without it, a site whose search page has no phrase in the URL shows no keyword searches at all.
- The event names from step 2: which event marks a search, if any (for example event22), and the events or variables for products shown on search results, filter or sort, and pick up in store.
- The path of the search results page (for example `/search`) and the storefront domain from step 2 (for example `example.com`).

## Access check

List the manifests and read the report suites from their names (`<suite>_<day>.txt`). This reads file names only. For Amazon S3, use the profile from step 1 of the skill:

```bash
gcloud storage ls 'gs://<bucket>/<path>/*.txt' | sed 's#.*/##' > manifest_names.txt
# or: aws s3 ls --profile <profile> s3://<bucket>/<path>/ | awk '{print $NF}' | grep '\.txt$' > manifest_names.txt
sed -nE 's/^(.+)_([0-9]{4}-[0-9]{2}-[0-9]{2})\.txt$/\1 \2/p' manifest_names.txt \
  | sort | awk '{n[$1]++; last[$1] = $2} END {for (s in n) print s, n[s], last[s]}'
```

Each line is a report suite, its number of manifests, and its latest day.

- One suite: that's `<suite>` for the rest of the checks. Record it for the report.
- More than one: the bucket holds feeds from several suites, for example production and development, or other brands or countries. Show them and ask the user which is the production source suite for the site. A development suite, or another site's, gives the wrong answer.
- Not found: Google Cloud Storage returns 404, and Amazon S3 `NoSuchBucket`, when no bucket has that name. Ask the customer for the delivery location from the feed's destination (Adobe Analytics > Components > Locations).
- Access denied: Google Cloud Storage returns 403, and Amazon S3 `AccessDenied`, when the bucket exists but the user can't read it. Ask the customer for read access: Storage Object Viewer on the bucket (Google Cloud Storage), or `s3:ListBucket` and `s3:GetObject` on the path (Amazon S3). For Amazon S3, first check that `aws sts get-caller-identity --profile <profile>` shows the user the customer granted; an expired SSO login needs `aws sso login --profile <profile>` again.
- No manifests: the path is wrong, the feed doesn't deliver there, or the feed's manifest file is off. Check 1 reads only manifests, so ask the customer to turn it on. A customer whose feed goes only to another company's storage needs the one-time readiness feed from step 2 of the skill first.
- Whatever fails, don't ask for the report suite ID. Once the path is right and readable, the file names give it.
- A feed that was set up recently has little history in its storage. Rate check 1 on what's there; the customer may hold older days elsewhere.

## Check 1: Freshness and history

This reads the manifests only. Copy them into a `manifests` folder in the working folder:

```bash
gcloud storage cp 'gs://<bucket>/<path>/<suite>_*.txt' ./manifests/
# or: aws s3 cp --profile <profile> s3://<bucket>/<path>/ ./manifests/ --recursive --exclude '*' --include '<suite>_*.txt'
```

Then in DuckDB in the working folder (`duckdb readiness.duckdb`):

```sql
CREATE OR REPLACE TABLE manifest AS
SELECT
  CAST(regexp_extract(filename, '(\d{4}-\d{2}-\d{2})\.txt$', 1) AS DATE)   AS day,
  max(try_cast(trim(v) AS BIGINT)) FILTER (WHERE trim(k) = 'Total-Records') AS records
FROM read_csv('manifests/*.txt', delim = ':', header = false, quote = '', escape = '',
              columns = {'k': 'VARCHAR', 'v': 'VARCHAR'}, filename = true,
              null_padding = true, ignore_errors = true)
GROUP BY day;

SELECT min(day)                           AS first_day,
       max(day)                           AS last_day,
       current_date - max(day)            AS days_old,
       max(day) - min(day) + 1            AS history_days,
       max(day) - min(day) + 1 - count(*) AS missing_days_in_history
FROM manifest;
```

Days in a row up to the last day, days missing in the 30 days up to the last day, then hits per day for the last 14 days. A sudden drop usually means tracking broke:

```sql
SELECT min(day) AS unbroken_since, count(*) AS days_in_a_row
FROM (SELECT day, day + CAST(row_number() OVER (ORDER BY day DESC) AS INTEGER) AS k FROM manifest)
WHERE k = (SELECT max(day) + 1 FROM manifest);

SELECT CAST(d AS DATE) AS missing_day
FROM range((SELECT max(day) FROM manifest) - INTERVAL 29 DAY,
           (SELECT max(day) FROM manifest) + INTERVAL 1 DAY, INTERVAL 1 DAY) AS t(d)
WHERE CAST(d AS DATE) NOT IN (SELECT day FROM manifest)
ORDER BY missing_day;

SELECT day, records FROM manifest ORDER BY day DESC LIMIT 14;
```

How to read it:

- A daily feed usually lands a few hours after the day ends, so the last day is normally 1 day old.
- Feeds keep whatever the bucket keeps. An old gap (`missing_days_in_history` above 0 but none in the last 30 days) usually means the feed was paused. Rate history on `days_in_a_row`, and report `unbroken_since`.
- A manifest with `records` at 0 is an empty day. Count it as missing.
- A new feed with a start date in the past replays the backfill in daily batches over hours or days, not always in date order. While it runs, missing days may only be late. Check again when it's done, or say in the report that the backfill was still running.
- On the one-time readiness feed, the manifests cover only the days asked for, so they say nothing about the ongoing feed. Don't rate check 1; mark it "not checked" and report the ongoing feed's settings (step 5 of the skill). Still run the queries above: they pick the day and catch days the readiness feed missed.

Set the day for checks 2 to 4 to the last day whose `records` is in line with the days before it.

## Copy one day

Checks 2 to 4 read one day of hits. Add up the sizes in that day's manifest (`grep File-Size manifests/<suite>_<day>.txt`), tell the user, and copy only that day:

```bash
mkdir -p day
gcloud storage cp 'gs://<bucket>/<path>/*<suite>_<day>*' ./day/
# or: aws s3 cp --profile <profile> s3://<bucket>/<path>/ ./day/ --recursive --exclude '*' --include '*<suite>_<day>*'
tar -xzf day/<suite>_<day>-lookup_data.tar.gz -C day column_headers.tsv event.tsv
```

The lookup file also holds large tables (browsers, operating systems, and so on); extract only the two names above. If `tar` can't find them, list the archive with `tar -tzf` and use the names it shows.

## Columns and events

Read the column names and check that the ones the checks need are in the feed. A feed holds only the columns chosen when it was set up. Replace `<search_column>` with the search phrase column, for example `post_evar12`:

```sql
SET VARIABLE cols = (SELECT string_split(trim(content, chr(10) || chr(13)), chr(9))
                     FROM read_text('day/column_headers.tsv'));

SELECT c AS needed_column, list_contains(getvariable('cols'), c) AS present
FROM unnest(['hit_time_gmt', 'post_visid_high', 'post_visid_low', 'visit_num', 'post_event_list',
             'post_product_list', 'post_page_url', 'post_referrer', '<search_column>',
             'exclude_hit', 'hit_source']) AS t(c);
```

- A missing column other than the last two: ask the customer to add it to the feed, and mark the checks it feeds as "not checked".
- `exclude_hit` and `hit_source` mark hits that Adobe drops from reports. When both are there, `<keep>` below is `exclude_hit = '0' AND hit_source NOT IN ('5', '7', '8', '9')`. When they aren't, `<keep>` is `true`; say in the report that excluded hits couldn't be filtered out.

Find the event codes. In the feed, events are numeric codes; custom event N is named `Custom Event N` in `event.tsv`. List the search event and the other events the merchant named (here event22 for search, event30 and event31 for two of the others):

```sql
SELECT code, name
FROM read_csv('day/event.tsv', delim = '\t', header = false, quote = '', escape = '',
              columns = {'code': 'VARCHAR', 'name': 'VARCHAR'})
WHERE name IN ('Purchase', 'Product View', 'Cart Add', 'Custom Event 22', 'Custom Event 30', 'Custom Event 31');
```

Then set the values, with the codes from that query and the answers from the merchant. Set `search_event` to `''` when the site has no search event; search page views then count as searches. `other_events` holds the codes of the other events (products shown on search results, filter or sort, pick up in store); set it to `[]::VARCHAR[]` when the merchant named none. An event the site records in a variable instead isn't counted here; mark it "not checked".

```sql
SET VARIABLE search_event = '221';
SET VARIABLE view_event   = '2';
SET VARIABLE cart_event   = '12';
SET VARIABLE buy_event    = '1';
SET VARIABLE other_events = ['229', '230'];
SET VARIABLE search_path  = '/search';
SET VARIABLE domain       = 'example.com';
```

## Checks 2 and 3: Search signal and required fields

Read the day once into a table of flags. It keeps product IDs and event codes but no visitor IDs, URLs, or phrases. Replace `<search_column>` (or with `NULL` when there is no search variable) and `<keep>`. The search parameter in the URL pattern (`q|search`) comes from the merchant's answer.

```sql
CREATE OR REPLACE VIEW hits AS
SELECT * FROM read_csv('day/*.tsv.gz', delim = '\t', header = false, quote = '', escape = '',
                       all_varchar = true, null_padding = true, ignore_errors = true,
                       names = getvariable('cols'));

CREATE OR REPLACE TABLE flags AS
WITH h AS (
  SELECT
    <keep>                                                                       AS kept,
    coalesce(post_visid_high, '') = '' OR coalesce(post_visid_low, '') = ''     AS no_visitor,
    coalesce(visit_num, '') = ''                                                 AS no_visit,
    try_cast(hit_time_gmt AS BIGINT) IS NULL                                     AS bad_time,
    ',' || regexp_replace(coalesce(post_event_list, ''), '[=:][^,]*', '', 'g') || ',' AS ev,
    regexp_extract_all(',' || coalesce(post_product_list, ''),
                       ',[^;,]*;\s*([^;,\s][^;,]*)', 1)                          AS pids,
    regexp_matches(coalesce(<search_column>, ''), '[[:alnum:]]')
      OR regexp_matches(coalesce(post_page_url, ''), '[?&](q|search)=[^&]')     AS has_phrase,
    contains(coalesce(post_page_url, ''), getvariable('search_path'))           AS on_search_page,
    ends_with(lower(regexp_extract(coalesce(post_referrer, ''), '^https?://([^/?#:]+)', 1)),
              getvariable('domain'))
      AND contains(coalesce(post_referrer, ''), getvariable('search_path'))     AS from_search
  FROM hits
)
SELECT kept, no_visitor, no_visit, bad_time, ev, pids, has_phrase, from_search,
  CASE WHEN getvariable('search_event') = '' THEN on_search_page
       ELSE contains(ev, ',' || getvariable('search_event') || ',') END        AS is_search,
  contains(ev, ',' || getvariable('view_event') || ',')                         AS is_view,
  contains(ev, ',' || getvariable('cart_event') || ',')                         AS is_cart,
  contains(ev, ',' || getvariable('buy_event') || ',')                          AS is_buy
FROM h;

SELECT count(*) AS rows_read,
       (SELECT records FROM manifest WHERE day = DATE '<day>') AS manifest_records,
       count(*) FILTER (WHERE kept) AS rows_kept
FROM flags;
```

`rows_read` should equal `manifest_records`. Fewer means rows didn't parse; report both numbers and rate checks 2 to 4 on what was read.

```sql
SELECT
  count(*) FILTER (WHERE is_search)                                    AS search_events,
  count(*) FILTER (WHERE is_search AND has_phrase)                     AS keyword_searches,
  count(*) FILTER (WHERE is_view AND from_search)                      AS views_from_search,
  count(*) FILTER (WHERE is_view AND from_search AND len(pids) > 0)    AS search_clicks,
  count(*) FILTER (WHERE is_cart)                                      AS cart_adds,
  count(*) FILTER (WHERE is_buy)                                       AS purchases,
  round(100 * avg(CASE WHEN no_visitor THEN 1 ELSE 0 END), 1)          AS pct_no_visitor,
  round(100 * avg(CASE WHEN no_visit THEN 1 ELSE 0 END), 1)            AS pct_no_visit,
  round(100 * avg(CASE WHEN bad_time THEN 1 ELSE 0 END), 1)            AS pct_bad_time,
  round(100 * count(*) FILTER (WHERE (is_view OR is_cart OR is_buy) AND len(pids) = 0)
            / nullif(count(*) FILTER (WHERE is_view OR is_cart OR is_buy), 0), 1) AS pct_product_events_no_product,
  round(100 * count(*) FILTER (WHERE is_view AND len(pids) = 0)
            / nullif(count(*) FILTER (WHERE is_view), 0), 1)           AS pct_views_no_product
FROM flags
WHERE kept;
```

Read the results this way:

| Measure | Where it comes from |
|---|---|
| Keyword searches | `keyword_searches` |
| Search clicks | `search_clicks`: product views whose referrer is a search results page on the site's own domain, with a product ID |
| Search clicks without a product | `views_from_search` minus `search_clicks` |
| Add to cart, purchases | `cart_adds`, `purchases` |
| Missing shopper, session, timestamp | `pct_no_visitor`, `pct_no_visit`, `pct_bad_time` |
| Product events without a product ID | `pct_product_events_no_product`; for the red rule, `pct_views_no_product` |

How to read it:

- The checks rate 7 days elsewhere; here they read one day. Multiply the day's counts by 7 to compare with the thresholds, and say so in the report. Choose a weekday when you can, since weekend traffic is often lower.
- `keyword_searches` near 0 while `search_events` is high usually means the wrong search variable. Check the variable with the merchant before rating it red.
- No search event and no hits on the search path means the search page isn't tagged, or the path is wrong.
- Visitor IDs come from `post_visid_high` and `post_visid_low`. Some feeds carry the Experience Cloud ID (`mcvisid`) instead; use that column if the two are missing.
- Product events without a product usually come from a page that fires the event without setting `s.products`.

The other events the onboarding team asks for, one row per code in `other_events`:

```sql
SELECT code, count(*) FILTER (WHERE kept AND contains(ev, ',' || code || ',')) AS hits
FROM flags, (SELECT unnest(getvariable('other_events')) AS code) AS c
GROUP BY code
ORDER BY code;
```

Report each with its day's count times 7, or as missing at 0. They don't change the ratings.

## Check 4: Catalog match

Match the product IDs in the flags table against the catalog IDs and the masters from step 3 of the skill. The count is one row per product, so an order with three products counts three times.

```sql
CREATE OR REPLACE TABLE cat AS
SELECT DISTINCT trim(id) AS id
FROM read_csv('catalog_ids.txt', header = false, columns = {'id': 'VARCHAR'},
              delim = '\t', quote = '', escape = '')
WHERE trim(id) <> '';

CREATE OR REPLACE TABLE master AS
SELECT DISTINCT trim(id) AS id
FROM read_csv('master_ids.txt', header = false, columns = {'id': 'VARCHAR'},
              delim = '\t', quote = '', escape = '')
WHERE trim(id) <> '';

CREATE OR REPLACE TABLE prod AS
WITH p AS (
  SELECT CASE WHEN is_buy THEN 'purchase' WHEN is_cart THEN 'cart add' ELSE 'product view' END AS event,
         trim(unnest(pids)) AS id
  FROM flags
  WHERE kept AND (is_view OR is_cart OR is_buy)
)
SELECT event, id, count(*) AS item_rows,
       id IN (SELECT id FROM cat)    AS hit,
       id IN (SELECT id FROM master) AS on_master
FROM p
WHERE id <> ''
GROUP BY event, id;

SELECT coalesce(event, 'all product events')                          AS event,
       sum(item_rows)                                                 AS item_rows,
       round(100 * coalesce(sum(item_rows) FILTER (WHERE hit), 0) / sum(item_rows), 1) AS pct_in_catalog,
       round(100 * coalesce(sum(item_rows) FILTER (WHERE on_master), 0) / sum(item_rows), 1) AS pct_on_master
FROM prod
GROUP BY GROUPING SETS ((event), ())
ORDER BY item_rows DESC;

SELECT id, sum(item_rows) AS item_rows FROM prod WHERE NOT hit
GROUP BY ALL ORDER BY item_rows DESC LIMIT 15;
```

When the match is under 90%, run the ID format check from [GA4_BIGQUERY.md](GA4_BIGQUERY.md) (Check 4, the query on the 200 most frequent misses); it works unchanged on this `prod` table.

How to read it:

- The product ID is the second field of each product in the product list (`category;product;quantity;price;events;eVars`). It's whatever the site sets in `s.products`: often the B2C Commerce product ID, sometimes a SKU or a variant ID.
- When the second field doesn't match but a merchandising eVar in the product list carries the B2C Commerce product ID, say which eVar; the onboarding team can use it.
- `pct_on_master` is the share sent with a master's ID. The onboarding team wants the variant's ID on cart adds, so report `cart add` under "Other events", and ask for the variant ID when it's over half. On product views a master ID is normal. The feed has no separate product click, so the variant check on product clicks is "not checked". With an empty `master_ids.txt` (a plain ID list), the whole variant check is "not checked".

## Clean up

Drop the view and delete the day's files:

```sql
DROP VIEW hits;
```

```bash
rm -r day
```

`readiness.duckdb` and the `manifests` folder hold no shopper data. The flags table keeps product IDs, event codes, and yes/no flags only.
