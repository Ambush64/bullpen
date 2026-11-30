import assert from "node:assert/strict";
import test from "node:test";
import { FREE_SHIPPING_CENTS, shippingFor } from "../src/shipping.js";

test("charges the base rate up to a kilo", () => {
  assert.equal(shippingFor(0, "NL", 0), 495);
  assert.equal(shippingFor(1000, "DE", 0), 695);
  assert.equal(shippingFor(500, "US", 0), 1495);
});

test("rounds partial kilos up", () => {
  assert.equal(shippingFor(1001, "NL", 0), 595);
  assert.equal(shippingFor(2500, "DE", 0), 995);
});

test("is free from the threshold", () => {
  assert.equal(shippingFor(1000, "NL", FREE_SHIPPING_CENTS), 0);
  assert.equal(shippingFor(1000, "NL", FREE_SHIPPING_CENTS - 1), 495);
});

test("rejects bad input", () => {
  assert.throws(() => shippingFor(-1, "NL", 0), RangeError);
  assert.throws(() => shippingFor(1, "FR", 0), /unknown region/);
});
