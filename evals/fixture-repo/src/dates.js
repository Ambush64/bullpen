const DELIVERY_DAYS = { NL: 2, DE: 3, US: 7 };

export const HOLIDAYS = ["2026-12-25", "2026-12-26", "2027-01-01"];

function isWeekend(date) {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

/** The n-th business day after isoDate, skipping weekends and holidays. */
export function addBusinessDays(isoDate, n, holidays = []) {
  if (n < 0) {
    throw new RangeError("days must not be negative");
  }
  const date = new Date(`${isoDate}T00:00:00Z`);
  let remaining = n;
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (isWeekend(date) || holidays.includes(isoDay(date))) continue;
    remaining -= 1;
  }
  return isoDay(date);
}

export function deliveryEstimate(order, isoDate) {
  return addBusinessDays(isoDate, DELIVERY_DAYS[order.region], HOLIDAYS);
}
