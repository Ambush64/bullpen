import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { TASK_CLASSES } from "../../src/core/brief.js";

export type Arm = "alone" | "bullpen";
/** How the Bullpen arm lands work: at once, or after Claude has reviewed it. */
export type Flow = "direct" | "review";

const TaskSchema = z.object({
  id: z.string().min(1),
  class: z.enum(TASK_CLASSES),
  verify: z.string().min(1),
  files: z.array(z.string().min(1)).min(1),
  timeout_sec: z.number().int().positive(),
});

export type EvalTask = z.infer<typeof TaskSchema> & { request: string; dir: string };

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/;

async function loadTask(dir: string, name: string): Promise<EvalTask> {
  const raw = await readFile(path.join(dir, "task.md"), "utf8");
  const match = FRONTMATTER.exec(raw);
  if (!match) throw new Error(`task ${name}: task.md has no front matter`);

  const parsed = TaskSchema.safeParse(parseYaml(match[1] ?? ""));
  if (!parsed.success) {
    throw new Error(`task ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  if (parsed.data.id !== name) {
    throw new Error(`task ${name}: id "${parsed.data.id}" does not match its directory`);
  }
  return { ...parsed.data, request: (match[2] ?? "").trim(), dir };
}

/** Tasks sorted by id. Directories starting with `_` hold shared helpers. */
export async function loadTasks(tasksDir: string, only?: string[]): Promise<EvalTask[]> {
  const names = (await readdir(tasksDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => entry.name)
    .sort();

  for (const id of only ?? []) {
    if (!names.includes(id)) throw new Error(`unknown task "${id}"`);
  }

  const wanted = only ? names.filter((name) => only.includes(name)) : names;
  return Promise.all(wanted.map((name) => loadTask(path.join(tasksDir, name), name)));
}

/** Both arms get the same request; only the Bullpen arm is told to delegate. */
export function buildPrompt(
  task: EvalTask,
  arm: Arm,
  worker: string,
  flow: Flow = "direct",
): string {
  const base = [
    task.request,
    "",
    `Verify with: ${task.verify}`,
    `Only change: ${task.files.join(", ")}`,
  ].join("\n");
  if (arm === "alone") return base;
  if (flow === "review") {
    return `${base}\n\nUse the Bullpen skill to delegate this task with \`--backend ${worker}\`. Before landing, review the result as the skill describes: send any gaps back to the worker with \`bullpen revise\`, or fix them yourself after landing if that takes only a few lines.`;
  }
  return `${base}\n\nUse the Bullpen skill to delegate this task with \`--backend ${worker}\`, and land the result if it succeeds.`;
}
