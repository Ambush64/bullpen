import assert from "node:assert/strict";
import test from "node:test";
import { taxFor } from "../src/tax.js";

test("applies the regional rate", () => {
  assert.equal(taxFor(1000, "NL"), 210);
  assert.equal(taxFor(1000, "US"), 0);
  assert.throws(() => taxFor(1000, "FR"), /unknown region/);
});
