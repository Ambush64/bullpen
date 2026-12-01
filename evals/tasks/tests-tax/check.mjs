import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, checkWrittenTests } from "../_lib/check.mjs";

const taskDir = path.dirname(fileURLToPath(import.meta.url));
await check((dir) => checkWrittenTests(taskDir, dir, "test/tax-regions.test.js"));
