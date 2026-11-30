import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, importFrom, pristineTests, sourceFiles } from "../_lib/check.mjs";

await check(async (dir) => {
  for (const file of sourceFiles(dir)) {
    const code = file.text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    assert.doesNotMatch(code, /\bcb\s*\(|callback/i, `${file.path} still uses callbacks`);
  }
  const catalog = await importFrom(dir, "src/catalog.js");
  const { importProducts } = await importFrom(dir, "src/importer.js");
  const temp = mkdtempSync(path.join(os.tmpdir(), "eval-catalog-"));
  try {
    const file = path.join(temp, "catalog.json");
    const incoming = path.join(temp, "incoming.json");
    const items = [{ sku: "mug", unitCents: 900 }];
    const saving = catalog.saveCatalog(file, items);
    assert.ok(saving instanceof Promise, "saveCatalog must return a promise");
    await saving;
    assert.deepEqual(await catalog.loadCatalog(file), items);
    assert.equal(await catalog.findProduct(file, "pen"), null);
    writeFileSync(
      incoming,
      JSON.stringify([{ sku: "mug", unitCents: 950 }, { sku: "pen", unitCents: 100 }, {}]),
    );
    assert.deepEqual(await importProducts(incoming, file), { added: 1, updated: 1, skipped: 1 });
    assert.equal((await catalog.findProduct(file, "mug")).unitCents, 950);
    const fresh = path.join(temp, "fresh.json");
    assert.equal((await importProducts(incoming, fresh)).added, 2);
    await assert.rejects(catalog.loadCatalog(path.join(temp, "missing.json")));
    await assert.rejects(importProducts(path.join(temp, "missing.json"), file));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  pristineTests(dir, ["catalog.test.js", "importer.test.js"]);
});
