import { formatCents } from "./money.js";

export function createCart() {
  return { items: [] };
}

export function addItem(cart, sku, qty, unitCents) {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error("quantity must be a positive integer");
  }
  const existing = cart.items.find((item) => item.sku === sku);
  if (existing) existing.qty += qty;
  else cart.items.push({ sku, qty, unitCents });
  return cart;
}

export function removeItem(cart, sku) {
  cart.items = cart.items.filter((item) => item.sku !== sku);
  return cart;
}

export function subtotal(cart) {
  return cart.items.reduce((sum, item) => sum + item.qty * item.unitCents, 0);
}

export function describeCart(cart) {
  return cart.items
    .map((item) => `${item.qty} x ${item.sku} @ ${formatCents(item.unitCents)}`)
    .join("\n");
}
