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
