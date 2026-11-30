import assert from "node:assert/strict";
import { check, importFrom, pristineTests } from "../_lib/check.mjs";

await check(async (dir) => {
  const { splitCents } = await importFrom(dir, "src/money.js");
  const { installments } = await importFrom(dir, "src/orders.js");
  assert.deepEqual(splitCents(10, 3), [4, 3, 3], "remainder goes first");
  assert.deepEqual(splitCents(11, 4), [3, 3, 3, 2], "larger remainder");
  assert.deepEqual(splitCents(9, 3), [3, 3, 3], "no remainder");
  const order = { subtotalCents: 1001, discountCents: 0, taxCents: 0, shippingCents: 0 };
  assert.deepEqual(installments(order, 3), [334, 334, 333], "instalments");
  pristineTests(dir);
});
