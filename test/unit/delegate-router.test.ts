import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegate, delegateMany } from "../../src/commands/delegate.js";
import { readState } from "../../src/core/state.js";
import { writeTestBackends } from "../helpers/backends.js";
import {
  briefContent,
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  writeBrief,
} from "../helpers/repo.js";

let home: string;
let repo: string;
let brief: string;
let previousHome: string | undefined;
let previousBackends: string | undefined;
let previousBehavior: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  previousBackends = process.env.BULLPEN_BACKENDS_DIR;
  previousBehavior = process.env.FAKE_BEHAVIOR;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  delete process.env.BULLPEN_BACKENDS_DIR;
  delete process.env.FAKE_BEHAVIOR;
  repo = await makeRepo();
  brief = await writeBrief(repo);
});

afterEach(async () => {
  await cleanupRuns(repo);
  await removeTempDir(repo);
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
  if (previousBackends === undefined) delete process.env.BULLPEN_BACKENDS_DIR;
  else process.env.BULLPEN_BACKENDS_DIR = previousBackends;
  if (previousBehavior === undefined) delete process.env.FAKE_BEHAVIOR;
  else process.env.FAKE_BEHAVIOR = previousBehavior;
});

describe("delegate router", () => {
  it("falls through from a rate-limited backend to the next chain entry", async () => {
    const backendsDir = await makeTempDir("bullpen-backends-");
    process.env.BULLPEN_BACKENDS_DIR = backendsDir;
    try {
      await writeTestBackends(backendsDir, [
        { id: "opencode", behavior: "429", cooldownMinutes: 60 },
        { id: "kilo", behavior: "success" },
      ]);

      const before = await readFile(path.join(repo, "target.txt"), "utf8");
      // Routing only: the review pass has its own tests.
      const { report } = await delegate({ brief, repo, review: false });

      expect(report.status).toBe("success");
      expect(report.backend).toBe("kilo");
      expect(
        report.attempts.filter((attempt) => !attempt.result.startsWith("skipped:")),
      ).toEqual([
        { backend: "opencode", result: "rate_limited" },
        { backend: "kilo", result: "success" },
      ]);
      expect(report.files_changed).toEqual(["target.txt"]);
      expect(await readFile(path.join(repo, "target.txt"), "utf8")).toBe(before);

      const state = await readState();
      expect(state.backends.opencode?.cooldown_until).toBeDefined();
    } finally {
      await removeTempDir(backendsDir);
    }
  });

  it("skips a backend that the previous run put on cooldown", async () => {
    const backendsDir = await makeTempDir("bullpen-backends-");
    process.env.BULLPEN_BACKENDS_DIR = backendsDir;
    try {
      await writeTestBackends(backendsDir, [
        { id: "opencode", behavior: "429", cooldownMinutes: 60 },
        { id: "kilo", behavior: "success" },
      ]);

      await delegate({ brief, repo });
      const { report } = await delegate({ brief, repo });

      expect(report.status).toBe("success");
      expect(report.backend).toBe("kilo");
      expect(
        report.attempts.some(
          (attempt) =>
            attempt.backend === "opencode" && attempt.result.startsWith("skipped:cooldown"),
        ),
      ).toBe(true);
      expect(report.attempts).toContainEqual({ backend: "kilo", result: "success" });
    } finally {
      await removeTempDir(backendsDir);
    }
  });

  it("retries a crashed backend once before moving on", async () => {
    process.env.FAKE_BEHAVIOR = "crash";
    const { report } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("worker_error");
    expect(report.attempts).toEqual([
      { backend: "fake", result: "crash" },
      { backend: "fake", result: "crash" },
    ]);
  });

  it("runs three briefs in parallel and creates three worktrees", async () => {
    const briefs = await Promise.all(
      [1, 2, 3].map(async (index) => {
        const file = path.join(repo, `brief-${index}.md`);
        await writeFile(file, briefContent({ title: `Parallel ${index}` }), "utf8");
        return file;
      }),
    );

    const results = await delegateMany({
      briefs,
      backend: "fake",
      repo,
      parallel: 3,
    });

    expect(results).toHaveLength(3);
    const runIds = new Set<string>();
    for (const result of results) {
      expect(result.error).toBeUndefined();
      expect(result.report?.status).toBe("success");
      expect(result.reportPath).toBeDefined();
      if (result.report) {
        runIds.add(result.report.run_id);
        expect(existsSync(path.join(repo, result.report.worktree))).toBe(true);
      }
    }
    expect(runIds.size).toBe(3);
  }, 60_000);

  it("rejects an empty brief list", async () => {
    await expect(delegateMany({ briefs: [], repo })).rejects.toThrow(/at least one/);
  });
});
