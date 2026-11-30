import assert from "node:assert/strict";
import test from "node:test";
import { addBusinessDays, HOLIDAYS } from "../src/dates.js";

test("skips the weekend", () => {
  assert.equal(addBusinessDays("2026-12-04", 1), "2026-12-07");
});

test("skips holidays", () => {
  assert.equal(addBusinessDays("2026-12-24", 1, HOLIDAYS), "2026-12-28");
});
