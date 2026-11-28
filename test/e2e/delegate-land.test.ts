import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegate } from "../../src/commands/delegate.js";
import { land } from "../../src/commands/land.js";
import { status } from "../../src/commands/status.js";
import { readReport } from "../../src/core/report.js";
import { cleanupRuns, makeRepo, makeTempDir, removeTempDir, writeBrief } from "../helpers/repo.js";

let repo: string;
let home: string;
let previousHome: string | undefined;
let previousBehavior: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  previousBehavior = process.env.FAKE_BEHAVIOR;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  process.env.FAKE_BEHAVIOR = "success";
  repo = await makeRepo();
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

describe("e2e: delegate -> land -> status", () => {
  it("creates a worktree, verifies, lands and shows the run as landed", async () => {
    const brief = await writeBrief(repo, { title: "E2E fake edit" });
    const original = await readFile(path.join(repo, "target.txt"), "utf8");

    const { report } = await delegate({ brief, backend: "fake", repo });

    expect(report.status).toBe("success");
    expect(await readReport(repo, report.run_id)).toEqual(report);
    expect(await readFile(path.join(repo, "target.txt"), "utf8")).toBe(original);
    expect(existsSync(path.join(repo, report.worktree))).toBe(true);

    const result = await land(report.run_id, { repo });
    expect(result.merged).toBe(true);
    expect(result.alreadyLanded).toBe(false);

    const landed = await readFile(path.join(repo, "target.txt"), "utf8");
    expect(landed).toContain("// fake edit");
    expect(existsSync(path.join(repo, report.worktree))).toBe(false);

    const rows = await status({ repo });
    const row = rows.find((entry) => entry.report.run_id === report.run_id);
    expect(row?.state).toBe("landed");
    expect(row?.report.status).toBe("success");
  });
});
