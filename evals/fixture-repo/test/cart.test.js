import assert from "node:assert/strict";
import test from "node:test";
import { addItem, createCart, describeCart, removeItem, subtotal } from "../src/cart.js";

test("adds, merges and removes items", () => {
  const cart = createCart();
  addItem(cart, "mug", 1, 900);
  addItem(cart, "mug", 2, 900);
  addItem(cart, "pen", 1, 150);
  assert.equal(subtotal(cart), 2850);
  assert.equal(describeCart(cart), "3 x mug @ $9.00\n1 x pen @ $1.50");
  removeItem(cart, "mug");
  assert.equal(subtotal(cart), 150);
});

test("rejects a bad quantity", () => {
  assert.throws(() => addItem(createCart(), "mug", 0, 900), /positive integer/);
});
