import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildPrompt,
  buildReviewPrompt,
  delegate,
  describeRun,
} from "../../src/commands/delegate.js";
import { land } from "../../src/commands/land.js";
import { inlineBrief } from "../../src/core/brief.js";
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
    ["review-adds", "review-breaks", "review-crash", "clean", "badedit"].map((id) => ({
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

// Opt-in: it has not been shown to improve quality and it is slow.
const reviewedRun = (backend: string, taskClass = "tests") =>
  delegate({ brief: brief(taskClass), backend, repo, review: true });

const brief = (taskClass = "tests") =>
  inlineBrief({
    goal: "Append a line to target.txt.",
    class: taskClass,
    files: ["target.txt"],
    verify: "node verify.mjs",
  });

const results = (attempts: Array<{ result: string }>): string[] =>
  attempts.map((attempt) => attempt.result);

async function landed(runId: string): Promise<string> {
  await land(runId, { repo });
  // Git may convert line endings on checkout.
  return (await readFile(path.join(repo, "target.txt"), "utf8")).replace(/\r\n/g, "\n");
}

describe("second review pass", () => {
  it("asks the worker to go back over the tests it wrote", () => {
    const prompt = buildReviewPrompt(brief());

    expect(prompt.startsWith(buildPrompt(brief()))).toBe(true);
    expect(prompt).toContain("## Review pass");
    expect(prompt).toContain("condition by condition");
  });

  it("keeps what the review adds, and counts both passes", async () => {
    const { report, reportPath } = await reviewedRun("review-adds");

    expect(report.status).toBe("success");
    expect(results(report.attempts)).toEqual(["success", "review:success"]);
    expect(report.worker_tokens).toEqual({ input: 1500, output: 100, source: "reported" });
    expect(report.risks).toEqual(["Review found a gap."]);
    expect(report.summary).toBe("First pass done.");
    expect(describeRun(report, reportPath)).not.toContain("review pass");
    expect(await landed(report.run_id)).toBe("initial\n// fake edit\n// review edit\n");
  });

  it.each([
    ["review-breaks", "review:failed_verify"],
    ["review-crash", "review:crash"],
  ])("falls back to the first version when %s", async (backend, result) => {
    const { report, reportPath } = await reviewedRun(backend);

    expect(report.status).toBe("success");
    expect(results(report.attempts)).toEqual(["success", result]);
    expect(report.verify.exit_code).toBe(0);
    expect(report.files_changed).toEqual(["target.txt"]);
    expect(report.risks).toEqual(["none"]);
    expect(describeRun(report, reportPath)).toContain("kept the first version");
    expect(await landed(report.run_id)).toBe("initial\n// fake edit\n");
    // A file the failed pass created must not survive it.
    expect(existsSync(path.join(repo, "stray.txt"))).toBe(false);
  });

  it("is only for tests", async () => {
    const { report } = await reviewedRun("review-adds", "docs");

    expect(results(report.attempts)).toEqual(["success"]);
  });

  it("is off unless asked for", async () => {
    const { report } = await delegate({ brief: brief(), backend: "review-adds", repo });

    expect(results(report.attempts)).toEqual(["success"]);
  });

  it("does not follow a failed first pass", async () => {
    const { report } = await reviewedRun("badedit");

    expect(results(report.attempts)).toEqual(["failed_verify"]);
  });
});
