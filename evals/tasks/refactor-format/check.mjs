import assert from "node:assert/strict";
import { check, importFrom, pristineTests, sourceFiles } from "../_lib/check.mjs";

await check(async (dir) => {
  for (const file of sourceFiles(dir)) {
    if (file.path !== "src/money.js") {
      assert.doesNotMatch(file.text, /toFixed\s*\(/, `${file.path} still formats money itself`);
    }
  }
  const { describeCart } = await importFrom(dir, "src/cart.js");
  const { describeOrder } = await importFrom(dir, "src/orders.js");
  const { renderReceipt } = await importFrom(dir, "src/receipt.js");
  const { salesReport } = await importFrom(dir, "src/report.js");
  const items = [{ sku: "mug", qty: 3, unitCents: 905 }];
  const order = {
    items,
    region: "DE",
    subtotalCents: 2715,
    discountCents: 15,
    taxCents: 513,
    shippingCents: 5,
  };
  assert.equal(describeCart({ items }), "3 x mug @ $9.05");
  assert.equal(describeOrder(order), "3 items to DE: $32.18");
  assert.equal(
    renderReceipt(order),
    "mug x 3  $27.15\nSubtotal: $27.15\nDiscount: -$0.15\nTax: $5.13\nShipping: $0.05\nTotal: $32.18",
  );
  assert.equal(
    salesReport([order]),
    "Orders: 1\nRevenue: $32.18\nAverage: $32.18\nDE: $32.18",
  );
  pristineTests(dir);
});
