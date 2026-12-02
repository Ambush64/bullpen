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

/** The classes the skill lets `run` land by itself. */
const SELF_LANDING: ReadonlySet<TaskClass> = new Set(["tests", "docs", "boilerplate", "explore"]);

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

  const verb =
    assessment.class !== null && SELF_LANDING.has(assessment.class) ? "run" : "delegate";
  const runnable = brief && brief.brief.files.length > 0 && brief.brief.verify !== "";
  if (runnable) {
    return { ...assessment, command: `bullpen ${verb} --brief ${quote(options.file ?? "")}` };
  }
  const targets = (files?.length ? files : assessment.targets).join(",");
  return {
    ...assessment,
    command: `bullpen ${verb} --class ${assessment.class} --files ${
      targets || "<paths the worker may change>"
    } --verify ${await testScript(repoRoot)} --goal "<2-5 sentences>"`,
  };
}

/** From the runs in README, "When to delegate"; update it as they change. */
const WORKER_NOTE = [
  "Worker note: only a suggestion; use any worker you like. Results depend on it",
  "(two real tasks, one or two runs each).",
  "Suggested: GLM flash (--backend opencode --model openrouter/~z-ai/glm-flash-latest,",
  "needs an OpenRouter key) or DeepSeek flash on OpenCode when its free quota is open.",
  "Related smaller or cheaper models (glm-5.3-flash, deepseek-v4-flash, other",
  "*-flash and *-lite models) are untested here; they may do for small, simple tasks",
  "but are likelier to miss things, so check the result before landing.",
  "Slower but passed a refactor: flint-40b-free, seaglass-alpha-free (13+ min).",
  "Not recommended from our runs: nemotron-3.5-lightning-free (changed nothing),",
  "beam-free (unavailable). Kilo's default model may be a paid one; give it",
  "--model kilo/kilo-auto/free.",
].join("\n");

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
