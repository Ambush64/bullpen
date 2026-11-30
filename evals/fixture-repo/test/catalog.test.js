import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findProduct, saveCatalog } from "../src/catalog.js";

test("saves and finds a product", (_context, done) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "catalog-"));
  const file = path.join(dir, "catalog.json");
  saveCatalog(file, [{ sku: "mug", unitCents: 900 }], (saveError) => {
    assert.equal(saveError, null);
    findProduct(file, "mug", (findError, product) => {
      rmSync(dir, { recursive: true, force: true });
      assert.equal(findError, null);
      assert.equal(product.unitCents, 900);
      done();
    });
  });
});
