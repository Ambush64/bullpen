import { orderTotal } from "./orders.js";

export function renderReceipt(order) {
  const lines = order.items.map(
    (item) => `${item.sku} x ${item.qty}  $${((item.qty * item.unitCents) / 100).toFixed(2)}`,
  );
  lines.push(`Subtotal: $${(order.subtotalCents / 100).toFixed(2)}`);
  if (order.discountCents > 0) {
    lines.push(`Discount: -$${(order.discountCents / 100).toFixed(2)}`);
  }
  lines.push(`Tax: $${(order.taxCents / 100).toFixed(2)}`);
  lines.push(`Shipping: $${(order.shippingCents / 100).toFixed(2)}`);
  lines.push(`Total: $${(orderTotal(order) / 100).toFixed(2)}`);
  return lines.join("\n");
}
