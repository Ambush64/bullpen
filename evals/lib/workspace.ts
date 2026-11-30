import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Arm, EvalTask } from "./tasks.js";

const execFileAsync = promisify(execFile);

/**
 * Inherited `CLAUDE*` variables tie a nested run to the outer session or change
 * how it behaves, so only these (sign-in and platform setup) pass through.
 */
const KEPT_CLAUDE_ENV = new Set([
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_GIT_BASH_PATH",
]);

export interface RunSpace {
  root: string;
  repo: string;
  bullpenHome: string;
  env: NodeJS.ProcessEnv;
}

export interface PrepareOptions {
  fixtureDir: string;
  /** The built `bullpen` CLI. */
  cliPath: string;
  tmpDir?: string;
  env?: NodeJS.ProcessEnv;
}

export function armEnv(
  base: NodeJS.ProcessEnv,
  extra?: { shimDir: string; bullpenHome: string },
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const name of Object.keys(env)) {
    const upper = name.toUpperCase();
    if (upper.startsWith("CLAUDE") && !KEPT_CLAUDE_ENV.has(upper)) delete env[name];
  }
  if (extra) {
    // Windows spells it `Path`; a second `PATH` key would win or lose at random.
    const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    env[key] = env[key] ? `${extra.shimDir}${path.delimiter}${env[key]}` : extra.shimDir;
    env.BULLPEN_HOME = extra.bullpenHome;
  }
  return env;
}

/** `bullpen` for both shells, pointing at the built CLI; nothing global is installed. */
async function writeShim(shimDir: string, cliPath: string): Promise<void> {
  await mkdir(shimDir, { recursive: true });
  const posix = (value: string): string => value.split(path.sep).join("/");
  const sh = path.join(shimDir, "bullpen");
  await writeFile(sh, `#!/bin/sh\nexec "${posix(process.execPath)}" "${posix(cliPath)}" "$@"\n`);
  await chmod(sh, 0o755);
  await writeFile(
    path.join(shimDir, "bullpen.cmd"),
    `@echo off\r\n"${process.execPath}" "${cliPath}" %*\r\n`,
  );
}

/** A fresh committed copy of the fixture, set up for one arm. */
export async function prepareRun(
  task: EvalTask,
  arm: Arm,
  options: PrepareOptions,
): Promise<RunSpace> {
  // Claude Code asks for approval on Windows short names such as `NAME~1`.
  const root = await realpath(
    await mkdtemp(path.join(options.tmpDir ?? os.tmpdir(), "bullpen-eval-")),
  );
  const repo = path.join(root, "repo");
  const bullpenHome = path.join(root, "home");
  const base = options.env ?? process.env;

  await cp(options.fixtureDir, repo, { recursive: true });
  const overlay = path.join(task.dir, "files");
  if (existsSync(overlay)) await cp(overlay, repo, { recursive: true, force: true });
  await mkdir(bullpenHome, { recursive: true });

  const git = (...args: string[]) =>
    execFileAsync("git", args, { cwd: repo, windowsHide: true });
  await git("init", "-b", "main");
  await git("config", "user.name", "Bullpen Eval");
  await git("config", "user.email", "eval@example.com");

  let env: NodeJS.ProcessEnv = { ...armEnv(base), BULLPEN_HOME: bullpenHome };
  if (arm === "bullpen") {
    const shimDir = path.join(root, "shim");
    await writeShim(shimDir, options.cliPath);
    env = armEnv(base, { shimDir, bullpenHome });
    const bullpen = (...args: string[]) =>
      execFileAsync(process.execPath, [options.cliPath, ...args, "--repo", repo], {
        env,
        windowsHide: true,
      });
    // Before the commit, so delegated worktrees contain the skill too.
    await bullpen("init", "--claude");
    await bullpen("mode", "on");
  }

  // A shell command, such as `bullpen delegate`, may need the whole task time.
  const bashTimeout = String(task.timeout_sec * 1000);
  env.BASH_DEFAULT_TIMEOUT_MS = bashTimeout;
  env.BASH_MAX_TIMEOUT_MS = bashTimeout;

  await git("add", "-A");
  await git("commit", "-m", "fixture");
  return { root, repo, bullpenHome, env };
}

export async function removeRun(space: RunSpace): Promise<void> {
  await rm(space.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => {
      // Windows may keep a handle briefly; a leftover temp dir is harmless.
    },
  );
}
