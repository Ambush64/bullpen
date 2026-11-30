import { readFile, writeFile } from "node:fs/promises";

export async function loadCatalog(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function saveCatalog(path, items) {
  await writeFile(path, JSON.stringify(items, null, 2), "utf8");
}

export async function findProduct(path, sku) {
  const items = await loadCatalog(path);
  return items.find((item) => item.sku === sku) ?? null;
}
