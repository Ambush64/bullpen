import { describe, expect, it } from "vitest";
import {
  ReportSchema,
  listReports,
  readReport,
  reportPath,
  trimSummary,
  writeReport,
} from "../../src/core/report.js";
import { makeReport } from "../helpers/fixtures.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

describe("summary trimming", () => {
  it("keeps short summaries intact and collapses whitespace", () => {
    expect(trimSummary("  hello\n\nworld  ")).toBe("hello world");
  });

  it("trims to 150 words with an attached ellipsis", () => {
    const words = Array.from({ length: 200 }, (_, index) => `w${index}`);
    const summary = trimSummary(words.join(" "));
    expect(summary.split(" ")).toHaveLength(150);
    expect(summary.endsWith("…")).toBe(true);
  });

  it("strips a Summary heading", () => {
    expect(trimSummary("## Summary\nAll done.")).toBe("All done.");
  });

  it("returns an empty string for empty input", () => {
    expect(trimSummary("   ")).toBe("");
  });
});

describe("report io", () => {
  it("round-trips a report and lists it newest first", async () => {
    const repo = await makeTempDir("bullpen-report-");
    try {
      const older = makeReport({ run_id: "2026-01-01T00-00-00Z-aaaa" });
      const newer = makeReport({ run_id: "2026-01-02T00-00-00Z-bbbb" });

      await writeReport(repo, older);
      await writeReport(repo, newer);

      expect(await readReport(repo, older.run_id)).toEqual(older);
      expect((await listReports(repo)).map((report) => report.run_id)).toEqual([
        newer.run_id,
        older.run_id,
      ]);
      expect(reportPath(repo, older.run_id)).toContain(".bullpen");
    } finally {
      await removeTempDir(repo);
    }
  });

  it("returns an empty list when there are no runs", async () => {
    const repo = await makeTempDir("bullpen-report-");
    try {
      expect(await listReports(repo)).toEqual([]);
    } finally {
      await removeTempDir(repo);
    }
  });

  it("rejects an invalid status", () => {
    expect(() => ReportSchema.parse(makeReport({ status: "great" as never }))).toThrow();
  });
});
