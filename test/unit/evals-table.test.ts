import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openResults, type RunMeta } from "../../evals/lib/results.js";
import type { RunRecord } from "../../evals/lib/run.js";
import { renderTable } from "../../evals/lib/table.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const META: RunMeta = {
  model: "m1",
  worker: "opencode",
  repeat: 1,
  real: true,
  effort: "medium",
  claude: "2.0.0",
  max_budget_usd: null,
  started: "2026-11-30T00:00:00.000Z",
};

function record(
  task: string,
  arm: "alone" | "bullpen",
  tokens: number | null,
  extra: Partial<RunRecord> = {},
): RunRecord {
  return {
    task,
    arm,
    repeat: 1,
    passed: true,
    reason: "",
    exit: "ok",
    usage: null,
    tokens,
    cost_usd: null,
    wall_sec: 30,
    bullpen:
      arm === "bullpen"
        ? { delegated: true, landed: true, backend: "opencode", worker_tokens: 900, est_avoided: 500 }
        : null,
    ...extra,
  };
}

function line(table: string, start: string): string {
  return table.split("\n").find((entry) => entry.startsWith(start)) ?? "";
}

describe("renderTable", () => {
  it("shows savings per task and in total, with the calibration ratio", () => {
    const table = renderTable(META, [
      record("a-task", "alone", 1000),
      record("a-task", "bullpen", 600),
    ]);

    expect(line(table, "| a-task |")).toBe(
      "| a-task | 1/1 | 1000 | 30s | 1/1 | 600 | 30s | 1/1 | 1/1 | opencode | 40% |",
    );
    expect(line(table, "Both arms passed")).toBe(
      "Both arms passed (1 task): alone 1000, Bullpen 600, savings 40%",
    );
    expect(line(table, "Calibration")).toContain("2.00");
    expect(table).not.toContain("STAND-IN");
    expect(table).toContain("m1");
    expect(table).toContain("Effort: medium | Claude: 2.0.0 | Budget: none");
    expect(table).toContain("cache read / 10");
  });

  it("shows negative savings", () => {
    const table = renderTable(META, [
      record("a-task", "alone", 1000),
      record("a-task", "bullpen", 1500),
    ]);
    expect(line(table, "| a-task |")).toContain("| -50% |");
  });

  it("excludes a failed pair from the passed total but not the measured total", () => {
    const table = renderTable(META, [
      record("a-task", "alone", 1000),
      record("a-task", "bullpen", 600),
      record("b-task", "alone", 1000),
      record("b-task", "bullpen", 100, { passed: false }),
    ]);

    expect(line(table, "Both arms passed")).toContain("(1 task): alone 1000, Bullpen 600");
    expect(line(table, "All measured")).toContain("(2 tasks): alone 2000, Bullpen 700");
    expect(line(table, "Pass rate")).toBe("Pass rate: alone 2/2, Bullpen 1/2");
  });

  it("says no measured pairs when nothing was measured", () => {
    const table = renderTable(META, [
      record("a-task", "alone", null, { passed: false, exit: "error" }),
      record("a-task", "bullpen", null, { passed: false, exit: "error" }),
    ]);

    expect(line(table, "Both arms passed")).toBe("Both arms passed: no measured pairs");
    expect(line(table, "All measured")).toBe("All measured: no measured pairs");
    expect(line(table, "| a-task |")).not.toContain("%");
    expect(line(table, "Calibration")).toContain("n/a");
  });

  it("uses the median over measured repeats", () => {
    const table = renderTable({ ...META, repeat: 4 }, [
      record("a-task", "alone", 100, { repeat: 1 }),
      record("a-task", "alone", 900, { repeat: 2 }),
      record("a-task", "alone", 200, { repeat: 3 }),
      record("a-task", "alone", null, { repeat: 4 }),
      record("a-task", "bullpen", 100),
    ]);
    expect(line(table, "| a-task |")).toContain("| 4/4 | 200 |");
    expect(line(table, "| a-task |")).toContain("| 50% |");
  });

  it("labels a stand-in run", () => {
    expect(renderTable({ ...META, real: false }, [])).toMatch(/^STAND-IN RUN: not a measurement/);
  });
});

describe("openResults", () => {
  let dir: string;

  beforeEach(async () => {
    dir = path.join(await makeTempDir("bullpen evals results "), "out");
  });

  afterEach(async () => {
    await removeTempDir(path.dirname(dir));
  });

  it("appends and reloads results, tolerating a half-written last line", async () => {
    const first = await openResults(dir, META, false);
    await first.append(record("a-task", "alone", 1));
    await appendFile(path.join(dir, "results.jsonl"), '{"task":"a-ta');

    const second = await openResults(dir, META, true);
    expect(second.records).toHaveLength(1);
    await second.append(record("a-task", "bullpen", 2));

    const third = await openResults(dir, META, true);
    expect(third.records.map((entry) => entry.arm)).toEqual(["alone", "bullpen"]);
    expect(await readFile(path.join(dir, "meta.json"), "utf8")).toContain('"model": "m1"');
  });

  it.each([
    ["model", { model: "m2" }],
    ["worker", { worker: "kilo" }],
    ["repeat", { repeat: 2 }],
    ["real", { real: false }],
    ["effort", { effort: "high" }],
    ["claude", { claude: "2.0.1" }],
    ["max_budget_usd", { max_budget_usd: 2 }],
  ])("refuses resume when %s differs", async (name, change) => {
    await openResults(dir, META, false);
    await expect(openResults(dir, { ...META, ...change }, true)).rejects.toThrow(
      new RegExp(name),
    );
  });

  it("keeps the first start date on resume", async () => {
    await openResults(dir, META, false);
    const resumed = await openResults(dir, { ...META, started: "later" }, true);
    expect(resumed.meta.started).toBe(META.started);
  });

  it("refuses to start in a directory that already has results", async () => {
    await openResults(dir, META, false);
    await expect(openResults(dir, META, false)).rejects.toThrow(/--resume/);
  });

  it("refuses to resume a directory without results", async () => {
    await expect(openResults(dir, META, true)).rejects.toThrow(/nothing to resume/);
  });
});
