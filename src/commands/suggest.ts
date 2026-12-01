import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseBrief, TASK_CLASSES, type Brief, type TaskClass } from "../core/brief.js";
import { assess, type Assessment } from "../core/suggest.js";
import { resolveRepoRoot } from "../core/workspace.js";

export interface SuggestOptions {
  /** The task as typed. */
  task?: string;
  /** A Markdown prompt or brief. */
  file?: string;
  class?: string;
  files?: string[];
  repo?: string;
}

export interface Suggestion extends Assessment {
  command?: string;
}

function taskClassOf(value: string | undefined): TaskClass | undefined {
  if (value === undefined) return undefined;
  const found = TASK_CLASSES.find((name) => name === value);
  if (!found) throw new Error(`--class must be one of ${TASK_CLASSES.join(", ")}`);
  return found;
}

/** A plain Markdown prompt is fine; front matter is used when it is a brief. */
function asBrief(raw: string): { brief: Brief; body: string } | undefined {
  try {
    return parseBrief(raw);
  } catch {
    return undefined;
  }
}

function testScript(repoRoot: string): Promise<string> {
  return readFile(path.join(repoRoot, "package.json"), "utf8")
    .then((raw) => (JSON.parse(raw) as { scripts?: { test?: string } }).scripts?.test)
    .then((script) => (script ? '"npm test"' : '"<command>"'))
    .catch(() => '"<command>"');
}

const quote = (value: string): string => (/\s/.test(value) ? `"${value}"` : value);

/** Says whether a task is worth delegating, without calling any model. */
export async function suggest(options: SuggestOptions): Promise<Suggestion> {
  if (!options.task?.trim() && options.file === undefined) {
    throw new Error("give the task text or --file <task.md>");
  }
  const repoRoot = existsSync(path.join(options.repo ?? process.cwd(), ".git"))
    ? await resolveRepoRoot(options.repo ?? process.cwd())
    : path.resolve(options.repo ?? process.cwd());

  let raw = "";
  if (options.file !== undefined) {
    try {
      raw = await readFile(options.file, "utf8");
    } catch (error) {
      throw new Error(`cannot read ${options.file}: ${(error as Error).message}`);
    }
  }
  const brief = raw === "" ? undefined : asBrief(raw);
  const text = [options.task, brief ? `${brief.brief.title}\n${brief.body}` : raw]
    .filter(Boolean)
    .join("\n");
  const taskClass = taskClassOf(options.class) ?? brief?.brief.class;
  const files = options.files?.length ? options.files : brief?.brief.files;

  const assessment = await assess({
    // A brief's paths are what the worker may change; sources are named in the text.
    text: [text, ...(brief?.brief.files ?? [])].join("\n"),
    repoRoot,
    ...(taskClass !== undefined ? { class: taskClass } : {}),
    ...(options.files?.length ? { files: options.files.flatMap((f) => f.split(",")) } : {}),
  });
  if (assessment.verdict !== "delegate") return assessment;

  const runnable = brief && brief.brief.files.length > 0 && brief.brief.verify !== "";
  if (runnable) {
    return { ...assessment, command: `bullpen delegate --brief ${quote(options.file ?? "")}` };
  }
  const targets = (files?.length ? files : assessment.targets).join(",");
  return {
    ...assessment,
    command: `bullpen delegate --class ${assessment.class} --files ${
      targets || "<paths the worker may change>"
    } --verify ${await testScript(repoRoot)} --goal "<2-5 sentences>"`,
  };
}

/** From the runs in README, "When to delegate"; update it as they change. */
const WORKER_NOTE =
  "Worker note: results depend on the worker. In our small test-writing trials, " +
  "DeepSeek on OpenCode did well; leaving --backend out tries OpenCode first.";

const VERDICTS: Record<Assessment["verdict"], string> = {
  delegate: "delegate",
  self: "do it yourself",
  unsure: "unsure",
};

export function formatSuggestion(suggestion: Suggestion): string {
  return [
    `Suggestion: ${VERDICTS[suggestion.verdict]}`,
    ...suggestion.reasons.map((reason) => `- ${reason}`),
    ...(suggestion.command ? [`Run: ${suggestion.command}`] : []),
    ...(suggestion.verdict === "delegate" ? [WORKER_NOTE] : []),
    "This is a rough local estimate; no model was asked.",
  ].join("\n");
}
