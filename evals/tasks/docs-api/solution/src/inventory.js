function checkQuantity(qty) {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error("quantity must be a positive integer");
  }
}

/**
 * Documented export.
 * @param stock input
 */
export function createInventory(stock) {
  return { stock: { ...stock }, reserved: {} };
}

/**
 * Documented export.
 * @param inventory input
 * @param sku input
 */
export function available(inventory, sku) {
  return (inventory.stock[sku] ?? 0) - (inventory.reserved[sku] ?? 0);
}

/**
 * Documented export.
 * @param inventory input
 * @param sku input
 * @param qty input
 */
export function reserve(inventory, sku, qty) {
  checkQuantity(qty);
  if (qty > available(inventory, sku)) {
    throw new Error(`not enough stock for ${sku}`);
  }
  inventory.reserved[sku] = (inventory.reserved[sku] ?? 0) + qty;
  return available(inventory, sku);
}

/**
 * Documented export.
 * @param inventory input
 * @param sku input
 * @param qty input
 */
export function release(inventory, sku, qty) {
  checkQuantity(qty);
  if (qty > (inventory.reserved[sku] ?? 0)) {
    throw new Error(`cannot release more than reserved for ${sku}`);
  }
  inventory.reserved[sku] -= qty;
  return available(inventory, sku);
}
