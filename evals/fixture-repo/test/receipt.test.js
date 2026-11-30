import assert from "node:assert/strict";
import test from "node:test";
import { renderReceipt } from "../src/receipt.js";

test("renders a receipt", () => {
  const order = {
    items: [{ sku: "mug", qty: 2, unitCents: 900 }],
    region: "NL",
    subtotalCents: 1800,
    discountCents: 0,
    taxCents: 378,
    shippingCents: 495,
  };
  assert.match(renderReceipt(order), /mug x 2 {2}\$18\.00/);
  assert.match(renderReceipt(order), /Total: \$26\.73/);
});
