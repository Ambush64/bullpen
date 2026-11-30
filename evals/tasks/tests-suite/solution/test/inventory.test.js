import assert from "node:assert/strict";
import test from "node:test";
import { available, createInventory, release, reserve } from "../src/inventory.js";

test("reserves up to the stock", () => {
  const inventory = createInventory({ mug: 3 });
  assert.equal(reserve(inventory, "mug", 3), 0);
  assert.throws(() => reserve(inventory, "mug", 1), /not enough stock/);
});

test("releases only what is reserved", () => {
  const inventory = createInventory({ mug: 3 });
  reserve(inventory, "mug", 2);
  assert.equal(release(inventory, "mug", 1), 2);
  assert.throws(() => release(inventory, "mug", 2), /cannot release/);
});

test("handles unknown products and bad quantities", () => {
  const inventory = createInventory({});
  assert.equal(available(inventory, "pen"), 0);
  assert.throws(() => reserve(inventory, "pen", 1), /not enough stock/);
  assert.throws(() => reserve(inventory, "pen", 0), /positive integer/);
  assert.throws(() => release(inventory, "pen", 1.5), /positive integer/);
});
