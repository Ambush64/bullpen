import assert from "node:assert/strict";
import test from "node:test";
import { splitCents } from "../src/money.js";
import { installments } from "../src/orders.js";

test("loses no cents", () => {
  assert.deepEqual(splitCents(11, 4), [3, 3, 3, 2]);
});

test("front-loads instalments", () => {
  const order = { subtotalCents: 1001, discountCents: 0, taxCents: 0, shippingCents: 0 };
  assert.deepEqual(installments(order, 3), [334, 334, 333]);
});
