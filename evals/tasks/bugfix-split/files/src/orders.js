import { subtotal } from "./cart.js";
import { bestDiscount } from "./discounts.js";
import { splitCents } from "./money.js";
import { shippingFor } from "./shipping.js";
import { taxFor } from "./tax.js";

const WEIGHT_PER_ITEM_GRAMS = 500;

export function createOrder(cart, region, rules = []) {
  for (const item of cart.items) {
    if (!Number.isInteger(item.qty) || item.qty <= 0) {
      throw new Error("quantity must be a positive integer");
    }
  }
  const subtotalCents = subtotal(cart);
  const discountCents = bestDiscount(cart, rules);
  const net = subtotalCents - discountCents;
  const units = cart.items.reduce((sum, item) => sum + item.qty, 0);
  return {
    items: cart.items.map((item) => ({ ...item })),
    region,
    subtotalCents,
    discountCents,
    taxCents: taxFor(net, region),
    shippingCents: shippingFor(units * WEIGHT_PER_ITEM_GRAMS, region, net),
  };
}

export function orderTotal(order) {
  return order.subtotalCents - order.discountCents + order.taxCents + order.shippingCents;
}

export function installments(order, count) {
  const total = orderTotal(order);
  const shares = splitCents(total, count);
  shares[shares.length - 1] += total % count;
  return shares;
}

export function describeOrder(order) {
  const units = order.items.reduce((sum, item) => sum + item.qty, 0);
  return `${units} items to ${order.region}: $${(orderTotal(order) / 100).toFixed(2)}`;
}
