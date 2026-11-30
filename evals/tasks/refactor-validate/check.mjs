import assert from "node:assert/strict";
import { check, importFrom, pristineTests, sourceFiles } from "../_lib/check.mjs";

const MESSAGE = "quantity must be a positive integer";

await check(async (dir) => {
  const holders = sourceFiles(dir)
    .filter((file) => file.text.includes(MESSAGE))
    .map((file) => file.path);
  assert.deepEqual(holders, ["src/validate.js"], "the check is still repeated");
  const { assertPositiveInt } = await importFrom(dir, "src/validate.js");
  const { addItem, createCart } = await importFrom(dir, "src/cart.js");
  const { createInventory, release, reserve } = await importFrom(dir, "src/inventory.js");
  const { createOrder } = await importFrom(dir, "src/orders.js");
  assert.doesNotThrow(() => assertPositiveInt(3));
  for (const bad of [0, -1, 1.5, "2"]) {
    assert.throws(() => assertPositiveInt(bad), { message: MESSAGE });
  }
  assert.throws(() => addItem(createCart(), "mug", 0, 1), { message: MESSAGE });
  assert.throws(() => reserve(createInventory({ mug: 5 }), "mug", 1.5), { message: MESSAGE });
  assert.throws(() => release(createInventory({ mug: 5 }), "mug", -1), { message: MESSAGE });
  const cart = { items: [{ sku: "mug", qty: 0, unitCents: 1 }] };
  assert.throws(() => createOrder(cart, "NL"), { message: MESSAGE });
  pristineTests(dir);
});
