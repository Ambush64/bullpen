export const TAX_RATES = { NL: 0.21, DE: 0.19, US: 0 };

export function taxFor(cents, region) {
  if (!(region in TAX_RATES)) {
    throw new Error(`unknown region: ${region}`);
  }
  return Math.round(cents * TAX_RATES[region]);
}
