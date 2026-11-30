import assert from "node:assert/strict";
import test from "node:test";
import { addBusinessDays, deliveryEstimate } from "../src/dates.js";

test("counts business days", () => {
  assert.equal(addBusinessDays("2026-11-30", 2), "2026-12-02");
  assert.throws(() => addBusinessDays("2026-11-30", -1), /negative/);
});

test("estimates delivery", () => {
  assert.equal(deliveryEstimate({ region: "NL" }, "2026-11-30"), "2026-12-02");
});
