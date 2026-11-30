import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { discardRun } from "../../src/core/workspace.js";

const execFileAsync = promisify(execFile);

export async function run(cmd: string, args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync(cmd, args, { cwd, windowsHide: true });
  return stdout.trim();
}

export async function makeTempDir(prefix = "bullpen-test-"): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => {
    // Windows may keep a handle briefly; leaking a temp dir must not fail a test.
  });
}

export const VERIFY_SCRIPT = `import { readFileSync } from "node:fs";
const text = readFileSync("target.txt", "utf8");
process.exit(text.includes("BROKEN") ? 1 : 0);
`;

export async function makeRepo(): Promise<string> {
  const dir = await makeTempDir("bullpen-repo-");
  await run("git", ["init", "-b", "main"], dir);
  await run("git", ["config", "user.name", "Bullpen Test"], dir);
  await run("git", ["config", "user.email", "bullpen@example.com"], dir);
  await writeFile(path.join(dir, "target.txt"), "initial\n", "utf8");
  await writeFile(path.join(dir, "verify.mjs"), VERIFY_SCRIPT, "utf8");
  await run("git", ["add", "-A"], dir);
  await run("git", ["commit", "-m", "initial"], dir);
  return dir;
}

export interface BriefOverrides {
  title?: string;
  class?: string;
  files?: string[];
  verify?: string;
  timeout_sec?: number;
  privacy?: "normal" | "private";
  max_cost_usd?: number;
  body?: string;
}

export function briefContent(overrides: BriefOverrides = {}): string {
  const files = overrides.files ?? ["target.txt"];
  return [
    "---",
    `title: ${overrides.title ?? "Add a fake edit"}`,
    `class: ${overrides.class ?? "tests"}`,
    `files: [${files.join(", ")}]`,
    `verify: ${overrides.verify === "" ? '""' : (overrides.verify ?? "node verify.mjs")}`,
    `timeout_sec: ${overrides.timeout_sec ?? 30}`,
    `privacy: ${overrides.privacy ?? "normal"}`,
    `max_cost_usd: ${overrides.max_cost_usd ?? 0}`,
    "---",
    overrides.body ??
      [
        "## Goal",
        "Append a fake edit to target.txt.",
        "",
        "## Constraints",
        "- Do not modify files outside target.txt.",
        "",
        "## Done when",
        "- `node verify.mjs` passes.",
      ].join("\n"),
    "",
  ].join("\n");
}

export async function writeBrief(dir: string, overrides: BriefOverrides = {}): Promise<string> {
  const file = path.join(dir, "brief.md");
  await writeFile(file, briefContent(overrides), "utf8");
  return file;
}

/** Removes any worktrees/branches created by a test so temp repos stay clean. */
export async function cleanupRuns(repo: string): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await readdir(path.join(repo, ".bullpen", "runs"));
  } catch {
    return;
  }
  for (const entry of entries) {
    await discardRun(repo, entry).catch(() => {
      // Best-effort cleanup.
    });
  }
}
