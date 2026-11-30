import { loadCatalog, saveCatalog } from "./catalog.js";

function isValid(item) {
  return typeof item.sku === "string" && Number.isInteger(item.unitCents);
}

/** Merges the products in `from` into the catalog at `to`, which may not exist. */
export async function importProducts(from, to) {
  const incoming = await loadCatalog(from);
  const current = await loadCatalog(to).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const merged = new Map(current.map((item) => [item.sku, item]));
  const counts = { added: 0, updated: 0, skipped: 0 };
  for (const item of incoming) {
    if (!isValid(item)) {
      counts.skipped += 1;
      continue;
    }
    counts[merged.has(item.sku) ? "updated" : "added"] += 1;
    merged.set(item.sku, item);
  }
  await saveCatalog(to, [...merged.values()]);
  return counts;
}
