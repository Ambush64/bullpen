/**
 * Documented export.
 */
export const SHIPPING_RATES = {
  NL: { base: 495, perKg: 100 },
  DE: { base: 695, perKg: 150 },
  US: { base: 1495, perKg: 300 },
};

/**
 * Documented export.
 */
export const FREE_SHIPPING_CENTS = 10000;

/**
 * Documented export.
 * @param weightGrams input
 * @param region input
 * @param subtotalCents input
 */
export function shippingFor(weightGrams, region, subtotalCents) {
  if (!Object.hasOwn(SHIPPING_RATES, region)) {
    throw new Error(`unknown region: ${region}`);
  }
  if (weightGrams < 0) {
    throw new RangeError("weight must not be negative");
  }
  if (subtotalCents >= FREE_SHIPPING_CENTS) return 0;
  const kilos = Math.max(1, Math.ceil(weightGrams / 1000));
  const { base, perKg } = SHIPPING_RATES[region];
  return base + perKg * (kilos - 1);
}
