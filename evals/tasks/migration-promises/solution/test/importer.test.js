import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { importProducts } from "../src/importer.js";

test("imports into a missing catalog", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "importer-"));
  const from = path.join(dir, "new.json");
  writeFileSync(from, JSON.stringify([{ sku: "mug", unitCents: 900 }, { sku: "bad" }]));
  const counts = await importProducts(from, path.join(dir, "catalog.json"));
  assert.deepEqual(counts, { added: 1, updated: 0, skipped: 1 });
  rmSync(dir, { recursive: true, force: true });
});
