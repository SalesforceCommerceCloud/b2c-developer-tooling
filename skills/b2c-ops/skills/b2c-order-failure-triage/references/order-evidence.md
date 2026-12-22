# Failed-order recipe

## What each source shows

| Question                   | Source                                                                 | Observed behavior                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How many failed, and since | Metrics API `sales` metric `orders`                                    | One series per `orderStatus` tag: `placed`, `failed`, `cancelled`. Values per minute, all sites combined. A window over one day is rejected. The failed and cancelled series share the id `orders`, so read `tags.orderStatus`, never the id or the series order. On a tested tenant the placed sum matched the Admin Orders count for the same day. |
| Which orders               | Admin Orders list (`getOrders`), through `builtin/order-status-sample` | `siteId` is required. `status` accepts only `new`, `completed` and `cancelled`; `failed` and `created` return 400. No total, at most 200 per page, and `offset + limit` can't exceed 10000. Records include customer and payment fields.                                                                                                             |
| One order                  | Admin Orders `getOrder` by order number                                | Unknown numbers return 404 `order-not-found`.                                                                                                                                                                                                                                                                                                        |
| Why                        | Logs API, or WebDAV log files                                          | Payment and other integrations log under `custom` categories; search by order number, then by the entry's `requestId`.                                                                                                                                                                                                                               |

`exportStatus: failed` means the order's export to a downstream system failed. It
is not a FAILED order: on a tested tenant, ordinary `new` orders all had it. Don't
use the `exportStatus` filter to find failed orders.

CIP/CCAC is not evidence of the failed-order population: its reporting model,
ingestion delay and coverage differ.

## Count and share

Call `metrics_get` with `category: "sales"` and fixed UTC `from`/`to` no more
than 24 hours apart (CLI: `b2c metrics`). Sum the `orders` series by
`tags.orderStatus`. Repeat for a comparison window of the same length.

- Share: `failed / (placed + failed)`. A failed order never reaches placed, so
  this is the share of created orders that failed. It can't see checkout
  attempts that created no order.
- Onset: the first minute the failed series rises above the comparison window.
- A failed series with no points while the placed series has points means no
  failed orders were recorded in the window. If the placed series is empty too,
  the metric has no data for the window; that's unknown, not zero.
- The metric covers all sites. For one site, use the sample or logs, and say the
  count is not site-specific.

## Sample order records

Read `skill://mcp/b2c-mcp-scapi/SKILL.md` first. Then, in `scapi_execute`:

```js
async () =>
  codemode.run('builtin/order-status-sample', {
    from: 'FROM',
    to: 'TO',
    siteId: 'SITE_ID',
  });
```

It pages the list newest first, counts every status it sees (`statusCounts`),
and returns up to 10 `failed` or `created` orders with only order number, status,
creation time, payment and export status, and product IDs. `complete: false`
means it stopped at `maxOrders` (default 2000); continue from `nextOffset` or
narrow the window. A `note` says the window holds more than the 10000 orders the
list can page.

The list's coverage of FAILED orders is not verified: on tenants with no failed
orders it returned only placed statuses. If `statusCounts` has no `failed` while
the metric counts failed orders in the same window, the list doesn't return them.
Report that, then take order numbers from integration logs and read each order
with `getOrder`, returning only the fields you need.

Don't read or return email, addresses, or payment instruments. Count a product
once per sampled order; label the sample size. Don't crawl historical orders by
default.

## Errors and interpretation

Check HTTP success and the expected fields for **every** call. Report failed
stages and keep the results you have. A failed call is unknown, never zero.

- 400 "The string constraint ... was violated by value 'failed'": the `status`
  filter doesn't accept that value. Drop the filter; don't retry it.
- 400 "The sum of offset and limit parameters cannot be more than 10000": narrow
  the window.
- 400 on `metrics_get` saying the window exceeds the 1-day maximum: split it.
- 401: inspect the actual auth fault or expiry; don't print tokens.
- 403 or a missing-scope error: the Admin Orders reads need `sfcc.orders`, and
  the Metrics API needs `sfcc.metrics`. Other 403s need their own reading.
- Successful zero matches: tell apart no failed orders in the window, a wrong
  site or window, and missing metric data.
