/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/* eslint-disable @typescript-eslint/no-unused-expressions -- Stored function expression, evaluated by code mode. */
async (input) => {
  const {from, to} = input;
  if (Date.parse(from) >= Date.parse(to)) throw new Error('from must precede to.');
  // The list has no total and no filter for failed or created orders; page it and count statuses.
  // It also returns customer and payment fields, so only safe fields leave this function.
  const maxOrders = input.maxOrders ?? 2000;
  const sampleSize = input.sampleSize ?? 10;
  const sampleStatuses = input.sampleStatuses ?? ['failed', 'created'];
  const statusCounts = {};
  const samples = [];
  let offset = input.offset ?? 0;
  let scanned = 0;
  let complete = false;
  let oldestScanned;
  while (scanned < maxOrders) {
    // The API rejects offset + limit above 10000.
    const limit = Math.min(200, maxOrders - scanned, 10_000 - offset);
    if (limit < 1) break;
    const query = {creationDateFrom: from, creationDateTo: to, sortBy: 'creation_date', sortOrder: 'desc', limit, offset};
    if (input.siteId) query.siteId = input.siteId;
    // eslint-disable-next-line no-await-in-loop -- pages depend on the previous page's length.
    const r = await scapi.request({method: 'GET', path: '/checkout/orders/v1/organizations/{organizationId}/orders', query});
    if (!r.ok) return {stage: 'list', offset, scanned, statusCounts, ...r};
    const orders = r.data?.data ?? [];
    for (const order of orders) {
      statusCounts[order.status] = (statusCounts[order.status] ?? 0) + 1;
      oldestScanned = order.creationDate;
      if (samples.length < sampleSize && sampleStatuses.includes(order.status)) {
        samples.push({
          orderNo: order.orderNo,
          status: order.status,
          creationDate: order.creationDate,
          paymentStatus: order.paymentStatus,
          exportStatus: order.exportStatus,
          productIds: [...new Set((order.productItems ?? []).map((item) => item.productId))],
        });
      }
    }
    scanned += orders.length;
    offset += orders.length;
    if (orders.length < limit) {
      complete = true;
      break;
    }
  }
  return {
    from,
    to,
    scanned,
    complete,
    nextOffset: complete ? null : offset,
    ...(!complete && offset >= 10_000 ? {note: 'The API pages at most 10000 orders; narrow the window.'} : {}),
    oldestScanned,
    statusCounts,
    samples,
  };
}
