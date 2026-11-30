import { formatCents } from "./money.js";
import { orderTotal } from "./orders.js";

export function renderReceipt(order) {
  const lines = order.items.map(
    (item) => `${item.sku} x ${item.qty}  ${formatCents(item.qty * item.unitCents)}`,
  );
  lines.push(`Subtotal: ${formatCents(order.subtotalCents)}`);
  if (order.discountCents > 0) {
    lines.push(`Discount: -${formatCents(order.discountCents)}`);
  }
  lines.push(`Tax: ${formatCents(order.taxCents)}`);
  lines.push(`Shipping: ${formatCents(order.shippingCents)}`);
  lines.push(`Total: ${formatCents(orderTotal(order))}`);
  return lines.join("\n");
}
