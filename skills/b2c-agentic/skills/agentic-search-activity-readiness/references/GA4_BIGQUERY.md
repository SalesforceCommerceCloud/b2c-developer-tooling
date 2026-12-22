# Google Analytics 4 export in BigQuery

Checks for a Google Analytics 4 export in BigQuery with the `bq` CLI, plus DuckDB for the catalog match. Every query returns counts, percentages, dates, event names, or product IDs; none returns shopper data. Don't add queries that select raw rows.

Before you start:

- The dataset is the customer's own GA4 export, in the customer's Google Cloud project. It is usually named `analytics_<property-id>`, with one table per day (`events_YYYYMMDD`). Write it as `<project>.<dataset>` in the queries below, for example `my-project.analytics_123456`.
- The queries and tables below use GA4's recommended event names (`view_search_results`, `view_item_list`, `select_item`, `view_item`, `add_to_cart`, `purchase`). Where the merchant named others in step 2, use those instead.
- The storefront domain from step 2 goes in the `domain` parameter, for example `--parameter=domain::example.com`. It tells search result clicks on the site apart from visits that come from an outside search engine.
- The search results path from step 2 goes in the `search_path` parameter, for example `--parameter=search_path::/search`. Don't leave it empty: an empty path matches every page. When the merchant doesn't know it, search once on the storefront and read the path from the address bar.
- Queries run as jobs in a project the user can run jobs in, and that project pays for the bytes read: one of the customer's projects where the customer granted BigQuery Job User, or the user's own project. Pass it as `--project_id=<job-project>` on every `bq query` below; it's left out of the examples for length.
- Save each query to a file, then pass it with `"$(cat <file>)"`. GA4 SQL mixes backticks and single quotes, which break when pasted inline in the shell.
- Run every query with `--dry_run` first, tell the user how many bytes it reads, and wait for a yes. Then run it without `--dry_run`.

## Access check

Both commands are free. The first lists a few table names from the dataset; the second checks that the user can run jobs in the job project.

```bash
bq ls --max_results=3 <project>:<dataset>
bq query --use_legacy_sql=false --dry_run --project_id=<job-project> \
  'SELECT 1 FROM `<project>.<dataset>.INFORMATION_SCHEMA.TABLES` LIMIT 1'
```

- `Access Denied` or `Not found` on the first: the user has no read access to the dataset, or the name is wrong. Ask the customer for BigQuery Data Viewer on it.
- `bigquery.jobs.create` denied on the second: the user can't run jobs in that project. Use the user's own project, or ask the customer for BigQuery Job User on theirs.
- Don't run `bq show` on the dataset: it prints the dataset's sharing list, which holds the customer's staff emails.

## Check 1: Freshness and history

These read table metadata only.

```bash
cat > q_days.sql <<'SQL'
SELECT
  MIN(PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8)))                             AS first_day,
  MAX(PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8)))                             AS last_day,
  DATE_DIFF(CURRENT_DATE(), MAX(PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8))), DAY) AS days_old,
  DATE_DIFF(MAX(PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8))),
            MIN(PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8))), DAY) + 1        AS history_days,
  COUNT(*)                                                                     AS daily_tables,
  (SELECT COUNT(*) FROM `<project>.<dataset>.INFORMATION_SCHEMA.TABLES`
   WHERE STARTS_WITH(table_name, 'events_intraday_'))                          AS intraday_tables
FROM `<project>.<dataset>.INFORMATION_SCHEMA.TABLES`
WHERE REGEXP_CONTAINS(table_name, r'^events_[0-9]{8}$')
SQL
bq query --use_legacy_sql=false --dry_run "$(cat q_days.sql)"
bq query --use_legacy_sql=false "$(cat q_days.sql)"
```

Days missing in the 30 days up to the last day:

```bash
cat > q_missing.sql <<'SQL'
WITH d AS (
  SELECT PARSE_DATE('%Y%m%d', SUBSTR(table_name, 8)) AS day
  FROM `<project>.<dataset>.INFORMATION_SCHEMA.TABLES`
  WHERE REGEXP_CONTAINS(table_name, r'^events_[0-9]{8}$')
)
SELECT day AS missing_day
FROM UNNEST(GENERATE_DATE_ARRAY(
  DATE_SUB((SELECT MAX(day) FROM d), INTERVAL 29 DAY), (SELECT MAX(day) FROM d))) AS day
WHERE day NOT IN (SELECT day FROM d)
ORDER BY day
SQL
```

