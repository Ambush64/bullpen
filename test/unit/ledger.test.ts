import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendLedger,
  appendReview,
  estimateAvoidedTokens,
  latestPerRun,
  ledgerPath,
  readLedger,
} from "../../src/core/ledger.js";
import { makeReport } from "../helpers/fixtures.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let home: string;
let previousHome: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
});

afterEach(async () => {
  if (previousHome === undefined) {
    delete process.env.BULLPEN_HOME;
  } else {
    process.env.BULLPEN_HOME = previousHome;
  }
  await removeTempDir(home);
});

describe("ledger", () => {
  it("writes a worker-side line under BULLPEN_HOME", async () => {
    const report = makeReport({ worker_tokens: { input: 1000, output: 100, source: "reported" } });
    const line = await appendLedger(report, {
      repo: "/tmp/repo",
      class: "tests",
      now: new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(line.worker_tokens).toBe(1100);
    expect(line.est_orchestrator_tokens_avoided).toBe(700);
    expect(line.net_saved_est).toBe(700);
    expect(line.orchestrator_tokens_spent).toEqual({ brief: 0, review: 0 });
    expect(line.measurement).toBe("estimate");
    expect(line.ts).toBe("2026-01-01T00:00:00.000Z");

    const raw = await readFile(ledgerPath(), "utf8");
    const lines = raw.trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toEqual(line);
  });

  it("labels supplied orchestrator tokens as session-jsonl", async () => {
    const line = await appendLedger(makeReport(), {
      repo: "/tmp/repo",
      class: "tests",
      briefTokens: 2100,
      reviewTokens: 1400,
    });

    expect(line.orchestrator_tokens_spent).toEqual({ brief: 2100, review: 1400 });
    expect(line.measurement).toBe("session-jsonl");
    expect(line.net_saved_est).toBe(700 - 2100 - 1400);
  });

  it("appends one line per run", async () => {
    await appendLedger(makeReport(), { repo: "/tmp/repo", class: "tests" });
    await appendLedger(makeReport({ run_id: "2026-01-02T00-00-00Z-bbbb" }), {
      repo: "/tmp/repo",
      class: "docs",
    });

    const raw = await readFile(ledgerPath(), "utf8");
    expect(raw.trim().split(/\r?\n/)).toHaveLength(2);
  });

  it("adds review tokens as a newer line for the same run", async () => {
    await appendLedger(makeReport(), {
      repo: "/tmp/repo",
      class: "tests",
      briefTokens: 200,
      now: new Date("2026-01-01T00:00:00.000Z"),
    });

    const updated = await appendReview("2026-01-01T00-00-00Z-abcd", 300);

    expect(updated?.orchestrator_tokens_spent).toEqual({ brief: 200, review: 300 });
    expect(updated?.net_saved_est).toBe(200);
    expect(updated?.ts).toBe("2026-01-01T00:00:00.000Z");
    expect(await readLedger()).toHaveLength(2);
    expect(latestPerRun(await readLedger())).toEqual([updated]);
  });

  it("adds no review line for an unknown run", async () => {
    expect(await appendReview("unknown", 1)).toBeUndefined();
    expect(await readLedger()).toEqual([]);
  });

  it("uses the avoided-cost model from PLAN.md §8.3", () => {
    expect(estimateAvoidedTokens(1000, 100)).toBe(700);
    expect(estimateAvoidedTokens(0, 0)).toBe(0);
  });
});
