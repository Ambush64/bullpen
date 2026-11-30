import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, checkWrittenTests } from "../_lib/check.mjs";

// Each module is held to the same seeded bugs as its single-module task.
const tasksDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
await check((dir) => {
  for (const name of ["shipping", "discounts", "inventory"]) {
    checkWrittenTests(path.join(tasksDir, `tests-${name}`), dir, `test/${name}.test.js`);
  }
});
