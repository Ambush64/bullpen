import assert from "node:assert/strict";
import test from "node:test";
import { taxFor } from "../src/tax.js";

test("charges each region's rate", () => {
  assert.equal(taxFor(1000, "NL"), 210);
  assert.equal(taxFor(1000, "DE"), 190);
  assert.equal(taxFor(1000, "US"), 0);
});

test("rounds to the nearest cent", () => {
  assert.equal(taxFor(2, "NL"), 0);
  assert.equal(taxFor(3, "NL"), 1);
});

test("rejects unknown regions", () => {
  for (const region of ["FR", "nl", "toString"]) {
    assert.throws(() => taxFor(100, region), /unknown region/);
  }
});
