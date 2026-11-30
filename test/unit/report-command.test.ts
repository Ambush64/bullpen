import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildReport,
  formatReportTable,
  parseSince,
  report,
} from "../../src/commands/report.js";
import {
  LedgerLineSchema,
  ledgerPath,
  type LedgerLine,
} from "../../src/core/ledger.js";
import { resolveRepoRoot } from "../../src/core/workspace.js";
import {
  makeRepo,
  makeTempDir,
  removeTempDir,
} from "../helpers/repo.js";

const NOW = new Date("2026-01-12T00:00:00.000Z");
const REPO = path.resolve("example-repo");

function line(
  overrides: Partial<LedgerLine> &
    Pick<LedgerLine, "run_id" | "ts" | "backend" | "status">,
): LedgerLine {
  return LedgerLineSchema.parse({
    repo: REPO,
    class: "tests" as LedgerLine["class"],
    orchestrator_tokens_spent: { brief: 0, review: 0 },
    worker_tokens: 0,
    est_orchestrator_tokens_avoided: 0,
    net_saved_est: 0,
    measurement: "estimate" as const,
    ...overrides,
  });
}

const A = line({
  run_id: "a",
  ts: "2026-01-10T00:00:00.000Z",
  backend: "fake",
  status: "success",
  worker_tokens: 1100,
  est_orchestrator_tokens_avoided: 700,
  net_saved_est: 700,
});

const B = line({
  run_id: "b",
  ts: "2025-12-01T00:00:00.000Z",
  backend: "opencode",
  status: "failed_verify",
  orchestrator_tokens_spent: { brief: 100, review: 50 },
  net_saved_est: -150,
  measurement: "session-jsonl",
});

const C = line({
  run_id: "c",
  ts: "2026-01-11T00:00:00.000Z",
  backend: "fake",
  status: "success",
  worker_tokens: 500,
  est_orchestrator_tokens_avoided: 300,
  net_saved_est: 300,
});

describe("parseSince", () => {
  it("parses durations relative to now", () => {
    expect(parseSince("7d", NOW).toISOString()).toBe("2026-01-05T00:00:00.000Z");
    expect(parseSince("2w", NOW).toISOString()).toBe("2025-12-29T00:00:00.000Z");
    expect(parseSince("all", NOW).toISOString()).toBe("1970-01-01T00:00:00.000Z");
  });

  it("accepts an ISO date and rejects nonsense", () => {
    expect(parseSince("2026-01-01T00:00:00.000Z", NOW).toISOString()).toBe(
      "2026-01-01T00:00:00.000Z",
    );
    expect(() => parseSince("last-week", NOW)).toThrow(/--since/);
  });
});

describe("buildReport", () => {
  it("filters by window and aggregates tokens and success", () => {
    const summary = buildReport([A, B, C], {
      since: "7d",
      now: NOW,
      repo: REPO,
    });

    expect(summary.runs).toBe(2);
    expect(summary.success).toBe(2);
    expect(summary.success_rate).toBe(1);
    expect(summary.worker_tokens).toBe(1600);
    expect(summary.orchestrator_tokens).toBe(0);
    expect(summary.est_avoided_tokens).toBe(1000);
    expect(summary.net_saved_est).toBe(1000);
    expect(summary.measurement).toBe("estimate");
    expect(summary.backends).toEqual([
      {
        backend: "fake",
        runs: 2,
        success: 2,
        success_rate: 1,
        worker_tokens: 1600,
        est_avoided_tokens: 1000,
        net_saved_est: 1000,
      },
    ]);
  });

  it("includes older runs for --since all and labels mixed measurement", () => {
    const summary = buildReport([A, B, C], {
      since: "all",
      now: NOW,
      repo: REPO,
    });

    expect(summary.runs).toBe(3);
    expect(summary.success).toBe(2);
    expect(summary.success_rate).toBeCloseTo(2 / 3);
    expect(summary.orchestrator_tokens).toBe(150);
    expect(summary.net_saved_est).toBe(850);
    expect(summary.measurement).toBe("mixed");
    expect(summary.backends.map((entry) => entry.backend)).toEqual([
      "fake",
      "opencode",
    ]);
  });

  it("filters to one repository", () => {
    const other = line({
      ...A,
      run_id: "other",
      repo: path.resolve("other-repo"),
    });
    const summary = buildReport([A, other], { since: "all", now: NOW, repo: REPO });
    expect(summary.runs).toBe(1);
    expect(summary.backends[0]?.backend).toBe("fake");
  });

  it("formats a table with an estimate label", () => {
    const table = formatReportTable(
      buildReport([A, B, C], { since: "all", now: NOW, repo: REPO }),
    );
    expect(table).toContain("AVOIDED (EST)");
    expect(table).toContain("fake");
    expect(table).toContain("67%");
    expect(table).toContain("Avoided and net-saved are estimates");
  });

  it("counts a run once, using its latest line", () => {
    const reviewed = line({
      ...A,
      orchestrator_tokens_spent: { brief: 100, review: 40 },
      net_saved_est: 560,
      measurement: "session-jsonl",
    });

    const summary = buildReport([A, reviewed], { since: "all", now: NOW });

    expect(summary.runs).toBe(1);
    expect(summary.orchestrator_tokens).toBe(140);
    expect(summary.net_saved_est).toBe(560);
    expect(summary.measurement).toBe("session-jsonl");
  });

  it("ignores avoided tokens recorded on runs that did not succeed", () => {
    const old = line({
      ...B,
      est_orchestrator_tokens_avoided: 900,
      net_saved_est: 750,
    });

    const summary = buildReport([old], { since: "all", now: NOW });

    expect(summary.est_avoided_tokens).toBe(0);
    expect(summary.net_saved_est).toBe(-150);
    expect(summary.backends[0]?.net_saved_est).toBe(-150);
  });

  it("says which runs are credited", () => {
    expect(formatReportTable(buildReport([A], { since: "all", now: NOW }))).toContain(
      "credited to landed runs only",
    );
  });

  it("renders an empty window", () => {
    expect(
      formatReportTable(buildReport([], { since: "7d", now: NOW })),
    ).toContain("no runs in this window");
  });
});

describe("report command", () => {
  let home: string;
  let repoDir: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.BULLPEN_HOME;
    home = await makeTempDir("bullpen-home-");
    process.env.BULLPEN_HOME = home;
    repoDir = await makeRepo();
  });

  afterEach(async () => {
    await removeTempDir(repoDir);
    await removeTempDir(home);
    if (previousHome === undefined) delete process.env.BULLPEN_HOME;
    else process.env.BULLPEN_HOME = previousHome;
  });

  it("reads the ledger and filters by resolved repository", async () => {
    const ledgerRepo = await resolveRepoRoot(repoDir);
    const rows = [A, B, C].map((entry) => ({ ...entry, repo: ledgerRepo }));
    await writeFile(
      ledgerPath(),
      `${rows.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
      "utf8",
    );

    const summary = await report({
      repo: repoDir,
      since: "all",
      now: NOW,
    });
    expect(summary.runs).toBe(3);
    expect(summary.backends.map((entry) => entry.backend)).toEqual([
      "fake",
      "opencode",
    ]);

    const recent = await report({ repo: repoDir, since: "7d", now: NOW });
    expect(recent.runs).toBe(2);
  });

  it("returns an empty summary when the ledger is missing", async () => {
    const summary = await report({ since: "all", now: NOW });
    expect(summary.runs).toBe(0);
    expect(summary.measurement).toBe("estimate");
  });
});
