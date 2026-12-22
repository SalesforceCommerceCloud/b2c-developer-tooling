---
name: b2c-order-failure-triage
description: Find and investigate FAILED B2C Commerce orders, quantify their share of orders, and correlate failed inputs with logs and jobs. Covers counting failed orders with the Metrics API, sampling the Admin Orders list, and its status-filter limits.
---

# Failed-order triage

Use when the user needs failed order records, counts, affected products, or an
explanation of why a group of orders failed. Broader "checkout is down" symptoms
start with `b2c-checkout-triage`; some checkout failures create no order at all.

## Scope and impact

Resolve instance/site with `config_inspect` (CLI: `b2c setup inspect`). Fix UTC
`from`/`to` boundaries and a comparison period. Ask for missing site/window;
do not use a demo default. Record impact and owner under the team's incident
process. Counts describe orders the platform created, not all checkout attempts
or conversion.

## Access and tools

Any source below can be refused for this client or user. Check each when you
first use it. If one is refused, record the gap and use another. When no source
for a check answers, report that the check could not be made and name the access
it needs; don't assume the result
([access checks](skill://b2c-ops/b2c-production-triage/references/signal-joins.md#check-what-is-available-first)).

| Need                             | Toolkit path                                                                                                                                                                                            | Important limit                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Count failed orders and onset    | `metrics_get` `category: "sales"`, metric `orders`, the series tagged `orderStatus: failed`; CLI `b2c metrics`                                                                                          | Per minute, all sites combined, at most one day per call. Closed beta; access varies.                                                                                        |
| Sample failed order records      | Code mode `codemode.run("builtin/order-status-sample", {from, to, siteId})` (Admin Orders list)                                                                                                         | The list has no `failed` status filter and no total; the snippet pages it and counts statuses. Whether the list includes failed orders is not yet verified (see the recipe). |
| One known order                  | Code mode Admin Orders `getOrder` by order number, returning selected fields                                                                                                                            | Responses hold customer and payment data; return only the fields you need.                                                                                                   |
| Failure reason and correlation   | `logs_search` by order number or the integration's logger category, then the entry's `requestId`. Without the Logs API: `logs_list_files` -> discovered integration prefix -> bounded `logs_get_recent` | Script loggers write under `custom`; error/customerror file defaults can miss the payment integration.                                                                       |
| Suspect product/custom attribute | Code-mode Admin reads; live schema expansion when the field is unknown                                                                                                                                  | Compare selected fields on known failed/healthy IDs; Shopper execution is unsupported.                                                                                       |
| Suspected data writer            | [b2c-job-health](skill://b2c-ops/b2c-job-health/SKILL.md)                                                                                                                                               | Inspect the execution log and actual data effects, not just job status.                                                                                                      |

Read the [failed-order recipe](references/order-evidence.md) before counting: it
gives the metric reads, the list's observed limits, and how to read each fault.
For code mode, first read `skill://mcp/b2c-mcp-scapi/SKILL.md`. Do not deploy an
OrderMgr endpoint or Custom API to get order access.

## Checks and decisions

1. Count failed and placed orders from the `sales` `orders` series for the same
   window, and the same-length window before it. Report
   `failed / (placed + failed)`. If either series can't be read, the share is
   unknown. Metrics can't split by site; say so when the user asked about one site.
2. Find onset as the first minute the failed series rises above the comparison
   window, not the earliest failed order you happen to find.
3. Sample at most 10 failed orders: order number, creation time, status, and
   product IDs. Omit customer/payment fields. Label product frequencies as a
   sample and count each product once per order. If the sample has no failed
   orders while the metric counts some, the list did not return them: report that
   and take order numbers from logs instead.
4. Correlate order numbers, request IDs and timestamps with integration logs. Test
   whether failures cluster by input, provider response, region, or change window.
   Do not infer a payment decline solely from the order's FAILED status.
5. Compare one healthy input before blaming an attribute. If a job writes the
   suspect field, inspect its log and persisted data. Keep failed stages,
   sampling limits, alternative causes, and missing access explicit.

## Mitigation and recovery

Investigation does not authorize changing order status, reprocessing orders,
retrying charges, refunding, rerunning integrations, or changing access.
Before authorized intervention, establish duplicate-charge/message risks and
partial effects. Verify new outcomes over an equivalent interval: the failed
series should return to its baseline. Old FAILED records need not disappear for
recovery to be real.

## Escalation and handoff

Provide site/window, failed and placed counts, sample size and order numbers,
recurring error, affected input, suspected writer/component, limitations, and the
next owner. Route to the administrator, developer, integration provider, or
Salesforce Support using the
[case template](skill://b2c-ops/b2c-production-triage/references/escalation.md).
Missing Metrics or Orders access is a targeted administrator request, not
evidence of no failures. Case submission and other external communication
require authorization.
