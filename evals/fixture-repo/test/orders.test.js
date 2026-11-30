import assert from "node:assert/strict";
import test from "node:test";
import { addItem, createCart } from "../src/cart.js";
import { createOrder, describeOrder, installments, orderTotal } from "../src/orders.js";

function sample() {
  const cart = createCart();
  addItem(cart, "mug", 2, 900);
  return createOrder(cart, "NL", [{ type: "percent", pct: 10 }]);
}

test("totals an order", () => {
  const order = sample();
  assert.equal(order.discountCents, 180);
  assert.equal(order.taxCents, 340);
  assert.equal(order.shippingCents, 495);
  assert.equal(orderTotal(order), 2455);
  assert.equal(describeOrder(order), "2 items to NL: $24.55");
});

test("pays in instalments", () => {
  assert.equal(installments(sample(), 2).length, 2);
});
