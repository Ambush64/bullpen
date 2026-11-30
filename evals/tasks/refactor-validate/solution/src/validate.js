export function assertPositiveInt(qty) {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error("quantity must be a positive integer");
  }
}
