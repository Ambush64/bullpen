import assert from "node:assert/strict";
import test from "node:test";
import { addCents, formatCents, splitCents } from "../src/money.js";

test("adds and formats cents", () => {
  assert.equal(addCents(100, 23, 7), 130);
  assert.equal(formatCents(1230), "$12.30");
});

test("splits with the remainder first", () => {
  assert.deepEqual(splitCents(10, 3), [4, 3, 3]);
  assert.throws(() => splitCents(10, 0), /positive integer/);
});
