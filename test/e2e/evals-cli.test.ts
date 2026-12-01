import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { projectRoot } from "../../evals/lib/paths.js";
import { main } from "../../evals/run-evals.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const root = projectRoot();
const standin = path.join(root, "test", "helpers", "standin-claude.mjs");

let tmpDir: string;
let out: string;
let env: NodeJS.ProcessEnv;
let logs: string[];
let errors: string[];

beforeAll(() => {
  execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
    { cwd: root },
  );
}, 120_000);

beforeEach(async () => {
  tmpDir = await makeTempDir("bullpen evals cli ");
  out = path.join(tmpDir, "out");
  env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(tmpDir, "claude"), STANDIN: "solve" };
  delete env.STANDIN_SOLUTION;
  logs = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void logs.push(line));
  vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(line));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await removeTempDir(tmpDir);
});

const ARGS = ["--claude", standin, "--tasks", "bugfix-split,bugfix-dates", "--worker", "fake"];

async function records(): Promise<{ task: string; arm: string }[]> {
  const raw = await readFile(path.join(out, "results.jsonl"), "utf8");
  return raw.trim().split("\n").map((line) => JSON.parse(line));
}

describe("run-evals", () => {
  it("runs both arms, alternating the first, and writes results and table", async () => {
    expect(await main([...ARGS, "--out", out], env)).toBe(0);

    expect((await records()).map((entry) => `${entry.task} ${entry.arm}`)).toEqual([
      "bugfix-dates bullpen",
      "bugfix-dates alone",
      "bugfix-split alone",
      "bugfix-split bullpen",
    ]);
    const table = await readFile(path.join(out, "table.md"), "utf8");
    expect(table).toContain("STAND-IN RUN");
    expect(table).toContain("| bugfix-split |");
  }, 120_000);

  it("keeps stand-in sessions in a throwaway config directory", async () => {
    const outer = env.CLAUDE_CONFIG_DIR!;

    await main(["--claude", standin, "--tasks", "bugfix-split", "--out", out], env);

    expect(existsSync(outer)).toBe(false);
    const raw = await readFile(path.join(out, "results.jsonl"), "utf8");
    expect(raw.match(/"tokens":200/g)).toHaveLength(2);
  }, 120_000);

  it("resumes without repeating finished runs", async () => {
    await main([...ARGS, "--out", out], env);
    const lines = (await readFile(path.join(out, "results.jsonl"), "utf8")).trim().split("\n");
    await writeFile(path.join(out, "results.jsonl"), `${lines.slice(0, 3).join("\n")}\n`);
    logs = [];

    expect(await main([...ARGS, "--resume", out], env)).toBe(0);

    expect(await records()).toHaveLength(4);
    expect(logs.filter((line) => /^bugfix-/.test(line))).toHaveLength(1);
  }, 120_000);

  it("refuses --resume with a different worker", async () => {
    const one = ["--claude", standin, "--tasks", "bugfix-split", "--out", out];
    await main([...one, "--worker", "fake"], env);

    const resumed = ["--claude", standin, "--tasks", "bugfix-split", "--resume", out];
    expect(await main([...resumed, "--worker", "kilo"], env)).toBe(1);
    expect(errors.join("\n")).toContain("worker");
  }, 120_000);

  describe("--flow", () => {
    const one = ["--claude", standin, "--tasks", "bugfix-split", "--worker", "fake"];

    it("records the review flow and refuses to resume it as another", async () => {
      expect(await main([...one, "--flow", "review", "--out", out], env)).toBe(0);
      expect(await readFile(path.join(out, "table.md"), "utf8")).toContain("Flow: review");

      expect(await main([...one, "--resume", out], env)).toBe(1);
      expect(errors.join("\n")).toContain("flow");
    }, 120_000);

    it("reuses Claude-alone runs from another flow", async () => {
      const earlier = path.join(tmpDir, "earlier");
      await main([...one, "--out", earlier], env);

      expect(
        await main([...one, "--flow", "review", "--out", out, "--reuse-alone", earlier], env),
      ).toBe(0);
    }, 120_000);

    it("rejects an unknown flow", async () => {
      expect(await main([...one, "--flow", "magic", "--out", out], env)).toBe(1);
      expect(errors.join("\n")).toContain("--flow");
    });
  });

  describe("--reuse-alone", () => {
    const one = ["--claude", standin, "--tasks", "bugfix-split", "--worker", "fake"];
    let earlier: string;

    beforeEach(async () => {
      earlier = path.join(tmpDir, "earlier");
      await main([...one, "--out", earlier], env);
      logs = [];
    }, 120_000);

    const reuse = (...extra: string[]) =>
      main([...one, "--out", out, "--reuse-alone", earlier, ...extra], env);

    it("copies the saved run and only starts Bullpen", async () => {
      expect(await reuse()).toBe(0);

      expect((await records()).map((entry) => entry.arm).sort()).toEqual(["alone", "bullpen"]);
      expect(logs.filter((line) => /^bugfix-split \w+ #1/.test(line))).toHaveLength(1);
      expect(logs.join("\n")).toContain("reusing 1 saved Claude-alone run");
      const table = await readFile(path.join(out, "table.md"), "utf8");
      expect(table).toContain("1 Claude-alone run was reused from an earlier batch");
    }, 120_000);

    it("reuses across a different worker", async () => {
      expect(await reuse("--worker", "kilo")).toBe(0);
      expect(logs.join("\n")).toContain("reusing 1 saved Claude-alone run");
    }, 120_000);

    it("refuses results from another effort", async () => {
      expect(await reuse("--effort", "low")).toBe(1);

      expect(errors.join("\n")).toContain("effort");
      expect(existsSync(out)).toBe(false);
    }, 120_000);

    it("runs again when the task has changed since", async () => {
      const file = path.join(earlier, "results.jsonl");
      const text = await readFile(file, "utf8");
      await writeFile(file, text.replace(/"inputs":"[0-9a-f]+"/g, '"inputs":"0000"'));

      expect(await reuse()).toBe(0);

      expect(logs.join("\n")).toContain("bugfix-split: the task changed");
      expect(logs.filter((line) => /^bugfix-split \w+ #1/.test(line))).toHaveLength(2);
    }, 120_000);

    it("says when a saved run cannot be checked for changes", async () => {
      const file = path.join(earlier, "results.jsonl");
      const text = await readFile(file, "utf8");
      await writeFile(file, text.replace(/,"inputs":"[0-9a-f]+"/g, ""));

      expect(await reuse()).toBe(0);

      expect(logs.join("\n")).toContain("not verified");
      expect(logs.filter((line) => /^bugfix-split \w+ #1/.test(line))).toHaveLength(1);
    }, 120_000);

    it("explains a directory without results", async () => {
      const missing = path.join(tmpDir, "nothing");

      expect(await main([...one, "--out", out, "--reuse-alone", missing], env)).toBe(1);

      expect(errors.join("\n")).toContain(missing);
    });
  });

  it("stops before any run when the real executable cannot start", async () => {
    const args = ["--real", "--model", "m", "--claude", path.join(tmpDir, "no-claude.exe")];

    expect(await main([...args, "--out", out], env)).toBe(1);

    expect(errors.join("\n")).toContain("no-claude.exe");
    expect(existsSync(out)).toBe(false);
  });

  it.each([
    ["--model with --real", ["--real", "--claude", standin], /--model/],
    ["a real executable without --real", ["--claude", "claude.exe"], /--real/],
    ["a positive --repeat", ["--claude", standin, "--repeat", "0"], /--repeat/],
    ["a known --effort", ["--claude", standin, "--effort", "huge"], /--effort/],
    ["a positive budget", ["--claude", standin, "--max-budget-usd", "x"], /--max-budget-usd/],
    ["known options", ["--claude", standin, "--nope"], /nope/],
    ["--out or --resume, not both", ["--claude", standin, "--resume", "a"], /--resume/],
  ])("requires %s", async (_name, args, message) => {
    expect(await main([...args, "--out", out], env)).toBe(1);

    expect(errors.join("\n")).toMatch(message);
    expect(existsSync(out)).toBe(false);
  });
});
