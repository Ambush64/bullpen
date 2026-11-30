import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findProduct, saveCatalog } from "../src/catalog.js";

test("saves and finds a product", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "catalog-"));
  const file = path.join(dir, "catalog.json");
  await saveCatalog(file, [{ sku: "mug", unitCents: 900 }]);
  assert.equal((await findProduct(file, "mug")).unitCents, 900);
  rmSync(dir, { recursive: true, force: true });
});
