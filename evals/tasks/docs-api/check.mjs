import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check, FIXTURE, pristineTests } from "../_lib/check.mjs";

const MODULES = ["discounts", "shipping", "tax", "inventory"];
const EXPORT = /export\s+(?:async\s+)?(?:function|const)\s+(\w+)(?:\s*\(([^)]*)\))?/g;

// A `{...}` type, with braces nested up to three deep.
const TYPE = String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}`;

function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").replace(/\s+/g, "");
}

await check((dir) => {
  for (const name of MODULES) {
    const text = readFileSync(path.join(dir, "src", `${name}.js`), "utf8");
    const original = readFileSync(path.join(FIXTURE, "src", `${name}.js`), "utf8");
    assert.equal(code(text), code(original), `the code of ${name}.js changed`);
    for (const match of text.matchAll(EXPORT)) {
      const before = text.slice(0, match.index).trimEnd();
      const start = before.lastIndexOf("/**");
      const comment = start < 0 ? "" : before.slice(start);
      assert.ok(
        comment.endsWith("*/") && comment.indexOf("*/") === comment.length - 2,
        `${name}.js: ${match[1]} has no documentation comment`,
      );
      const params = (match[2] ?? "")
        .split(",")
        .map((param) => param.split("=")[0].trim())
        .filter(Boolean);
      for (const param of params) {
        assert.match(
          comment,
          new RegExp(`@param\\s+(${TYPE}\\s*)?\\[?${param}\\b`),
          `${name}.js: ${match[1]} does not document ${param}`,
        );
      }
    }
  }
  pristineTests(dir);
});
