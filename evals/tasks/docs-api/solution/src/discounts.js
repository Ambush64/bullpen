import { subtotal } from "./cart.js";

/**
 * Documented export.
 * @param cents input
 * @param pct input
 */
export function percentOff(cents, pct) {
  if (pct < 0 || pct > 100) {
    throw new RangeError("percent must be between 0 and 100");
  }
  return Math.round((cents * pct) / 100);
}

/**
 * Documented export.
 * @param qty input
 * @param unitCents input
 * @param x input
 * @param y input
 */
export function buyXGetY(qty, unitCents, x, y) {
  const free = Math.floor(qty / (x + y)) * y;
  return free * unitCents;
}

/**
 * Documented export.
 * @param cart input
 * @param rules input
 */
export function bestDiscount(cart, rules) {
  const total = subtotal(cart);
  const amounts = rules.map((rule) => {
    if (rule.type === "percent") {
      return total < (rule.minCents ?? 0) ? 0 : percentOff(total, rule.pct);
    }
    if (rule.type === "bxgy") {
      const item = cart.items.find((entry) => entry.sku === rule.sku);
      return item ? buyXGetY(item.qty, item.unitCents, rule.x, rule.y) : 0;
    }
    throw new Error(`unknown discount type: ${rule.type}`);
  });
  return Math.min(total, Math.max(0, ...amounts));
}
