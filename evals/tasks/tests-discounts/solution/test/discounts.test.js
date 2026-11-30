import assert from "node:assert/strict";
import test from "node:test";
import { addItem, createCart } from "../src/cart.js";
import { bestDiscount, buyXGetY, percentOff } from "../src/discounts.js";

function cart() {
  return addItem(createCart(), "mug", 6, 1000);
}

test("percentOff rounds and checks the range", () => {
  assert.equal(percentOff(999, 10), 100);
  assert.throws(() => percentOff(100, -1), RangeError);
  assert.throws(() => percentOff(100, 101), RangeError);
});

test("buyXGetY only counts full groups", () => {
  assert.equal(buyXGetY(5, 100, 2, 1), 100);
  assert.equal(buyXGetY(2, 100, 2, 1), 0);
});

test("bestDiscount picks the largest rule", () => {
  const rules = [
    { type: "percent", pct: 10 },
    { type: "bxgy", sku: "mug", x: 2, y: 1 },
  ];
  assert.equal(bestDiscount(cart(), rules), 2000);
  assert.equal(bestDiscount(cart(), []), 0);
});

test("bestDiscount applies a minimum inclusively", () => {
  assert.equal(bestDiscount(cart(), [{ type: "percent", pct: 10, minCents: 6000 }]), 600);
  assert.equal(bestDiscount(cart(), [{ type: "percent", pct: 10, minCents: 6001 }]), 0);
  assert.throws(() => bestDiscount(cart(), [{ type: "other" }]), /unknown discount/);
});
