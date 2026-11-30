import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { importProducts } from "../src/importer.js";

test("imports into a missing catalog", (_context, done) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "importer-"));
  const from = path.join(dir, "new.json");
  writeFileSync(from, JSON.stringify([{ sku: "mug", unitCents: 900 }, { sku: "bad" }]));
  importProducts(from, path.join(dir, "catalog.json"), (error, counts) => {
    rmSync(dir, { recursive: true, force: true });
    assert.equal(error, null);
    assert.deepEqual(counts, { added: 1, updated: 0, skipped: 1 });
    done();
  });
});
