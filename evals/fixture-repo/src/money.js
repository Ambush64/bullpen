/** All amounts in this library are integer cents. */
export function addCents(...amounts) {
  return amounts.reduce((sum, amount) => sum + amount, 0);
}

/** 1230 -> "$12.30" */
export function formatCents(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

/** Splits a total into parts; the first parts take the remainder. */
export function splitCents(total, parts) {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new Error("parts must be a positive integer");
  }
  const base = Math.floor(total / parts);
  const remainder = total - base * parts;
  return Array.from({ length: parts }, (_, index) => base + (index < remainder ? 1 : 0));
}
