import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { readResults, type RunMeta } from "./results.js";
import type { RunRecord } from "./run.js";
import { buildPrompt, type EvalTask } from "./tasks.js";

/** What must match for a Claude-alone run to stand in for a new one. The worker does not. */
const COMPARED = ["model", "real", "effort", "claude", "max_budget_usd"] as const;

/** Everything a Claude-alone run is given: its prompt and the starting files. */
export async function taskInputs(task: EvalTask, fixtureDir: string): Promise<string> {
  const hash = createHash("sha256").update(buildPrompt(task, "alone", ""));
  for (const root of [fixtureDir, path.join(task.dir, "files")]) {
    if (!existsSync(root)) continue;
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort();
    for (const file of files) {
      const text = (await readFile(file, "utf8")).replace(/\r\n/g, "\n");
      hash.update(`\0${path.relative(root, file).split(path.sep).join("/")}\0${text}`);
    }
  }
  return hash.digest("hex").slice(0, 16);
}

export interface Reusable {
  records: RunRecord[];
  notes: string[];
}

/**
 * Claude-alone runs from earlier results directories that can be used again.
 * Throws when a directory was measured under other settings.
 */
export async function reusableAlone(
  dirs: string[],
  meta: RunMeta,
  tasks: Array<{ id: string; inputs: string }>,
): Promise<Reusable> {
  const records = new Map<string, RunRecord>();
  const notes = new Set<string>();
  for (const dir of dirs) {
    const earlier = await readResults(dir);
    for (const field of COMPARED) {
      if (earlier.meta[field] !== meta[field]) {
        throw new Error(
          `cannot reuse ${dir}: ${field} was ${String(earlier.meta[field])}, now ${String(meta[field])}`,
        );
      }
    }
    for (const record of earlier.records) {
      const task = tasks.find((entry) => entry.id === record.task);
      // An unmeasured or interrupted run is worth repeating.
      if (!task || record.arm !== "alone" || record.tokens === null) continue;
      if (record.repeat > meta.repeat) continue;
      if (record.inputs !== undefined && record.inputs !== task.inputs) {
        notes.add(`${task.id}: the task changed since ${dir}; running it again`);
        continue;
      }
      const key = `${record.task} ${record.repeat}`;
      if (records.has(key)) continue;
      if (record.inputs === undefined) {
        notes.add(`${task.id}: that the task is unchanged is not verified (older results)`);
      }
      records.set(key, { ...record, reused: true });
    }
  }
  return { records: [...records.values()], notes: [...notes] };
}
