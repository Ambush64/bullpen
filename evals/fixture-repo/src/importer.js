import { loadCatalog, saveCatalog } from "./catalog.js";

function isValid(item) {
  return typeof item.sku === "string" && Number.isInteger(item.unitCents);
}

/** Merges the products in `from` into the catalog at `to`, which may not exist. */
export function importProducts(from, to, cb) {
  loadCatalog(from, (fromError, incoming) => {
    if (fromError) return cb(fromError);
    loadCatalog(to, (toError, current) => {
      if (toError && toError.code !== "ENOENT") return cb(toError);
      const merged = new Map((current ?? []).map((item) => [item.sku, item]));
      const counts = { added: 0, updated: 0, skipped: 0 };
      for (const item of incoming) {
        if (!isValid(item)) {
          counts.skipped += 1;
          continue;
        }
        counts[merged.has(item.sku) ? "updated" : "added"] += 1;
        merged.set(item.sku, item);
      }
      saveCatalog(to, [...merged.values()], (saveError) => {
        if (saveError) return cb(saveError);
        cb(null, counts);
      });
    });
  });
}
