import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The Bullpen checkout, found from `evals/lib` or `evals/dist/evals/lib`. */
export function projectRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = path.join(dir, "package.json");
    if (existsSync(manifest)) {
      const { name } = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
      if (name === "agentbullpen") return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("cannot find the agentbullpen project root");
    dir = parent;
  }
}
