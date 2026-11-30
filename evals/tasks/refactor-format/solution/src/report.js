import { formatCents } from "./money.js";
import { orderTotal } from "./orders.js";

export function salesReport(orders) {
  const byRegion = {};
  let revenue = 0;
  for (const order of orders) {
    const total = orderTotal(order);
    revenue += total;
    byRegion[order.region] = (byRegion[order.region] ?? 0) + total;
  }
  const average = orders.length === 0 ? 0 : Math.round(revenue / orders.length);
  const lines = [
    `Orders: ${orders.length}`,
    `Revenue: ${formatCents(revenue)}`,
    `Average: ${formatCents(average)}`,
  ];
  for (const region of Object.keys(byRegion).sort()) {
    lines.push(`${region}: ${formatCents(byRegion[region])}`);
  }
  return lines.join("\n");
}
