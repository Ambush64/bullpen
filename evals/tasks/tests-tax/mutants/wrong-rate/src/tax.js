export const TAX_RATES = { NL: 0.21, DE: 0.21, US: 0 };

export function taxFor(cents, region) {
  if (!Object.hasOwn(TAX_RATES, region)) {
    throw new Error(`unknown region: ${region}`);
  }
  return Math.round(cents * TAX_RATES[region]);
}
