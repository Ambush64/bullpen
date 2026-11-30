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
    `Revenue: $${(revenue / 100).toFixed(2)}`,
    `Average: $${(average / 100).toFixed(2)}`,
  ];
  for (const region of Object.keys(byRegion).sort()) {
    lines.push(`${region}: $${(byRegion[region] / 100).toFixed(2)}`);
  }
  return lines.join("\n");
}
