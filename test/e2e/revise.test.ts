import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegate } from "../../src/commands/delegate.js";
import { discard } from "../../src/commands/discard.js";
import { land } from "../../src/commands/land.js";
import { revise } from "../../src/commands/revise.js";
import { inlineBrief } from "../../src/core/brief.js";
import { latestPerRun, readLedger } from "../../src/core/ledger.js";
import { readReport } from "../../src/core/report.js";
import { packageRoot } from "../../src/util/paths.js";
import { writeTestBackends } from "../helpers/backends.js";
import { cleanupRuns, makeRepo, makeTempDir, removeTempDir } from "../helpers/repo.js";

const saved = { ...process.env };
let repo: string;
let home: string;
let backends: string;

beforeEach(async () => {
  home = await makeTempDir("bullpen-home-");
  backends = await makeTempDir("bullpen-backends-");
  await writeTestBackends(
    backends,
    ["review-adds", "review-breaks", "review-crash", "badedit"].map((id) => ({
      id,
      behavior: id,
    })),
  );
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

async function first(backend: string): Promise<string> {
  const brief = inlineBrief({
    goal: "Append a line to target.txt.",
    class: "tests",
    files: ["target.txt"],
    verify: "node verify.mjs",
  });
  return (await delegate({ brief, backend, repo })).report.run_id;
}

// The fake worker treats a revision like its review pass.
const feedback = "Also cover the empty input.";
const text = async (file: string): Promise<string> =>
  (await readFile(file, "utf8")).replace(/\r\n/g, "\n");

describe("revise", () => {
  it("sends the feedback back to the same worker and keeps what it adds", async () => {
    const runId = await first("review-adds");

    const { report } = await revise(runId, { feedback, repo });

    expect(report.run_id).toBe(runId);
    expect(report.status).toBe("success");
    expect(report.attempts.map((attempt) => attempt.result)).toEqual([
      "success",
      "revise:success",
    ]);
    expect(report.worker_tokens).toEqual({ input: 1500, output: 100, source: "reported" });
    expect(report.files_changed).toEqual(["target.txt"]);
    expect(report.diffstat).toContain("2 insertions");
    expect(report.risks).toEqual(["Review found a gap."]);
    expect(await readReport(repo, runId)).toEqual(report);
    expect(latestPerRun(await readLedger())[0]?.worker_tokens).toBe(1600);
    await land(runId, { repo });
    expect(await text(path.join(repo, "target.txt"))).toBe(
      "initial\n// fake edit\n// review edit\n",
    );
  });

  it.each([
    ["review-breaks", "revise:failed_verify"],
    ["review-crash", "revise:crash"],
  ])("keeps the earlier version when %s", async (backend, result) => {
    const runId = await first(backend);

    const { report } = await revise(runId, { feedback, repo });

    expect(report.status).toBe("success");
    expect(report.attempts.at(-1)?.result).toBe(result);
    await land(runId, { repo });
    expect(await text(path.join(repo, "target.txt"))).toBe("initial\n// fake edit\n");
    expect(existsSync(path.join(repo, "stray.txt"))).toBe(false);
  });

  it("puts the feedback and the original task in the worker prompt", async () => {
    const runId = await first("review-adds");
    await revise(runId, { feedback, repo });

    const stored = await readFile(
      path.join(repo, ".bullpen", "runs", runId, "brief.md"),
      "utf8",
    );
    expect(stored).toContain("Append a line to target.txt.");
    const { buildRevisionPrompt } = await import("../../src/commands/revise.js");
    const { parseBrief } = await import("../../src/core/brief.js");
    const prompt = buildRevisionPrompt(parseBrief(stored), feedback);
    expect(prompt).toContain("Append a line to target.txt.");
    expect(prompt).toContain(feedback);
    expect(prompt).toContain("## Revision");
  });

  it.each([
    ["empty feedback", "  ", /feedback/],
    ["a secret in the feedback", `use sk-${"a".repeat(24)}`, /secret/],
  ])("refuses %s", async (_name, bad, message) => {
    const runId = await first("review-adds");

    await expect(revise(runId, { feedback: bad, repo })).rejects.toThrow(message);
  });

  it("refuses a run that was landed or discarded, or never existed", async () => {
    const landedId = await first("review-adds");
    await land(landedId, { repo });
    const discardedId = await first("review-adds");
    await discard(discardedId, { repo });

    await expect(revise(landedId, { feedback, repo })).rejects.toThrow(/landed/);
    await expect(revise(discardedId, { feedback, repo })).rejects.toThrow(/discarded/);
    await expect(revise("nope", { feedback, repo })).rejects.toThrow(/nope/);
  });

  it("takes the newest run as latest", async () => {
    const runId = await first("review-adds");

    expect((await revise("latest", { feedback, repo })).report.run_id).toBe(runId);
  });

  it("works from the command line", async () => {
    const runId = await first("review-adds");
    const root = packageRoot();
    execFileSync(
      process.execPath,
      [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
      { cwd: root },
    );

    const output = execFileSync(
      process.execPath,
      [path.join(root, "dist", "cli.js"), "revise", runId, "--feedback", feedback, "--repo", repo],
      { env: process.env, encoding: "utf8" },
    );

    expect(output).toContain(`run ${runId}: success`);
  }, 120_000);
});
