import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegate } from "../../src/commands/delegate.js";
import { ledgerPath } from "../../src/core/ledger.js";
import { readReport } from "../../src/core/report.js";
import { getRunState } from "../../src/core/workspace.js";
import {
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  run,
  writeBrief,
} from "../helpers/repo.js";

let repo: string;
let home: string;
let brief: string;
let previousHome: string | undefined;
let previousBehavior: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  previousBehavior = process.env.FAKE_BEHAVIOR;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  process.env.FAKE_BEHAVIOR = "success";
  repo = await makeRepo();
  brief = await writeBrief(repo);
});

afterEach(async () => {
  await cleanupRuns(repo);
  await removeTempDir(repo);
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
  if (previousBehavior === undefined) delete process.env.FAKE_BEHAVIOR;
  else process.env.FAKE_BEHAVIOR = previousBehavior;
});

describe("delegate (single backend, no fallback)", () => {
  it("runs the fake backend, verifies, commits and leaves the main tree untouched", async () => {
    const before = await readFile(path.join(repo, "target.txt"), "utf8");

    const { report, reportPath } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("success");
    expect(report.backend).toBe("fake");
    expect(report.files_changed).toEqual(["target.txt"]);
    expect(report.verify.exit_code).toBe(0);
    expect(report.worker_tokens.source).toBe("reported");
    expect(report.summary.length).toBeGreaterThan(0);
    expect(existsSync(reportPath)).toBe(true);

    const persisted = await readReport(repo, report.run_id);
    expect(persisted).toEqual(report);

    expect(await readFile(path.join(repo, "target.txt"), "utf8")).toBe(before);
    expect(existsSync(path.join(repo, report.worktree))).toBe(true);
    expect(await getRunState(repo, report.run_id)).toBe("pending");

    const ledger = await readFile(ledgerPath(), "utf8");
    const line = JSON.parse(ledger.trim());
    expect(line.backend).toBe("fake");
    expect(line.status).toBe("success");
    expect(line.measurement).toBe("estimate");
  });

  it("classifies a 429 as rate_limited without a fallback", async () => {
    process.env.FAKE_BEHAVIOR = "429";
    const { report } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("worker_error");
    expect(report.attempts).toEqual([{ backend: "fake", result: "rate_limited" }]);
    expect(report.verify.exit_code).toBe(-1);
    expect(report.verify.tail).toContain("not run");
  });

  it("classifies a crash as worker_error", async () => {
    process.env.FAKE_BEHAVIOR = "crash";
    const { report } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("worker_error");
    expect(report.attempts[0]?.result).toBe("crash");
  });

  it("reports failed_verify when the worker edit breaks the verify command", async () => {
    process.env.FAKE_BEHAVIOR = "badedit";
    const { report } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("failed_verify");
    expect(report.verify.exit_code).toBe(1);
    expect(report.files_changed).toEqual(["target.txt"]);
    expect(await getRunState(repo, report.run_id)).toBe("pending");
  });

  it("times out and kills the worker", async () => {
    process.env.FAKE_BEHAVIOR = "hang";
    const shortBrief = await writeBrief(repo, { timeout_sec: 1 });
    const { report } = await delegate({ brief: shortBrief, backend: "fake", repo });

    expect(report.status).toBe("timeout");
    expect(report.duration_sec).toBeLessThan(30);
  }, 30_000);

  it("rejects a brief without files or verify before creating a run", async () => {
    const badBrief = await writeBrief(repo, { files: [], verify: "" });
    await expect(delegate({ brief: badBrief, backend: "fake", repo })).rejects.toThrow(
      /brief rejected/,
    );
  });

  it("rejects an unknown backend", async () => {
    await expect(delegate({ brief, backend: "nope", repo })).rejects.toThrow(/unknown backend/);
  });

  it("reports no_backend when the binary cannot start", async () => {
    const backendsDir = await makeTempDir("bullpen-backends-");
    const previousDir = process.env.BULLPEN_BACKENDS_DIR;
    process.env.BULLPEN_BACKENDS_DIR = backendsDir;
    try {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(
        path.join(backendsDir, "nobinary.yaml"),
        [
          "id: nobinary",
          "name: Missing binary",
          "binary: definitely-not-real-binary-xyz",
          'detect: "definitely-not-real-binary-xyz --version"',
          "transport: native",
          'command: ["definitely-not-real-binary-xyz", "{prompt}"]',
          "prompt_via: arg",
          "output: text",
          "cost_tier: free",
          "trains_on_data: no",
          "models:",
          "  default: none",
          "quota:",
          "  kind: unknown",
          "classes: [tests]",
          "",
        ].join("\n"),
        "utf8",
      );

      const { report } = await delegate({ brief, backend: "nobinary", repo });
      expect(report.status).toBe("no_backend");
      expect(report.attempts[0]?.result).toBe("missing");
    } finally {
      if (previousDir === undefined) delete process.env.BULLPEN_BACKENDS_DIR;
      else process.env.BULLPEN_BACKENDS_DIR = previousDir;
      await removeTempDir(backendsDir);
    }
  });

  it("does not commit a failed run", async () => {
    process.env.FAKE_BEHAVIOR = "badedit";
    const { report } = await delegate({ brief, backend: "fake", repo });
    expect(report.status).toBe("failed_verify");

    const log = await run("git", ["log", "--oneline", "-1"], repo);
    expect(log).toContain("initial");
  });
});