Events per day for the last 14 daily tables, from metadata. A sudden drop usually means tracking broke:

```bash
cat > q_daily.sql <<'SQL'
SELECT table_id, row_count AS events
FROM `<project>.<dataset>.__TABLES__`
WHERE REGEXP_CONTAINS(table_id, r'^events_[0-9]{8}$')
ORDER BY table_id DESC
LIMIT 14
SQL
```

How to read it:

- Daily tables usually land the next day, sometimes later, so the latest day is normally 1 to 2 days old.
- `intraday_tables` above 0 means the streaming export is on; freshness is fine even when the daily tables lag.
- Under 90 days of history usually has one of two causes. Either the export was linked recently (it starts when the property is linked, and GA4 doesn't export the days before), so the customer can only wait. Or the dataset deletes old tables after a set time (a table expiration; the BigQuery sandbox sets 60 days), which the customer can turn off. Report the span either way.
- Daily tables that stop while the site still has traffic can mean the daily export was paused. A standard (not 360) GA4 property can send at most 1 million events a day to the daily export; one that keeps going over has the daily export paused, and the paused days aren't exported later. Check the event counts in the days before the stop and ask the customer. The streaming export has no event limit.

Set the window to the latest 7 daily tables. For example, if the last day is 2026-12-06, use `start` 20261130 and `end` 20261206.

## Checks 2 and 3: Search signal and required fields

One query covers both, grouped by platform and event name. A page is a search results page when its URL contains `search_path` or has the search parameter, so a site with the phrase in the path (for example `/search/jam`) is counted too. The search parameter in the patterns (`q|search`) comes from the merchant's answer; Google Analytics' own site search detection uses `q`, `s`, `search`, `query`, and `keyword`.

This query reads most of each daily table, so it costs far more than the others: on a site with about 12 million events a day, about 18 GB per day. If the dry run shows more than 50 GB, offer one day first (set `start` and `end` to the same day), and run the full window only if the user agrees.

```bash
cat > q_events.sql <<'SQL'
WITH e AS (
  SELECT
    platform,
    event_name,
    event_timestamp,
    user_pseudo_id,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'ga_session_id') AS session_id,
    ARRAY_LENGTH(items) = 0 AS no_items,
    (SELECT value.string_value FROM UNNEST(event_params) WHERE key = 'search_term') IS NOT NULL AS has_term,
    IFNULL((SELECT value.string_value FROM UNNEST(event_params) WHERE key = 'page_location'), '') AS location,
    IFNULL((SELECT value.string_value FROM UNNEST(event_params) WHERE key = 'page_referrer'), '') AS referrer,
    LOWER(IFNULL((SELECT value.string_value FROM UNNEST(event_params) WHERE key = 'item_list_name'),
                 (SELECT ANY_VALUE(item_list_name) FROM UNNEST(items)))) LIKE '%search%' AS search_list
  FROM `<project>.<dataset>.events_*`
  WHERE _TABLE_SUFFIX BETWEEN @start AND @end
),
f AS (
  SELECT *,
    REGEXP_CONTAINS(location, r'[?&](q|search)=[^&]') AS url_phrase,
    STRPOS(location, @search_path) > 0
      OR REGEXP_CONTAINS(location, r'[?&](q|search)=[^&]')
      OR IFNULL(search_list, FALSE) AS on_search,
    ENDS_WITH(IFNULL(NET.HOST(referrer), ''), @domain)
      AND (STRPOS(referrer, @search_path) > 0
           OR REGEXP_CONTAINS(referrer, r'[?&](q|search)=[^&]')) AS from_search
  FROM e
),
-- Product views from search at most 30 seconds after a search click with a product, same session
dup AS (
  SELECT platform, event_name,
    COUNTIF(after_click)                  AS after_click,
    COUNTIF(after_click AND NOT no_items) AS after_click_with_items
  FROM (
    SELECT platform, event_name, no_items,
      COUNTIF(event_name = 'select_item') OVER (
        PARTITION BY user_pseudo_id, session_id ORDER BY event_timestamp
        RANGE BETWEEN 30000000 PRECEDING AND CURRENT ROW) > 0 AS after_click
    FROM f
    WHERE user_pseudo_id IS NOT NULL AND session_id IS NOT NULL
      AND ((event_name = 'select_item' AND on_search AND NOT no_items)
        OR (event_name = 'view_item' AND from_search))
  )
  WHERE event_name = 'view_item'
  GROUP BY platform, event_name
),
a AS (
  SELECT
    platform,
    event_name,
    COUNT(*)                                              AS events,
    COUNTIF(has_term OR url_phrase)                       AS with_phrase,
    COUNTIF(on_search)                                    AS on_search,
    COUNTIF(on_search AND NOT no_items)                   AS on_search_with_items,
    COUNTIF(from_search)                                  AS from_search,
    COUNTIF(from_search AND NOT no_items)                 AS from_search_with_items,
    ROUND(100 * AVG(IF(user_pseudo_id IS NULL, 1, 0)), 1) AS pct_no_user,
    ROUND(100 * AVG(IF(session_id IS NULL, 1, 0)), 1)     AS pct_no_session,
    ROUND(100 * AVG(IF(no_items, 1, 0)), 1)               AS pct_no_items
  FROM f
  GROUP BY platform, event_name
)
SELECT
  platform, event_name, events, with_phrase, on_search, on_search_with_items,
  from_search - IFNULL(after_click, 0)                      AS from_search_no_click,
  from_search_with_items - IFNULL(after_click_with_items, 0) AS from_search_no_click_with_items,
  pct_no_user, pct_no_session, pct_no_items
FROM a LEFT JOIN dup USING (platform, event_name)
ORDER BY platform, events DESC
SQL
bq query --use_legacy_sql=false --dry_run --max_rows=1000 \
  --parameter=start::20261130 --parameter=end::20261206 --parameter=domain::example.com \
  --parameter=search_path::/search "$(cat q_events.sql)"
```

Read the results this way, per platform:

| Measure | Where it comes from |
|---|---|
| Search events | `view_search_results`, or the site's own search event (for example `search`); scan the event names once to find it |
| Keyword searches | `with_phrase` on the search event |
| Search clicks | `on_search_with_items` on `select_item`, plus `from_search_no_click_with_items` on `view_item` |
| Search clicks without a product | `on_search` minus `on_search_with_items` on `select_item`, plus `from_search_no_click` minus `from_search_no_click_with_items` on `view_item` |
| Add to cart, purchases | `events` on `add_to_cart` and `purchase` |
| Search pages recorded as page views | `on_search` on `page_view`, when the site has no search event of any name |
| Missing shopper or session | `pct_no_user`, `pct_no_session` on those events |
| Missing products | `pct_no_items` on `select_item`, `view_item`, `add_to_cart`, `purchase` |
| Products shown on search results (other events) | `on_search_with_items` on `view_item_list`, or on the search event when it carries items |
| Filter or sort, pick up in store (other events) | `events` on the names the merchant gave in step 2 |
| Session start, page view | `events` on `session_start` and `page_view`. GA4 collects both automatically, so missing ones point at a custom setup |

How to read it:

- `platform` is `WEB`, `IOS`, or `ANDROID`. One export often holds the website and the apps, and a healthy app can hide a broken website in the totals. Rate each platform with at least 10% of the product events, give each check the worst rating among them, and say which platform caused it.
- One click on a search result usually sends `select_item` on the results page, then `view_item` on the product page with the results page as the referrer. So `from_search_no_click` leaves out product views that come at most 30 seconds after a search click with a product in the same session, and each click counts once. Events without a shopper or session ID can't be matched, so they all count.
- App events have no page URL, so app search clicks show up only when the app names the list in `item_list_name` (for example "Search Results"). When `on_search` is 0 on an app's `select_item`, list that app's search clicks under "Not checked" rather than rating them red.
- No search event of any name (neither `view_search_results` nor the site's own) but many `page_view` events on search pages means site search tracking is off. Ask the customer to turn on site search in Enhanced Measurement with their search parameter, or to send the event themselves. A site that sends its own search event with the phrase in `search_term` is fine.
- Click and product view events without items carry no product. Over half missing usually means the ecommerce events aren't implemented on those pages. If the product page URL contains the product ID (ask the merchant, or look at the site), note it in the report: the onboarding team can sometimes read the ID from the URL. The rating stays the same.
- Missing `user_pseudo_id` or `ga_session_id` on a site with a consent banner usually comes from shoppers who declined analytics cookies. Report the share; ask the customer whether consent mode is on.
- No `user_pseudo_id` column at all, or a different event model, means a custom implementation. Rate what you can and say what couldn't be checked.
- Other events don't change the ratings. Report each one's count on the rated platforms, or say it's missing. When the merchant gave no name for filter, sort, or pick up in store, look for a likely one in the event names and confirm it with the merchant; otherwise mark it "not checked".

## Check 4: Catalog match

Export the product IDs with their counts (product IDs only). The count is one row per item, so an order with three products counts three times; the match rate below uses that weight. Replace the event names with the site's own where the merchant named others in step 2.

```bash
cat > q_items.sql <<'SQL'
SELECT event_name, item.item_id AS id, COUNT(*) AS item_rows
FROM `<project>.<dataset>.events_*`, UNNEST(items) AS item
WHERE _TABLE_SUFFIX BETWEEN @start AND @end
  AND event_name IN ('select_item', 'view_item', 'add_to_cart', 'purchase')
GROUP BY event_name, id
SQL
bq query --use_legacy_sql=false --dry_run \
  --parameter=start::20261130 --parameter=end::20261206 "$(cat q_items.sql)"
bq query --use_legacy_sql=false --format=csv --max_rows=1000000 \
  --parameter=start::20261130 --parameter=end::20261206 "$(cat q_items.sql)" > ga4_items.csv
wc -l < ga4_items.csv
```

If the line count reaches the `--max_rows` limit, raise it and run again.

Then match in DuckDB in the working folder (`duckdb readiness.duckdb`), with the catalog IDs and the masters from step 3 of the skill:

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
SELECT event_name AS event, trim(id) AS id, item_rows,
       trim(id) IN (SELECT id FROM cat)    AS hit,
       trim(id) IN (SELECT id FROM master) AS on_master
FROM read_csv('ga4_items.csv', header = true,
              columns = {'event_name': 'VARCHAR', 'id': 'VARCHAR', 'item_rows': 'BIGINT'})
WHERE id IS NOT NULL AND trim(id) <> '';

SELECT coalesce(event, 'all product events')                          AS event,
       sum(item_rows)                                                 AS item_rows,
       round(100 * coalesce(sum(item_rows) FILTER (WHERE hit), 0) / sum(item_rows), 1) AS pct_in_catalog,
       round(100 * coalesce(sum(item_rows) FILTER (WHERE on_master), 0) / sum(item_rows), 1) AS pct_on_master
FROM prod
GROUP BY GROUPING SETS ((event), ())
ORDER BY item_rows DESC;
```

The product IDs that miss most:

```sql
SELECT id, sum(item_rows) AS item_rows FROM prod WHERE NOT hit
GROUP BY ALL ORDER BY item_rows DESC LIMIT 15;
```

When the match is under 90%, look for an ID format difference on the 200 most frequent misses:

```sql
WITH miss AS (
  SELECT id, sum(item_rows) AS item_rows FROM prod WHERE NOT hit
  GROUP BY ALL ORDER BY item_rows DESC LIMIT 200
)
SELECT
  count(*)                                                                    AS top_misses,
  count(*) FILTER (WHERE lower(id) IN (SELECT lower(id) FROM cat))            AS match_ignoring_case,
  count(*) FILTER (WHERE ltrim(id, '0') IN (SELECT ltrim(id, '0') FROM cat))  AS match_ignoring_leading_zeros,
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM cat
    WHERE starts_with(cat.id, miss.id) OR starts_with(miss.id, cat.id)))     AS match_with_prefix_or_suffix
FROM miss;
```

How to read it:

- GA4 `item_id` is whatever the site sends. Sites often send a SKU, a variant ID, or an ID with a color suffix. The catalog IDs include masters and variants, so either level matches; a suffix or a different SKU scheme doesn't.
- `pct_on_master` is the share sent with a master's ID. The onboarding team wants the variant's ID on `select_item` and `add_to_cart`, so report those two under "Other events", and ask for the variant ID when either is over half. On `view_item` a master ID is normal. With an empty `master_ids.txt` (a plain ID list), the variant check is "not checked".
- 95% or more missing almost always means the wrong property, the wrong catalog, or a different ID format.
- When `item_id` doesn't match but the site puts the B2C Commerce product ID in another item field (for example `item_variant`), say which field; the onboarding team can use it.
