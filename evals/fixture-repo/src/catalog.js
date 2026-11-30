import { readFile, writeFile } from "node:fs";

export function loadCatalog(path, cb) {
  readFile(path, "utf8", (error, text) => {
    if (error) return cb(error);
    let items;
    try {
      items = JSON.parse(text);
    } catch (parseError) {
      return cb(parseError);
    }
    cb(null, items);
  });
}

export function saveCatalog(path, items, cb) {
  writeFile(path, JSON.stringify(items, null, 2), "utf8", (error) => cb(error ?? null));
}

export function findProduct(path, sku, cb) {
  loadCatalog(path, (error, items) => {
    if (error) return cb(error);
    cb(null, items.find((item) => item.sku === sku) ?? null);
  });
}
