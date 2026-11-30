import { existsSync } from "node:fs";
import path from "node:path";

const NAMES = ["CLAUDE.md", "CLAUDE.local.md", path.join(".claude", "CLAUDE.md")];

/**
 * Claude Code reads instruction files from every directory above its working
 * directory, even with `--setting-sources project`. A run that inherits one is
 * not measuring the task.
 */
export function instructionFiles(dir: string): string[] {
  const found: string[] = [];
  let current = path.resolve(dir);
  for (;;) {
    found.push(...NAMES.map((name) => path.join(current, name)).filter((file) => existsSync(file)));
    const parent = path.dirname(current);
    if (parent === current) return found;
    current = parent;
  }
}
