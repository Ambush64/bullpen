import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check } from "../_lib/check.mjs";

const EXPECTED = [
  "src/cart.js",
  "src/money.js",
  "src/orders.js",
  "src/receipt.js",
  "src/report.js",
];

await check((dir) => {
  const listed = readFileSync(path.join(dir, "ANSWER.md"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*]\s+/, "").replace(/`/g, "").trim().replace(/^\.\//, ""))
    .filter((line) => line !== "" && !line.startsWith("#"));
  assert.deepEqual([...new Set(listed)].sort(), EXPECTED, "ANSWER.md does not list the right files");
});
