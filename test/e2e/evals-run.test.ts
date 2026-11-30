import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claudeArgs, claudeVersion, resolveClaude } from "../../evals/lib/claude.js";
import { projectRoot } from "../../evals/lib/paths.js";
import { runArm, type RunOptions } from "../../evals/lib/run.js";
import { loadTasks, type EvalTask } from "../../evals/lib/tasks.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const root = projectRoot();
const standin = path.join(root, "test", "helpers", "standin-claude.mjs");

let tmpDir: string;
let task: EvalTask;

beforeAll(async () => {
  execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
    { cwd: root },
  );
  tmpDir = await makeTempDir("bullpen evals run ");
  [task] = (await loadTasks(path.join(root, "evals", "tasks"), ["bugfix-split"])) as [EvalTask];
}, 120_000);

afterAll(async () => {
  await removeTempDir(tmpDir);
});

function options(behavior: string, extra: Partial<RunOptions> = {}): RunOptions {
  return {
    claude: resolveClaude({ real: false, claude: standin, env: {} }),
    worker: "fake",
    repeat: 1,
    effort: "medium",
    fixtureDir: path.join(root, "evals", "fixture-repo"),
    cliPath: path.join(root, "dist", "cli.js"),
    tmpDir,
    env: {
      ...process.env,
      CLAUDE_CONFIG_DIR: path.join(tmpDir, "claude"),
      STANDIN: behavior,
      STANDIN_SOLUTION: path.join(task.dir, "solution"),
      FAKE_BEHAVIOR: "success",
    },
    ...extra,
  };
}

describe("runArm", () => {
  it("measures a passing run", async () => {
    const record = await runArm(task, "alone", options("solve", { keep: false }));

    expect(record).toMatchObject({
      task: "bugfix-split",
      arm: "alone",
      repeat: 1,
      passed: true,
      exit: "ok",
      tokens: 200,
      cost_usd: 0.01,
      bullpen: null,
    });
    expect(record.usage).toMatchObject({ input: 100, output: 50, cache_read: 200 });
  });

  it("records delegation, landing and the ledger estimate for the bullpen arm", async () => {
    const record = await runArm(task, "bullpen", options("delegate"));

    expect(record).toMatchObject({ passed: true, exit: "ok" });
    expect(record.bullpen).toEqual({
      delegated: true,
      landed: true,
      backend: "fake",
      worker_tokens: 1280,
      est_avoided: 800,
    });
  });

  it("marks a bullpen run that did not delegate", async () => {
    const record = await runArm(task, "bullpen", options("solve"));

    expect(record.bullpen).toMatchObject({ delegated: false, landed: false, backend: null });
    expect(record.passed).toBe(true);
  });

  it("records a run with no session file as unmeasured, not zero", async () => {
    const record = await runArm(task, "alone", options("nosession"));

    expect(record.tokens).toBeNull();
    expect(record.usage).toBeNull();
    expect(record.passed).toBe(true);
  });

  it("records a failing executable with its reason", async () => {
    const record = await runArm(task, "alone", options("fail"));

    expect(record).toMatchObject({ exit: "error", passed: false, tokens: null });
    expect(record.reason).toContain("not logged in");
  });

  it("times out and still records the run", async () => {
    const record = await runArm({ ...task, timeout_sec: 2 }, "alone", options("hang"));

    expect(record).toMatchObject({ exit: "timeout", passed: false, tokens: 200 });
    expect(record.reason).toContain("timed out");
  });

  it("removes the temp directory unless keep", async () => {
    const kept = await runArm(task, "alone", options("solve", { keep: true }));
    expect(existsSync(kept.kept!)).toBe(true);

    const removed = await runArm(task, "alone", options("solve"));
    expect(removed.kept).toBeUndefined();
  });
});

describe("resolveClaude", () => {
  it("refuses a real executable without --real", () => {
    expect(() => resolveClaude({ real: false, claude: "claude.exe", env: {} })).toThrow(/--real/);
    expect(() =>
      resolveClaude({ real: false, env: { CLAUDE_CODE_EXECPATH: "claude.exe" } }),
    ).toThrow(/--real/);
  });

  it("uses CLAUDE_CODE_EXECPATH, then PATH, with --real", () => {
    expect(resolveClaude({ real: true, env: { CLAUDE_CODE_EXECPATH: "/x/claude" } })).toEqual({
      command: "/x/claude",
      prefix: [],
    });
    expect(resolveClaude({ real: true, env: {} })).toEqual({ command: "claude", prefix: [] });
  });

  it("refuses a .cmd shim", () => {
    expect(() => resolveClaude({ real: true, claude: "C:\\npm\\claude.cmd", env: {} })).toThrow(
      /executable/,
    );
  });
});

describe("claudeVersion", () => {
  it("reads the version, and fails for an executable that cannot start", async () => {
    const command = resolveClaude({ real: false, claude: standin, env: {} });
    expect(await claudeVersion(command, process.env)).toBe("0.0.0 (stand-in)");
    await expect(
      claudeVersion({ command: "no-such-claude-here", prefix: [] }, process.env),
    ).rejects.toThrow(/no-such-claude-here/);
  });
});

describe("claudeArgs", () => {
  it("passes identical flags to both arms and never a bypass flag", () => {
    const fixed = { effort: "high", model: "m", maxBudgetUsd: 2 };
    const first = claudeArgs({ sessionId: "a", ...fixed });
    const second = claudeArgs({ sessionId: "b", ...fixed });

    expect(first.map((arg) => (arg === "a" ? "b" : arg))).toEqual(second);
    expect(first.join(" ")).not.toMatch(/dangerously|bypass/i);
    expect(first.slice(0, 5)).toEqual(["-p", "--output-format", "json", "--session-id", "a"]);
    const tail = ["--effort", "high", "--model", "m", "--max-budget-usd", "2"];
    expect(first.slice(-6)).toEqual(tail);
  });
});
