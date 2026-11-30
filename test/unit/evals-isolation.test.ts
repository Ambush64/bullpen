import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { instructionFiles } from "../../evals/lib/isolation.js";
import { projectRoot } from "../../evals/lib/paths.js";
import { loadTasks } from "../../evals/lib/tasks.js";
import { prepareRun, removeRun } from "../../evals/lib/workspace.js";
import { main } from "../../evals/run-evals.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const root = projectRoot();
let dir: string;

beforeAll(() => {
  execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
    { cwd: root },
  );
}, 120_000);

beforeEach(async () => {
  dir = await realpath(await makeTempDir("bullpen-evals-iso-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await removeTempDir(dir);
});

describe("run directory", () => {
  it("is a canonical path, with no links or Windows short names", async () => {
    const real = path.join(dir, "real");
    await mkdir(real);
    // Another spelling of the same directory. Windows is case-insensitive;
    // elsewhere use a link. (Creating inside a junction hangs on some machines.)
    const alias = path.join(dir, process.platform === "win32" ? "REAL" : "alias");
    if (process.platform !== "win32") await symlink(real, alias);
    const [task] = await loadTasks(path.join(root, "evals", "tasks"), ["bugfix-split"]);

    const space = await prepareRun(task!, "alone", {
      fixtureDir: path.join(root, "evals", "fixture-repo"),
      cliPath: path.join(root, "dist", "cli.js"),
      tmpDir: alias,
    });

    expect(path.dirname(space.root)).toBe(real);
    await removeRun(space);
  });
});

describe("instructionFiles", () => {
  it("finds instruction files in the directory and above it", async () => {
    const work = path.join(dir, "a", "b");
    await mkdir(path.join(dir, "a", ".claude"), { recursive: true });
    await mkdir(work);
    await writeFile(path.join(dir, "CLAUDE.md"), "x");
    await writeFile(path.join(dir, "a", ".claude", "CLAUDE.md"), "x");
    await writeFile(path.join(work, "CLAUDE.local.md"), "x");

    expect(instructionFiles(work)).toEqual(
      expect.arrayContaining([
        path.join(work, "CLAUDE.local.md"),
        path.join(dir, "a", ".claude", "CLAUDE.md"),
        path.join(dir, "CLAUDE.md"),
      ]),
    );
  });

  it("stops a real batch whose runs would inherit them", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(line));
    vi.spyOn(console, "log").mockImplementation(() => {});
    await writeFile(path.join(dir, "CLAUDE.md"), "x");
    const out = path.join(dir, "out");
    const standin = path.join(root, "test", "helpers", "standin-claude.mjs");

    const code = await main(
      ["--real", "--model", "m", "--claude", standin, "--tasks", "bugfix-split",
        "--work-dir", path.join(dir, "work"), "--out", out],
      { ...process.env, CLAUDE_CONFIG_DIR: path.join(dir, "claude") },
    );

    expect(code).toBe(1);
    expect(errors.join("\n")).toContain(path.join(dir, "CLAUDE.md"));
    expect(errors.join("\n")).toContain("--work-dir");
    expect(existsSync(out)).toBe(false);
  });
});
