import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectRoot } from "../../evals/lib/paths.js";
import { loadTasks, type EvalTask } from "../../evals/lib/tasks.js";
import { armEnv, prepareRun, removeRun } from "../../evals/lib/workspace.js";
import { makeTempDir, removeTempDir, run } from "../helpers/repo.js";

const execFileAsync = promisify(execFile);
const root = projectRoot();
const fixtureDir = path.join(root, "evals", "fixture-repo");
const cliPath = path.join(root, "dist", "cli.js");

let tmpDir: string;
let task: EvalTask;

beforeAll(async () => {
  execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
    { cwd: root },
  );
  tmpDir = await makeTempDir("bullpen evals space ");
  [task] = (await loadTasks(path.join(root, "evals", "tasks"), ["bugfix-split"])) as [EvalTask];
}, 120_000);

afterAll(async () => {
  await removeTempDir(tmpDir);
});

describe("prepareRun", () => {
  it("creates a committed repo with the task overlay", async () => {
    const space = await prepareRun(task, "alone", { fixtureDir, cliPath, tmpDir });

    expect(await run("git", ["status", "--porcelain"], space.repo)).toBe("");
    expect(existsSync(path.join(space.repo, "test", "split-regression.test.js"))).toBe(true);
    await removeRun(space);
    expect(existsSync(space.root)).toBe(false);
  });

  it("installs the skill only in the bullpen arm", async () => {
    const alone = await prepareRun(task, "alone", { fixtureDir, cliPath, tmpDir });
    const bullpen = await prepareRun(task, "bullpen", { fixtureDir, cliPath, tmpDir });
    const skill = path.join(".claude", "skills", "bullpen", "SKILL.md");

    expect(existsSync(path.join(alone.repo, skill))).toBe(false);
    expect(existsSync(path.join(bullpen.repo, skill))).toBe(true);
    expect(await run("git", ["ls-files", ".claude"], bullpen.repo)).toContain("SKILL.md");
    expect(readFileSync(path.join(bullpen.repo, ".bullpen", "mode"), "utf8").trim()).toBe("on");
    expect(bullpen.env.BULLPEN_HOME).toBe(bullpen.bullpenHome);
    expect(alone.env.BULLPEN_HOME).toBe(alone.bullpenHome);
    await removeRun(alone);
    await removeRun(bullpen);
  });

  it("puts a shim that runs bullpen from a path with spaces first on PATH", async () => {
    const space = await prepareRun(task, "bullpen", { fixtureDir, cliPath, tmpDir });
    const options = { cwd: space.repo, env: space.env, windowsHide: true };
    const { stdout } =
      process.platform === "win32"
        ? await execFileAsync("cmd.exe", ["/d", "/c", "bullpen", "--version"], options)
        : await execFileAsync("bullpen", ["--version"], options);
    const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

    expect(stdout.trim()).toBe(version);
    expect(existsSync(path.join(space.root, "shim", "bullpen"))).toBe(true);
    await removeRun(space);
  });
});

it("lets a shell command in either arm run as long as the task", async () => {
  for (const arm of ["alone", "bullpen"] as const) {
    const env = { ...process.env, BASH_MAX_TIMEOUT_MS: "1" };
    const space = await prepareRun(task, arm, { fixtureDir, cliPath, tmpDir, env });
    const expected = String(task.timeout_sec * 1000);
    expect(space.env.BASH_DEFAULT_TIMEOUT_MS).toBe(expected);
    expect(space.env.BASH_MAX_TIMEOUT_MS).toBe(expected);
    await removeRun(space);
  }
});

describe("armEnv", () => {
  it("removes inherited settings that would change a run, but keeps sign-in", () => {
    const keep = {
      CLAUDE_CODE_OAUTH_TOKEN: "test-value",
      CLAUDE_CODE_GIT_BASH_PATH: "bash",
      CLAUDE_CODE_USE_BEDROCK: "1",
      ANTHROPIC_BASE_URL: "url",
    };
    const env = armEnv({
      ...keep,
      CLAUDE_EFFORT: "max",
      CLAUDE_CODE_SIMPLE: "1",
      CLAUDE_CODE_HOST_SESSION_ID: "outer",
      CLAUDE_CODE_MESSAGING_SOCKET: "s",
      CLAUDE_AGENT_SDK_VERSION: "1",
      CLAUDE_PID: "1",
    });

    expect(env).toEqual(keep);
  });

  it("removes the outer session variables", () => {
    const env = armEnv({
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "outer",
      CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
      CLAUDE_CODE_CHILD_SESSION: "1",
      CLAUDE_CONFIG_DIR: "keep",
    });

    expect(env).toEqual({ CLAUDE_CONFIG_DIR: "keep" });
  });

  it("prepends to Path without adding a second key", () => {
    const env = armEnv({ Path: "x" }, { shimDir: "shim", bullpenHome: "home" });
    const keys = Object.keys(env).filter((key) => /^path$/i.test(key));

    expect(keys).toEqual(["Path"]);
    expect(env.Path).toBe(`shim${path.delimiter}x`);
  });
});
