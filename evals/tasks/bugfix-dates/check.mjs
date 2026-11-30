import assert from "node:assert/strict";
import { check, importFrom, pristineTests } from "../_lib/check.mjs";

await check(async (dir) => {
  const { addBusinessDays, deliveryEstimate, HOLIDAYS } = await importFrom(dir, "src/dates.js");
  assert.equal(addBusinessDays("2026-12-04", 1), "2026-12-07", "Saturday must be skipped");
  assert.equal(addBusinessDays("2026-12-24", 1, HOLIDAYS), "2026-12-28", "holidays");
  assert.equal(addBusinessDays("2026-12-31", 2, HOLIDAYS), "2027-01-05", "new year");
  assert.equal(addBusinessDays("2026-12-05", 0), "2026-12-05", "zero days");
  assert.equal(deliveryEstimate({ region: "US" }, "2026-12-23"), "2027-01-05", "estimate");
  pristineTests(dir);
});
