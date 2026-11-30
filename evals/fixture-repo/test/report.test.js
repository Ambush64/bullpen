import assert from "node:assert/strict";
import test from "node:test";
import { salesReport } from "../src/report.js";

test("summarises sales", () => {
  const order = {
    region: "NL",
    subtotalCents: 1000,
    discountCents: 0,
    taxCents: 210,
    shippingCents: 0,
  };
  assert.match(salesReport([order, order]), /Revenue: \$24\.20/);
  assert.match(salesReport([]), /Orders: 0/);
});
