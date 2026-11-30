import { access, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveRepoRoot } from "../core/workspace.js";
import { packageRoot } from "../util/paths.js";

export type InitTarget = "claude" | "codex" | "opencode";

export interface InitOptions {
  target: InitTarget;
  repo?: string;
  /** Overwrite files that already exist and replace the AGENTS.md block. */
  force?: boolean;
}

export interface InitResult {
  target: InitTarget;
  repoRoot: string;
  created: string[];
  updated: string[];
  skipped: string[];
  notes: string[];
}

const SKILL_SOURCE = path.join(packageRoot(), "skills", "bullpen");
const COMMAND_SOURCE = path.join(packageRoot(), "commands", "bullpen.md");
const HOOK_SOURCE = path.join(packageRoot(), "hooks", "user-prompt-submit.sh");

const BLOCK_START = "<!-- bullpen:start -->";
const BLOCK_END = "<!-- bullpen:end -->";

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyPath(
  source: string,
  destination: string,
  force: boolean,
  result: InitResult,
): Promise<void> {
  const label = path.relative(result.repoRoot, destination).split(path.sep).join("/");
  const alreadyExists = await exists(destination);
  if (alreadyExists && !force) {
    result.skipped.push(label);
    return;
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
  (alreadyExists ? result.updated : result.created).push(label);
}

function agentsBlock(skillPath: string): string {
  return [
    BLOCK_START,
    "## Bullpen delegation",
    "",
    `Use the Bullpen skill at \`${skillPath}\` for bounded coding tasks: tests,`,
    "mechanical refactors, migrations, boilerplate, docs, exploration and",
    "second-opinion reviews. Keep design, security-sensitive changes and final",
    "review in the orchestrator.",
    "",
    "```bash",
    'bullpen delegate --class tests --files <paths> --verify "<command>" --goal "<task>"',
    "bullpen land <run-id>   # only after the run succeeded",
    "bullpen report --since 7d",
    "```",
    "",
    "The command output is the report. Do work under about 50 lines yourself.",
    "Never put secrets, API keys, tokens or `.env` contents in a goal or brief.",
    "Bullpen never pushes or adds remotes.",
    BLOCK_END,
  ].join("\n");
}

async function appendAgentsBlock(
  repoRoot: string,
  skillPath: string,
  force: boolean,
  result: InitResult,
): Promise<void> {
  const target = path.join(repoRoot, "AGENTS.md");
  const block = agentsBlock(skillPath);
  const current = (await exists(target)) ? await readFile(target, "utf8") : "";
  const hasBlock = current.includes(BLOCK_START) && current.includes(BLOCK_END);

  if (hasBlock && !force) {
    result.skipped.push("AGENTS.md (Bullpen block already present)");
    return;
  }

  let next: string;
  if (hasBlock) {
    next = current.replace(
      new RegExp(`${BLOCK_START}[\\s\\S]*?${BLOCK_END}`),
      block,
    );
  } else {
    const separator = current === "" || current.endsWith("\n") ? "" : "\n";
    next = `${current}${separator}${current === "" ? "" : "\n"}${block}\n`;
  }

  await writeFile(target, next, "utf8");
  (hasBlock ? result.updated : result.created).push("AGENTS.md");
}

async function initClaude(repoRoot: string, force: boolean, result: InitResult): Promise<void> {
  await copyPath(
    SKILL_SOURCE,
    path.join(repoRoot, ".claude", "skills", "bullpen"),
    force,
    result,
  );
  await copyPath(
    COMMAND_SOURCE,
    path.join(repoRoot, ".claude", "commands", "bullpen.md"),
    force,
    result,
  );
  await copyPath(
    HOOK_SOURCE,
    path.join(repoRoot, ".claude", "hooks", "bullpen-user-prompt-submit.sh"),
    force,
    result,
  );
  result.notes.push(
    "Claude hook installed as a file. Add it to .claude/settings.json under UserPromptSubmit if you want auto-mode; Bullpen does not edit settings.json.",
  );
}

async function initCodex(repoRoot: string, force: boolean, result: InitResult): Promise<void> {
  const skillPath = ".codex/skills/bullpen/SKILL.md";
  await copyPath(
    SKILL_SOURCE,
    path.join(repoRoot, ".codex", "skills", "bullpen"),
    force,
    result,
  );
  await appendAgentsBlock(repoRoot, skillPath, force, result);
}

async function initOpencode(repoRoot: string, force: boolean, result: InitResult): Promise<void> {
  const skillPath = ".opencode/skills/bullpen/SKILL.md";
  await copyPath(
    SKILL_SOURCE,
    path.join(repoRoot, ".opencode", "skills", "bullpen"),
    force,
    result,
  );
  await appendAgentsBlock(repoRoot, skillPath, force, result);
}

export async function init(options: InitOptions): Promise<InitResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const result: InitResult = {
    target: options.target,
    repoRoot,
    created: [],
    updated: [],
    skipped: [],
    notes: [],
  };

  if (options.target === "claude") {
    await initClaude(repoRoot, options.force ?? false, result);
  } else if (options.target === "codex") {
    await initCodex(repoRoot, options.force ?? false, result);
  } else if (options.target === "opencode") {
    await initOpencode(repoRoot, options.force ?? false, result);
  } else {
    throw new Error(`unknown init target "${String(options.target)}"`);
  }

  return result;
}

export function formatInit(result: InitResult): string {
  const lines = [`initialized ${result.target} in ${result.repoRoot}`];
  if (result.created.length > 0) lines.push(`created: ${result.created.join(", ")}`);
  if (result.updated.length > 0) lines.push(`updated: ${result.updated.join(", ")}`);
  if (result.skipped.length > 0) lines.push(`skipped: ${result.skipped.join(", ")}`);
  for (const note of result.notes) lines.push(`note: ${note}`);
  return lines.join("\n");
}
