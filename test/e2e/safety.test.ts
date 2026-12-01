import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegate, delegateMany } from "../../src/commands/delegate.js";
import { land } from "../../src/commands/land.js";
import { status } from "../../src/commands/status.js";
import { inlineBrief } from "../../src/core/brief.js";
import { latestPerRun, readLedger } from "../../src/core/ledger.js";
import { writeTestBackends } from "../helpers/backends.js";
import {
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  run,
  writeBrief,
} from "../helpers/repo.js";

const saved = { ...process.env };
let repo: string;
let home: string;
let backends: string;

beforeEach(async () => {
  home = await makeTempDir("bullpen-home-");
  backends = await makeTempDir("bullpen-backends-");
  await writeTestBackends(backends, [
    { id: "clean", behavior: "clean" },
    { id: "commits", behavior: "commits" },
    { id: "noop", behavior: "noop" },
    { id: "switches", behavior: "switches" },
    { id: "commit-crash", behavior: "commit-crash" },
    { id: "trainer", behavior: "clean", trains: "yes" },
  ]);
  process.env.BULLPEN_HOME = home;
  process.env.BULLPEN_BACKENDS_DIR = backends;
  repo = await makeRepo();
});

afterEach(async () => {
  await cleanupRuns(repo);
  for (const dir of [repo, home, backends]) await removeTempDir(dir);
  for (const name of ["BULLPEN_HOME", "BULLPEN_BACKENDS_DIR"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const git = (...args: string[]) => run("git", args, repo);
const text = async (file: string): Promise<string> =>
  (await readFile(path.join(repo, file), "utf8")).replace(/\r\n/g, "\n");

const brief = (taskClass = "docs") =>
  inlineBrief({
    goal: "Append a line to target.txt.",
    class: taskClass,
    files: ["target.txt"],
    verify: "node verify.mjs",
  });

const start = async (backend: string, taskClass?: string) =>
  (await delegate({ brief: brief(taskClass), backend, repo })).report;

async function commitFile(file: string, content: string, message: string): Promise<void> {
  await writeFile(path.join(repo, file), content);
  await git("add", "-A");
  await git("commit", "-m", message);
}

describe("landing while git is busy", () => {
  it("refuses during a merge and leaves the resolution alone", async () => {
    const report = await start("clean");
    await git("checkout", "-b", "other");
    await commitFile("target.txt", "other\n", "other");
    await git("checkout", "main");
    await commitFile("target.txt", "main\n", "main change");
    await git("merge", "other").catch(() => {
      // The conflict is the point.
    });
    await writeFile(path.join(repo, "target.txt"), "my resolution\n");
    await git("add", "target.txt");

    await expect(land(report.run_id, { repo })).rejects.toThrow(/merge is in progress/);

    expect(existsSync(path.join(repo, ".git", "MERGE_HEAD"))).toBe(true);
    expect(await text("target.txt")).toBe("my resolution\n");
    await git("merge", "--abort");
  });

  it("refuses during a cherry-pick", async () => {
    const report = await start("clean");
    await git("checkout", "-b", "other");
    await commitFile("target.txt", "other\n", "other");
    await git("checkout", "main");
    await commitFile("target.txt", "main\n", "main change");
    await git("cherry-pick", "other").catch(() => {});

    await expect(land(report.run_id, { repo })).rejects.toThrow(/cherry-pick is in progress/);
    await git("cherry-pick", "--abort");
  });
});

describe("landing onto the branch the run started from", () => {
  it("refuses another branch unless told to", async () => {
    const report = await start("clean");
    await git("checkout", "-b", "elsewhere");

    await expect(land(report.run_id, { repo })).rejects.toThrow(/main.*--onto-current/s);
    expect(await text("target.txt")).toBe("initial\n");

    await land(report.run_id, { repo, ontoCurrent: true });
    expect(await text("target.txt")).toContain("// fake edit");
  });
});

describe("a worker that commits for itself", () => {
  it("still has every change checked against the file list", async () => {
    const report = await start("commits");

    expect(report.status).toBe("success");
    expect(report.files_changed).toEqual(["outside.txt", "target.txt"]);
    expect(report.risks).toEqual(["changed files outside the brief: outside.txt"]);
    await expect(land("latest", { repo, ifClean: true })).rejects.toThrow(/outside\.txt/);
    expect(existsSync(path.join(repo, "outside.txt"))).toBe(false);
  });

  it("does not leak a failed attempt's commits into the next backend", async () => {
    await writeTestBackends(backends, [
      { id: "opencode", behavior: "commit-crash" },
      { id: "kilo", behavior: "clean" },
    ]);

    const { report } = await delegate({ brief: brief(), repo });

    expect(report.backend).toBe("kilo");
    expect(report.files_changed).toEqual(["target.txt"]);
  });

  it("fails a run whose worktree left its branch", async () => {
    const report = await start("switches");

    expect(report.status).toBe("worker_error");
    expect(report.summary).toContain("moved the worktree off its branch");
  });
});

describe("a worker that changes nothing", () => {
  it("is not a success and earns no savings", async () => {
    const report = await start("noop");

    expect(report.status).toBe("worker_error");
    expect(report.summary).toContain("changed nothing");
    await expect(land(report.run_id, { repo })).rejects.toThrow(/only successful/);
    expect(latestPerRun(await readLedger())[0]?.est_orchestrator_tokens_avoided).toBe(0);
  });

  it("may succeed at a review, which has nothing to land or credit", async () => {
    const report = await start("noop", "review");

    expect(report.status).toBe("success");
    await expect(land(report.run_id, { repo })).rejects.toThrow(/nothing to land/);
    expect((await status({ repo }))[0]?.state).toBe("pending");
  });
});

describe("private tasks", () => {
  it("honours --private for a brief file", async () => {
    const file = await writeBrief(repo);

    await expect(
      delegate({ brief: file, backend: "trainer", repo, private: true }),
    ).rejects.toThrow(/excluded by privacy/);
  });

  it("honours --private for parallel briefs", async () => {
    const file = await writeBrief(repo);

    const [result] = await delegateMany({
      briefs: [file],
      backend: "trainer",
      repo,
      private: true,
    });

    expect(result?.error).toContain("excluded by privacy");
  });

  it("refuses a model the backend does not list", async () => {
    await expect(
      delegate({ brief: brief(), backend: "clean", repo, private: true, model: "other/model" }),
    ).rejects.toThrow(/--model.*private/s);
  });
});

describe(".bullpen directory", () => {
  it("is hidden from git without touching tracked files", async () => {
    await start("clean");
    await start("clean");

    expect(await git("status", "--porcelain")).toBe("");
    const exclude = await readFile(path.join(repo, ".git", "info", "exclude"), "utf8");
    expect(exclude.match(/^\.bullpen\/$/gm)).toHaveLength(1);
  });
});
